#!/usr/bin/env node
// Runs the standing-ask reader over saved conversations and compares what it kept with a list the person wrote before
// it ran (#2310; designs/architecture/walk-away-uat.md, “What stays in front of agents”). The data folder is only read:
// its store files are copied to a temp folder, which the server’s own Store loads. Each thread is read from its first
// item, with Postbox’s own readStanding, as a live reader would have read it. With --go it calls Claude Code’s low-cost
// model, which costs real usage; without it, a dry run prints what each call would send and calls nothing.

import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { findClaude } from '../server/adapters/claude-bin.mjs';
import { claudeOnce } from '../server/claude-once.mjs';
import { readStanding } from '../server/standing-reader.mjs';
import { Store } from '../server/store.mjs';
import { noteMarked } from '../shared/marked-items.mjs';

/** The model --go reads with: Claude Code’s newest low-cost one. */
const DEFAULT_MODEL = 'claude-haiku-5-5';

export const HELP = `Usage: node tools/standing-reader-compare.mjs --data <Postbox data folder> --list <list.json> [--go] [--model <id>] [--show]

Runs the standing-ask reader over the conversations the list names, read only from the data folder, and compares
what it kept with the list: per conversation, kept and listed, kept but not listed, and listed but not kept.

--go calls a paid model: Claude Code on this computer, with its own sign-in, once for each 5,000 characters of
the person’s words. Without --go it’s a dry run: it prints what each call would send, and calls nothing.

The list is JSON, written before the reader runs:
  [{ "conversation": "th_…", "item": "it_…", "kind": "request" | "rule" | "rejection", "sentence": "optional" }]

  --model  the model --go reads with (default ${DEFAULT_MODEL})
  --show   print each call’s whole prompt`;

/** The kinds a kept item can have. */
const KINDS = new Set(['request', 'rule', 'rejection']);
/** The most calls one thread may take: far more than any thread needs, so a reader that never moves stops. */
const MOST_CALLS = 10_000;
/** What a dry run answers each call, so the cursor moves as it would after an answer that keeps nothing. */
const DRY_ANSWER = '{"keep":[],"drop":[]}';

/** @typedef {{ conversation: string, item: string, kind: string, sentence?: string }} Listed */
/** @typedef {{ conversation: string, threadId: string, item: string, kind: string, sentence: string }} Kept */

/**
 * The person’s list, checked: each entry names a conversation, an item and a kind, and may give a sentence.
 * @param {string} text @returns {Listed[]}
 */
export function parseList(text) {
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error('The list must be a JSON array of { conversation, item, kind, sentence? }.');
  return list.map((e, i) => {
    const ok = typeof e?.conversation === 'string' && typeof e.item === 'string' && KINDS.has(e.kind);
    if (!ok || (e.sentence !== undefined && typeof e.sentence !== 'string'))
      throw new Error(`The list’s entry ${i + 1} needs a conversation, an item, a kind of request, rule or rejection, and at most a sentence.`);
    return { conversation: e.conversation, item: e.item, kind: e.kind, ...(e.sentence === undefined ? {} : { sentence: e.sentence }) };
  });
}

/** The conversation a thread belongs to: its first ancestor with no parent. @param {Record<string, any>} threads @param {string} id */
function rootOf(threads, id) {
  let t = threads[id];
  for (let hops = 0; t?.parentId && threads[t.parentId] && hops < 100; hops++) t = threads[t.parentId];
  return t?.id ?? id;
}

/**
 * The threads of each conversation named, copied from a data folder that is only read: its store files are copied to a
 * temp folder, which the server’s Store loads and which is removed after. Each thread comes with a copy of its items,
 * with no kept field and no cursor, so the reader starts fresh.
 * @param {string} data @param {Set<string>} ids @returns {Promise<Map<string, { thread: any, items: any[] }[]>>}
 */
