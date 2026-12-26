// What load-press.spec.mjs, load-press-tap.spec.mjs and load-press-touch.spec.mjs share (#2727): a room with a picture
// or a diagram whose size the test holds back, a choice under it, and a way to let it go.

import { expect } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { frames, synced } from './postbox.mjs';
import { LONG } from './view-read-fixture.mjs';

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
 * @typedef {{ name: string, post: (say: (text: string) => void, tools: any, url: string) => void, held: 'picture' | 'size',
 *   landed: (page: import('@playwright/test').Page) => Promise<void>, shown: (page: import('@playwright/test').Page) => Promise<boolean> }} Kind
 */
/** @type {Kind[]} */
export const KINDS = [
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
    held: 'size',
    landed: (page) => expect.poll(() => page.evaluate(() => /** @type {any} */ (window).diagramSized)).toBe(true),
    shown: (page) => page.locator('figure.diagram iframe').evaluate((n) => n.getBoundingClientRect().height > 200),
  },
];

/** Holds the picture’s answer. @param {import('@playwright/test').Page} page @param {string} url */
async function holdPicture(page, url) {
  /** @type {() => void} */
  let release = () => {};
  const go = new Promise((r) => (release = () => r(undefined)));
  await page.route(url, async (route) => {
    await go;
    await route.fulfill({ contentType: 'image/svg+xml', body: PICTURE });
  });
  const asked = page.waitForRequest(url);
  return { held: () => asked, release: async () => release() };
}

/**
 * Holds the message in which the diagram’s frame, once drawn, says its height. Not Mermaid’s load: a busy runner can
 * take nearly HOLD_MS (dom.mjs), the longest a press holds anything, to load it and draw.
 * @param {import('@playwright/test').Page} page
 */
async function holdSize(page) {
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    addEventListener('message', (e) => {
      if (e.data?.__pbd !== 1 || e.data.type !== 'size' || w.diagramSized) return;
      e.stopImmediatePropagation();
      w.heldSize = e;
    });
  });
  return {
    held: () => page.waitForFunction(() => /** @type {any} */ (window).heldSize),
    release: () =>
      page.evaluate(() => {
        const w = /** @type {any} */ (window);
        const { data, origin, source } = w.heldSize;
        w.diagramSized = true;
        dispatchEvent(new MessageEvent('message', { data, origin, source }));
      }),
  };
}

/**
 * Opens a room with what kind loads, then a choice under it; long, the room has thirty replies above, so it scrolls.
 * The picture’s answer, or the diagram’s message with its height, waits for release(), which waits until the page has it.
 * @param {any} app  the spec’s Postbox @param {import('@playwright/test').Page} page @param {Kind} kind @param {boolean} long
 * @param {number} [under]  replies under what loads: a few put it out of view as the room opens at its end, yet near
 *   enough that a lazy picture loads
 */
export async function openHeld(app, page, kind, long, under = 0) {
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
  const letGo = kind.held === 'picture' ? await holdPicture(page, url) : await holdSize(page);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await letGo.held();
  const monday = page.getByRole('button', { name: 'Monday' });
  await expect(monday).toBeVisible();
  return {
    monday,
    release: async () => {
      await letGo.release();
      await kind.landed(page);
      await frames(page);
    },
  };
}

/** A pen’s press or lift at a point, through the browser’s input. @param {{ x: number, y: number }} at */
const pen = (at) => ({ x: at.x, y: at.y, button: /** @type {const} */ ('left'), clickCount: 1, pointerType: /** @type {const} */ ('pen') });

/**
 * A press that can come within TAP_MS of a touch with no click, and how it goes down and up.
 * @typedef {import('@playwright/test').Page} Page @typedef {import('@playwright/test').CDPSession} Touch
 * @type {{ name: string, down: (page: Page, touch: Touch, at: { x: number, y: number }) => Promise<void>,
 *   up: (page: Page, touch: Touch, at: { x: number, y: number }) => Promise<void> }[]}
 */
export const PRESSES = [
  {
    name: 'a second touch',
    down: (_page, touch, at) => touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }).then(() => {}),
    up: (_page, touch) => touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }).then(() => {}),
  },
  // Space sends no pointer event: it’s down from its keydown to the keyup it clicks on.
  { name: 'Space', down: (page) => page.keyboard.down(' '), up: (page) => page.keyboard.up(' ') },
  {
    name: 'a mouse press',
    down: async (page, _touch, at) => {
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
    },
    up: (page) => page.mouse.up(),
  },
  // A pen sends pointer events of its own type, then the mouse events a click needs.
  {
    name: 'a pen',
    down: (_page, touch, at) => touch.send('Input.dispatchMouseEvent', { ...pen(at), type: 'mousePressed', buttons: 1 }).then(() => {}),
    up: (_page, touch, at) => touch.send('Input.dispatchMouseEvent', { ...pen(at), type: 'mouseReleased', buttons: 0 }).then(() => {}),
  },
];
