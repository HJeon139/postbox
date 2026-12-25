// What each agent runs with (#60), in its row in the sidebar’s Agents section (#105) and the menus; the mock marker,
// the demo banner and the line on installing Claude Code (#12); and what the top bar keeps at each width (#72, #105),
// at 1280 and 375 px, in both color schemes, with its measurements noted on each test.
// On a room with four of the demo’s agents, two moved to real backends without running a turn, one of them with a
// last turn answered by a model other than the one set. No agent turn runs. A second Postbox, without --demo, looks
// for Claude Code at a path that doesn’t exist, as on a computer without it. Moved from tools/check-header.mjs (#303).

import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, PHONE, settled, startPostbox, synced, windowWidth } from './postbox.mjs';
import { member, members } from './room-form.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let room;
let notes;

const personaNamed = (handle) => Object.values(app.store.state.personas).find((p) => p.handle === handle);
const threadNamed = (title) => Object.values(app.store.state.threads).find((t) => t.title === title);
const sessionOf = (handle) => arrange.agentIn(app.rt, room.id, handle);
/**
 * Real backends aren’t registered here (POSTBOX_BACKENDS=mock), so a persona is moved in the store, as an edit in the
 * persona sheet would on a computer with Claude Code. Sessions started after take that snapshot.
 */
const real = (handle, patch) => app.store.emit('persona', { ...personaNamed(handle), ...patch, version: (personaNamed(handle).version ?? 1) + 1 });

test.beforeAll(async () => {
  app = await startPostbox('header');
  real('indexer', { backend: 'claude-code', model: 'claude-opus-5-5', effort: 'medium' });
  real('researcher', { backend: 'claude-code', model: 'claude-opus-5-5', effort: 'high' });
  notes = Object.values(app.store.state.projects).find((p) => p.name === 'Reading notes');
  room = app.rt.createThread({
    projectId: notes.id,
    title: 'Full room',
    personaIds: ['librarian', 'indexer', 'researcher', 'critic'].map((x) => personaNamed(x).id),
  });
  // @indexer’s last turn was answered by another model than the one set (a router, or the person’s own settings).
  arrange.setSession(app.rt, sessionOf('indexer').id, { lastModel: 'claude-sonnet-5-5', lastEffort: 'medium' });
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);
// Wide, unless a test says otherwise: the tests of what fits measure at 1280 and 375 px.
test.use({ viewport: { width: 2560, height: 900 }, colorScheme: 'light' });

/** Opens a place in Postbox and waits for it to have heard everything the server did. */
async function open(page, hash) {
  await page.goto(`${app.origin}/${hash}`);
  await synced(page, app);
  await expect(page.locator('header.topbar')).toBeVisible();
}
/** An agent’s row in the sidebar’s Agents section (#105): the button that opens its quick panel. */
const row = (page, handle) =>
  page
    .locator('.rail .agent-row')
    .filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${handle}$`) }) })
    .locator('.agent-btn');
/** The text a person sees in an element (what’s rendered, not what’s hidden), as one line. */
const seen = async (locator) => (await locator.allInnerTexts()).join(' ').replace(/\s+/g, ' ').trim();
const seesText = (locator, want, message) => expect.poll(() => seen(locator), { message }).toEqual(want);
const openMembers = async (page) => {
  await page.locator('header.topbar #conversation-actions').click();
  await expect(members(page)).toBeVisible();
};

/** Runs fn with the room under a long title, so a narrow window is short of room: a short title fits at 375 px. */
async function longTitle(fn) {
  const was = app.store.state.threads[room.id].title;
  arrange.putThread(app.rt, { ...app.store.state.threads[room.id], title: 'A long room title that needs the room the project takes' });
  try {
    await fn();
  } finally {
    arrange.putThread(app.rt, { ...app.store.state.threads[room.id], title: was });
  }
}

// ── #60: the model that answered and the effort ─────────────────────────────────────────

test('#60 each agent’s row says its state, the model that answered and the effort, marked in words when the model differs', async ({ page }) => {
  await open(page, `#/t/${room.id}`);
  await seesText(row(page, 'indexer'), 'indexer · Opus 5.5 · idle · Claude Code Sonnet 5.5, not Opus 5.5 · medium effort');
  // Before its first turn, the model and effort it’s set to.
  await seesText(row(page, 'researcher'), 'researcher · Opus 5.5 · idle · Claude Code · high effort');
  // A mock agent has no model or effort.
  await seesText(row(page, 'critic'), 'critic · mock · idle');
});

