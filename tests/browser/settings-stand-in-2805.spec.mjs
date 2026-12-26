// A room’s stand-in switch with the room’s form open on two pages (#2805), held to #2794’s rule for a control that
// saves as it’s turned: it shows what’s stored when another page changes it, and a click sends what the person sees.
// Also what can happen in the same window: a click while the other page’s change is on its way, the person’s own late
// answer, another change to the room while the click is on its way, a refusal, both pages at once, and on then off.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { allowPageError, failOnPageErrors, frames, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('settings-stand-in-2805');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** @typedef {import('@playwright/test').Page} Page @typedef {import('@playwright/test').Locator} Locator */

const LABEL = 'Stand in for me after an hour away';

/** A room of its own, with the stand-in off. @param {string} title */
function room(title) {
  app.rt.createThread({ projectId: Object.values(app.store.state.projects)[0].id, title, personaIds: [] });
  return Object.values(app.store.state.threads).find((t) => t.title === title).id;
}

/** The room’s form in Settings, once the page has heard everything, and its stand-in switch. @param {Page} page @param {string} id */
async function switchOn(page, id) {
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate((id) => import('/app/js/sheets.mjs').then((m) => m.openSettings('rooms', id)), id);
  const box = page.getByRole('dialog', { name: 'Settings' }).getByRole('checkbox', { name: LABEL });
  await expect(box).toHaveAttribute('aria-checked', 'false');
  return box;
}

/** The stand-in each PATCH of the room from the page sent, in order. @param {Page} page */
function sentBy(page) {
  /** @type {unknown[]} */
  const sent = [];
  page.on('request', (r) => {
    if (r.method() === 'PATCH' && /\/api\/threads\/[^/]+$/.test(new URL(r.url()).pathname)) sent.push(r.postDataJSON()?.standIn);
  });
  return sent;
}

const stored = (/** @type {string} */ id) => app.store.state.threads[id]?.standIn === true;

/** The same room’s form on a second page of the same browser. @param {Page} page @param {string} id */
async function otherPage(page, id) {
  const other = await page.context().newPage();
  return { other, box: await switchOn(other, id) };
}

test('#2805 another page turns the stand-in on: this page’s switch shows it on, and a click turns it off', async ({ page }) => {
  const id = room(`Stand-in A ${Date.now()}`);
  const box = await switchOn(page, id);
  const { other, box: theirs } = await otherPage(page, id);
  try {
    await theirs.click();
    await expect.poll(() => stored(id), { message: 'the other page turned it on' }).toBe(true);
    await expect(box, 'this page shows what’s stored: on').toHaveAttribute('aria-checked', 'true');
    const sent = sentBy(page);
    await box.click();
    await expect.poll(() => sent, { message: 'the click sends what the person sees: off' }).toEqual([false]);
    await expect.poll(() => stored(id), { message: 'and it’s stored off' }).toBe(false);
    await expect(theirs, 'which the other page shows').toHaveAttribute('aria-checked', 'false');
    await expect(box).toHaveAttribute('aria-checked', 'false');
  } finally {
    await other.close();
  }
});

test('#2805 the person’s own answer arriving after another page turned it back leaves what’s stored', async ({ page }) => {
  const id = room(`Stand-in B ${Date.now()}`);
  const box = await switchOn(page, id);
  const { other, box: theirs } = await otherPage(page, id);
  try {
    const answer = await holdAnswers(page, '**/api/threads/*', (r) => r.method() === 'PATCH');
    await box.click();
    await answer.fetched;
    await expect.poll(() => stored(id), { message: 'this page’s change landed' }).toBe(true);
    await expect(theirs, 'the other page shows it on').toHaveAttribute('aria-checked', 'true');
    await theirs.click();
    await expect.poll(() => stored(id), { message: 'and turned it back off' }).toBe(false);
    await expect(box, 'this page follows: off').toHaveAttribute('aria-checked', 'false');
    answer.release();
    await synced(page, app);
    await frames(page);
    await expect(box, 'its own late answer doesn’t turn it back on').toHaveAttribute('aria-checked', 'false');
  } finally {
    await other.close();
  }
});

test('#2805 a click while another page’s change is on its way sends what the person sees, then shows what’s stored', async ({ page }) => {
  const id = room(`Stand-in C ${Date.now()}`);
  await holdStreamEvents(page);
  const box = await switchOn(page, id);
  await holdEvent(page, 'thread');
  const { other, box: theirs } = await otherPage(page, id);
  try {
    await theirs.click();
    await expect.poll(() => stored(id), { message: 'the other page turned it on' }).toBe(true);
    await expect(box, 'this page hasn’t heard yet: off').toHaveAttribute('aria-checked', 'false');
    const sent = sentBy(page);
    await box.click();
    await expect.poll(() => sent, { message: 'the click sends what the person saw it turn to: on' }).toEqual([true]);
    await releaseEvent(page, 'thread');
    await synced(page, app);
    expect(stored(id), 'stored on').toBe(true);
    await expect(box, 'and both pages show it on').toHaveAttribute('aria-checked', 'true');
    await expect(theirs).toHaveAttribute('aria-checked', 'true');
  } finally {
    await other.close();
  }
});

