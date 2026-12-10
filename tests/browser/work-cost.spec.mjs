// Work’s cost follows what it shows, not the whole ledger (#618). On a seeded conversation of 300 turns, each with a
// reply carrying its turn’s list, a file change, six commands and a read, a change to one entry looks it up once,
// not once per turn list, and full-screen Work draws the newest of its 1,800 commands and the one it opened at.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, newestShown, settled, startPostbox, synced } from './postbox.mjs';
import { COMMANDS, seedCostRoom, TURNS } from './work-cost-fixture.mjs';

// Tracing is off: the trace's snapshot lays out each item the transcript skips (#712a) at every action. With it on, the
// command case took 30.4 s in the gate against 3.7 s on main, and failed; with it off, 0.6 s, as on main. The page has
// no such cost: findAnchor is a binary search, and apps.mjs's Tab check, which read the rects of every focusable,
// walks only to the next stop since critic's P2 (tab-stop.mjs, view-skipped-tab.spec.mjs counts it).
test.use({ colorScheme: 'light', trace: 'off' });

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let conv;
test.beforeAll(async () => {
  app = await startPostbox('work-cost', { demo: false });
  conv = seedCostRoom(app);
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);
// With the window on, as a long room opens by default (#866): the cost and the leak are the person’s.

/** How long the page may take to load the seeded conversation and draw it: with the events late, on a busy runner. */
const LOAD = 30_000;
/** Opens the conversation at that pane address, and waits for it to draw what shows it’s loaded, then to hear the server. */
async function open(page, r, loaded) {
  await page.goto(`${app.origin}/#/t/${conv}${r}`);
  await expect(page.locator(loaded).first()).toBeVisible({ timeout: LOAD });
  await synced(page, app);
}

test('#618: a change to one command looks it up once, not once per turn list', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, '', `.transcript[data-thread="${conv}"] .work-list-turn`);
  await newestShown(page, app, conv, LOAD);
  await settled(page);
  // The turn lists draw before their ledger history is merged in (#2127 loads it on demand), so wait for the
  // command this test patches to be in the client’s copy before counting.
  const target = `wc_${TURNS - 1}_0`;
  await expect
    .poll(
      () =>
        page.evaluate(
          async ([c, id]) => {
            const { client } = await import('/app/js/client.mjs');
            return Boolean(client.state.work[c]?.some((entry) => entry.id === id));
          },
          [conv, target],
        ),
      { timeout: LOAD },
    )
    .toBe(true);
  // Counts the lookups by id in the conversation’s ledger from here on.
  await page.evaluate(async (c) => {
    const { client } = await import('/app/js/client.mjs');
    const entries = client.state.work[c];
    const find = entries.find;
    /** @type {any} */ (window).__finds = 0;
    entries.find = function (...a) {
      /** @type {any} */ (window).__finds++;
      return find.apply(this, a);
    };
  }, conv);
  const last = `tu_${TURNS - 1}`;
  app.store.emit('work.patch', { convId: conv, id: `wc_${TURNS - 1}_0`, patch: { state: 'failed', exit: 2 } });
  await synced(page, app);
  // The list of the command’s turn still follows it.
  await expect(page.locator(`[id="wl-${last}-wc_${TURNS - 1}_0"]`)).toContainText('exit 2');
  // The store’s own update finds it once; the turn lists don’t look again.
  expect(await page.evaluate(() => /** @type {any} */ (window).__finds)).toBeLessThanOrEqual(1);
});

test('#618: full-screen Work draws 50 of its 1,800 commands, around the one it opened at, and more on asking', async ({ page }) => {
  test.setTimeout(90_000);
  const at = 'wc_150_3';
  await open(page, `?work&full=work&at=${at}`, '#work-commands');
  const commands = page.locator('#work-commands details.work-item');
  // The item it opened at is drawn, among the 50 around it, and has focus.
  await expect(page.locator(`[id="wsum-${at}"]`)).toBeFocused();
  await expect(commands).toHaveCount(50);
  // The rest are a button away on each side; focus goes to the first command each drew.
  await page.getByRole('button', { name: /^Show 50 earlier commands · 878 not shown$/ }).click();
  await expect(commands).toHaveCount(100);
  await expect(page.locator('[id="wsum-wc_138_0"]')).toBeFocused();
  await page.getByRole('button', { name: /^Show 50 later commands · 872 not shown$/ }).click();
  await expect(commands).toHaveCount(150);
  await expect(page.locator('[id="wsum-wc_154_4"]')).toBeFocused();

  // Opened at nothing, it draws the newest 50, last as before, and a command that starts now joins them.
  await open(page, '?work&full=work', '#work-commands');
  await expect(commands).toHaveCount(50);
  await expect(commands.last()).toContainText(`npm test -- part ${COMMANDS - 1}`);
  app.store.emit('work.add', {
    convId: conv,
    entry: { kind: 'command', id: 'wc_late', turnId: `tu_${TURNS - 1}`, handle: 'builder', command: 'npm run build', startedAt: 2, state: 'running' },
  });
  await synced(page, app);
  await expect(commands).toHaveCount(51);
  await expect(commands.last()).toContainText('npm run build');
  await expect(page.locator('#work-below-commands')).toHaveCount(0);
});