test('#60 a new last model reaches the row without a reload', async ({ page }) => {
  const { rt } = app;
  await open(page, `#/t/${room.id}`);
  try {
    arrange.setSession(rt, sessionOf('researcher').id, { lastModel: 'claude-opus-5-5', lastEffort: 'high' });
    await expect(row(page, 'researcher')).toHaveText(/^researcher · Opus 5\.5 · .* high effort$/);
    arrange.setSession(rt, sessionOf('researcher').id, { lastModel: 'claude-haiku-5-5' });
    await expect(row(page, 'researcher'), 'the changed model in the row').toContainText('Haiku 5.5, not Opus 5.5');
  } finally {
    arrange.setSession(rt, sessionOf('researcher').id, { lastModel: 'claude-opus-5-5' });
  }
});

test('#60 the room’s Members list says it with full model ids', async ({ page }) => {
  // The room’s form lists every agent with its backend, model, effort and state.
  await open(page, `#/t/${room.id}`);
  await openMembers(page);
  for (const [handle, mark, facts] of [
    ['librarian', '@librarian mock agent', 'Mock agent · scripted replies, not a model · idle'],
    ['indexer', '@indexer agent', 'Claude Code · claude-sonnet-5-5 · not the model you set: claude-opus-5-5 · medium effort · idle'],
    ['researcher', '@researcher agent', 'Claude Code · claude-opus-5-5 · high effort · idle'],
    ['critic', '@critic mock agent', 'Mock agent · scripted replies, not a model · idle'],
  ]) {
    const said = await seen(member(page, handle));
    expect.soft(said.startsWith(mark), `${handle}’s row starts “${mark}”: ${said}`).toBe(true);
    expect.soft(said.endsWith(facts), `${handle}’s row ends “${facts}”: ${said}`).toBe(true);
  }
});

// ── #12: mock agents and demo mode, marked everywhere ───────────────────────────────────

/** That a “mock” marker is on screen and says “mock”. */
const markedMock = (locator, message) => expect(locator.locator('.mock-tag:visible'), message).toHaveText('mock');
const railWho = (page) => page.locator(`.rail a.row[data-thread="${room.id}"] .sub`);

test('#12 a mock agent is marked in its agent row, rail row and speaker line, and a real one isn’t', async ({ page }) => {
  // A reply each from @critic (mock) and @indexer (Claude Code), so both have speaker lines.
  for (const handle of ['critic', 'indexer']) {
    const se = sessionOf(handle);
    arrange.post(app.rt, room.id, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle, text: `A reply from @${handle}.`, status: 'done' });
  }
  await open(page, `#/t/${room.id}`);
  // An agent’s row says it where another’s says its model, so the rows read alike (the owner, 16 December 2026).
  await expect(row(page, 'critic').locator('.agent-model'), 'the agent row says “mock”').toHaveText(' · mock');
  await expect(row(page, 'indexer').locator('.agent-model'), 'a Claude Code agent’s row doesn’t say “mock”').toHaveText(' · Opus 5.5');
  // The room’s rail row names all four, and marks the two on the mock.
  await seesText(railWho(page), 'librarian mock, indexer, researcher, critic mock · idle');
  // Speaker lines.
  const speaker = (handle) => page.locator('.who').filter({ has: page.locator('b', { hasText: new RegExp(`^${handle}$`) }) });
  await markedMock(speaker('critic').last(), 'the speaker line says “mock”');
  await expect(speaker('indexer').locator('.mock-tag')).toHaveCount(0);
});

