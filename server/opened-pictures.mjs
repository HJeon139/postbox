// The pictures an agent made and opened in its turn, such as a screenshot of the page it changed, put on its reply
// (designs/architecture/assets.md, “Pictures an agent opened”). The person sees them under the reply, and the agents it
// wakes get them as they get a person’s attachments (message-pictures.mjs). The bytes are those its harness already gave
// it, so Postbox opens no file for this: it only reads when the file was last written.

import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { OPENED_PICTURES } from '../shared/limits.mjs';
import { modelImageType } from './adapters/attached-pictures.mjs';
import { newId } from './store.mjs';
import { seenCall } from './turn-work.mjs';
import { uploadName } from './upload-name.mjs';

/** How far a disk’s clock may trail Postbox’s, for a picture written as its turn began. */
const SLACK_MS = 1000;

/** The calls that change a file. A shell command that changes one can’t be told from any other. */
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/** @typedef {{ path: string, name: string, type: string, look: number, put: { sha256: string, size: number, fresh: boolean } | null }} Opened */

/** @param {any} turn @returns {Map<string, Opened>}  by path, the newest opened last */
const openedOf = (turn) => (turn.openedPictures ??= new Map());

/** Staged bytes that go on no reply. @param {any} rt @param {Opened[]} list */
const drop = (rt, list) => void rt.blobs.settle(list.map((p) => p.put).filter(Boolean), false);

/**
 * A file changed after the pictures were opened, by the agent or its subagent: they may show what’s no longer there, so
 * they’re dropped, with any still being stored. A command may have changed one too, so it starts a new look: a picture
 * opened after it takes the place of those from before it (openedPicture). @param {any} rt @param {any} turn @param {{ name?: string }} call
 */
export function editedSince(rt, turn, call) {
  if (call.name === 'Bash') turn.look = (turn.look ?? 0) + 1;
  if (!EDITS.has(String(call.name))) return;
  turn.editsSeen = (turn.editsSeen ?? 0) + 1;
  if (!turn.openedPictures?.size) return;
  drop(rt, [...turn.openedPictures.values()]);
  turn.openedPictures = null;
}

/**
 * A call’s result holds a picture of a file the agent opened: it’s kept for the reply if this turn wrote the file. Not a
 * subagent’s, nor one on a host, whose files’ times can’t be read here.
 * @param {any} rt @param {any} turn @param {{ id?: string, pictures?: string[] }} r  pictures: base64
 */
export async function openedPicture(rt, turn, r) {
  const call = r.pictures?.length === 1 && r.id ? seenCall(turn, r.id) : null;
  const path = /** @type {any} */ (call?.input)?.file_path;
  if (typeof path !== 'string' || call?.parent || turn.remote || turn.summarizeTo || !rt.blobs) return;
  const edits = turn.editsSeen;
  const look = turn.look ?? 0;
  const bytes = Buffer.from(/** @type {string[]} */ (r.pictures)[0], 'base64');
  const type = bytes.length <= OPENED_PICTURES.bytes ? modelImageType(bytes) : null;
  const written = type && (await stat(path).catch(() => null));
  if (!written || written.mtimeMs < turn.startedAt - SLACK_MS) return;
  const put = await rt.blobs.put(bytes, { staged: true });
  if (turn.closed || turn.editsSeen !== edits) return void rt.blobs.settle([put], false);
  const opened = openedOf(turn);
  const before = [...opened.values()].filter((p) => p.path === path || p.look < look);
  for (const p of before) opened.delete(p.path);
  opened.set(path, { path, name: uploadName(basename(path)), type: /** @type {string} */ (type), look, put });
  drop(rt, before);
}

/**
 * At the turn’s end: the last pictures it opened go on its last reply with words, before the reply’s mentions wake
 * anyone. None for a turn that said nothing, and none a block of the turn already shows. @param {any} rt @param {any} turn
 */
export function showOpened(rt, turn) {
  const all = [...(turn.openedPictures?.values() ?? [])];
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
