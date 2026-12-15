// #2152: full-screen Work reads one window per list, and a live refresh keeps the rows the person
// loaded. Rows that arrive join the loaded ones only where they meet them; a gap stays behind its
// Show control. Also: the counts after “Show later”, an event heard while a read is held, an answer
// from another epoch, and a refresh that a busy room can’t put off forever.

import { expect, test } from '@playwright/test';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

test.use({ colorScheme: 'light', trace: 'off' });

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let n = 0;
test.beforeAll(async () => {
  app = await startPostbox('work-detail-live', { demo: false });
  app.store.emit('project', { id: 'pr_live', name: 'Live', folder: app.root });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

const LOAD = 30_000;
const commands = (page) => page.locator('#work-commands details.work-item');
const files = (page) => page.locator('#work-files details.work-item');

/** A room whose one turn ran `count` commands, c0 to c<count - 1>. */
function room(count) {
  const persona = app.rt.createPersona({ handle: `live${++n}` });
  const id = app.rt.createThread({ projectId: 'pr_live', title: `Live ${n}`, personaIds: [persona.id] }).id;
  app.store.emit('work.add', {
    convId: id,
    entry: { kind: 'turn', id: 'tu1', turnId: 'tu1', threadId: id, handle: persona.handle, startedAt: 1, status: 'done', ms: 1000 },
  });
  addCommands(id, 0, count, persona.handle);
  return { id, handle: persona.handle };
}

function addCommands(id, from, count, handle) {
  for (let c = from; c < from + count; c++)
    app.store.emit('work.add', {
      convId: id,
      entry: { kind: 'command', id: `c${c}`, turnId: 'tu1', threadId: id, handle, command: `echo ${c}`, startedAt: 1, state: 'done', exit: 0, at: c },
    });
}

function addFile(id, f, handle) {
  app.store.emit('work.add', {
    convId: id,
    entry: {
      kind: 'file',
      id: `f${f}`,
      path: `${app.root}/src/f${f}.txt`,
      rel: `src/f${f}.txt`,
      existed: false,
      tracked: null,
      before: { exists: false, sha256: null },
      after: { exists: true, sha256: `b${f}`, binary: true },
      added: 1,
      deleted: 0,
      handles: [handle],
      lastHandle: handle,
      lastAt: 1000 + f,
    },
  });
}

async function open(page, id, r = '?work&full=work', loaded = '#work-commands details.work-item') {
  await page.goto(`${app.origin}/#/t/${id}${r}`);
  await expect(page.locator(loaded).first()).toBeVisible({ timeout: LOAD });
  await synced(page, app);
}

test('a refresh keeps the commands loaded, and adds what arrives where it meets them', async ({ page }) => {
  const r = room(170);
  await open(page, r.id);
  await page.getByRole('button', { name: /^Show 50 earlier commands/ }).click();
  await expect(commands(page)).toHaveCount(100);
  addCommands(r.id, 170, 10, r.handle);
  await expect(commands(page)).toHaveCount(110);
  await expect(page.locator('[id="wsum-c70"]')).toBeVisible();
  await expect(page.locator('[id="wsum-c179"]')).toBeAttached();
});

test('a refresh joins up to a page of new commands to the loaded ones, and leaves the rest behind its Show control', async ({ page }) => {
  const r = room(170);
  await open(page, r.id);
  await page.getByRole('button', { name: /^Show 50 earlier commands/ }).click();
  await expect(commands(page)).toHaveCount(100);
  addCommands(r.id, 170, 60, r.handle);
  await expect(commands(page)).toHaveCount(150);
  await expect(page.getByRole('button', { name: 'Show 10 later commands · 10 not shown' })).toBeVisible();
  await expect(page.locator('[id="wsum-c70"]')).toBeVisible();
});

test('a refresh keeps the files loaded, and a new file joins them at the top', async ({ page }) => {
  const r = room(1);
  for (let f = 0; f < 120; f++) addFile(r.id, f, r.handle);
  await open(page, r.id, '?work&full=work', '#work-files details.work-item');
  // Newest first, so what’s below changed earlier.
  await page.getByRole('button', { name: /^Show 50 earlier files/ }).click();
  await expect(files(page)).toHaveCount(100);
  // A loaded file’s counts change with no event of their own, as Git’s view of a file can, so only the refresh’s
  // answer carries them. f30 is below the newest page, so only a refresh of the drawn span reaches it.
  const f30 = app.store.state.work[r.id].find((entry) => entry.id === 'f30');
  f30.added = 99;
  addFile(r.id, 120, r.handle);
  await expect(files(page)).toHaveCount(101);
  await expect(files(page).first().locator('summary')).toHaveAttribute('id', 'wsum-f120');
  await expect(page.locator('[id="wsum-f30"] .add')).toHaveText('+99');
});

test('after “Show later”, both counts of what isn’t shown are right', async ({ page }) => {
  const r = room(170);
  await open(page, r.id, '?work&full=work&at=c40');
  await expect(commands(page)).toHaveCount(50);
  await page.getByRole('button', { name: 'Show 50 later commands · 105 not shown' }).click();
  await expect(commands(page)).toHaveCount(100);
  await expect(page.getByRole('button', { name: 'Show 15 earlier commands · 15 not shown' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show 50 later commands · 55 not shown' })).toBeVisible();
});

test('a change heard while the opening read is held shows once it lands', async ({ page }) => {
  const r = room(60);
  const opening = (url) => url.pathname === `/api/threads/${r.id}/work` && url.searchParams.get('detail') === '';
  // Every later opening read is held, so the refresh the change asks for can’t redraw what the replay should.
  await page.route(opening, () => {});
  await page.route(
    opening,
    async (route) => {
      const response = await route.fetch();
      // As the ledger sends it (server/ledger.mjs): with the entry’s fields before the change.
      const prior = { kind: 'command', handle: r.handle, id: 'c59', state: 'done', turnId: 'tu1', command: 'echo 59', exit: 0 };
      app.store.emit('work.patch', { convId: r.id, id: 'c59', patch: { state: 'failed', exit: 2 }, prior });
      await synced(page, app);
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await open(page, r.id);
  await expect(page.locator('[id="wsum-c59"]')).toContainText('Exit 2');
  // The idle turn’s failed count is the answer’s own, so only replaying the change brings it up to date.
  await expect(page.locator('[id="widle-tu1"]')).toContainText('60 commands, 1 failed');
});

test('an answer from another epoch isn’t drawn', async ({ page }) => {
  const r = room(60);
  await page.route(
    (url) => url.pathname === `/api/threads/${r.id}/work` && url.searchParams.get('detail') === '',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), epoch: 'another' } });
    },
    { times: 1 },
  );
  const answered = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === `/api/threads/${r.id}/work` && url.searchParams.get('detail') === '';
  });
  await page.goto(`${app.origin}/#/t/${r.id}?work&full=work`);
  await answered;
  await synced(page, app);
  // The view draws an answer it takes in the same task that reads it; two frames later, nothing is drawn.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(commands(page)).toHaveCount(0);
  // The next change reads again, and that answer is this epoch’s.
  addCommands(r.id, 60, 1, r.handle);
  await expect(commands(page)).toHaveCount(50);
});