test('#12 the marker follows the persona: moved to Claude Code, the agent row and the rail row lose it without a reload', async ({ page }) => {
  await open(page, `#/t/${room.id}`);
  try {
    real('librarian', { backend: 'claude-code', model: 'claude-opus-5-5', effort: 'low' });
    // Its session keeps the effort it started with; the model was “mock”, so it runs the default.
    await expect(row(page, 'librarian').locator('.agent-model'), 'the agent row drops “mock”').toHaveText(' · Opus 5.5');
    await seesText(railWho(page), 'librarian, indexer, researcher, critic mock · idle', 'the rail row drops “mock”');
  } finally {
    real('librarian', { backend: 'mock', model: 'mock' });
  }
  await expect(row(page, 'librarian').locator('.agent-model'), 'the agent row says “mock” again').toHaveText(' · mock');
});

test('#12 the room’s Members list and the Personas list mark mock agents', async ({ page }) => {
  await open(page, `#/t/${room.id}`);
  await openMembers(page);
  const marked = await members(page)
    .getByRole('option')
    .filter({ has: page.locator('.mock-tag') })
    .evaluateAll((lis) => lis.map((li) => li.querySelector('b')?.textContent));
  expect(marked).toEqual(['@librarian', '@critic']);
  await page.getByRole('tab', { name: 'Personas' }).click();
  await expect(page.locator('.list-rows li b').first()).toBeVisible();
  const rows = await page.locator('.list-rows li').evaluateAll((lis) => lis.map((li) => [li.querySelector('b')?.textContent, !!li.querySelector('.mock-tag')]));
  expect(rows.filter(([n]) => ['librarian', 'indexer', 'researcher', 'critic'].includes(n ?? ''))).toEqual([
    ['librarian', true],
    ['indexer', false],
    ['researcher', false],
    ['critic', true],
  ]);
});

test('#12 the composer marks a mock agent in “Replying to” and in the @ menu', async ({ page }) => {
  arrange.putThread(app.rt, { ...app.store.state.threads[room.id], lastSpeaker: sessionOf('critic').id });
  await open(page, `#/t/${room.id}`);
  await page.locator('#composer-input').click();
  // The hint says who a draft reaches once there is one (#1437).
  await page.keyboard.type('Hi');
  await expect(page.locator('.composer .hint'), 'the hint marks critic').toContainText('Replying to critic mock (last speaker)');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('@');
  await expect(page.locator('#mention-list')).toBeVisible();
  const rows = await page
    .locator('#mention-list [role=option] .grow')
    .evaluateAll((gs) => gs.map((g) => [g.firstChild?.textContent, !!g.querySelector('.mock-tag')]));
  expect(rows.filter(([n]) => ['librarian', 'indexer', 'researcher', 'critic'].includes(n ?? '')).sort()).toEqual([
    ['critic', true],
    ['indexer', false],
    ['librarian', true],
    ['researcher', false],
  ]);
});

const DEMO = 'Demo mode: scripted agents';
const demoNote = (page) => page.locator('header.topbar .demo-note');

test('#12 under --demo, every view says so, and it isn’t a live region', async ({ page }) => {
  for (const hash of [`#/p/${notes.id}/threads`, `#/t/${room.id}`]) {
    await open(page, hash);
    await seesText(demoNote(page), DEMO, `the demo banner on ${hash}`);
    expect(await demoNote(page).evaluate((n) => !n.closest('[aria-live], [role=status], [role=alert], [role=log]')), 'the banner isn’t in a live region').toBe(
      true,
    );
  }
  // The demo has no install line: Postbox didn’t look for Claude Code.
  await expect(page.locator('.install-note')).toHaveCount(0);
});

test.describe('at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 }, ...PHONE });

  test('#12 at 375 px the banner folds to “Demo”, and its whole sentence is still read', async ({ page }) => {
    await longTitle(async () => {
      await open(page, `#/t/${room.id}`);
      await expect(page.locator('header.topbar'), 'the banner folds').toHaveAttribute('data-drop', /demo/);
      // “Demo” on screen; the sentence is visually hidden, so it’s still read.
      const parts = await demoNote(page).evaluate((n) => [...n.children].map((c) => [c.textContent, Math.round(c.getBoundingClientRect().width)]));
      expect(parts[0][0]).toBe(DEMO);
      expect(parts[0][1], 'the sentence takes no room').toBeLessThanOrEqual(1);
      expect(parts[1][0]).toBe('Demo');
      expect(parts[1][1], '“Demo” is on screen').toBeGreaterThan(10);
      await expect(demoNote(page).locator('.demo-short')).toHaveAttribute('aria-hidden', 'true');
    });
  });
});