test('#2805 another change to the room while the click is on its way doesn’t turn the switch back', async ({ page }) => {
  const id = room(`Stand-in D ${Date.now()}`);
  const box = await switchOn(page, id);
  /** @type {() => void} */
  let go = () => {};
  const gate = new Promise((r) => (go = () => r(undefined)));
  /** @type {() => void} */
  let reached = () => {};
  const arrived = new Promise((r) => (reached = () => r(undefined)));
  await page.route('**/api/threads/*', async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    reached();
    await gate;
    await route.continue();
  });
  await box.click();
  await arrived;
  app.rt.threads.rename(id, `Stand-in D renamed ${Date.now()}`);
  await synced(page, app);
  await frames(page);
  await expect(box, 'the rename leaves what the person turned: on').toHaveAttribute('aria-checked', 'true');
  go();
  await expect.poll(() => stored(id), { message: 'the click lands' }).toBe(true);
  await synced(page, app);
  await expect(box).toHaveAttribute('aria-checked', 'true');
});

test('#2805 a refusal after another page turned it on shows what’s stored: on', async ({ page }) => {
  allowPageError(page, /status of 422/);
  const id = room(`Stand-in E ${Date.now()}`);
  const box = await switchOn(page, id);
  const { other, box: theirs } = await otherPage(page, id);
  try {
    const answer = await holdAnswers(page, '**/api/threads/*', (r) => r.method() === 'PATCH', {
      refuse: { status: 422, json: { error: 'Refused for this test.' } },
    });
    await box.click();
    await answer.fetched;
    await theirs.click();
    await expect.poll(() => stored(id), { message: 'the other page turned it on' }).toBe(true);
    answer.release();
    await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t change the stand-in' }), 'the refusal shows').toBeVisible();
    await expect(box, 'the switch shows what’s stored: on').toHaveAttribute('aria-checked', 'true');
  } finally {
    await other.close();
  }
});

// At once: each page clicks before it has heard the other’s change, so each sends what it sees, on.
test('#2805 two pages turning it on at once, neither having heard the other, end with it on, on both', async ({ page }) => {
  const id = room(`Stand-in F ${Date.now()}`);
  await holdStreamEvents(page);
  const box = await switchOn(page, id);
  const other = await page.context().newPage();
  try {
    await holdStreamEvents(other);
    const theirs = await switchOn(other, id);
    await holdEvent(page, 'thread');
    await holdEvent(other, 'thread');
    const mine = sentBy(page);
    const sent = sentBy(other);
    await box.click();
    await theirs.click();
    await expect.poll(() => [...mine, ...sent], { message: 'each sends on' }).toEqual([true, true]);
    await releaseEvent(page, 'thread');
    await releaseEvent(other, 'thread');
    await synced(page, app);
    await synced(other, app);
    expect(stored(id), 'stored on').toBe(true);
    await expect(box).toHaveAttribute('aria-checked', 'true');
    await expect(theirs).toHaveAttribute('aria-checked', 'true');
  } finally {
    await other.close();
  }
});

/**
 * Holds the page’s first PATCH of the room as how says, and lets the rest through: its answer, after the server handled
 * it (answer); the request, before the server has it, so the second lands first (request); or the connection, dropped
 * before the server has it (dropped) or after (lost). release() lets it go.
 * @param {Page} page @param {'answer' | 'request' | 'dropped' | 'lost'} how
 */
async function holdFirst(page, how) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => (release = () => r(undefined)));
  /** @type {() => void} */
  let reached = () => {};
  const arrived = new Promise((r) => (reached = () => r(undefined)));
  let n = 0;
  await page.route('**/api/threads/*', async (route) => {
    if (route.request().method() !== 'PATCH' || n++ > 0) return route.fallback();
    if (how === 'request' || how === 'dropped') {
      reached();
      await gate;
      return how === 'request' ? route.continue() : route.abort('connectionreset');
    }
    const response = await route.fetch();
    reached();
    await gate;
    return how === 'answer' ? route.fulfill({ response }) : route.abort('connectionreset');
  });
  return { arrived, release };
}

// Turned on, then off while the first save is held: what’s stored is what the switch ends on, however the first ends.
for (const [how, what, after] of /** @type {const} */ ([
  ['answer', 'its answer late', false],
  ['request', 'its request late, so it lands after the second', true],
  ['dropped', 'it dropped before the server had it', false],
  ['lost', 'its answer lost after the server stored it', false],
])) {
  test(`#2805 turned on, then off with the first save held, ${what}: the switch ends on what’s stored`, async ({ page }) => {
    if (how === 'dropped' || how === 'lost') allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch/);
    const id = room(`Stand-in ${how} ${Date.now()}`);
    const box = await switchOn(page, id);
    const first = await holdFirst(page, how);
    await box.click();
    await first.arrived;
    await expect(box, 'on, as the person turned it').toHaveAttribute('aria-checked', 'true');
    const second = page.waitForResponse((r) => r.request().method() === 'PATCH' && /\/api\/threads\//.test(r.url()));
    await box.click();
    await expect(box, 'off, as the person turned it').toHaveAttribute('aria-checked', 'false');
    await second;
    expect(stored(id), 'the second save landed: off').toBe(false);
    first.release();
    await expect.poll(() => stored(id), { message: `then what the first leaves: ${after ? 'on' : 'off'}` }).toBe(after);
    await synced(page, app);
    await frames(page);
    await expect(box, 'the switch shows what’s stored').toHaveAttribute('aria-checked', String(after));
  });
}
