// #2118: the Context window field appears only for Codex personas (both Settings and New agent sheets), loads and
// preserves the saved value across unrelated saves, disappears when switching off Codex, and the room shows only the
// window Codex actually reports rather than inferring it from the model name.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

let app;
test.beforeAll(async () => {
  app = await startPostbox('codex-context-window');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

function registerBackends() {
  arrange.withAdapter(app.rt, {
    name: 'codex',
    capabilities: { remote: false },
    async listModels() {
      return ['auto', 'openai.gpt-6-sol', 'gpt-5.6-luna'];
    },
    deliver: async () => {},
  });
  arrange.withAdapter(app.rt, {
    name: 'claude-code',
    capabilities: { remote: false },
    async listModels() {
      return ['claude-opus-5-5'];
    },
    deliver: async () => {},
  });
}

test('#2118: Settings sheet loads, saves and preserves Codex context window, and room shows reported window', async ({ page }) => {
  registerBackends();
  const projectId = Object.keys(app.store.state.projects)[0];
  const p = app.rt.createPersona({ handle: 'sol', backend: 'codex', model: 'openai.gpt-6-sol' });
  const thread = app.rt.createThread({ projectId, title: 'Codex context', personaIds: [p.id] });
  const se = Object.values(app.store.state.sessions).find((s) => s.threadId === thread.id && s.personaId === p.id);

  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);

  const row = page.locator(`#agent-row-${se.id}`);
  await expect(row).toBeVisible();
  await expect(row).not.toContainText('context');

  // Save Extended (1.05M tokens) on Codex persona.
  await row.click();
  let sheet = page.getByRole('dialog');
  let cw = sheet.getByLabel('Context window', { exact: true });
  await expect(cw).toHaveValue('');
  await cw.selectOption('1050000');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => app.rt.personas.get(p.id)?.contextWindow).toBe(1_050_000);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await synced(page, app);

  // Reopen Settings: select loads 1050000, and saving an unrelated change preserves contextWindow.
  await row.click();
  sheet = page.getByRole('dialog');
  cw = sheet.getByLabel('Context window', { exact: true });
  await expect(cw).toHaveValue('1050000');
  await sheet.locator('#pe-d').fill('Updated description');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => app.rt.personas.get(p.id)?.description).toBe('Updated description');
  expect(app.rt.personas.get(p.id)?.contextWindow).toBe(1_050_000);
  await sheet.getByRole('button', { name: 'Close' }).click();

  // Still not inferred before a turn reports it; displays only what Codex reports.
  await expect(row).not.toContainText('context');
  app.rt.sessions.update(se.id, { lastModel: 'openai.gpt-6-sol', lastContextWindow: 258_400 });
  await expect(row).toContainText('258k context');
  app.rt.sessions.update(se.id, { lastContextWindow: 1_050_000 });
  await expect(row).toContainText('1.05M context');
});

test('#2118: Context window field is hidden for non-Codex personas and disappears when switching off Codex', async ({ page }) => {
  registerBackends();
  const projectId = Object.keys(app.store.state.projects)[0];
  const p = app.rt.createPersona({ handle: 'sol_sw', backend: 'codex', model: 'openai.gpt-6-sol' });
  const cl = app.rt.createPersona({ handle: 'cl_ref', backend: 'claude-code', model: 'claude-opus-5-5' });
  const thread = app.rt.createThread({ projectId, title: 'Codex switch', personaIds: [p.id, cl.id] });
  const se = Object.values(app.store.state.sessions).find((s) => s.threadId === thread.id && s.personaId === p.id);
  const seCl = Object.values(app.store.state.sessions).find((s) => s.threadId === thread.id && s.personaId === cl.id);

  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);

  await page.locator(`#agent-row-${seCl.id}`).click();
  let sheet = page.getByRole('dialog');
  await expect(sheet.getByLabel('Context window', { exact: true })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Close' }).click();

  await page.locator(`#agent-row-${se.id}`).click();
  sheet = page.getByRole('dialog');
  await expect(sheet.getByLabel('Context window', { exact: true })).toHaveCount(1);
  await sheet.getByLabel('Backend', { exact: true }).selectOption('claude-code');
  await expect(sheet.getByLabel('Context window', { exact: true })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Close' }).click();
});

test('#2118: New agent sheet sends Codex context window on create and hides it on other backends', async ({ page }) => {
  registerBackends();
  const threadId = Object.keys(app.store.state.threads)[0];
  await page.goto(`${app.origin}/#/t/${threadId}`);
  await synced(page, app);

  await page.getByRole('button', { name: 'Add a file, an agent or a command' }).click();
  await page.getByRole('menuitem', { name: /From a boilerplate/ }).click();
  const sheet = page.getByRole('dialog');
  await sheet.locator('#na-h').fill('solnew');
  await sheet.getByLabel('Backend', { exact: true }).selectOption('claude-code');
  await expect(sheet.getByLabel('Context window', { exact: true })).toHaveCount(0);
  await sheet.getByLabel('Backend', { exact: true }).selectOption('codex');
  // Extended is offered for every Codex model, `auto` included (owner decision, 10 Dec 2026).
  const cw = sheet.getByLabel('Context window', { exact: true });
  await expect(cw).toHaveValue('');
  await cw.selectOption('1050000');
  await sheet.getByRole('button', { name: 'Create agent' }).click();
  await expect.poll(() => Object.values(app.store.state.personas).find((x) => x.handle === 'solnew')?.contextWindow).toBe(1_050_000);
});
