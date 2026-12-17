// An agent’s row in the sidebar (#1614; designs/architecture/child-sessions.md, “What the person sees”): one line and
// 32 px, its harness’s mark in its ring, in the text’s color, and a second line only for what there is to read.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

const HARNESSES = { 'claude-code': 'Claude Code', codex: 'Codex', 'kiro-cli': 'Kiro CLI', 'antigravity-cli': 'Antigravity CLI' };

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let room;
test.beforeAll(async () => {
  app = await startPostbox('agent-rows');
  const { rt, store } = app;
  const made = Object.keys(HARNESSES).map((backend, i) => {
    const persona = rt.createPersona({ handle: `agent-${i}`, backend: 'mock' });
    store.emit('persona', { ...store.state.personas[persona.id], backend });
    return persona.id;
  });
  const mock = rt.createPersona({ handle: 'scripted', backend: 'mock' });
  room = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title: 'Rows', personaIds: [...made, mock.id] });
});
test.afterAll(() => app?.stop());
failOnPageErrors(test);

const row = (/** @type {import('@playwright/test').Page} */ page, /** @type {number} */ i) =>
  page.locator(`.rail .agent-row[data-key="${arrange.sessionsIn(app.rt, room.id)[i].id}"]`);

for (const colorScheme of /** @type {const} */ (['dark', 'light']))
  test(`each harness has its own mark, in the text’s color, and its name for who can’t see it (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(`${app.origin}/#/t/${room.id}`);
    await synced(page, app);
    const masks = new Set();
    for (const [i, name] of Object.values(HARNESSES).entries()) {
      await expect(row(page, i).locator('.agent-btn')).toHaveAccessibleName(new RegExp(name));
      const mark = await row(page, i)
        .locator('.harness-mark')
        .evaluate(async (el) => {
          const css = getComputedStyle(el);
          const url = /url\("(.+?)"\)/.exec(css.maskImage)?.[1] ?? '';
          return { url, drawn: (await fetch(url)).ok, color: css.backgroundColor, text: getComputedStyle(document.body).color, border: css.borderTopWidth };
        });
      expect(mark.drawn, `${name}’s file`).toBe(true);
      expect(mark.color).toBe(mark.text);
      expect(mark.border).toBe('0px');
      masks.add(mark.url);
      expect(Math.round(/** @type {any} */ (await row(page, i).boundingBox()).height)).toBe(32);
    }
    expect(masks.size).toBe(4);
  });

test('a mock agent’s row is like the others: Postbox’s mark in its ring, and “mock” where they have a model', async ({ page }) => {
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  const mock = row(page, 4);
  await expect(mock.locator('.agent-model')).toHaveText(' · mock');
  await expect(mock.locator('.harness-mark')).toBeVisible();
  await expect(mock.locator('.mock-tag')).toHaveCount(0);
  const [it, other] = await Promise.all([mock, row(page, 0)].map((r) => r.boundingBox()));
  expect(it?.height).toBe(other?.height);
});

test('each mark is in the middle of its ring', async ({ page }) => {
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  for (const i of [...Object.keys(HARNESSES).keys(), 4]) {
    const drawn = await row(page, i).evaluate((el) => {
      const middle = (/** @type {string} */ at) => {
        const b = /** @type {Element} */ (el.querySelector(at)).getBoundingClientRect();
        return [b.x + b.width / 2, b.y + b.height / 2];
      };
      const [ring, mark] = [middle('.ring-slot pb-ring svg'), middle('.harness-mark')];
      // An odd width in an even ring starts between two pixels, and is drawn to one side.
      const { x, y } = /** @type {Element} */ (el.querySelector('.harness-mark')).getBoundingClientRect();
      return { off: [mark[0] - ring[0], mark[1] - ring[1]], between: [x % 1, y % 1] };
    });
    expect(drawn, Object.values(HARNESSES)[i] ?? 'mock').toEqual({ off: [0, 0], between: [0, 0] });
  }
});