test('a room that keeps changing still refreshes within about 2 s', async ({ page }) => {
  const r = room(60);
  // The page’s clock is held, so events 300 ms apart, closer than the 800 ms quiet spell, keep coming as long as the
  // test says, and only the cap can bring the refresh.
  await page.clock.install();
  await open(page, r.id);
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  let reads = 0;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === `/api/threads/${r.id}/work` && url.searchParams.get('detail') === '') reads++;
  });
  for (let i = 0; i < 7; i++) {
    addCommands(r.id, 60 + i, 1, r.handle);
    await synced(page, app);
    await page.clock.runFor(300);
  }
  // Seven events over 2.1 s of the page’s time: the cap’s read has been asked for.
  await expect.poll(() => reads, { message: 'a read while events kept coming' }).toBeGreaterThan(0);
});

test('when a drawn row is gone, a refresh opens the list again at its default page', async ({ page }) => {
  const r = room(170);
  await open(page, r.id);
  await page.getByRole('button', { name: /^Show 50 earlier commands/ }).click();
  await expect(commands(page)).toHaveCount(100);
  // The first drawn command leaves the ledger with no event of its own, so the span the refresh names is stale.
  const work = app.store.state.work[r.id];
  work.splice(
    work.findIndex((entry) => entry.id === 'c70'),
    1,
  );
  allowPageError(page, /status of 409/); // the browser logs the refused refresh itself
  addCommands(r.id, 170, 1, r.handle);
  await expect(commands(page)).toHaveCount(50);
  await expect(page.locator('[id="wsum-c170"]')).toBeAttached();
});
