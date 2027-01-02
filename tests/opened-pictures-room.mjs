// An agent’s turn that makes pictures and opens them, for the tests of server/opened-pictures.mjs.

import assert from 'node:assert/strict';
import { utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { room } from './review-pictures-room.mjs';
import { tempDir } from './temp-dirs.mjs';

/** The turn that runs now. @param {any} f */
export const turnOf = (f) => [...f.rt.turns.values()][0];

/**
 * In its turn, the agent opens a file as its harness reports it: the call, then a result that holds the picture, read
 * through once Postbox has stored it or `kept` is false. @param {any} f @param {any} ctx @param {string} path @param {Buffer} bytes @param {{ parent?: string, kept?: boolean }} [o]
 */
export async function opens(f, ctx, path, bytes, { parent, kept = true } = {}) {
  const id = `call_${Math.random()}`;
  const before = turnOf(f).openedPictures?.get(path);
  ctx.toolUse({ id, name: 'Read', input: { file_path: path }, parent });
  ctx.toolResult({ id, pictures: [bytes.toString('base64')] });
  const now = () => turnOf(f).openedPictures?.get(path);
  // One that isn’t kept is given the time a store takes.
  if (!kept) await setTimeout(60);
  for (let i = 0; i < 20_000 && kept && now() === before; i++) await setImmediate();
  assert.equal(now() !== before, kept, `${path} ${kept ? 'was' : 'wasn’t'} kept`);
}

/** A command of the agent’s that names these files, as one that takes their pictures does. @param {any} ctx @param {string[]} names */
export const makes = (ctx, ...names) =>
  ctx.toolUse({ id: `bash_${Math.random()}`, name: 'Bash', input: { command: names.map((n) => `shot --screenshot=/tmp/${n} page.html`).join('; ') } });

/**
 * Alpha’s turn in a room, and the reply it leaves. @param {(f: any, ctx: any, file: (name: string, bytes: Buffer, age?: number) => string) => Promise<void>} step
 * @param {{ told?: boolean }} [o]  told: its agent knows that its pictures are shown
 */
export async function replyOf(step, { told = true } = {}) {
  const f = await room();
  const dir = tempDir('pb-opened-');
  await f.during('alpha', async (/** @type {any} */ ctx) => {
    if (told) ctx.picturesTold?.();
    return step(f, ctx, (name, bytes, age = 0) => {
      const path = join(dir, name);
      writeFileSync(path, bytes);
      if (age) utimesSync(path, new Date(Date.now() - age), new Date(Date.now() - age));
      return path;
    });
  });
  const reply = f.rt.store.items(f.t.id).findLast((/** @type {any} */ i) => i.kind === 'agent' && i.handle === 'alpha');
  return { f, reply, names: (reply?.attachments ?? []).map((/** @type {any} */ a) => a.name) };
}
