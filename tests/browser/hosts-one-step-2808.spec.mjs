// One step per host at a time, whichever confirm or press starts it (#2808, cases 1 and 2): Install, Remove and Take
// over each hold the host’s step, not only the button pressed, so a confirm opened again while the step is on its way,
// in this visit or after Settings was closed and opened again, or another of the host’s confirms, sends nothing, and
// Take over stays held past press-once’s 10 s as Install and Remove do. Also what can happen in the same window: the
// step refused, done, or never answering, and the host’s event late.

import { expect, test } from '@playwright/test';
import { failure } from '../../server/remote/ssh.mjs';
import { countWrites, writesSent } from './count-writes.mjs';
import { holdAnswers } from './hold-answers.mjs';
import { holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-one-step-2808'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** @typedef {import('@playwright/test').Page} Page */

const NAME = 'build.example.com';
const REFUSAL = { status: 409, json: { error: 'Refused for this test.' } };

/**
 * Each confirm: how its host starts, the button that opens it, its title, its action’s name and id, the step’s request
 * (as the page’s fetch sees it, and as a route), what its action says while the step is on its way, and what the page
 * says once it’s done.
 */
const CONFIRMS = /** @type {const} */ ([
  {
    kind: 'install',
    opener: 'Install…',
    title: `Install Postbox on ${NAME}?`,
    action: 'Install',
    id: '#ho-install-go',
    step: /^POST \/api\/hosts\/[^/]+\/install$/,
    url: '**/api/hosts/*/install',
    method: 'POST',
    waiting: 'Installing…',
    done: `Installed Postbox on ${NAME}`,
  },
  {
    kind: 'remove',
    opener: `Remove ${NAME}`,
    title: `Remove ${NAME}?`,
    action: `Remove Postbox from ${NAME}`,
    id: '#ho-remove-go',
    step: /^DELETE \/api\/hosts\/[^/]+$/,
    url: '**/api/hosts/*',
    method: 'DELETE',
    waiting: `Removing Postbox from ${NAME}…`,
    done: `Removed ${NAME}`,
  },
  {
    kind: 'takeover',
    opener: 'Take over…',
    title: `Take over ${NAME}?`,
    action: 'Take over',
    id: '#ho-takeover-go',
    step: /^POST \/api\/hosts\/[^/]+\/retry$/,
    url: '**/api/hosts/*/retry',
    method: 'POST',
    waiting: 'Taking over…',
    done: `Taking over ${NAME}`,
  },
]);
/** @typedef {(typeof CONFIRMS)[number]} Confirm */
const [INSTALL, REMOVE, TAKEOVER] = CONFIRMS;

/** How many of the confirm’s steps the page has sent. @param {Page} page @param {Confirm} c */
const sent = (page, c) => writesSent(page, c.step);

/** Sets the host as each confirm needs it: not installed for Install, busy for Take over, connected for Remove. @param {string} id @param {Confirm} c */
function arrange(id, c) {
  if (c.kind === 'install') return fake.set(id, { state: 'not-installed' });
  if (c.kind === 'remove') return fake.set(id, { state: 'connected', lastHeard: Date.now() });
  const busy = failure('busy', NAME, { why: 'Another Postbox is attached.' });
  fake.set(id, { state: 'failed', failure: { kind: 'busy', message: busy.message, next: busy.next, retry: false } });
}

/** The button that opens the confirm. @param {Page} page @param {Confirm} c */
const openerOf = (page, c) =>
  c.kind === 'remove' ? page.getByRole('button', { name: c.opener, exact: true }) : card(page, NAME).getByRole('button', { name: c.opener });

/** Opens the confirm and gives it with its action. @param {Page} page @param {Confirm} c */
async function openConfirm(page, c) {
  await openerOf(page, c).click();
  const confirm = page.getByRole('alertdialog', { name: c.title });
  await expect(confirm).toBeVisible();
  return { confirm, go: confirm.locator(c.id) };
}

/** A fresh host set for the confirm, with Settings open at Hosts. @param {Page} page @param {Confirm} c */
async function start(page, c) {
  await countWrites(page);
  const id = freshHost(app, fake, NAME);
  arrange(id, c);
  const settings = await openHosts(page, app);
  return { id, settings };
}

/** Presses the confirm’s action with Enter and holds its step’s answer, or its refusal. @param {Page} page @param {Confirm} c @param {any} go @param {object} [o] */
async function press(page, c, go, o = {}) {
  let n = 0;
  // The first of the step’s requests only: one sent after it goes on.
  const step = await holdAnswers(page, c.url, (r) => r.method() === c.method && n++ === 0, o);
  await go.focus();
  await page.keyboard.press('Enter');
  await step.fetched;
  return step;
}

/** Presses an action that should be held, with a key and the mouse, and says how many steps the page sent then. @param {Page} page @param {Confirm} c @param {any} go */
async function pressAgain(page, c, go) {
  await go.focus();
  await page.keyboard.press('Enter');
  // Playwright waits for an aria-disabled button to turn on unless forced.
  await go.click({ force: true });
  return sent(page, c);
}

for (const c of CONFIRMS) {
  test(`#2808 ${c.kind}: Escape, the confirm opened again and pressed while the first step is on its way: one request, and the new one says it waits`, async ({
    page,
  }) => {
    // With the host’s event held, Remove’s card stays, so its confirm can be opened again on every run.
    await holdStreamEvents(page);
    await start(page, c);
    await holdEvent(page, 'host');
    const first = await openConfirm(page, c);
    const step = await press(page, c, first.go);
    await page.keyboard.press('Escape');
    await expect(first.confirm).toBeHidden();
    const again = await openConfirm(page, c);
    await expect.soft(again.go, 'held as it opens').toHaveAttribute('aria-disabled', 'true');
    await expect.soft(again.go, 'saying what’s on its way').toHaveText(c.waiting);
    expect(await pressAgain(page, c, again.go), 'one step for the host').toBe(1);
    step.release();
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: c.done })
        .or(page.locator('#live').filter({ hasText: c.done }))
        .first(),
    ).toBeVisible();
    await releaseEvent(page, 'host');
    expect(await sent(page, c), 'still one, once it’s done').toBe(1);
  });
}