test('a live change under a reply loads the file from older ledger history', async ({ page }) => {
  const fileId = 'wf_live_change';
  const turnId = `tu_${TURNS - 1}`;
  await open(page, '', '.transcript .work-list-turn');
  const currentCommand = page.locator(`[id="wl-${turnId}-wc_${TURNS - 1}_0"]`);
  await expect(currentCommand).toBeVisible();
  app.store.emit('work.add', {
    convId: conv,
    entry: { kind: 'change', id: 'wd_live_change', turnId, fileId, added: 2, deleted: 0 },
  });
  await synced(page, app);
  await expect(page.locator(`[id="wl-${turnId}-${fileId}"]`)).toContainText('older.js');
});

test('#2152 resync replaces the full-screen Work window in one read', async ({ page }) => {
  const reads = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname === `/api/threads/${conv}/work` && url.searchParams.get('detail') === '') reads.push(response);
  });
  await open(page, '?work&full=work', '#work-commands');
  await expect(page.locator('#work-commands details.work-item')).toHaveCount(50);
  expect(reads).toHaveLength(1);
  await page.evaluate(() => import('/app/js/client.mjs').then(({ load }) => load()));
  await expect(page.locator('#work-commands details.work-item')).toHaveCount(50);
  expect(reads).toHaveLength(2);
});

test('#2112 opening compact Work reads a bounded overview instead of paging the ledger', async ({ page }) => {
  const reads = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname === `/api/threads/${conv}/work` && !url.searchParams.has('turn') && !url.searchParams.has('ref')) reads.push(response);
  });
  await open(page, '?work', '#wc-files-h');
  expect(reads).toHaveLength(1);
  expect(new URL(reads[0].url()).searchParams.has('overview')).toBe(true);
  expect((await reads[0].body()).byteLength).toBeLessThan(48_000);
  await page.evaluate(() => import('/app/js/client.mjs').then(({ load }) => load()));
  await expect(page.locator('#wc-files-h')).toBeVisible();
  expect(reads.map((r) => new URL(r.url()).searchParams.has('overview'))).toEqual([true, true]);
});

test('#2112 a failed Work page retries without reconnecting', async ({ page }) => {
  allowPageError(page, /502|Failed to load resource/);
  let unavailable = true;
  let refused = 0;
  await page.route(`**/api/threads/${conv}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (unavailable && query.has('overview')) {
      refused++;
      await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    } else await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${conv}?work`);
  const pane = page.locator('#work-pane');
  await expect(pane).toContainText('Work couldn’t load.');
  expect(refused).toBeGreaterThanOrEqual(1);
  await expect(pane.locator('#wc-files-h')).toHaveCount(0);
  unavailable = false;
  await expect(pane.locator('#wc-files-h')).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
});

test('#2112 a failed turn read is visible and retries while the stream stays open', async ({ page }) => {
  allowPageError(page, /502|Failed to load resource/);
  let unavailable = true;
  const turn = `tu_${TURNS - 1}`;
  await page.route(`**/api/threads/${conv}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (unavailable && query.getAll('turn').includes(turn)) await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    else await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${conv}`);
  const command = page.locator(`[id="wl-${turn}-wc_${TURNS - 1}_0"]`);
  await expect(page.locator('.work-list-turn').getByText('Work couldn’t load.').first()).toBeVisible({ timeout: LOAD });
  await expect(command).toHaveCount(0);
  unavailable = false;
  await expect(command).toBeVisible({ timeout: LOAD });
  await expect(page.locator('.work-list-turn').getByText('Work couldn’t load.')).toHaveCount(0);
});

