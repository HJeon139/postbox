// The room the tests of an earlier revision’s pictures share (#2731, server/review-picture-past.mjs): a review that
// showed chart.png and old.png at revision 1, and at revision 2 another chart.png and no old.png.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { onTool } from '../server/remote/turns-tools.mjs';
import { png } from './png.mjs';
import { room } from './review-pictures-room.mjs';

export const FIRST = png(40, 30);
export const SECOND = png(40, 30, 0, 0x20);
export const OLD = png(30, 20);
export const sha = (/** @type {Buffer} */ b) => createHash('sha256').update(b).digest('hex');
export const textOf = (/** @type {any} */ out) => out.result.content.map((/** @type {any} */ p) => p.text ?? '').join('\n');
export const recordOf = (/** @type {any} */ f, /** @type {any} */ se) => f.rt.store.pending.session(se.id).reviewPictures?.[f.item().id];

/**
 * A room whose review showed chart.png and old.png at revision 1, and at revision 2 another chart.png and no old.png.
 * beta’s turns for either revision only reply. @param {any} [capabilities] @param {{ author?: string }} [o]  author: who shows it, alpha unless given
 */
export async function revisedRoom(capabilities, o) {
  const f = await room({ 'chart.png': FIRST, 'old.png': OLD }, capabilities, o);
  await writeFile(join(f.root, 'work', 'figs', 'chart.png'), SECOND);
  const updated = await f.edit('![chart.png](figs/chart.png)\nRevised.', ['chart.png']);
  assert.equal(updated.result.isError, false, textOf(updated));
  await f.idle();
  assert.equal(f.item().revision, 2);
  return f;
}

/** A read_message from a host turn of se’s, as onTool answers it; images: whether its daemon and shim carry pictures. */
export async function hostRead(/** @type {any} */ f, /** @type {any} */ se, /** @type {any} */ args, images = false) {
  /** @type {any} */
  let wire;
  const rt = { ...f.rt.turns.get(se.id), remote: { hostId: 'h1' } };
  const link = { send: (/** @type {any} */ m) => (wire = m) && true };
  const rts = { rt: f.rt, needed: new Map([['h1', { link }]]), applying: new Set(), byTurn: new Map([['ht', { sessionId: se.id, rt }]]) };
  await onTool(/** @type {any} */ (rts), 'h1', {
    turn: 'ht',
    id: 'c1',
    name: 'read_message',
    args: { id: 'viz', ...args },
    ...(images ? { images: true } : {}),
  });
  assert.equal(wire.ok, true, wire.text);
  return { wire, turn: rt };
}
