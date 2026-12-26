// #2727: a picture whose height isn’t known before it arrives, and a diagram’s frame, take their height as they load,
// and move what’s below them. A press on a control below that’s down as one loads still clicks: the room it takes
// waits for the press to end (after-press.mjs), on a page too short to scroll and on one that scrolls. With no press,
// it takes its room as soon as it loads. The test holds the picture’s answer, or the diagram’s library, until it says.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, PHONE, startPostbox, synced } from './postbox.mjs';
import { LONG } from './view-read-fixture.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('load-press');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

// 240 px tall once it loads, with no size given before.
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240"><rect width="480" height="240" fill="#4a7"/></svg>';
// Eight boxes in a column: far taller than the frame’s 160 px floor.
const TALL = `graph TD\n  ${Array.from({ length: 8 }, (_, i) => `N${i}[Step ${i}]`).join(' --> ')}`;
const CHOICE = {
  id: 'when',
  type: 'choice',
  version: 1,
  fallback: 'When?',
  multiple: true,
  options: [
    { id: 'mon', label: 'Monday' },
    { id: 'tue', label: 'Tuesday' },
  ],
};

/**
 * What loads, how the test holds it, and when the page has it: landed(page) waits until what it loaded has reached
 * the page, and shown(page) is true once it has its height.
 * @typedef {{ name: string, post: (say: (text: string) => void, tools: any, url: string) => void, held: string,
 *   landed: (page: import('@playwright/test').Page) => Promise<void>, shown: (page: import('@playwright/test').Page) => Promise<boolean> }} Kind
 */
/** @type {Kind[]} */
const KINDS = [
  {
    name: 'a Markdown picture',
    post: (say, _tools, url) => say(`The chart:\n\n![The chart](${url})`),
    held: 'picture',
    landed: (page) => expect.poll(() => page.locator('img.md-img').evaluate((n) => /** @type {HTMLImageElement} */ (n).naturalHeight)).toBe(240),
    shown: (page) => page.locator('img.md-img').evaluate((n) => n.getBoundingClientRect().height > 100),
  },
  {
    name: 'an image block',
    post: (_say, tools, url) => tools.show_block({ block: { id: 'chart', type: 'image', version: 1, fallback: 'The chart', src: url, alt: 'The chart' } }),
    held: 'picture',
    landed: (page) => expect.poll(() => page.locator('.img-block img').evaluate((n) => /** @type {HTMLImageElement} */ (n).naturalHeight)).toBe(240),
    shown: (page) => page.locator('.img-block img').evaluate((n) => n.getBoundingClientRect().height > 100),
  },
  {
    name: 'a diagram',
    post: (say) => say(`The steps:\n\n\`\`\`mermaid\n${TALL}\n\`\`\``),
    held: 'mermaid',
    landed: (page) => expect.poll(() => page.evaluate(() => /** @type {any} */ (window).diagramSized)).toBe(true),
    shown: (page) => page.locator('figure.diagram iframe').evaluate((n) => n.getBoundingClientRect().height > 200),
  },
];

/**
 * Opens a room with what kind loads, then a choice under it; long, the room has thirty replies above, so it scrolls.
 * The picture’s answer, or the diagram’s library, waits for release(), which waits until the page has it.
 * @param {import('@playwright/test').Page} page @param {Kind} kind @param {boolean} long
 * @param {number} [under]  replies under what loads: a few put it out of view as the room opens at its end, yet near
 *   enough that a lazy picture loads
 */
async function openHeld(page, kind, long, under = 0) {
  const { rt, store } = app;
  const t = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title: kind.name, personaIds: [arrange.persona(rt, 'researcher').id] });
  const se = arrange.agentIn(rt, t.id);
  const tools = rt.toolsFor(se.id);
  const say = (/** @type {string} */ text) =>
    arrange.post(rt, t.id, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text, status: 'done' });
  if (long) for (let i = 1; i <= 30; i++) say(LONG(i));
  const url = `${app.origin}/media/load-press-${t.id}.svg`;
  kind.post(say, tools, url);
  for (let i = 1; i <= under; i++) say(LONG(30 + i));
  tools.show_block({ block: CHOICE });
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => (release = () => r(undefined)));
  const address = kind.held === 'picture' ? url : '**/kit/vendor/mermaid/mermaid.min.js';
  await page.route(address, async (route) => {
    await held;
    if (kind.held === 'picture') await route.fulfill({ contentType: 'image/svg+xml', body: PICTURE });
    else await route.continue();
  });
  const asked = page.waitForRequest(address);
  // The diagram’s frame says its height in a message the page hears: one heard says it has landed.
  await page.addInitScript(() =>
    addEventListener('message', (e) => {
      if (e.data?.__pbd === 1 && e.data.type === 'size') /** @type {any} */ (window).diagramSized = true;
    }),
  );
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await asked;
  const monday = page.getByRole('button', { name: 'Monday' });
  await expect(monday).toBeVisible();
  return {
    monday,
    release: async () => {
      release();
      await kind.landed(page);
      await frames(page);
    },
  };
}

