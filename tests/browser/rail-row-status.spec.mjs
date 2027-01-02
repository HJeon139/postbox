// A room’s row in the sidebar lost its status word: with two or more agents, the names filled the line and the
// ellipsis cut “· idle” or “· needs you”, which only the ring then said (UAT of 26 Nov). The names now give way: they
// end in “…”, and the status word stays whole, at the sidebar’s default width, however little that leaves the names.
// “Needs you” is a glyph at the row’s end (#2964).

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('rail-row-status');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 800 } });

/** A room of four agents, its row’s second line, and how that line lays out once it holds still. @param {any} page @param {string} title */
async function roomRow(page, title, arrangeIt = (/** @type {any} */ _t) => {}) {
  const { rt } = app;
  const personas = ['indexer', 'researcher', 'critic', 'librarian'].map((handle) => arrange.persona(rt, handle) ?? rt.createPersona({ handle }));
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title, personaIds: personas.map((p) => p.id) });
  arrangeIt(t);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const sub = page.locator(`.rail a[href="#/t/${t.id}"] .name .sub`);
  const layout = async () => {
    await settled(page);
    return sub.evaluate((s) => {
      // The names, or the whole line where they have no box of their own.
      const who = /** @type {HTMLElement} */ (s.querySelector('.who') ?? s);
      const word = /** @type {HTMLElement} */ (s.querySelector('.state-word'));
      // The “·” after the space the word starts with, so a space lost at the start of the word shows.
      const dot = document.createRange();
      dot.setStart(/** @type {Text} */ (word.firstChild), 1);
      dot.setEnd(/** @type {Text} */ (word.firstChild), 2);
      const all = document.createRange();
      all.selectNodeContents(word);
      const box = (/** @type {Element|Range} */ e) => e.getBoundingClientRect();
      return {
        line: Math.round(box(s).right),
        sameLine: Math.round(box(who).top) === Math.round(box(word).top),
        names: who.clientWidth,
        namesCut: who.scrollWidth > who.clientWidth,
        namesEnd: box(who).right,
        dot: box(dot).left,
        wordEnd: Math.round(box(word).right),
        // By the text’s own width: a box a fraction of a pixel too small already ends the word in “…”.
        wordWhole: box(all).width <= box(word).width + 0.01,
      };
    });
  };
  return { sub, layout };
}

test('a room of four agents keeps its status word whole in its sidebar row', async ({ page }) => {
  const { sub, layout } = await roomRow(page, 'Index planning');
  await expect(sub.locator('.state-word')).toHaveText(' · idle');
  const fit = await layout();
  expect.soft(fit.sameLine, 'the word is on the names’ line').toBe(true);
  expect.soft(fit.namesCut, 'the names end in “…”').toBe(true);
  expect.soft(fit.wordWhole, 'the word is whole').toBe(true);
  expect.soft(fit.dot - fit.namesEnd, 'a space between the names’ “…” and the “·”').toBeGreaterThan(1);
  expect.soft(fit.wordEnd, `the status word ends at ${fit.wordEnd} px, in a line that ends at ${fit.line} px`).toBeLessThanOrEqual(fit.line);
});

for (const [state, says] of [
  ['tool', 'calling tools'],
  ['think', 'thinking'],
])
  test(`“${says}” shows whole, and the names end in “…” instead (#2964)`, async ({ page }) => {
    const { sub, layout } = await roomRow(page, `Index ${state}`, (t) => arrange.setSession(app.rt, arrange.sessionsIn(app.rt, t.id)[0].id, { state }));
    await expect(sub.locator('.state-word')).toHaveText(` · ${says}`);
    const fit = await layout();
    expect.soft(fit.namesCut, 'the names end in “…”').toBe(true);
    expect.soft(fit.wordWhole, 'the word is whole').toBe(true);
    expect.soft(fit.wordEnd, 'in its line').toBeLessThanOrEqual(fit.line);
  });

test('work in a side thread has its arrow in place of the words, which are read out', async ({ page }) => {
  const { sub, layout } = await roomRow(page, 'Index sides', (t) => {
    const [se] = arrange.sessionsIn(app.rt, t.id);
    const side = arrange.putThread(app.rt, {
      ...{ id: `th_side${t.id.slice(3)}`, projectId: t.projectId, title: 'indexer ↔ critic', kind: 'side', parentId: t.id },
      ...{ pair: 'critic|indexer', woke: 'indexer', members: [], lastSpeaker: null, hops: 0, queue: [], createdAt: Date.now() },
    });
    arrange.setSession(app.rt, se.id, { state: 'tool', sideTurn: { threadId: side.id } });
  });
  const word = sub.locator('.state-word');
  await expect(word).toHaveText(' · calling tools in a side thread');
  await expect(word).toHaveAttribute('title', 'calling tools in a side thread');
  await expect(word.locator('.i')).toBeVisible();
  const fit = await layout();
  expect.soft(fit.names, 'the names have room too').toBeGreaterThan(20);
  expect.soft(fit.wordWhole, 'the word is whole').toBe(true);
  expect.soft(fit.wordEnd, `the status word ends at ${fit.wordEnd} px, in a line that ends at ${fit.line} px`).toBeLessThanOrEqual(fit.line);
});

test('an agent that needs you is a glyph at the row’s end, beside the unread count, and not words (#2964)', async ({ page }) => {
  const { sub } = await roomRow(page, 'Index asks', (t) => {
    const [se] = arrange.sessionsIn(app.rt, t.id);
    arrange.setSession(app.rt, se.id, { state: 'needs', needs: { kind: 'block', itemId: 'it_ask', text: 'Which one?' } });
  });
  // Unread builds up in a room the person isn’t in: opening it reads it.
  const at = (/** @type {string} */ title) => Object.values(app.store.state.threads).find((/** @type {any} */ t) => t.title === title)?.id;
  await page.goto(`${app.origin}/#/t/${at('Index planning')}`);
  await expect(page.locator('.crumbs .title')).toHaveText('Index planning');
  arrange.setSession(app.rt, arrange.sessionsIn(app.rt, at('Index asks'))[1].id, { unread: 3 });
  const row = page.locator('.rail a.row', { hasText: 'Index asks' });
  const glyph = row.getByRole('img', { name: 'needs you', exact: true });
  await expect(glyph).toHaveAttribute('title', 'needs you');
  await expect(sub.locator('.state-word')).toHaveCount(0);
  await expect(sub).not.toContainText('needs');
  await expect(row.locator('.badge')).toHaveText('3');
  await settled(page);
  const [names, mark, badge] = await Promise.all([sub, glyph, row.locator('.badge')].map((x) => x.boundingBox()));
  const end = (/** @type {any} */ b) => b.x + b.width;
  expect(end(names), 'after the names').toBeLessThanOrEqual(mark?.x ?? 0);
  expect(end(mark), 'before the count').toBeLessThanOrEqual(badge?.x ?? 0);
});
