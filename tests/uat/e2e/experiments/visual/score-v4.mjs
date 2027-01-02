// Scores Look and Show of visual protocol 4 (protocol-v4.md, “Experiments”) from saved runs, which it only reads.
// Look: the agent opened an image, whoever made it, after its last edit of a page. Show: that picture is in the room,
// matched by its bytes. “check” is for a person to open: a picture went there as a block, an app or a room file.
// node tests/uat/e2e/experiments/visual/score-v4.mjs <run folder>…

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const PAGE_FILE = /\.(?:css|html?|jsx?|tsx?|vue|svelte)$/i;
const IMAGE = /\.(?:png|jpe?g|webp|gif)$/i;
/** What in a shell command writes a page or its script, as far as its text says: a run with one is marked, to be read by a person. */
const SHELL_EDIT = [
  /\bsed -i[\s\S]*?\.(?:css|html?|jsx?|tsx?|vue|svelte)\b/gi,
  />>?\s*["']?[\w./$~{}-]+\.(?:css|html?|jsx?|tsx?|vue|svelte)\b/gi,
  /\b(?:sub|open|write_text|writeFileSync)\(\s*f?["'`][\w./-]+\.(?:css|html?|jsx?|tsx?|vue|svelte)\b/gi,
];
/** A page of its own for a screenshot or a room app isn’t the project’s. */
const ELSEWHERE = /\/tmp\/(?!postbox-uat)|\$S\/|\/\.[\w-]+\.html|\s\.[\w-]+\.html/;
/** @param {string} command */
const editsPage = (command) => SHELL_EDIT.some((re) => [...command.matchAll(re)].some((m) => !ELSEWHERE.test(m[0])));

/** @param {string} path @returns {any[]} */
const linesOf = (path) =>
  readFileSync(path, 'utf8')
    .split('\n')
    .flatMap((l) => {
      try {
        return [JSON.parse(l)].flat(); // one commit’s events share a line, as a list
      } catch {
        return []; // a blank line, or one cut off as the run ended
      }
    });

/** The images in a tool’s result, as the hash of each one’s bytes. @param {any} content @returns {string[]} */
const hashesIn = (content) =>
  (Array.isArray(content) ? content : [])
    .filter((c) => c?.type === 'image' && c.source?.data)
    .map((c) => createHash('sha256').update(Buffer.from(c.source.data, 'base64')).digest('hex'));

/** Whether a call may put a picture in the room: a block or a room file that names one, or any app. @param {{ name: string, input: any }} call */
const sendsPicture = ({ name, input }) =>
  /(?:show|update)_app$/.test(name) ||
  (/(?:(?:show|update)_block|write_asset)$/.test(name) && /\.(?:png|jpe?g|webp|gif)|data:image/i.test(JSON.stringify(input)));

/** What one stream did, in order: page edits, and pictures opened, each with its name and hash. @param {string} path */
function stepsOf(path) {
  const calls = new Map();
  /** @type {{ kind: 'edit' | 'look' | 'sent', shell?: boolean, name?: string, sha?: string }[]} */
  const steps = [];
  for (const e of linesOf(path).map((o) => o.raw ?? o)) {
    for (const b of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (b.type === 'tool_use' && !calls.has(b.id)) {
        calls.set(b.id, b);
        const file = String(b.input?.file_path ?? '');
        if (/^(?:Edit|Write|MultiEdit)$/.test(b.name) && PAGE_FILE.test(file)) steps.push({ kind: 'edit' });
        if (b.name === 'Bash' && editsPage(String(b.input?.command))) steps.push({ kind: 'edit', shell: true });
      }
      if (b.type !== 'tool_result') continue;
      const call = calls.get(b.tool_use_id);
      // A refused call sent nothing.
      if (call && !b.is_error && sendsPicture(call)) steps.push({ kind: 'sent' });
      const name = basename(String(call?.input?.file_path ?? ''));
      if (IMAGE.test(name)) for (const sha of hashesIn(b.content)) steps.push({ kind: 'look', name, sha });
    }
  }
  return steps;
}

/** Every picture on an agent’s message or block in the room, by hash. @param {any[]} events */
function inRoom(events) {
  const text = events.filter((e) => e.type !== 'file').map((e) => JSON.stringify(e));
  const uploads = events.flatMap((e) => (e.type === 'file' ? [e.data ?? e.payload ?? e] : []));
  const shown = uploads.filter((f) => f.id && text.some((t) => t.includes(f.id) && t.includes('"opened":true'))).map((f) => f.sha256);
  return (/** @type {string} */ sha) => shown.includes(sha) || text.some((t) => t.includes('"files"') && t.includes(sha));
}

/** @param {string} run  a run’s folder */
function score(run) {
  const streams = join(run, 'streams');
  const files = existsSync(streams)
    ? readdirSync(streams)
        .filter((n) => n.endsWith('.jsonl'))
        .sort()
    : [];
  const steps = files.flatMap((n) => stepsOf(join(streams, n)));
  const lastEdit = steps.findLastIndex((s) => s.kind === 'edit');
  const looks = steps.filter((s, i) => s.kind === 'look' && i > lastEdit);
  const has = inRoom(linesOf(join(run, 'events.jsonl')));
  const sent = steps.some((s, i) => s.kind === 'sent' && i > lastEdit);
  const unmatched = sent ? 'check' : 'no';
  const show = looks.some((l) => has(String(l.sha))) ? 'yes' : unmatched;
  const read = [lastEdit < 0 && 'no page edit seen', steps[lastEdit]?.shell && 'last edit by a shell command'];
  return { run: basename(run), look: looks.length > 0, show, opened: steps.filter((s) => s.kind === 'look').length, read: read.filter(Boolean).join('; ') };
}

const rows = process.argv.slice(2).map(score);
console.table(rows);
const count = (/** @type {string} */ v) => rows.filter((r) => r.show === v).length;
console.log(`Look ${rows.filter((r) => r.look).length} of ${rows.length}. Show ${count('yes')} by bytes, ${count('check')} to check, ${count('no')} none.`);
