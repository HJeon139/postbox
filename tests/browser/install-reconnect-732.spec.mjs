// Install this Postbox and reconnect (#732): a reply whose turn failed because this Postbox’s version isn’t on its host
// offers it, by the failure’s kind the runtime recorded on the reply. A reply that failed as version, and an agent’s
// reply whose words quote the label, offer nothing. The action opens the install confirm, which installs through the
// reply’s route and sends it again; an install that fails shows the installer’s reason in the confirm, and its kind, in
// Postbox’s words, on the reply.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { freshHost, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('install-reconnect-732'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const NAME = 'build.example.com';
const LABEL = 'Install this Postbox and reconnect';

/**
 * A conversation with the person’s message and three of @researcher’s replies: one that failed as not installed on the
 * host, one that failed as version there, and a failed reply whose words quote the label. @param {string} title
 */
function room(title) {
  const { rt, store } = app;
  const hostId = freshHost(app, fake, NAME);
  const researcher = Object.values(store.state.personas).find((p) => p.handle === 'researcher');
  const t = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title, personaIds: [researcher.id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  const reply = (/** @type {any} */ o) => arrange.post(rt, t.id, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, ...o });
  arrange.post(rt, t.id, { kind: 'user', text: 'Count the lines, please.' });
  // Failed too, so its callout is drawn, with no failure recorded: its words alone quote the label.
  const quoted = reply({ text: `Press “${LABEL}” below to fix me.`, status: 'failed', error: `Claude Code exited with code 1. ${LABEL}.` });
  const version = reply({
    text: '',
    status: 'failed',
    error: `The Postbox daemon on ${NAME} speaks another version of the protocol.`,
    remote: { hostId, failure: 'version' },
  });
  const missing = reply({
    text: '',
    status: 'failed',
    error: `This Postbox’s host program isn’t installed on ${NAME}.`,
    remote: { hostId, failure: 'not-installed' },
  });
  return { t, hostId, quoted, version, missing };
}

/** A reply in the room. @param {import('@playwright/test').Page} page @param {any} it */
const replyOf = (page, it) => page.locator(`#main [data-key="${it.id}"]`);

for (const width of [375, 1280])
  test(`only the reply that failed as not installed offers the install, and it installs and sends it again (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const r = room(`Install ${width}`);
    await page.goto(`${app.origin}/#/t/${r.t.id}`);
    await synced(page, app);
    await expect(page.getByRole('button', { name: LABEL })).toHaveCount(1);
    await expect(replyOf(page, r.missing).locator('.callout').getByRole('button')).toHaveText([LABEL, 'Retry', 'Dismiss']);
    await expect(replyOf(page, r.version).getByRole('button', { name: LABEL })).toHaveCount(0);
    await expect(replyOf(page, r.quoted)).toContainText(LABEL);
    await expect(replyOf(page, r.quoted).locator('.callout').getByRole('button')).toHaveText(['Retry', 'Dismiss']);

    const posted = page.waitForRequest((q) => q.method() === 'POST' && new URL(q.url()).pathname.endsWith(`/items/${r.missing.id}/install`));
    await replyOf(page, r.missing).getByRole('button', { name: LABEL }).click();
    const confirm = page.getByRole('alertdialog', { name: `Install Postbox on ${NAME}?` });
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('~/.postbox-remote/', { timeout: 5000 });
    expect(
      fake.calls.filter((c) => c[0] === 'install'),
      'nothing installs before the confirm',
    ).toEqual([]);
    await confirm.locator('#ho-install-go').click();
    await posted;
    await expect(confirm).toBeHidden();
    expect(fake.calls.filter((c) => c[0] === 'install')).toEqual([['install', r.hostId]]);
    await expect.poll(() => app.store.item(r.t.id, r.missing.id).status, { message: 'the reply is sent again' }).toBe('retried');
    await expect(replyOf(page, r.missing)).toContainText('Retried below');
    await expect(page.getByRole('button', { name: LABEL })).toHaveCount(0);
  });

test('an install that fails shows the installer’s reason in the confirm and Postbox’s on the reply, which still offers it', async ({ page }) => {
  const r = room('Install fails');
  fake.installError = Object.assign(new Error(`Postbox couldn’t install its host program on ${NAME}: checksums did not match.`), {
    name: 'SshFailure',
    kind: 'failed',
    next: 'Install again; if it fails the same way, reinstall Postbox here.',
  });
  allowPageError(page, /502|checksums/);
  await page.goto(`${app.origin}/#/t/${r.t.id}`);
  await synced(page, app);
  await replyOf(page, r.missing).getByRole('button', { name: LABEL }).click();
  const confirm = page.getByRole('alertdialog', { name: `Install Postbox on ${NAME}?` });
  await confirm.locator('#ho-install-go').click();
  await expect(confirm).toContainText('checksums did not match');
  await page.keyboard.press('Escape');
  await expect(replyOf(page, r.missing)).toContainText(
    'The install didn’t finish: The install failed on the host, or ssh failed on the way there. Install again.',
  );
  await expect(replyOf(page, r.missing)).not.toContainText('checksums');
  expect(JSON.stringify(app.store.item(r.t.id, r.missing.id)), 'the installer’s words aren’t kept').not.toContain('checksums');
  await expect(replyOf(page, r.missing).getByRole('button', { name: LABEL })).toHaveCount(1);
  expect(app.store.item(r.t.id, r.missing.id).status).toBe('failed');
});

test('an install whose reply was retried meanwhile says it installed, and why the reply wasn’t sent again from it', async ({ page }) => {
  const r = room('Retried meanwhile');
  const install = fake.install;
  // The person’s Retry, in another tab, sends the reply while Postbox installs.
  fake.install = async (/** @type {string} */ id) => {
    const done = await install.call(fake, id);
    await app.rt.retry(r.t.id, r.missing.id);
    return done;
  };
  try {
    await page.goto(`${app.origin}/#/t/${r.t.id}`);
    await synced(page, app);
    await replyOf(page, r.missing).getByRole('button', { name: LABEL }).click();
    const confirm = page.getByRole('alertdialog', { name: `Install Postbox on ${NAME}?` });
    await confirm.locator('#ho-install-go').click();
    await expect(confirm).toBeHidden();
    await expect(page.getByText(`Installed Postbox on ${NAME}`)).toBeVisible();
    await expect(page.getByText('That reply is already being retried.', { exact: false })).toBeVisible();
    await expect(replyOf(page, r.missing)).toContainText('Retried below');
    expect(app.store.item(r.t.id, r.missing.id).status).toBe('retried');
  } finally {
    fake.install = install;
  }
});
