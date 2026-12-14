// What the review video and still specs share (#2219): a Postbox whose @librarian shows and updates a review with files
// from its folder, as its calls over MCP do, and videos made from two small ones in tests/fixtures/video, since no encoder
// is there on CI: clip.mp4, 90 s of a test picture, and sound-only-here.mp4, which Chromium plays the sound of alone
// (its picture is MPEG-4 Part 2).

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { reviewIn } from '../review-item.mjs';
import { startPostbox, synced } from './postbox.mjs';

const fixture = (/** @type {string} */ name) => readFile(new URL(`../fixtures/video/${name}`, import.meta.url));
export const clip = () => fixture('clip.mp4');
export const soundOnly = () => fixture('sound-only-here.mp4');

/** Where an MP4’s box is, inside these bytes: its start, its data’s and its end. @param {Buffer} buf @param {string[]} path */
function box(buf, path, from = 0, to = buf.length) {
  for (let at = from; at < to; at += buf.readUInt32BE(at)) {
    const [name, ...rest] = path;
    if (buf.toString('latin1', at + 4, at + 8) !== name) continue;
    const end = at + buf.readUInt32BE(at);
    return rest.length ? box(buf, rest, at + 8, end) : { at, data: at + 8, end };
  }
  throw new Error(`No ${path[0]} box`);
}

/**
 * clip.mp4 made this many bytes long, as a long recording is: the same picture, its chunks spread evenly through the
 * file, so a seek asks for the bytes at its place. @param {number} size
 */
export async function longClip(size) {
  const buf = await clip();
  const table = box(buf, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stco']);
  const mdat = box(buf, ['mdat']);
  const count = buf.readUInt32BE(table.data + 4);
  const offsets = Array.from({ length: count }, (_, i) => buf.readUInt32BE(table.data + 8 + 4 * i));
  const head = Buffer.from(buf.subarray(0, mdat.data));
  head.writeUInt32BE(size - mdat.at, mdat.at);
  const out = Buffer.concat([head, Buffer.alloc(size - head.length)]);
  const gap = Math.floor((size - head.length) / count);
  for (const [i, from] of offsets.entries()) {
    const to = mdat.data + i * gap;
    buf.copy(out, to, from, offsets[i + 1] ?? mdat.end);
    out.writeUInt32BE(to, table.data + 8 + 4 * i);
  }
  return out;
}

/**
 * Starts a spec’s Postbox. put writes a file into the agent’s folder; room opens a conversation, whose send calls
 * show_block or update_block with these files. @param {string} name
 */
export async function mediaRoom(name) {
  const app = await startPostbox(name);
  const { rt, store } = app;
  const folder = join(app.root, 'agent-folder');
  await mkdir(folder, { recursive: true });
  const projectId = Object.values(rt.store.state.projects)[0].id;
  store.emit('project', { ...rt.s.projects[projectId], folder });
  const put = (/** @type {string} */ file, /** @type {Buffer | string} */ bytes) => writeFile(join(folder, file), bytes);
  const room = (/** @type {string} */ title) => {
    const t = rt.createThread({ projectId, title, personaIds: [arrange.persona(rt, 'librarian').id] });
    const [se] = arrange.sessionsIn(rt, t.id);
    const itemOf = () => reviewIn(rt, t.id, 'run');
    const send = async (/** @type {string} */ tool, /** @type {string} */ content, /** @type {string[]} */ files) => {
      const block = { id: 'run', type: 'review', version: 1, format: 'markdown', fallback: 'The run', content, files: files.map((path) => ({ path })) };
      const { args, settle, ...given } = await arrange.blockFiles(rt, se.id, tool, { block });
      const r = await rt.toolsFor(se.id)[tool](args, given);
      await settle(r.ok);
      expect(r.ok, r.message).toBe(true);
      await store.flush();
    };
    /** Another agent’s comment, as its review_block writes it: the block is drawn again. @param {number} line */
    const comment = (line) => {
      const it = itemOf();
      const threads = it.block.threads ?? [];
      const added = { id: `critic-${threads.length + 1}`, line, status: 'open', comments: [{ author: '@critic', text: 'Is this the final run?' }] };
      arrange.setItem(rt, t.id, it.id, { block: { ...it.block, threads: [...threads, added] } });
    };
    const open = async (/** @type {import('@playwright/test').Page} */ page) => {
      // A page already open may not have heard of this conversation yet.
      await page.goto('about:blank');
      await page.goto(`${app.origin}/#/t/${t.id}`);
      await synced(page, app);
      return page.locator(`[data-block-item="${itemOf().id}"]`);
    };
    return { t, send, comment, itemOf, open };
  };
  return { app, put, room, folder };
}

/** Plays a block’s nth video from its button, as a person does, and waits until it moves. @param {import('@playwright/test').Locator} video */
export async function play(video) {
  await video.evaluate((/** @type {HTMLVideoElement} */ v) => {
    v.volume = 0.3;
    /** @type {any} */ (v).heard = [];
    for (const name of ['pause', 'emptied', 'seeking', 'error']) v.addEventListener(name, () => /** @type {any} */ (v).heard.push(name));
  });
  await expect.poll(() => video.evaluate((/** @type {HTMLVideoElement} */ v) => v.readyState), { message: 'its start loaded' }).toBeGreaterThan(1);
  await video.focus();
  await video.press('Space');
  await expect.poll(() => video.evaluate((/** @type {HTMLVideoElement} */ v) => v.currentTime)).toBeGreaterThan(0.2);
}
