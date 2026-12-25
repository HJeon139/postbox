// #1975, slice 2 (designs/508/1975-live-process.md, “Every reader of the live-turn map, between turns”): once a Claude
// Code process outlives its turn, the live-turn map has no entry between turns while a process still runs. Every
// reader of it was given a kind, which says what it does then. A new reader must say which kind it is: this test lists
// read sites by enclosing function and expression, through `.turns`, `.executions`, Running’s readers (including
// `this.live.*`, `this.midTurn`, multiline and optional calls), `for … of` loops, `Object.values/keys/entries`, and
// local aliases, and fails when any site is added, removed, or moved between functions (swapping one read for another
// of the same expression in the same function still passes).

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { KINDS } from './live-turn-reader-kinds.mjs';

const ROOT = new URL('../server/', import.meta.url).pathname;
const MAP_METHODS = '(?:has|get|set|delete|values|entries|keys)';
const RUN_METHODS = '(?:turnOf|busy|all|turnFor|midTurn|exitOf|executionOf|processExit)';
const BOUND_METHODS = '(?:turnOf|turnFor|midTurn|exitOf|executionOf|processExit)';

/** Replaces comments and string literals with spaces, preserving line numbers so enclosing functions stay aligned. */
function stripCommentsAndStrings(src) {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, (m) => m.replace(/[^\n]/g, ' '));
}

/** Maps each 0-based line index of cleaned source to its enclosing function or method name (or `<top>`). */
function enclosingAt(clean) {
  const names = [];
  const stack = [];
  let pending = null;
  for (const line of clean.split('\n')) {
    const fn =
      /\b(?:async\s+)?function\s+(\w+)\s*\(/.exec(line)?.[1] ??
      /\b(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/.exec(line)?.[1] ??
      /^\s+(?:async\s+)?(?!if|for|while|switch|catch|return|else)(\w+)\s*\([^)]*\)\s*\{/.exec(line)?.[1];
    if (fn) pending = fn;
    for (const ch of line) {
      if (ch === '{') {
        stack.push(pending ?? null);
        pending = null;
      } else if (ch === '}') stack.pop();
    }
    names.push([...stack].reverse().find(Boolean) ?? '<top>');
  }
  return names;
}

/** Every live-turn map or Running read site in a module’s source, formatted as `<enclosing>:<expr>`. */
export function findReads(src) {
  const clean = stripCommentsAndStrings(src);
  const fnAt = enclosingAt(clean);
  const hits = [];
  const add = (idx, expr) => hits.push(`${fnAt[clean.slice(0, idx).split('\n').length - 1]}:${expr}`);

  // 1. Direct .turns / .executions reads: methods, .size, spread, `for ... of`, and Object.values/keys/entries.
  const mapRe = new RegExp(
    `\\b(\\w+)\\.(turns|executions)\\??\\.(${MAP_METHODS})\\s*(?:\\?\\.)?\\(|\\b(\\w+)\\.(turns|executions)\\??\\.size\\b|\\[\\.\\.\\.(?:[\\w.]+\\.)?(\\w+)\\.(turns|executions)\\]|\\bfor\\s*(?:await\\s*)?\\([^)]*\\bof\\s+(?:[\\w.]+\\.)?(\\w+)\\.(turns|executions)\\b(?!\\s*\\??\\.)|\\bObject\\.(values|keys|entries)\\s*\\(\\s*(?:[\\w.]+\\.)?(\\w+)\\.(turns|executions)\\b`,
    'g',
  );
  for (const m of clean.matchAll(mapRe)) {
    if (m[1]) add(m.index, `${m[1]}.${m[2]}.${m[3]}`);
    else if (m[4]) add(m.index, `${m[4]}.${m[5]}.size`);
    else if (m[6]) add(m.index, `[...${m[6]}.${m[7]}]`);
    else if (m[8]) add(m.index, `for-of:${m[8]}.${m[9]}`);
    else if (m[10]) add(m.index, `Object.${m[10]}(${m[11]}.${m[12]})`);
  }
  // 2. Running / live reader calls (including multiline `.all()` and optional `?.all?.()`).
  const runRe = new RegExp(`\\b(running|live)\\s*\\??\\.\\s*(${RUN_METHODS})\\s*(?:\\?\\.)?\\(`, 'g');
  for (const m of clean.matchAll(runRe)) add(m.index, `${m[1]}.${m[2]}`);
  // 3. Bound Running reader calls on `this` (such as `this.midTurn(...)`).
  const boundRe = new RegExp(`\\bthis\\s*\\??\\.\\s*(${BOUND_METHODS})\\s*(?:\\?\\.)?\\(`, 'g');
  for (const m of clean.matchAll(boundRe)) add(m.index, `this.${m[1]}`);
  // 4. Local aliases of `.turns`, `.executions`, or `.running` (`const t = rt.turns`, `const { executions } = rt.running`).
  const aliasRe =
    /\b(?:const|let|var)\s+(?:(\w+)\s*=\s*(?:[\w.]+\.)?\w+\.(turns|executions|running)\b(?!\s*(?:\??\.|\?|&&|\|\||===|!==|==|!=))|\{[^}]*\b(turns|executions|running)\b(?:\s*:\s*(\w+))?[^}]*\}\s*=\s*(?:[\w.]+\.)?\w+)/g;
  for (const m of clean.matchAll(aliasRe)) add(m.index, `alias:${m[2] ?? m[3]}`);
  return hits.sort();
}

