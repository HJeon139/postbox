// What the page-version specs share: a Postbox that starts again as another build, and a page that loads itself again for it.

import { expect } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { frameOf } from './app-pointer.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
export let app;
/** Postbox for a spec file, started before its tests and stopped after. @param {typeof import('@playwright/test').test} test @param {string} name */
export function serve(test, name) {
  test.beforeAll(async () => {
    app = await startPostbox(name);
  });
  test.afterAll(async () => {
    await app?.stop();
  });
  failOnPageErrors(test);
}

let builds = 0;
/** Postbox starts again, as a build: its pages are told of a new epoch, and load its state. @param {{ version: string, commit: string | null }} [build] */
export function starts(build = { version: `99.${++builds}.0`, commit: null }) {
  /** @type {any} */ (app.rt.config).build = build;
  app.store.epoch = app.store.newEpoch();
  for (const told of app.store.reloaders) told();
  return build;
}
export const REVIEW = { id: 'plan', type: 'review', title: 'plan.md', format: 'markdown', content: 'One.\nTwo.\nThree.' };
export const CHOICE = {
  id: 'which',
  type: 'choice',
  prompt: 'Which?',
  options: ['A', 'B'].map((x) => ({ id: x, label: `Option ${x}` })),
  other: { label: 'Other' },
};
export const FORM = { id: 'form', type: 'form', prompt: 'Say', fields: [{ id: 'name', label: 'Your name', kind: 'text', default: 'Sam' }] };
let rooms = 0;
/**
 * A conversation with an agent of its own, the page open on it, and how to tell it loads again. A page that loads itself as
 * it opens says when it has (`loaded`): a question to the page it leaves would fail.
 * @param {import('@playwright/test').Page} page @param {{ blocks?: any[], replies?: number, loaded?: () => Promise<any> }} [how]
 */
export async function open(page, { blocks = [], replies = 0, loaded } = {}) {
  const p = app.rt.createPersona({ handle: `agent${++rooms}` });
  const t = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: `Room ${rooms}`, personaIds: [p.id] });
  const se = arrange.agentIn(app.rt, t.id);
  const say = (/** @type {number} */ n, where = t.id) => {
    for (let i = 0; i < n; i++)
      arrange.post(app.rt, where, {
        kind: 'agent',
        sessionId: se.id,
        handle: se.handle,
        status: 'done',
        text: `Reply ${i}. ${'Some words to read. '.repeat(20)}`,
      });
  };
  say(replies);
  for (const b of blocks) expect(app.rt.toolsFor(se.id).show_block({ block: { version: 1, fallback: 'A block', ...b } }).ok).toBe(true);
  await page.clock.install();
  // A page that’s open already hears of the conversation before it goes there.
  if (page.url().startsWith(app.origin)) await synced(page, app);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await loaded?.();
  await synced(page, app);
  await expect(page.locator('#main')).toHaveAttribute('data-thread', t.id);
  return {
    t,
    se,
    say,
    tools: app.rt.toolsFor(se.id),
    block: page.locator('[data-block-item]').first(),
    item: () => app.store.items(t.id).find((i) => i.kind === 'block'),
  };
}
/**
 * The room’s agent shows an app, up to when the person can use it. Before that the page checks it, which takes over 4 s
 * however fast the computer is, so the wait for that is longer than an expect’s own 5 s.
 * @param {import('@playwright/test').Page} page @param {Awaited<ReturnType<typeof open>>} r @param {string} title @param {string} code
 */
export async function showsApp(page, r, title, code) {
  const id = `app-${r.t.id}`;
  r.tools.show_app({ id, title, code, permissions: [] });
  const check = () => app.rt.store.state.apps[id]?.check.status;
  await expect.poll(check, { message: `${title} to pass its check`, timeout: 15_000 }).toMatch(/^(passed|note)$/);
  await synced(page, app);
  const frame = frameOf(page, title);
  await expect(frame).toHaveAttribute('data-sized', '1');
  return frame;
}
export const mark = (/** @type {import('@playwright/test').Page} */ page) => page.evaluate(() => Object.assign(window, { before: true }));
export const isOld = (/** @type {import('@playwright/test').Page} */ page) => page.evaluate(() => /** @type {any} */ (window).before === true);
/** The person is still for as long as it takes. */
export const still = (/** @type {import('@playwright/test').Page} */ page) => page.clock.fastForward(31_000);
/** The page loads itself. */
export async function loads(/** @type {import('@playwright/test').Page} */ page, why = 'it loads') {
  await expect
    .poll(
      async () => {
        await still(page).catch(() => {});
        return isOld(page).catch(() => true);
      },
      { message: why },
    )
    .toBe(false);
  await synced(page, app);
}
/** The page has looked several times since, and is as it was. */
export async function stays(/** @type {import('@playwright/test').Page} */ page, why = 'it waits') {
  for (let i = 0; i < 4; i++) {
    await still(page);
    await page.evaluate(() => fetch('/favicon.svg').then((r) => r.text()));
  }
  expect(await isOld(page), why).toBe(true);
}

/**
 * Something that holds the page: what makes it so, and what ends it.
 * @typedef {{ blocks?: any[], hold: (page: import('@playwright/test').Page, r: Awaited<ReturnType<typeof open>>) => Promise<any>,
 *   free: (page: import('@playwright/test').Page, r: Awaited<ReturnType<typeof open>>) => Promise<any> }} Hold
 */
/** A test for each: the page waits while it’s so, and goes after. @param {typeof import('@playwright/test').test} test @param {Record<string, Hold>} holds */
export function holdsWhile(test, holds) {
  for (const [name, { blocks, hold, free }] of Object.entries(holds))
    test(`${name} holds it until it’s gone`, async ({ page }) => {
      const r = await open(page, { blocks });
      await mark(page);
      await hold(page, r);
      starts();
      await synced(page, app);
      await stays(page);
      await free(page, r);
      await loads(page, 'once it’s gone');
    });
}
/** The browser refuses to keep anything under keys that start so. @param {import('@playwright/test').Page} page @param {string} prefix */
export const refuses = (page, prefix) =>
  page.evaluate((starts) => {
    Storage.prototype.setItem = new Proxy(Storage.prototype.setItem, {
      apply(f, self, [key, value]) {
        if (String(key).startsWith(starts)) throw new DOMException('full', 'QuotaExceededError');
        return Reflect.apply(f, self, [key, value]);
      },
    });
  }, prefix);
