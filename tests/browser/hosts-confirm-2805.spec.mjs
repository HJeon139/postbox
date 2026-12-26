// The Hosts tab’s confirms while their step is on its way (#2805): Install and Remove wait with aria-disabled, as
// press-once.mjs’s controls do, never `disabled`, so focus stays on the button and it stays in the tab order. Also what
// can happen in the same window: the step refused, a step that never answers with a second press past press-once’s
// hold, and the confirm closed with Escape while the step is on its way, then refused or done.

import { expect, test } from '@playwright/test';
import { failure } from '../../server/remote/ssh.mjs';
import { holdAnswers } from './hold-answers.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, focusIs } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-confirm-2805'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** @typedef {import('@playwright/test').Page} Page */

const NAME = 'build.example.com';
const REFUSAL = { status: 409, json: { error: 'Refused for this test.' } };

/**
 * Each confirm: how its host starts, the button that opens it, its title, its action and that action’s id, the step’s
 * request, what the action says while it waits and once refused, and what a refusal after it closed says.
 */
const CONFIRMS = /** @type {const} */ ([
  {
    kind: 'install',
    status: { state: 'not-installed' },
    opener: 'Install…',
    title: `Install Postbox on ${NAME}?`,
    action: 'Install',
    id: '#ho-install-go',
    url: '**/api/hosts/*/install',
    method: 'POST',
    waiting: 'Installing…',
    again: 'Install again',
    late: `Couldn’t install Postbox on ${NAME}`,
  },
  {
    kind: 'remove',
    status: { state: 'connected', lastHeard: Date.now() },
    opener: `Remove ${NAME}`,
    title: `Remove ${NAME}?`,
    action: `Remove Postbox from ${NAME}`,
    id: '#ho-remove-go',
    url: '**/api/hosts/*',
    method: 'DELETE',
    waiting: `Removing Postbox from ${NAME}…`,
    again: 'Try again',
    late: `Couldn’t remove ${NAME}`,
  },
]);

/** Opens the confirm on a fresh host, and gives it with its opener and action. @param {Page} page @param {(typeof CONFIRMS)[number]} c */
async function open(page, c) {
  const id = freshHost(app, fake, NAME);
  fake.set(id, c.status);
  await openHosts(page, app);
  const opener = c.kind === 'install' ? card(page, NAME).getByRole('button', { name: c.opener }) : page.getByRole('button', { name: c.opener, exact: true });
  await opener.click();
  const confirm = page.getByRole('alertdialog', { name: c.title });
  await expect(confirm).toBeVisible();
  const go = confirm.locator(c.id);
  await expect(go).toHaveText(c.action);
  return { id, opener, confirm, go };
}

/** How many of the step’s requests the page made. @param {Page} page @param {(typeof CONFIRMS)[number]} c */
function counted(page, c) {
  const sent = { n: 0 };
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (r.method() === c.method && (c.kind === 'install' ? /\/install$/.test(path) : /^\/api\/hosts\/[^/]+$/.test(path))) sent.n++;
  });
  return sent;
}