/** The colors in the middle of a row’s ring, where only a mark is drawn, and behind the ring, at its box’s corner. @param {import('@playwright/test').Page} page @param {number} i */
async function colorsInside(page, i) {
  const ring = /** @type {any} */ (await row(page, i).locator('.ring-slot pb-ring svg').first().boundingBox());
  const shot = (await page.screenshot({ clip: ring })).toString('base64');
  const blank = await page.context().newPage();
  const colors = await blank.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const on = /** @type {CanvasRenderingContext2D} */ (new OffscreenCanvas(img.width, img.height).getContext('2d'));
    on.drawImage(img, 0, 0);
    const colors = (/** @type {number[]} */ [x, y, w, h]) => [...new Set(new Uint32Array(on.getImageData(x, y, w, h).data.buffer))];
    return { inside: colors([img.width / 2 - 5, img.height / 2 - 5, 10, 10]), behind: colors([0, 0, 1, 1]) };
  }, shot);
  await blank.close();
  return colors;
}

test('with a mark’s file gone, its ring has nothing in the middle, and the row still names the harness', async ({ page }) => {
  const failed = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/codex.svg'));
  allowPageError(page, /Failed to load resource/);
  await page.route('**/app/marks/codex.svg', (route) => route.abort());
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  await failed;
  await expect(row(page, 1).locator('.agent-btn')).toHaveAccessibleName(/Codex/);
  await expect.poll(async () => (await colorsInside(page, 0)).inside.length, 'a mark that loads is drawn').toBeGreaterThan(1);
  await expect(async () => {
    const { inside, behind } = await colorsInside(page, 1);
    expect(inside, 'and for the one that doesn’t, only what’s behind').toEqual(behind);
  }).toPass({ timeout: 10_000 });
});

test('the row shows the model it’s set to; its state is its ring, and in words for who can’t see that', async ({ page }) => {
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  const [se] = arrange.sessionsIn(app.rt, room.id);
  const shown = row(page, 0).locator('.agent-btn .agent-model');
  await expect(shown).toHaveText(/^ · \S/);
  const model = await shown.textContent();
  for (const state of ['Reading the shelf', 'idle']) {
    arrange.setSession(app.rt, se.id, state === 'idle' ? { state, currentStep: '' } : { state: 'tool', currentStep: state });
    await expect(row(page, 0).locator('.agent-btn')).toHaveAccessibleName(new RegExp(state));
    await expect(row(page, 0).locator('.agent-btn .name > span').first()).toHaveAttribute('title', new RegExp(`^${state}`, 'i'));
    await expect(shown).toHaveText(String(model));
    const box = await row(page, 0).locator('.agent-state').boundingBox();
    expect(box?.width, 'the word itself takes no room').toBeLessThanOrEqual(1);
  }
});

test('what a card asks of the person is the row’s second line, and goes with the answer', async ({ page }) => {
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  const [se] = arrange.sessionsIn(app.rt, room.id);
  arrange.setSession(app.rt, se.id, { state: 'needs', needs: { kind: 'permission', itemId: 'it_x', text: `@${se.handle} asks to run npm test` } });
  await expect(row(page, 0).locator('.need-line')).toHaveText('Asks to run npm test');
  arrange.setSession(app.rt, se.id, { state: 'idle', needs: null });
  await expect(row(page, 0).locator('.need-line')).toHaveCount(0);
});

test('#2423 a temporary agent’s name and model are a line each, with subagents of its own at work too, and its name is whole on hover', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  const [parent, se] = arrange.sessionsIn(app.rt, room.id);
  const persona = app.store.state.personas[se.personaId];
  const child = { by: parent.id, parent: parent.personaId, level: 1, topicId: room.id };
  app.store.emit('persona', { ...persona, backend: 'claude-code', model: 'claude-opus-5-5', child });
  const it = row(page, 1);
  await expect(it.locator('.agent-model')).toHaveText('Opus 5.5');
  const height = () => it.locator('.name').evaluate((el) => el.getBoundingClientRect().height);
  const alone = await height();
  const subagents = [1, 2, 3].map((i) => ({ id: `s${i}`, name: `part ${i}`, state: 'tool', ctx: 30, tokens: 1000 }));
  arrange.setSession(app.rt, se.id, { state: 'tool', subagents });
  await expect(it.getByRole('button', { name: `Show ${se.handle}’s 3 subagents` })).toBeVisible();
  expect(await height()).toBe(alone);
  await expect(it.locator('.name > span').first()).toHaveAttribute('title', new RegExp(`^${se.handle} · `));
  arrange.setSession(app.rt, se.id, { state: 'idle', subagents: [] });
  app.store.emit('persona', persona);
});
