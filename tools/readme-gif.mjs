// The README’s three GIFs, one idea each, in the order the README tells them: you ask once; the team builds it and reviews
// it; you come back to software that works. They replay a real session recorded with real agents (tools/demo/showcase/,
// its README says how), so they cost nothing and need no agent accounts. It starts its own Postbox in demo mode on a port
// and a temporary data folder of its own, and films a light-theme page at its full 1920 × 1080 (tools/readme-film.mjs).
//
//   node tools/readme-gif.mjs --out <folder>              → ask.gif, team.gif and outcome.gif there
//   node tools/readme-gif.mjs --out <folder> --only team  one of them, or `stills` for screenshots/readme/
//
// The GIFs are too big for the repository: they’re published beside it, and the README links them (designs/developing.md,
// “Screenshots”). ffmpeg must be on PATH, or named by FFMPEG.

import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { start } from '../server/index.mjs';
import { client, sleep } from './demo-client.mjs';
import { replay, builder as replayer, replayTitle, story } from './demo-showcase.mjs';
import { FIXTURE_PERSON } from './fixture-person.mjs';
import { nothingPrivate, ownNames } from './page-privacy.mjs';
import { FILM, film } from './readme-film.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, 'screenshots', 'readme');
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const PORT = Number(arg('port', 4734));
const GIFS = arg('out', null);
const ONLY = arg('only', null);

/** Types into the composer a character at a time, as a person does, then sends it. */
async function say(page, text) {
  const box = page.locator('#composer-input');
  await box.click();
  await box.pressSequentially(text, { delay: 4 });
  await sleep(700);
  await box.press('Enter');
}

/**
 * Frames an element: scrolled up by hand first, so the room stops following what the agents write, then to it, twice, as
 * what’s above it can still be growing. @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} at
 * @param {'start' | 'center'} block
 */
async function frameOn(page, at, block) {
  await page.mouse.move(FILM.width / 2, FILM.height / 2);
  await page.mouse.wheel(0, -300);
  for (const wait of [900, 600]) {
    await at.evaluate((n, where) => n.scrollIntoView({ block: where }), block);
    await sleep(wait);
  }
}

/** An app’s own item, not the copy a review block of it shows: the latest version is the last one in the room. */
const APP = '.app-body:not(.app-review-wrap .app-body)';

/** A replay’s v2, in its own item’s frame. @param {any} st  its story */
const latest = (st) => `${APP} iframe[src*="/${encodeURIComponent(st.turns.build.app.id)}/2?"]`;

/** A wait for an app’s pre-display check to have passed, or shown it with a note. @param {string} id */
const checked = (id) => (/** @type {any} */ x) => ['passed', 'note'].includes(x.apps[id]?.check.status) && x;

/** A room with @builder and @critic, opened, before anything is said in it. */
async function room(page, c, origin, st) {
  const s = await c.state();
  const handle = (h) => Object.values(s.personas).find((p) => p.handle === h).id;
  const projectId = Object.values(s.projects)[0].id;
  const thread = await c.call('/api/threads', { projectId, title: replayTitle(st), personaIds: [handle('builder'), handle('critic')] });
  await page.goto(`${origin}/#/t/${thread.id}`);
  await page.locator('#composer-input').waitFor();
  await sleep(1500);
  return thread;
}

/** Until @critic’s comments are in the review of the app. */
const commented = (c, thread, st) =>
  c.until((x) => c.items(x, x.threads[thread.id]).find((i) => i.block?.id === st.turns.critique.blockId)?.review?.counts.comments && x, {
    label: '@critic’s comments',
    timeout: 60000,
  });

/** You ask once: the question typed into a new room, and @builder’s app answering it. */
async function ask({ page, c, origin, camera }) {
  const st = story('raft');
  await c.call('/api/demo/speed', { speed: 1 });
  await room(page, c, origin, st);
  await camera.keep('Have an idea? Ask your team once.', () => say(page, st.ask).then(() => sleep(2500)));
  await page.locator(`${APP} iframe`).first().waitFor({ timeout: 60000 });
  await c.until(checked(st.turns.build.app.id), { label: 'v1’s check', timeout: 60000 });
  await c.call('/api/demo/speed', { speed: 10 });
  await frameOn(page, page.locator(APP).first(), 'start');
  await camera.keep('@builder answers with a working app.', () => sleep(4500));
}

/** The team reviews it: @critic’s comments on the app’s parts, then v2 with each one answered. */
async function team({ page, c, origin, camera }) {
  const st = story('raft');
  await c.call('/api/demo/speed', { speed: 3 });
  const thread = await room(page, c, origin, st);
  await c.call(`/api/threads/${thread.id}/messages`, { text: st.ask });
  await commented(c, thread, st);
  const pins = page.locator('.rv-pins').first();
  await pins.waitFor();
  await c.call('/api/demo/speed', { speed: 10 }); // slower still, so the room stays on the comments
  await frameOn(page, pins, 'center');
  await camera.keep('@critic reviews it, and says what’s wrong with each part.', () => sleep(5500));
  await c.call('/api/demo/speed', { speed: 0.35 });
  await c.until((x) => x.apps[st.turns.build.app.id]?.current === 2 && c.idle(x, x.threads[thread.id]) && x, { label: 'v2', timeout: 60000 });
  await sleep(1500);
  await frameOn(page, page.locator('.rv-pins').last(), 'center');
  await camera.keep('@builder fixes every one. Nobody waited on you.', () => sleep(5500));
}

