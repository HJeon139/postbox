// A room whose Postbox draws cards with a stand-in browser, for the tests of card pictures (card-pictures.test.mjs,
// card-pictures-kept.test.mjs).

import { after } from 'node:test';
import { keepAnswer } from '../server/view-app/consent.mjs';
import { ViewApp } from '../server/view-app/view-app.mjs';
import { attachViewApp, viewOf } from '../server/view-app/view-of.mjs';
import { png } from './png.mjs';
import { imageParts, room } from './review-pictures-room.mjs';
import { tempDir } from './temp-dirs.mjs';

// Postbox’s own timers don’t hold the event loop open, and on Node 22 nothing else in a test that waits on one does.
const hold = setInterval(() => {}, 1000);
after(() => clearInterval(hold));

export const SEES = { promptImages: 'parts', images: true };
export const DRAFT = '# The stop\n\n```mermaid\nflowchart TD\n  A --> B\n```';
export const shot = (/** @type {number} */ n) => png(30 + n, 20);

/**
 * A room whose Postbox has a stand-in browser. Each capture gives a picture of its own size, so a test tells them apart.
 * @param {{ capabilities?: any, answer?: 'allowed' | 'declined' | null, capture?: (at: any, n: number) => Promise<any> }} [o]
 */
export async function withBrowser({ capabilities = SEES, answer = 'allowed', capture } = {}) {
  const r = await room(undefined, capabilities);
  /** @type {any[]} */
  const asked = [];
  const browser = {
    status: () => (answer === 'allowed' ? 'ready' : 'missing'),
    close: async () => {},
    capture: async () => shot(0),
    captureCard: async (/** @type {any} */ at) => {
      asked.push(at);
      return capture ? capture(at, asked.length) : { parts: [shot(asked.length)], total: 20, shown: 20, blocked: 0 };
    },
  };
  attachViewApp(r.rt, new ViewApp({ dataDir: tempDir('pb-view-'), origin: () => 'http://127.0.0.1:1', browser: /** @type {any} */ (browser) }));
  if (answer) keepAnswer(viewOf(r.rt).dir, answer);
  const call = (/** @type {string} */ name, /** @type {any} */ args, handle = 'alpha') =>
    r.during(handle, async (/** @type {any} */ c) => {
      const out = await r.mcp(c, handle === 'alpha' ? r.sa : r.sb, name, args);
      c.text('Done.');
      return out;
    });
  return { ...r, asked, call };
}

export const review = (content = DRAFT, more = {}) => ({ id: 'plan', type: 'review', version: 1, format: 'markdown', content, fallback: 'The plan.', ...more });
export const table = (cell = 'Ada') => ({
  id: 'who',
  type: 'table',
  version: 1,
  columns: [{ id: 'n', label: 'Name' }],
  rows: [{ id: 'r1', cells: { n: cell } }],
  fallback: 'Who.',
});
export const data = (/** @type {any} */ out) => imageParts(out).map((/** @type {any} */ p) => p.data);
export const text = (/** @type {any} */ out) => out.result.content[0].text;
export const b64 = (/** @type {number} */ n) => shot(n).toString('base64');

/** The person’s yes to the browser, given after cards were shown without one. @param {any} f */
export function allowNow(f) {
  const view = viewOf(f.rt);
  view.browser.status = () => 'ready';
  keepAnswer(view.dir, 'allowed');
}
