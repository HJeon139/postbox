// The composer’s quota line when a host is signed in to the same account as this computer (#2484;
// designs/architecture/adapters.md, “Quota: each backend’s usage, in the composer”): the two places share one bar, and
// a host on another account keeps its own. In the owner’s room, a host on this computer’s Claude and Codex accounts
// showed every bar twice, with the same figures. Figures and fingerprints are made up.

import { expect, test } from '@playwright/test';
import { learnAccount } from '../../server/quota-accounts.mjs';
import { recordQuota } from '../../server/quota-usage.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
const resetsAt = Date.now() + 3 * 3_600_000;
test.beforeAll(async () => {
  app = await startPostbox('quota-line-accounts');
  // Fake harnesses, so agents can be made on them; none runs a turn here.
  for (const name of ['claude-code', 'codex']) arrange.withAdapter(app.rt, { name, folderFor: async () => app.root, async deliver() {} });
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const line = (page) => page.locator('.composer .quota-line');

/** A place’s usage, as its harness last reported it. @param {string} backend @param {string | null} host @param {number} used */
function report(backend, host, used) {
  const id = host ? `${backend}@${host}` : backend;
  app.store.emit('quota', { id, backend, host, status: 'ok', windows: [{ name: '7 d', used, resetsAt }], seenAt: Date.now() });
  return id;
}

test('#2484 a host on this computer’s account shares its bar; a host on another account keeps its own', async ({ page }) => {
  const host = app.rt.addHost({ name: 'ec2-builder' }).id;
  const persona = (/** @type {string} */ handle, /** @type {string} */ backend, /** @type {boolean} */ there) => {
    const p = app.rt.createPersona({ handle, backend });
    // On a host, set through the store: no harness runs here.
    if (there) app.store.emit('persona', { ...app.store.state.personas[p.id], remote: { hostId: host } });
    return p;
  };
  const agents = [persona('mac', 'claude-code', false), persona('ec2', 'claude-code', true), persona('macx', 'codex', false), persona('ec2x', 'codex', true)];
  const t = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: 'Accounts', personaIds: agents.map((p) => p.id) });
  const keys = [report('claude-code', null, 0.12), report('claude-code', host, 0.12), report('codex', null, 0.55), report('codex', host, 0.3)];
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(line(page).getByRole('meter'), 'before their accounts are read, a bar per place').toHaveCount(4);

  // Claude Code on both is one account; Codex on the host is another.
  for (const [key, account] of keys.map((k, i) => [k, ['a', 'a', 'b', 'c'][i].repeat(64)])) learnAccount(app.rt, key, account);
  await expect(line(page).getByRole('meter')).toHaveCount(3);
  const claude = line(page).getByRole('meter', { name: /^Claude Code/ });
  await expect(claude, 'one Claude Code bar, labeled as this computer’s').toHaveCount(1);
  await expect(claude).toHaveAttribute('aria-label', 'Claude Code quota');
  await expect(claude).toHaveAttribute('aria-valuenow', '12');
  await expect(line(page).getByRole('meter', { name: 'Codex quota' })).toHaveAttribute('aria-valuenow', '55');
  await expect(line(page).getByRole('meter', { name: 'Codex on ec2-builder quota' })).toHaveAttribute('aria-valuenow', '30');

  // A report from the host’s agent now lands on the shared bar.
  const there = Object.values(app.store.state.sessions).find((se) => se.personaId === agents[1].id && se.threadId === t.id);
  recordQuota(app.rt, there, { status: 'ok', windows: [{ name: '7 d', used: 0.2, resetsAt }] });
  await expect(claude).toHaveAttribute('aria-valuenow', '20');
  await expect(page.locator('.agent-row')).toHaveCount(4);
});
