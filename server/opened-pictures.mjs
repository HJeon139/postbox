// The pictures an agent made and opened in its turn, such as a screenshot of the page it changed, put on its reply
// (designs/architecture/assets.md, “Pictures an agent opened”). The person sees them under the reply, and the agents it
// wakes get them as they get a person’s attachments (message-pictures.mjs). The bytes are those its harness already gave
// it, so Postbox opens no file for this: it only reads when the file was last written.

import { stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { OPENED_PICTURES } from '../shared/limits.mjs';
import { escapeRegExp } from '../shared/regex.mjs';
import { modelImageType } from './adapters/attached-pictures.mjs';
import { toldOfPictures } from './pictures-told.mjs';
import { newId } from './store.mjs';
import { seenCall } from './turn-work.mjs';
import { uploadName } from './upload-name.mjs';

/** How far a file’s time may come before Postbox hears of the call that wrote it. */
const SLACK_MS = 250;

/** The calls that change a file. A shell command that changes one can’t be told from any other. */
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/** Files of words, those with no extension, such as a commit’s message, and SQL: an edit of one changes no page, as a rule. */
const NO_PAGE = new Set(['', '.md', '.txt', '.log', '.diff', '.patch', '.sql']);

/** Nor does an edit of a test, by the names tests go by: `.spec.` or `.test.` and an extension, `_test.` or `test_`. */
const TEST_FILE = /[._](?:test|spec)\.\w+$|^test_/;

/** @param {any} input  an edit’s */
function mayChangePage(input) {
  const name = basename(String(input?.file_path ?? input?.notebook_path ?? 'page.html'));
  return !NO_PAGE.has(extname(name).toLowerCase()) && !TEST_FILE.test(name);
}

/** Not a notebook or a PDF, whose one picture would go under that file’s name. */
const PICTURE_FILE = /\.(?:png|jpe?g|webp|gif)$/i;

/** @typedef {{ path: string, name: string, type: string, look: number, order: number, put: { sha256: string, size: number, fresh: boolean } | null }} Opened */
/**
 * What a turn’s calls say of its pictures. made: what its commands ran and its files hold, and when. look: how many
 * commands it ran. edits: how many edits of a page. calls: where each call came among them.
 * @typedef {{ made: { at: number, text: string }[], look: number, edits: number, calls: Map<string, { look: number, edits: number, order: number }> }} Looks
 */

/** @param {any} turn @returns {Looks} */
const looksOf = (turn) => (turn.looks ??= { made: [], look: 0, edits: 0, calls: new Map() });

/** @param {any} turn @returns {Map<string, Opened>}  by path */
const openedOf = (turn) => (turn.openedPictures ??= new Map());

/** Staged bytes that go on no reply. @param {any} rt @param {Opened[]} list */
function drop(rt, list) {
  const puts = list.map((p) => p.put).filter(Boolean);
  if (puts.length) void rt.blobs.settle(puts, false);
}

/**
 * A call the turn’s agent or its subagent made. An edit that may change a page (mayChangePage) drops the pictures opened before it, with any still
 * being stored: they may show what’s no longer there. A command may have changed one too, so it starts a new look: a
 * picture opened after it takes the place of those from before it (openedPicture).
 * @param {any} rt @param {any} turn @param {{ id?: string, name?: string, input?: any }} call
 */
export function calledFor(rt, turn, call) {
  const looks = looksOf(turn);
  const edit = EDITS.has(String(call.name));
  if (call.name === 'Bash') looks.look += 1;
  const text = call.name === 'Bash' ? call.input?.command : edit && (call.input?.content ?? call.input?.new_string);
  if (typeof text === 'string') looks.made.push({ at: Date.now(), text });
  if (edit && mayChangePage(call.input)) {
    looks.edits += 1;
    drop(rt, [...openedOf(turn).values()]);
    turn.openedPictures = null;
  }
  if (call.name === 'Read' && call.id) looks.calls.set(call.id, { look: looks.look, edits: looks.edits, order: looks.calls.size });
}

/**
 * Whether the turn made this file: it was written after one of its commands, or a file it wrote, that names it or takes
 * screenshots, whose names are often built (`w$w.png`). A file that’s only new on disk, such as an icon in a fresh
 * worktree, isn’t the agent’s work.
 * @param {any} turn @param {string} path @param {number} written
 */
function madeIn(turn, path, written) {
  const named = new RegExp(`(?<![\\w.-])${escapeRegExp(basename(path))}(?![\\w-])`);
  return looksOf(turn).made.some((m) => m.at <= written + SLACK_MS && (/screenshot/i.test(m.text) || named.test(m.text)));
}

/**
 * A call’s result holds a picture of a file the agent opened: it’s kept for the reply if the turn made the file and its
 * agent knows that such pictures are shown. Not a subagent’s, nor one on a host, whose files’ times can’t be read here.
 * @param {any} rt @param {any} turn @param {{ id?: string, pictures?: string[] }} r  pictures: base64
 */
export async function openedPicture(rt, turn, r) {
  const call = r.pictures?.length === 1 && r.id ? seenCall(turn, r.id) : null;
  const at = looksOf(turn).calls.get(String(r.id));
  const path = /** @type {any} */ (call?.input)?.file_path;
  if (!at || call?.parent || typeof path !== 'string' || !PICTURE_FILE.test(path)) return;
  if (turn.remote || turn.summarizeTo || !rt.blobs || !toldOfPictures(rt, turn)) return;
  const bytes = Buffer.from(/** @type {string[]} */ (r.pictures)[0], 'base64');
  const type = bytes.length <= OPENED_PICTURES.bytes ? modelImageType(bytes) : null;
  const file = type && (await stat(path).catch(() => null));
  if (!file || !madeIn(turn, path, file.mtimeMs)) return;
  const put = await rt.blobs.put(bytes, { staged: true });
  const others = [...openedOf(turn).values()];
  const newer = others.some((p) => p.look > at.look || (p.path === path && p.order > at.order));
  if (turn.closed || looksOf(turn).edits !== at.edits || newer) return void rt.blobs.settle([put], false);
  const before = others.filter((p) => p.path === path || p.look < at.look);
  for (const p of before) openedOf(turn).delete(p.path);
  openedOf(turn).set(path, { path, name: uploadName(basename(path)), type: /** @type {string} */ (type), look: at.look, order: at.order, put });
  drop(rt, before);
}

/**
 * At the turn’s end: the last pictures it opened go on its last reply with words, before the reply’s mentions wake
 * anyone. None for a turn that said nothing, and none a block of the turn already shows. @param {any} rt @param {any} turn
 */
export function showOpened(rt, turn) {
  const all = [...(turn.openedPictures?.values() ?? [])].sort((a, b) => a.order - b.order);
  if (!all.length) return;
  turn.openedPictures = null;
  const own = rt.store.pending.turnItems(turn.threadId, turn.id);
  const reply = own.findLast((/** @type {any} */ it) => it.kind === 'agent' && it.text?.trim());
  const inBlocks = new Set(own.flatMap((/** @type {any} */ it) => (it.files ?? []).map((/** @type {any} */ f) => f.sha256)));
  const once = all.filter((p, i) => all.findLastIndex((x) => x.put?.sha256 === p.put?.sha256) === i);
  const shown = reply ? once.filter((p) => !inBlocks.has(p.put?.sha256)).slice(-OPENED_PICTURES.count) : [];
  const attachments = shown.map(({ name, type, put }) => {
    const id = newId('fi');
    rt.store.emit('file', { id, name, type, size: put?.size, sha256: put?.sha256, at: Date.now() });
    return { kind: 'file', fileId: id, name, type, size: put?.size, opened: true };
  });
  if (attachments.length) rt.threads.patchItem(turn.threadId, reply.id, { attachments });
  void rt.blobs.settle(
    shown.map((p) => p.put),
    true,
  );
  drop(
    rt,
    all.filter((p) => !shown.includes(p)),
  );
}
