// The performance budget (#1166, #1155): in a generated room of each size, with reviews, apps, tables, diagrams and
// long tool runs (tools/uat/perf-room.mjs), every measure’s p95 and the page’s mounted elements, in Chromium and
// Firefox, with the run’s conditions. The probes are tools/perf/probes.mjs, the verdict tools/perf/budget.mjs.
//
// How a CI run relates to the reference machine (decided 10 November 2026): CI gates only what doesn’t depend on the
// machine, the mounted elements and the two counts of work per event below, and reports every timing without failing on
// it. The 100 ms p95 is gated on the reference Mac, in both browsers, on the pull request’s exact head, and recorded
// there with the Mac’s load and CPU idle (designs/engineering-practices.md, “The performance budget”).
//
//   npx playwright test perf-budget                     CI’s run: 1,000 and 10,000 items, the element count gated
//   POSTBOX_PERF_SIZES=1000,10000,100000 POSTBOX_PERF_TIMINGS=gate POSTBOX_ENGINES=1 \
//     npx playwright test perf-budget --workers=1       the reference Mac’s step

import { expect, test } from '@playwright/test';
import { commitOf } from '../../tools/bench-room.mjs';
import { misses, PAGE_ELEMENTS, timingOf } from '../../tools/perf/budget.mjs';
import * as probes from '../../tools/perf/probes.mjs';
import { seedPerfRoom } from '../../tools/uat/perf-room.mjs';
import * as arrange from '../arrange.mjs';
import { held, holdRoom, restyledOver } from './held-restyle.mjs';
import { countHighlights, highlightCounts } from './highlight-count.mjs';
import { failOnPageErrors, newestShown, settled, startPostbox, synced } from './postbox.mjs';
import { still } from './view-skipped-fixture.mjs';

const SIZES = (process.env.POSTBOX_PERF_SIZES || '1000,10000').split(',').map(Number);
const GATE = { timings: process.env.POSTBOX_PERF_TIMINGS === 'gate' };
/** How many readings a p95 comes from. CI only reports them, so it takes few. */
const SAMPLES = GATE.timings ? { starts: 5, opens: 20, keys: 100, arrivals: 40, scrolls: 40 } : { starts: 3, opens: 5, keys: 20, arrivals: 10, scrolls: 10 };
/** The largest size that loads in a bounded time today: #1150’s and #1151’s cases are measured at it. */
const CASES_AT = 10_000;
const HANDLES = ['researcher', 'critic', 'developer'];

// Playwright’s trace snapshots the page at each action, which costs what this measures and restyles the page.
test.use({ trace: 'off' });
failOnPageErrors(test);

/** A Postbox holding one perf room of `count` items and a short room to switch from. */
async function roomOf(count) {
  const app = await startPostbox(`perf-budget-${count}`);
  const projectId = /** @type {any} */ (Object.values(app.rt.store.state.projects)[0]).id;
  const personaIds = HANDLES.map((h) => (arrange.persona(app.rt, h) ?? app.rt.createPersona({ handle: h })).id);
  const room = app.rt.createThread({ projectId, title: `${count} items`, personaIds });
  const sessions = Object.fromEntries(arrange.sessionsIn(app.rt, room.id).map((se) => [se.handle, { sessionId: se.id, personaId: se.personaId }]));
  await seedPerfRoom(app.store, room.id, count, sessions);
  const other = app.rt.createThread({ projectId, title: 'A short room', personaIds: [] });
  arrange.post(app.rt, other.id, { kind: 'user', text: 'Elsewhere' });
  return { app, room: room.id, other: other.id };
}

const lastOf = (app, id) => app.store.items(id).at(-1).id;

/** Every measure’s readings in the room, and the most elements the page held at any step. */
async function measure(page, { app, room, other }) {
  const timeout = 180_000;
  const url = `${app.origin}/#/t/${room}`;
  await probes.install(page, lastOf(app, room));
  const readings = { 'start-up': [], 'opening a conversation': [], 'key to paint': [], 'a new message while following': [], 'a one-screen scroll': [] };
  let most = 0;
  const count = async () => {
    most = Math.max(most, await probes.elements(page));
  };
  for (let i = 0; i < SAMPLES.starts; i++) readings['start-up'].push(await probes.startUp(page, url, timeout));
  await synced(page, app, timeout);
  await settled(page);
  await count();
  // The room holds what the seed says it does, so a page that drew no review or app can’t pass for a light one.
  for (const [what, selector] of [
    ['a review', '#main .rv-preview'],
    ['an app', '#main .app-holder iframe'],
    ['a table', '#main table'],
  ])
    await expect(page.locator(selector).first(), `${what} is mounted`).toBeAttached();
  readings['key to paint'] = await probes.keys(page, SAMPLES.keys);
  for (let i = 0; i < SAMPLES.opens; i++) {
    await probes.open(page, other, lastOf(app, other));
    readings['opening a conversation'].push(await probes.open(page, room, lastOf(app, room)));
  }
  await still(page);
  await count();
  let n = 0;
  readings['a new message while following'] = await probes.arrivals(page, SAMPLES.arrivals, () =>
    arrange.post(app.rt, room, { kind: 'user', text: `Another note, ${++n}.` }),
  );
  await count();
  readings['a one-screen scroll'] = await probes.scrolls(page, SAMPLES.scrolls, async () => {
    await still(page);
    await count();
  });
  await count();
  return { readings, elements: most };
}