/** Every server file’s reads of the live-turn map. @param {string} dir @param {Record<string, string[]>} out */
function reads(dir, out = {}) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) reads(path, out);
    else if (name.endsWith('.mjs')) {
      const list = findReads(readFileSync(path, 'utf8'));
      if (list.length) out[relative(ROOT, path)] = list;
    }
  }
  return out;
}

test('#1975 every reader of the live-turn map has a kind, which says what it does between turns', () => {
  const expected = Object.fromEntries(Object.entries(KINDS).map(([file, [sites]]) => [file, sites]));
  assert.deepEqual(
    reads(ROOT),
    expected,
    'a read of the live-turn map was added, moved or removed: give it its kind here, from designs/508/1975-live-process.md’s table, and make it do what that kind does between turns',
  );
});

test('#1975 SF10: findReads catches live.all, this.midTurn, for-of, aliases, optional/multiline calls, and same-file add+remove swaps', () => {
  assert.deepEqual(findReads('class A {\n  running() {\n    return this.live.all();\n  }\n}'), ['running:live.all']);
  assert.deepEqual(findReads('class P {\n  placedPatch() {\n    return this.midTurn(id);\n  }\n}'), ['placedPatch:this.midTurn']);
  assert.deepEqual(findReads('function sweep(rt) {\n  for (const [id, t] of rt.turns) use(id, t);\n}'), ['sweep:for-of:rt.turns']);
  assert.deepEqual(findReads('function alias(rt) {\n  const t = rt.turns;\n  const { running } = rt;\n  return [t, running];\n}'), [
    'alias:alias:running',
    'alias:alias:turns',
  ]);
  assert.deepEqual(findReads('function opt(rt) {\n  rt.running?.all?.();\n  return rt.running\n    .turnOf?.(id);\n}'), [
    'opt:running.all',
    'opt:running.turnOf',
  ]);
  assert.deepEqual(
    findReads('function execs(rt) {\n  const m = rt.running.executions;\n  Object.values(rt.running.executions);\n  return rt.running.executions.get(id);\n}'),
    ['execs:Object.values(running.executions)', 'execs:alias:executions', 'execs:running.executions.get'],
  );
  // Same-file add+remove swap keeps the count at 1, but changes the recorded site.
  const before = findReads('function a(rt) {\n  return rt.turns.get(id);\n}\nfunction b(rt) {\n  return null;\n}');
  const after = findReads('function a(rt) {\n  return null;\n}\nfunction b(rt) {\n  return rt.turns.get(id);\n}');
  assert.equal(before.length, after.length);
  assert.notDeepEqual(before, after);
  // Comments and strings mentioning .turns are ignored.
  assert.deepEqual(findReads('// rt.turns.get(id)\nconst s = "rt.turns.has(id)";\n'), []);
});