export async function loadConversations(data, ids) {
  const copy = await mkdtemp(join(tmpdir(), 'postbox-standing-compare-'));
  try {
    const names = (await readdir(data)).filter((n) => n === 'snapshot.json' || n === 'format.json' || /^events-\d+\.jsonl$/.test(n));
    for (const n of names) await copyFile(join(data, n), join(copy, n));
    const store = await new Store(copy).load();
    const { threads, items } = store.state;
    /** @type {Map<string, { thread: any, items: any[] }[]>} */
    const out = new Map([...ids].map((id) => [id, []]));
    for (const id of Object.keys(threads)) {
      const conv = rootOf(threads, id);
      if (!out.has(conv)) continue;
      const list = structuredClone(items[id] ?? []).map((/** @type {any} */ { kept: _, ...it }) => it);
      const { standingCursor: _c, ...thread } = structuredClone(threads[id]);
      out.get(conv)?.push({ thread, items: list });
    }
    await store.close();
    return out;
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}

/**
 * A room for readStanding over one thread’s copied items, whose patches change only the copy.
 * @param {{ thread: any, items: any[] }} t @param {(prompt: string) => Promise<any>} reader
 */
function roomOf({ thread, items }, reader) {
  return {
    standing: reader,
    store: {
      items: () => items,
      item: (/** @type {string} */ _th, /** @type {string} */ id) => items.find((it) => it.id === id),
      writable: true,
      epoch: 1,
      state: { threads: { [thread.id]: thread } },
    },
    threads: {
      patch: (/** @type {string} */ _id, /** @type {any} */ patch) => Object.assign(thread, patch),
      patchItem(/** @type {string} */ _th, /** @type {string} */ id, /** @type {any} */ patch) {
        const p = items.findIndex((it) => it.id === id);
        Object.assign(items[p], patch);
        noteMarked(items, p, patch);
      },
    },
    ledger: { convOf: () => thread.id, add: (/** @type {string} */ _c, /** @type {any} */ e) => e },
  };
}

/**
 * Reads each thread of a conversation from its first item to its last, and what it kept.
 * @param {string} conversation @param {{ thread: any, items: any[] }[]} threads @param {(prompt: string) => Promise<any>} reader
 * @returns {Promise<{ kept: Kept[], calls: number, failed: number }>}
 */
export async function readConversation(conversation, threads, reader) {
  /** @type {Kept[]} */
  const kept = [];
  let calls = 0;
  let failed = 0;
  for (const t of threads) {
    const rt = roomOf(t, reader);
    if (t.items[0]) t.thread.standingCursor = { itemId: t.items[0].id, p: 0, upTo: 0 }; // from the start, not the newest 20
    for (let n = 0; n < MOST_CALLS; n++) {
      const r = await readStanding(rt, t.thread.id);
      calls += r.read ? 1 : 0;
      if (r.failed) failed++;
      if (r.failed || !r.more) break;
    }
    for (const it of t.items)
      if (it.kept && !it.removed) kept.push({ conversation, threadId: t.thread.id, item: it.id, kind: it.kept.as, sentence: it.kept.sentence });
  }
  return { kept, calls, failed };
}

/** A sentence as compared: its words, with the spaces between them made one. @param {string} s */
const words = (s) => s.trim().replace(/\s+/g, ' ');

/**
 * How what the reader kept in one conversation agrees with the person’s list: items kept and listed (with whether the
 * kind and the sentence match), kept but not listed, and listed but not kept.
 * @param {Kept[]} kept @param {Listed[]} listed
 */
export function agreement(kept, listed) {
  const keptBy = new Map(kept.map((k) => [k.item, k]));
  const listedBy = new Map(listed.map((l) => [l.item, l]));
  const both = listed
    .filter((l) => keptBy.has(l.item))
    .map((l) => {
      const k = /** @type {Kept} */ (keptBy.get(l.item));
      return { listed: l, kept: k, kindAgrees: k.kind === l.kind, sentenceAgrees: l.sentence === undefined || words(l.sentence) === words(k.sentence) };
    });
  return { both, keptOnly: kept.filter((k) => !listedBy.has(k.item)), listedOnly: listed.filter((l) => !keptBy.has(l.item)) };
}

/** A reader that records each prompt and calls nothing. @param {string[]} prompts */
const dryReader = (prompts) => async (/** @type {string} */ prompt) => {
  prompts.push(prompt);
  return { text: DRY_ANSWER, costUsd: 0 };
};

/** The ids a prompt asks about, between its said markers. @param {string} prompt */
const readIds = (prompt) => [...prompt.slice(prompt.lastIndexOf('<said-')).matchAll(/^\[(\w+)\]/gm)].map((m) => m[1]);

/**
 * Runs the comparison. Without go, a dry run: each call is recorded and answered with nothing kept, and no model is
 * called. With go, `reader` reads, else Claude Code’s model through claudeOnce.
 * @param {{ data: string, list: Listed[], go?: boolean, model?: string, show?: boolean }} opts
 * @param {{ reader?: (prompt: string) => Promise<any>, log?: (line: string) => void }} [deps]
 */
export async function compare({ data, list, go = false, model = DEFAULT_MODEL, show = false }, { reader, log = console.log } = {}) {
  const ids = new Set(list.map((l) => l.conversation));
  const conversations = await loadConversations(data, ids);
  /** @type {string[]} */
  const prompts = [];
  const bin = go && !reader ? findClaude() : null;
  if (go && !reader && !bin) throw new Error('--go reads with Claude Code, and its CLI isn’t installed here.');
  const read = !go
    ? dryReader(prompts)
    : (reader ?? ((/** @type {string} */ prompt) => claudeOnce(/** @type {string} */ (bin), prompt, { model, timeoutMs: 120_000 })));
  const totals = { both: 0, keptOnly: 0, listedOnly: 0, calls: 0, failed: 0 };
  /** @type {Record<string, ReturnType<typeof agreement> & { calls: number, failed: number }>} */
  const results = {};
  for (const [conv, threads] of conversations) {
    if (!threads.length) log(`${conv}: not in the data folder.`);
    const start = prompts.length;
    const { kept, calls, failed } = await readConversation(conv, threads, read);
    for (const p of prompts.slice(start)) {
      log(`${conv}: a call would read ${readIds(p).join(', ')}: ${p.length} characters, about ${Math.ceil(p.length / 4)} tokens`);
      if (show) log(p);
    }
    const a = agreement(
      kept,
      list.filter((l) => l.conversation === conv),
    );
    results[conv] = { ...a, calls, failed };
    for (const k of /** @type {const} */ (['both', 'keptOnly', 'listedOnly'])) totals[k] += a[k].length;
    totals.calls += calls;
    totals.failed += failed;
    if (go) printAgreement(conv, a, { calls, failed }, log);
  }
  if (!go) log(`Dry run: ${prompts.length} calls, ${prompts.reduce((n, p) => n + p.length, 0)} characters. No model was called; --go calls one.`);
  else log(totalLine(totals));
  return { results, totals, prompts };
}

/**
 * One conversation’s agreement, line by line. @param {string} conv @param {ReturnType<typeof agreement>} a
 * @param {{ calls: number, failed: number }} n @param {(line: string) => void} log
 */
function printAgreement(conv, a, n, log) {
  log(`\n${conv}: ${n.calls} calls${n.failed ? `, ${n.failed} failed` : ''}`);
  log(`  kept and listed: ${a.both.length}`);
  for (const b of a.both) {
    const differs = [b.kindAgrees ? '' : `kind ${b.kept.kind}, listed ${b.listed.kind}`, b.sentenceAgrees ? '' : 'sentence differs'].filter(Boolean);
    log(`    ${b.kept.item} ${b.kept.kind}: ${b.kept.sentence}${differs.length ? ` (${differs.join('; ')})` : ''}`);
  }
  log(`  kept but not listed: ${a.keptOnly.length}`);
  for (const k of a.keptOnly) log(`    ${k.item} ${k.kind}: ${k.sentence}`);
  log(`  listed but not kept: ${a.listedOnly.length}`);
  for (const l of a.listedOnly) log(`    ${l.item} ${l.kind}${l.sentence ? `: ${l.sentence}` : ''}`);
}

/** The whole run’s agreement. @param {{ both: number, keptOnly: number, listedOnly: number, calls: number, failed: number }} t */
export function totalLine(t) {
  const all = t.both + t.keptOnly + t.listedOnly;
  const share = all ? `${Math.round((100 * t.both) / all)}%` : 'nothing kept or listed';
  return `\nTotal: ${t.both} kept and listed, ${t.keptOnly} kept but not listed, ${t.listedOnly} listed but not kept (${share} agree), in ${t.calls} calls, ${t.failed} failed.`;
}

async function main() {
  const { values } = parseArgs({
    options: {
      data: { type: 'string' },
      list: { type: 'string' },
      go: { type: 'boolean' },
      model: { type: 'string' },
      show: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help || !values.data || !values.list) {
    console.log(HELP);
    process.exitCode = values.help ? 0 : 2;
    return;
  }
  const list = parseList(await readFile(resolve(values.list), 'utf8'));
  await compare({ data: resolve(values.data), list, go: Boolean(values.go), model: values.model ?? DEFAULT_MODEL, show: Boolean(values.show) });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