for (const items of SIZES)
  test(`#1166 a room of ${items.toLocaleString('en-US')} items stays within budget`, async ({ page, browser, browserName }) => {
    test.setTimeout(items > CASES_AT ? 1_800_000 : 300_000);
    const ran = probes.conditions();
    const seeded = await roomOf(items);
    try {
      const { readings, elements } = await measure(page, seeded);
      const timings = Object.fromEntries(Object.entries(readings).map(([name, r]) => [name, timingOf(r.map((x) => x.ms))]));
      timings['the longest task'] = timingOf(
        Object.values(readings)
          .flat()
          .map((x) => x.longest),
      );
      const report = {
        items,
        browser: `${browserName} ${browser.version()}`,
        commit: commitOf(process.cwd()),
        ...ran(),
        timingsGated: GATE.timings,
        elements,
        elementBudget: PAGE_ELEMENTS,
        timings,
      };
      console.log(`PERF ${JSON.stringify(report)}`);
      await test.info().attach('perf-budget', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
      expect(misses({ items, elements, timings }, GATE), 'what misses the budget').toEqual([]);
    } finally {
      await page.close();
      await seeded.app.stop();
    }
  });

/** Opens the 10,000-item room, with `after` run on its store first, and waits for it to hold still. */
async function openAtCases(page, after = () => {}) {
  const seeded = await roomOf(CASES_AT);
  after(seeded);
  const { app, room } = seeded;
  await page.goto(`${app.origin}/#/t/${room}`);
  await synced(page, app, 30_000);
  await newestShown(page, app, room);
  await still(page);
  return seeded;
}

test('#1150 in a 10,000-item room, holding the room below the newest message restyles only the transcript', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the style recalc counts come from Chromium’s trace');
  const { app, room } = await openAtCases(page);
  try {
    await expect(page.locator('#main.transcript')).toHaveAttribute('data-view-mode', 'following');
    const setting = await restyledOver(page, () => page.evaluate(holdRoom, true));
    const clearing = await restyledOver(page, () => page.evaluate(holdRoom, false));
    expect.soft(setting, 'elements restyled setting the held room').toBeLessThan(200);
    expect.soft(clearing, 'elements restyled clearing it').toBeLessThan(200);
    await page.evaluate(holdRoom, true);
    arrange.post(app.rt, room, { kind: 'user', text: 'A new message, which lets the held room go.' });
    await expect.poll(() => page.evaluate(held), { message: 'the held room to go' }).toBe(false);
  } finally {
    await page.close();
    await app.stop();
  }
});

/** Eight reviews with an open comment each, at the end of the room, where it opens. */
function commented({ app, room }) {
  const thread = { id: 't1', line: 1, col: 5, endLine: 1, endCol: 9, quote: 'train', status: 'open' };
  for (let n = 1; n <= 8; n++) {
    const block = {
      id: `quoted-${n}`,
      type: 'review',
      version: 1,
      title: `notes-${n}.md`,
      fallback: 'The notes',
      format: 'markdown',
      content: 'The train leaves on time.',
      threads: [{ ...thread, comments: [{ author: '@critic', text: 'Which train?' }] }],
    };
    arrange.post(app.rt, room, { kind: 'block', handle: 'researcher', valid: true, answered: false, block });
  }
}

test('#1151 opening a 10,000-item room with commented reviews builds the comment highlight once', async ({ page }) => {
  await countHighlights(page);
  const { app } = await openAtCases(page, commented);
  try {
    // Soft, so a run that marks them wrong still reports how often it built the highlight.
    const marked = () => page.evaluate(() => CSS.highlights.get('rv-quote')?.size ?? 0);
    await expect.configure({ soft: true }).poll(marked, { message: 'every comment’s text marked' }).toBe(8);
    const counts = await highlightCounts(page);
    expect(counts.built, 'the highlight is built once, not once per review').toBeLessThanOrEqual(1);
    expect(counts.set, 'and set once').toBeLessThanOrEqual(1);
  } finally {
    await page.close();
    await app.stop();
  }
});