test('#2112 repeated draws reuse file-reference answers', async ({ page }) => {
  const se = arrange.agentIn(app.rt, conv);
  const reply = arrange.post(app.rt, conv, {
    kind: 'agent',
    personaId: se.personaId,
    sessionId: se.id,
    handle: se.handle,
    text: 'The earlier file is `src/older.js`; `ordinaryToken` is plain code.',
    status: 'done',
  });
  let refs = 0;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === `/api/threads/${conv}/work` && url.searchParams.getAll('ref').includes('ordinaryToken')) refs++;
  });
  await open(page, '', 'a.room-ref');
  const file = page.getByRole('link', { name: 'src/older.js' });
  await expect(file).toBeVisible();
  expect(refs).toBe(1);
  app.store.emit('item.patch', { threadId: conv, id: reply.id, patch: { text: `${reply.text} See the result above.` } });
  await synced(page, app);
  await expect(page.getByText('See the result above.', { exact: false })).toBeVisible();
  await expect(file).toBeVisible();
  expect(refs).toBe(1);
});

test('#2152 a turn archive discards a late full-screen Work window', async ({ page }) => {
  const held = Promise.withResolvers();
  const release = Promise.withResolvers();
  let pause = true;
  await page.route(`**/api/threads/${conv}/work?**`, async (route) => {
    const q = new URL(route.request().url()).searchParams;
    if (!pause || q.get('detail') !== '') return route.continue();
    pause = false;
    const response = await route.fetch();
    held.resolve();
    await release.promise;
    await route.fulfill({ response });
  });
  await page.goto(`${app.origin}/#/t/${conv}?work&full=work`);
  await held.promise;
  const pane = page.locator('#work-pane');
  const remaining = app.store.state.work[conv].filter((entry) => entry.kind === 'command').length - 1;
  const removed = 'wc_299_0';
  const turnId = 'tu_299';
  const sha256 = 'a'.repeat(64);
  try {
    await expect(pane).toContainText('Loading Work…');
    await synced(page, app);
    app.store.emit('turn.archive', {
      convId: conv,
      turnId,
      sha256,
      summary: { id: 'wa_2112', kind: 'turn-archive', turnId, at: 1, sha256, entryIds: [removed] },
      items: [],
    });
    await synced(page, app);
    await expect(pane.locator('#work-commands .badge')).toHaveText(String(remaining));
  } finally {
    const response = page.waitForResponse((r) => new URL(r.url()).searchParams.get('detail') === '');
    release.resolve();
    await (await response).finished();
  }
  await settled(page);
  await expect(pane.locator(`[id="wsum-${removed}"]`)).toHaveCount(0);
  await expect(pane.locator('#work-commands .badge')).toHaveText(String(remaining));
});

test('#2112 a Work answer from another epoch cannot populate the ledger', async ({ page }) => {
  await open(page, '', '.transcript .work-list-turn');
  await page.route(`**/api/threads/${conv}/work?**`, async (route) => {
    const q = new URL(route.request().url()).searchParams;
    if (q.get('entry') !== 'wk_wrong_epoch') return route.continue();
    await route.fulfill({
      json: { epoch: 'old-epoch', seq: 1, entries: [{ index: 0, entry: { id: 'wk_wrong_epoch', kind: 'file' } }], before: null },
    });
  });
  const result = await page.evaluate(async (id) => {
    const { client } = await import('/app/js/client.mjs');
    const { loadWork } = await import('/app/js/work-load.mjs');
    const status = await loadWork(id, { entry: 'wk_wrong_epoch' });
    return { status, hasEntry: client.state.work[id]?.some((entry) => entry.id === 'wk_wrong_epoch') ?? false };
  }, conv);
  expect(result).toEqual({ status: 'stale', hasEntry: false });
});

test('#2112 turn lookups from one draw fit the server’s per-read bound', async ({ page }) => {
  await open(page, '', '.transcript .work-list-turn');
  const batches = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname !== `/api/threads/${conv}/work`) return;
    const names = url.searchParams.getAll('turn').filter((turn) => turn.startsWith('tu_bound_'));
    if (names.length) batches.push(names.length);
  });
  await page.evaluate(async (id) => {
    const { loadTurnWork } = await import('/app/js/work-load.mjs');
    for (let i = 0; i < 41; i++) loadTurnWork(id, `tu_bound_${i}`);
  }, conv);
  await expect.poll(() => batches).toEqual([40, 1]);
});