for (const c of CONFIRMS) {
  test(`#2805 ${c.kind}: its action waits with aria-disabled and keeps focus, and a refusal turns it on where focus is`, async ({ page }) => {
    allowPageError(page, /status of 409/);
    const { confirm, go } = await open(page, c);
    const step = await holdAnswers(page, c.url, (r) => r.method() === c.method, { refuse: REFUSAL });
    await go.focus();
    await page.keyboard.press('Enter');
    await step.fetched;
    await expect(go).toHaveText(c.waiting);
    await expect.soft(go, 'it waits with aria-disabled').toHaveAttribute('aria-disabled', 'true');
    expect.soft(await go.evaluate((b) => /** @type {HTMLButtonElement} */ (b).disabled), 'not with disabled').toBe(false);
    await focusIs(page, `button: ${c.waiting}`);
    step.release();
    await expect(confirm.getByRole('alert'), 'the refusal shows in the confirm').toContainText('Refused for this test.');
    await expect(go).toHaveText(c.again);
    await expect(go, 'its action is on again').not.toHaveAttribute('aria-disabled', 'true');
    await focusIs(page, `button: ${c.again}`);
  });

  test(`#2805 ${c.kind}: a step that never answers keeps its action held past press-once’s hold, and a second press sends nothing`, async ({ page }) => {
    await page.clock.install();
    const { go } = await open(page, c);
    const sent = counted(page, c);
    const step = await holdAnswers(page, c.url, (r) => r.method() === c.method);
    await go.focus();
    await page.keyboard.press('Enter');
    await step.fetched;
    // press-once.mjs frees a control after HOLD_MS (10 s); a confirm’s step can take minutes.
    await page.clock.fastForward(11_000);
    await expect.soft(go, 'still held').toHaveAttribute('aria-disabled', 'true');
    await expect.soft(go).toHaveText(c.waiting);
    // Not focusIs: the page’s clock is stopped, and its frames with it.
    await expect(go, 'with focus on it').toBeFocused();
    await page.keyboard.press('Enter');
    // A mouse press too; Playwright waits for an aria-disabled button to turn on unless forced.
    await go.click({ force: true });
    await expect.poll(() => sent.n, { message: 'one request, however many presses' }).toBe(1);
  });

  test(`#2805 ${c.kind}: closed with Escape while its step is on its way, focus goes back, and a refusal names the host`, async ({ page }) => {
    allowPageError(page, /status of 409/);
    const { id, opener, confirm, go } = await open(page, c);
    const step = await holdAnswers(page, c.url, (r) => r.method() === c.method, { refuse: REFUSAL });
    await go.focus();
    await page.keyboard.press('Enter');
    await step.fetched;
    await page.keyboard.press('Escape');
    await expect(confirm, 'Escape closes it while the step is on its way').toBeHidden();
    await expect(opener, 'focus goes back to what opened it').toBeFocused();
    step.release();
    const said = page.getByRole('alert').filter({ hasText: c.late });
    await expect(said, 'the refusal, with the confirm gone, shows in a toast naming the host').toBeVisible();
    await expect(said).toContainText('Refused for this test.');
    await expect(opener, 'and focus stays where it was').toBeFocused();
    expect(app.store.state.hosts[id], 'the host stays').toBeTruthy();
  });
}

// A step that succeeds after its confirm was closed takes focus only from inside the confirm: the person moved on.
for (const [c, done] of /** @type {const} */ ([
  [CONFIRMS[0], `Installed Postbox on ${NAME}`],
  [CONFIRMS[1], `Removed ${NAME}`],
])) {
  test(`#2805 ${c.kind}: closed with Escape, then done, leaves focus where the person put it`, async ({ page }) => {
    const { confirm, go } = await open(page, c);
    const step = await holdAnswers(page, c.url, (r) => r.method() === c.method);
    await go.focus();
    await page.keyboard.press('Enter');
    await step.fetched;
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await page.getByRole('tab', { name: 'Hosts' }).focus();
    step.release();
    await expect(page.getByRole('status').filter({ hasText: done }), 'it says so').toBeVisible();
    await focusIs(page, 'tab: Hosts');
  });
}

test('#2805 remove: closed with Escape after the host’s card has gone, then done, puts focus on Add a host', async ({ page }) => {
  const { confirm, go } = await open(page, CONFIRMS[1]);
  const step = await holdAnswers(page, CONFIRMS[1].url, (r) => r.method() === 'DELETE');
  await go.focus();
  await page.keyboard.press('Enter');
  // The server has removed the host; its event reaches the page ahead of the answer, and the card goes.
  await step.fetched;
  await expect(card(page, NAME), 'the host’s card goes with its event').toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  step.release();
  await expect(page.getByRole('status').filter({ hasText: `Removed ${NAME}` }), 'it says so').toBeVisible();
  await focusIs(page, 'button: Add a host');
});

test('#2805 take over: closed with Escape, then done, leaves focus where the person put it', async ({ page }) => {
  const id = freshHost(app, fake, NAME);
  const busy = failure('busy', NAME, { why: 'The host’s daemon said: “Another Postbox is attached.”' });
  fake.set(id, { state: 'failed', failure: { kind: 'busy', message: busy.message, next: busy.next, retry: false } });
  await openHosts(page, app);
  const opener = card(page, NAME).getByRole('button', { name: 'Take over…' });
  await opener.click();
  const confirm = page.getByRole('alertdialog', { name: `Take over ${NAME}?` });
  const step = await holdAnswers(page, '**/api/hosts/*/retry', (r) => r.method() === 'POST');
  await confirm.getByRole('button', { name: 'Take over', exact: true }).focus();
  await page.keyboard.press('Enter');
  await step.fetched;
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(opener, 'focus goes back to what opened it').toBeFocused();
  await page.getByRole('tab', { name: 'Hosts' }).focus();
  step.release();
  await expect(page.locator('#live'), 'it says so').toHaveText(`Taking over ${NAME}`);
  await focusIs(page, 'tab: Hosts');
});