test('#2808 install: Settings closed and opened again while the step is on its way, the confirm opened and pressed: one request', async ({ page }) => {
  const { id } = await start(page, INSTALL);
  const first = await openConfirm(page, INSTALL);
  const step = await press(page, INSTALL, first.go);
  await page.keyboard.press('Escape');
  await expect(first.confirm).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('hosts')));
  const again = await openConfirm(page, INSTALL);
  await expect.soft(again.go, 'held as it opens').toHaveAttribute('aria-disabled', 'true');
  expect(await pressAgain(page, INSTALL, again.go), 'one step for the host').toBe(1);
  step.release();
  await expect(page.getByRole('status').filter({ hasText: INSTALL.done })).toHaveCount(1);
  await expect(again.go, 'the confirm open now turns its action on again').not.toHaveAttribute('aria-disabled', 'true');
  await expect(again.go).toHaveText(INSTALL.action);
  expect(
    fake.calls.filter(([k, h]) => k === 'install' && h === id),
    'one install',
  ).toHaveLength(1);
});

test('#2808 install on its way: the host’s Remove confirm waits for it, then removes', async ({ page }) => {
  const { id } = await start(page, INSTALL);
  const first = await openConfirm(page, INSTALL);
  const step = await press(page, INSTALL, first.go);
  await page.keyboard.press('Escape');
  await expect(first.confirm).toBeHidden();
  const remove = await openConfirm(page, REMOVE);
  await expect.soft(remove.go, 'held as it opens').toHaveAttribute('aria-disabled', 'true');
  await expect.soft(remove.go, 'saying what’s on its way').toHaveText(INSTALL.waiting);
  expect(await pressAgain(page, REMOVE, remove.go), 'no removal while the install is on its way').toBe(0);
  step.release();
  await expect(page.getByRole('status').filter({ hasText: INSTALL.done })).toBeVisible();
  await expect(remove.go, 'on again once the install is done').not.toHaveAttribute('aria-disabled', 'true');
  // The host has no token here yet, so Remove only forgets it.
  await expect(remove.go).toHaveText('Remove host');
  await remove.go.click();
  await expect(page.getByRole('status').filter({ hasText: REMOVE.done })).toBeVisible();
  expect(app.store.state.hosts[id], 'removed').toBeUndefined();
  expect(await sent(page, REMOVE), 'one removal').toBe(1);
});

test('#2808 install refused after Escape: the confirm opened again meanwhile turns on, and its press installs', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { id } = await start(page, INSTALL);
  const first = await openConfirm(page, INSTALL);
  const step = await press(page, INSTALL, first.go, { refuse: REFUSAL });
  await page.keyboard.press('Escape');
  const again = await openConfirm(page, INSTALL);
  await expect(again.go).toHaveAttribute('aria-disabled', 'true');
  step.release();
  await expect(page.getByRole('alert').filter({ hasText: `Couldn’t install Postbox on ${NAME}` }), 'the refusal names the host').toBeVisible();
  await expect(again.go, 'on again').not.toHaveAttribute('aria-disabled', 'true');
  await expect(again.go).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: INSTALL.done })).toBeVisible();
  expect(await sent(page, INSTALL), 'the refused one and the second').toBe(2);
  expect(
    fake.calls.filter(([k, h]) => k === 'install' && h === id),
    'the server installed once',
  ).toHaveLength(1);
});

for (const c of [TAKEOVER, INSTALL])
  test(`#2808 ${c.kind}: a step that never answers, the confirm opened again past press-once’s 10 s and pressed: one request`, async ({ page }) => {
    await page.clock.install();
    await start(page, c);
    const first = await openConfirm(page, c);
    await press(page, c, first.go);
    // press-once.mjs frees a pressed control after HOLD_MS (10 s); a host’s step can take minutes.
    await page.clock.fastForward(11_000);
    await expect.soft(first.go, 'still held').toHaveAttribute('aria-disabled', 'true');
    expect(await pressAgain(page, c, first.go), 'the same confirm sends nothing more').toBe(1);
    await page.keyboard.press('Escape');
    await expect(first.confirm).toBeHidden();
    const again = await openConfirm(page, c);
    await expect.soft(again.go, 'held as it opens').toHaveAttribute('aria-disabled', 'true');
    expect(await pressAgain(page, c, again.go), 'nor one opened again').toBe(1);
  });

test('#2808 take over: its action waits with aria-disabled, saying so, keeps focus, and a refusal turns it on there', async ({ page }) => {
  allowPageError(page, /status of 409/);
  await start(page, TAKEOVER);
  const { confirm, go } = await openConfirm(page, TAKEOVER);
  const step = await press(page, TAKEOVER, go, { refuse: REFUSAL });
  await expect(go).toHaveText(TAKEOVER.waiting);
  await expect(go).toHaveAttribute('aria-disabled', 'true');
  await expect(go).toBeFocused();
  step.release();
  await expect(page.getByRole('alert').filter({ hasText: `Couldn’t take over ${NAME}` })).toBeVisible();
  await expect(go).toHaveText(TAKEOVER.action);
  await expect(go).not.toHaveAttribute('aria-disabled', 'true');
  await expect(confirm).toBeVisible();
  await expect(go).toBeFocused();
});