/** You come back: v2 works, one approval is left to you, and the Work view says what was done. */
async function outcome({ page, c, origin, camera }) {
  await c.call('/api/demo/speed', { speed: 0.1 });
  const { thread, story: st } = await replay(c, 'raft');
  await page.goto(`${origin}/#/t/${thread.id}`);
  await c.until(checked(st.turns.build.app.id), { label: 'v2’s check', timeout: 60000 });
  const v2 = page.locator(latest(st)).last();
  await v2.waitFor({ timeout: 60000 });
  await frameOn(page, page.locator(APP).last(), 'start');
  // The replay’s notices, which cover the app’s corner: closed, as a person would, before they look at it.
  for (const notice of (await page.locator('.toast').all()).reverse()) await notice.getByRole('button', { name: /Close|Dismiss/ }).click();
  await sleep(600);
  await camera.keep('Come back to software that works.', async () => {
    // A frame takes the pointer once it’s over it (app/js/apps.mjs), so the pointer moves onto the frame first.
    const play = await page
      .frameLocator(latest(st))
      .last()
      .getByRole('button', { name: /leader dies mid-write/ })
      .boundingBox();
    if (!play) throw new Error('v2 has no “leader dies mid-write” button on screen.');
    await page.mouse.move(play.x + play.width / 2, play.y + play.height / 2, { steps: 8 });
    await sleep(500);
    await page.mouse.click(play.x + play.width / 2, play.y + play.height / 2);
    await sleep(6500);
  });
  const approve = page.getByRole('radio', { name: 'Approve' }).last();
  await frameOn(page, approve, 'center');
  await camera.keep('The team did the review. The last word is yours.', async () => {
    await sleep(1500);
    await approve.click();
    await sleep(900);
    await page.getByRole('button', { name: 'Submit review' }).last().click();
    await sleep(2500);
  });
  await page.goto(`${origin}/#/t/${thread.id}?work`);
  await page.locator('#wp-title').waitFor();
  await sleep(1500);
  await camera.keep('And see everything they changed, and what it cost.', async () => {
    await sleep(1200);
    await page.locator('#wc-more-s').click();
    await page.locator('.wc-more-body').waitFor({ timeout: 2000 });
    await sleep(4000);
  });
}

const SCENES = { ask, team, outcome };

/** The README’s two stills, each a replay’s v2 cropped to its app, in the light theme at twice the pixels. */
const STILLS = { deps: 'module-graph.png', capacity: 'capacity-plan.png' };

/** Plays each still’s replay in a room of its own and saves its app. */
async function stills(browser, c, origin) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 2600 }, colorScheme: 'light', deviceScaleFactor: 2 });
  await c.call('/api/demo/speed', { speed: 0.1 });
  for (const [key, name] of Object.entries(STILLS)) {
    const { thread, story: st } = await replay(c, key, { view: (hash) => page.goto(`${origin}/${hash}`).then(() => {}) });
    await page.goto(`${origin}/#/t/${thread.id}`);
    await c.until(checked(st.turns.build.app.id), { label: `${key}’s check`, timeout: 60000 });
    const frame = page.locator(latest(st)).last();
    await frame.waitFor();
    await frame.evaluate((n) => n.scrollIntoView({ block: 'start' }));
    await sleep(3000);
    // Postbox’s own bar and composer sit over the app’s top and bottom edges: hidden for the crop.
    await page.addStyleTag({ content: 'header.topbar, .composer { visibility: hidden !important }' });
    await nothingPrivate(page, { names: ownNames() });
    await frame.screenshot({ path: join(OUT, name) });
  }
  await page.close();
}

/** Films one scene in a room of its own, in a page of its own, as a GIF in `out`. */
async function shoot(browser, c, origin, name, frames, out) {
  const context = await browser.newContext({ viewport: { width: FILM.width, height: FILM.height }, colorScheme: 'light' });
  const page = await context.newPage();
  await page.goto(origin);
  const camera = await film(page, frames);
  await SCENES[name]({ page, c, origin, camera });
  const gif = join(out, `${name}.gif`);
  const seconds = await camera.finish(gif);
  await context.close();
  console.log(`${gif}: ${seconds.toFixed(1)} s, ${((await stat(gif)).size / 1e6).toFixed(1)} MB`);
}

/** A fresh Postbox for one picture, so its rail shows no other one’s room. @param {(c: any, origin: string) => Promise<void>} fn */
async function fresh(fn) {
  // The Work view shows a file the mock writes in the data folder, so its path is one that names nothing of this machine.
  const dataDir = await mkdtemp('/tmp/postbox-');
  /** @type {Awaited<ReturnType<typeof start>> | undefined} */
  let app;
  try {
    app = await start({ port: PORT, dataDir, fresh: true, demo: true, quiet: true, account: FIXTURE_PERSON });
    const origin = `http://127.0.0.1:${PORT}`;
    const c = client(origin);
    await replayer(c);
    await fn(c, origin);
  } finally {
    await app?.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

const ALL = [...Object.keys(SCENES), 'stills'];
if (ONLY && !ALL.includes(ONLY)) throw new Error(`--only takes one of ${ALL.join(', ')}, not ${ONLY}.`);
const names = ONLY ? [ONLY] : ALL;
if (names.some((n) => SCENES[n]) && !GIFS) throw new Error('Say where the GIFs go: --out <folder>, outside the repository.');
const browser = await chromium.launch();
const work = await mkdtemp(join(tmpdir(), 'pb-readme-'));
try {
  if (GIFS) await mkdir(GIFS, { recursive: true });
  for (const name of names)
    await fresh((c, origin) => (name === 'stills' ? stills(browser, c, origin) : shoot(browser, c, origin, name, join(work, name), GIFS)));
} finally {
  await browser.close();
  await rm(work, { recursive: true, force: true });
}