test('#12 without --demo there’s no banner, and with Claude Code missing, a fresh install says how to install it', async ({ page }) => {
  // Paths that don’t exist, so Postbox finds no Claude Code and no other CLI. The person’s own installs are never run.
  const BINS = ['POSTBOX_CLAUDE_BIN', 'POSTBOX_KIRO_BIN', 'POSTBOX_AGY_BIN', 'POSTBOX_CODEX_BIN'];
  const was = Object.fromEntries([...BINS, 'POSTBOX_BACKENDS'].map((k) => [k, process.env[k]]));
  delete process.env.POSTBOX_BACKENDS;
  for (const k of BINS) process.env[k] = join(app.root, 'no-such-folder', k.slice(8, -4).toLowerCase());
  let fresh;
  try {
    fresh = await startPostbox('header-fresh', { demo: false, mockOnly: false });
    // A fresh install has no projects or conversations.
    Object.assign(fresh.store.state, { projects: {}, threads: {}, sessions: {}, items: {} });
    await page.goto(`${fresh.origin}/#/`);
    // No project yet: the page that says so carries the install line, as the sidebar does once there is one (#320).
    await expect(page.locator('.empty-home'), 'the page with no project').toBeVisible();
    await expect(demoNote(page), 'no demo banner without --demo').toHaveCount(0);
    const line = page.locator('.install-note');
    await expect(line, 'an install line on the page').toBeVisible();
    // No other backend is here either, so it says what agents run on.
    await expect(line).toContainText('so agents run on the mock until it is');
    await expect(line).toContainText('install Claude Code so claude --version works, or set POSTBOX_CLAUDE_BIN to where it is, then restart Postbox');
  } finally {
    // Leave the page first, so closing the server doesn’t cut its event stream mid-message.
    await page.goto('about:blank');
    await fresh?.stop();
    for (const [k, v] of Object.entries(was))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
});

// ── #72, #105: what the top bar keeps at each width ─────────────────────────────────────

/** The top bar’s fit, once it holds still: its width and overflow, what it dropped, the crumbs, and its rings. */
async function fitted(page, label) {
  await settled(page);
  await frames(page);
  const m = await page.locator('header.topbar').evaluate((bar, w) => {
    const box = (el) => el.getBoundingClientRect();
    const full = (el) => !!el && el.offsetWidth > 0 && box(el).left >= 0 && box(el).right <= w && el.scrollWidth <= el.clientWidth;
    return {
      width: bar.clientWidth,
      overflow: bar.scrollWidth - bar.clientWidth,
      drop: /** @type {HTMLElement} */ (bar).dataset.drop ?? '',
      title: Math.round(box(bar.querySelector('.crumbs > .title')).width),
      titleFull: full(bar.querySelector('.crumbs > .title')),
      projectFull: full(bar.querySelector('.crumbs > .crumb.up')),
      rings: bar.querySelectorAll('pb-ring').length,
    };
  }, windowWidth(page));
  test
    .info()
    .annotations.push({ type: 'measured', description: `${label}: ${m.width} px, overflow ${m.overflow} px, title ${m.title} px, dropped “${m.drop}”` });
  return m;
}

for (const theme of /** @type {const} */ (['light', 'dark']))
  test.describe(`1280 px, ${theme}`, () => {
    test.use({ viewport: { width: 1280, height: 900 }, colorScheme: theme });

    test(`#105 a room with two agents at 1280 px (${theme}): the title and the project show in full, and the agents are in the sidebar, not the top bar (#320)`, async ({
      page,
    }) => {
      await open(page, `#/t/${threadNamed('Index planning').id}`);
      const m = await fitted(page, `1280 px, ${theme}`);
      expect(m.overflow, 'the top bar fits').toBe(0);
      expect(m.drop, 'the top bar dropped nothing').toBe('');
      expect(m.projectFull, 'the project is shown in full').toBe(true);
      expect(m.titleFull, 'the conversation’s title is shown in full').toBe(true);
      expect(m.rings, 'the top bar has no agent rings').toBe(0);
      await expect(page.locator('.rail .agent-row'), 'the Agents section lists both').toHaveCount(2);
    });
  });

for (const theme of /** @type {const} */ (['light', 'dark']))
  for (const width of [1280, 375])
    test.describe(`${width} px, ${theme}`, () => {
      test.use(width < 768 ? { viewport: { width, height: 812 }, ...PHONE, colorScheme: theme } : { viewport: { width, height: 900 }, colorScheme: theme });

      test(`#72 a room with four agents at ${width} px (${theme}): no overflow, and the facts stay in the room’s Members list`, async ({ page }) => {
        await open(page, `#/t/${room.id}`);
        const m = await fitted(page, `${width} px, ${theme}`);
        expect(m.overflow, 'the top bar fits').toBe(0);
        expect(m.rings, 'the top bar has no agent rings').toBe(0);
        if (width === 1280) expect(m.drop, 'the top bar dropped nothing at 1280 px').toBe('');
        // What it runs with is in the room’s Members list, as text on screen.
        await openMembers(page);
        const line = member(page, 'indexer');
        expect(await seen(line)).toMatch(/^@indexer agent .*Claude Code · claude-sonnet-5-5 · not the model you set: claude-opus-5-5 · medium effort · idle$/);
        await expect(line).toBeInViewport({ ratio: 1 });
      });
    });

test.describe('1280 px', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('#60 with one agent at 1280 px, its row shows its state, model and effort, and the top bar drops nothing', async ({ page }) => {
    await open(page, `#/t/${threadNamed('Index the shelf').id}`);
    const m = await fitted(page, 'one agent, 1280 px');
    expect(m.drop).toBe('');
    expect(m.titleFull && m.projectFull, 'the title and the project are shown in full').toBe(true);
    await seesText(row(page, 'indexer'), 'indexer · Opus 5.5 · idle · Claude Code · medium effort');
  });

  test('#72 the top bar refits when the window changes, and a state word changing doesn’t move it', async ({ page }) => {
    const { rt } = app;
    await open(page, `#/t/${room.id}`);
    const wide = await fitted(page, 'wide');
    expect(wide.drop).toBe('');
    // A running agent’s step is longer than “· idle”; it’s in the sidebar, so the top bar stays as it was.
    const all = ['librarian', 'indexer', 'researcher', 'critic'];
    try {
      for (const handle of all) arrange.setSession(rt, sessionOf(handle).id, { state: 'tool', currentStep: 'Reading every book on the shelf' });
      await expect(row(page, 'indexer'), 'the row says its step').toContainText(/^indexer · Opus 5\.5 · Reading every book on the shelf/);
      await synced(page, app); // the other three rows’ steps too, not only the one waited for
      const busy = await fitted(page, 'busy');
      expect([busy.overflow, busy.drop, busy.title]).toEqual([0, '', wide.title]);
    } finally {
      for (const handle of all) arrange.setSession(rt, sessionOf(handle).id, { state: 'idle', currentStep: '' });
    }
    await expect(row(page, 'indexer')).toContainText(/^indexer · Opus 5\.5 · idle/);
    // Narrow, with a title that needs the room, it drops in order, and wide again, it brings everything back.
    await longTitle(async () => {
      await synced(page, app);
      await page.setViewportSize({ width: 375, height: 812 });
      const narrow = await fitted(page, '375 px');
      expect(narrow.overflow).toBe(0);
      expect(narrow.drop, 'it dropped the project crumb first').toMatch(/^crumb/);
      await page.setViewportSize({ width: 1280, height: 900 });
      expect((await fitted(page, 'back to 1280 px')).drop).toBe('');
    });
  });
});