for (const { width, height, phone } of [
  { width: 1280, height: 900, phone: false },
  { width: 375, height: 812, phone: true },
])
  test.describe(`${width} px`, () => {
    test.use(phone ? { viewport: { width, height }, ...PHONE } : { viewport: { width, height } });

    for (const kind of KINDS) {
      for (const long of [false, true])
        test(`${width} px, ${long ? 'a room that scrolls' : 'a room too short to scroll'}: a press below ${kind.name} that’s down as it loads still clicks`, async ({
          page,
        }) => {
          const { monday, release } = await openHeld(page, kind, long);
          await monday.scrollIntoViewIfNeeded();
          const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.down();
          await release();
          // A room that scrolls holds what’s pressed within a pixel (view-hold.mjs); one too short to scroll can’t.
          const after = /** @type {{ x: number, y: number }} */ (await monday.boundingBox());
          expect(Math.abs(after.y - box.y), 'the button stayed under the pointer').toBeLessThan(1);
          await page.mouse.up();
          await expect(monday, 'the click landed').toHaveAttribute('aria-pressed', 'true');
          await expect.poll(() => kind.shown(page), { message: `${kind.name} takes its height once the press ends` }).toBe(true);
        });

      test(`${width} px: with no press, ${kind.name} takes its height as soon as it loads`, async ({ page }) => {
        const { release } = await openHeld(page, kind, false);
        await release();
        expect(await kind.shown(page), 'its height, in the frame it loaded').toBe(true);
      });
    }
  });

// An SVG is shown and timed only at the size it takes (md-slow-time.mjs): one that loads under a press and comes into
// view before the press ends waits for the end too, or it would be timed at the size the press holds it at.
test('a picture that loads under a press and comes into view before it ends is shown once the press ends', async ({ page }) => {
  const { monday, release } = await openHeld(page, KINDS[0], false, 10);
  const picture = page.locator('img.md-img');
  await expect(picture, 'out of view as the room opens').not.toBeInViewport();
  await monday.scrollIntoViewIfNeeded();
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await release();
  await picture.evaluate((n) => n.scrollIntoView({ block: 'center' }));
  await expect(picture, 'in view while the press is down').toBeInViewport();
  await frames(page);
  expect(await picture.evaluate((n) => n.hasAttribute('data-held')), 'still held while the press is down').toBe(true);
  await page.mouse.up();
  await expect(picture, 'shown once the press ends').not.toHaveAttribute('data-held');
  await expect.poll(() => KINDS[0].shown(page), { message: 'at the size it takes' }).toBe(true);
});

// Only a picture whose size the press holds waits for its end (md-slow-time.mjs): one that loaded before the press has
// its size, and is shown as it comes into view, as with no press.
test('a picture loaded before a press that comes into view under it is shown at once', async ({ page }) => {
  const { monday, release } = await openHeld(page, KINDS[0], false, 10);
  const picture = page.locator('img.md-img');
  await release();
  await expect(picture, 'out of view, so not shown yet').toHaveAttribute('data-held');
  await monday.scrollIntoViewIfNeeded();
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await picture.evaluate((n) => n.scrollIntoView({ block: 'center' }));
  // Well inside HOLD_MS (dom.mjs), the longest a press holds anything.
  await expect(picture, 'shown while the press is down').not.toHaveAttribute('data-held', { timeout: 1000 });
  await page.mouse.up();
});

// A press that outlasts TOO_LONG_MS (md-slow-notes.mjs) over an SVG that loads under it isn’t the picture’s drawing:
// the next page to draw it doesn’t say it takes too long.
test('an SVG that loads under a press of over 2 seconds isn’t noted as too slow', async ({ page }) => {
  const { monday, release } = await openHeld(page, KINDS[0], false);
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const downAt = Date.now();
  await release();
  await expect.poll(() => Date.now() - downAt, { message: 'the press outlasts TOO_LONG_MS' }).toBeGreaterThan(2200);
  await page.mouse.up();
  await expect.poll(() => KINDS[0].shown(page), { message: 'shown once the press ends' }).toBe(true);
  await frames(page);
  await page.reload();
  await synced(page, app);
  await expect(page.locator('img.md-img'), 'drawn again, with no notice in its place').toBeVisible();
  await expect(page.getByText('takes too long to draw'), 'not said to take too long').toHaveCount(0);
});

// A touch’s click comes after its pointerup, with the mouse events the browser makes for a tap (pressEnds, dom.mjs).
test.describe('a tap', () => {
  test.use({ viewport: { width: 375, height: 812 }, ...PHONE });
  for (const kind of KINDS)
    test(`375 px: a tap below ${kind.name} whose finger is down as it loads still clicks`, async ({ page }) => {
      const { monday, release } = await openHeld(page, kind, false);
      await monday.scrollIntoViewIfNeeded();
      const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
      const touch = await page.context().newCDPSession(page);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
      await release();
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(monday, 'the tap landed').toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => kind.shown(page), { message: `${kind.name} takes its height once the tap ends` }).toBe(true);
    });

  // A touch whose touchend is cancelled gets no click: it lets go TAP_MS after it lifts (dom.mjs), not at HOLD_MS.
  test('375 px: a touch with no click lets a picture take its height soon after it lifts', async ({ page }) => {
    await page.addInitScript(() => addEventListener('touchend', (e) => e.preventDefault(), { passive: false }));
    const { monday, release } = await openHeld(page, KINDS[0], false);
    const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
    await release();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => KINDS[0].shown(page), { message: 'its height, well before HOLD_MS', timeout: 1000 }).toBe(true);
    await expect(monday, 'not a click').not.toHaveAttribute('aria-pressed', 'true');
  });

  // A second touch within TAP_MS of one with no click is a press of its own: the first one’s timer doesn’t end it.
  test('375 px: a second touch soon after one with no click holds a picture while it’s down', async ({ page }) => {
    await page.addInitScript(() => addEventListener('touchend', (e) => e.preventDefault(), { passive: false }));
    const { monday, release } = await openHeld(page, KINDS[0], false);
    const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
    const at = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at });
    await release();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at });
    const downAt = Date.now();
    await expect.poll(() => Date.now() - downAt, { message: 'the second finger stays down past TAP_MS' }).toBeGreaterThan(700);
    expect(await KINDS[0].shown(page), 'still held while the second finger is down').toBe(false);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => KINDS[0].shown(page), { message: 'its height once the second touch lifts', timeout: 1000 }).toBe(true);
  });
});
