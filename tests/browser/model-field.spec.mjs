// The Model field asks the backend’s own harness for its models when the sheet opens (server/model-lists.mjs), so
// Postbox assumes no list of its own, and whatever the person types goes to the harness as its --model.
import { expect, test } from '@playwright/test';
import { AGY_CAPABILITIES } from '../../server/adapters/antigravity-cli.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

let app;
test.beforeAll(async () => {
  app = await startPostbox('model-field');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** A backend whose harness answers each listing with listed, counting the asks. */
function backend(name, listed, capabilities = {}) {
  const fake = {
    name,
    capabilities,
    asked: 0,
    async listModels() {
      fake.asked++;
      return listed;
    },
    deliver: async () => {},
  };
  arrange.withAdapter(app.rt, fake);
  return fake;
}

async function openNewAgent(page) {
  await page.goto(`${app.origin}/#/t/${Object.keys(app.store.state.threads)[0]}`);
  await synced(page, app);
  await page.getByRole('button', { name: 'Add a file, an agent or a command' }).click();
  await page.getByRole('menuitem', { name: /From a boilerplate/ }).click();
  return page.getByRole('dialog');
}

const TIERS = ['Newest Opus', 'Newest Sonnet', 'Newest Haiku'];
const suggested = (sheet) => sheet.locator('datalist option').evaluateAll((options) => options.map((o) => /** @type {HTMLOptionElement} */ (o).value));

test('the sheet suggests the tiers and what the harness lists, starts on the newest Opus, and a typed model is what the agent runs', async ({ page }) => {
  const claude = backend('claude-code', ['claude-opus-6', 'claude-sonnet-6']);
  backend('kiro-cli', ['auto', 'gpt-5.6']);
  const sheet = await openNewAgent(page);
  const model = sheet.getByLabel('Model', { exact: true });
  await test.step('the harness’s list, asked once, with no model of Postbox’s own', async () => {
    await expect.poll(() => suggested(sheet)).toEqual([...TIERS, 'claude-opus-6', 'claude-sonnet-6']);
    await expect.soft(model).toHaveValue('Newest Opus');
    await expect.soft(sheet.locator('[data-model-ran]')).toHaveText('Newest Opus is claude-opus-6 here now.');
    await expect.soft(sheet.locator('[data-model-help]')).toHaveCount(0);
    expect.soft(claude.asked).toBe(1);
  });
  await test.step('switching backend asks the new one, and a model typed after that, listed or not, is what the persona runs', async () => {
    await sheet.getByLabel('Backend', { exact: true }).selectOption('kiro-cli');
    await expect.poll(() => suggested(sheet)).toEqual(['auto', 'gpt-5.6']);
    await expect.soft(model).toHaveValue('auto');
    await model.fill('my-gateway/claude-custom');
    await sheet.getByLabel('Name', { exact: true }).fill('custom-model');
    await sheet.getByRole('button', { name: 'Create agent', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect.poll(() => arrange.persona(app.rt, 'custom-model')?.model).toBe('my-gateway/claude-custom');
    expect.soft(arrange.persona(app.rt, 'custom-model')?.backend).toBe('kiro-cli');
  });
});

test('when the harness can’t list its models, the field says so and still takes the model you type', async ({ page }) => {
  backend('claude-code', []);
  const sheet = await openNewAgent(page);
  const help = sheet.locator('[data-model-help]');
  await expect(help).toHaveText(/Claude Code didn’t list its models/);
  await expect.soft(sheet.getByLabel('Model', { exact: true })).toHaveAccessibleDescription(/didn’t list its models/);
  await sheet.getByLabel('Model', { exact: true }).fill('claude-typed-1');
  await sheet.getByLabel('Name', { exact: true }).fill('typed-model');
  await sheet.getByRole('button', { name: 'Create agent', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect.poll(() => arrange.persona(app.rt, 'typed-model')?.model).toBe('claude-typed-1');
});

test('#390 a new agent starts on its backend’s default tier: Neon on Antigravity, even after a Claude model it lists, and Astra on Codex', async ({ page }) => {
  backend('claude-code', ['claude-opus-6']);
  const agyListed = ['claude-sonnet-9', 'gemini-8-neon-high', 'gemini-9-neon-medium', 'gemini-9-carbon-high'];
  backend('antigravity-cli', agyListed, { ...AGY_CAPABILITIES, models: agyListed });
  backend('codex', ['gpt-9-terra', 'auto'], { models: ['gpt-9-terra', 'auto'] });
  const sheet = await openNewAgent(page);
  const model = sheet.getByLabel('Model', { exact: true });
  const line = sheet.locator('[data-model-ran]');
  await test.step('Antigravity starts on its newest Neon, and offers only the tiers it lists', async () => {
    await sheet.getByLabel('Backend', { exact: true }).selectOption('antigravity-cli');
    await expect.poll(() => suggested(sheet)).toEqual(['Newest Carbon', 'Newest Neon', ...agyListed]);
    await expect(model).toHaveValue('Newest Neon');
    await expect(line).toHaveText('Newest Neon is gemini-9-neon-medium here now.');
  });
  await test.step('Codex starts on its high tier, and says what runs where Astra isn’t listed', async () => {
    await sheet.getByLabel('Backend', { exact: true }).selectOption('codex');
    await expect.poll(() => suggested(sheet)).toEqual(['Newest Terra', 'gpt-9-terra', 'auto']);
    await expect(model).toHaveValue('Newest Astra');
    await expect(line).toHaveText('No Astra is listed here, so this runs gpt-9-terra.');
    await expect.soft(sheet.locator('datalist option[value="auto"]')).toHaveAttribute('label', 'Codex’s default');
  });
});

/** Opens an agent’s sheet, as its row in Settings does. */
async function openAgent(page, id) {
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate((at) => import('/app/js/sheets.mjs').then((m) => m.openSettings('personas', at)), id);
  return page.getByRole('dialog');
}

test('#2980 a tier is picked by its name, saved, and shown in the agent’s row with the version that answered last', async ({ page }) => {
  backend('claude-code', ['claude-opus-8-1', 'claude-sonnet-8-2']);
  const p = app.rt.createPersona({ handle: 'tiered', backend: 'claude-code', model: 'claude-opus-7-9' });
  const t = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: 'Tiers', personaIds: [p.id] });
  const sheet = await openAgent(page, p.id);
  const model = sheet.getByLabel('Model', { exact: true });
  const line = sheet.locator('[data-model-ran]');
  await test.step('each tier says which model it means now, and Haiku, which isn’t listed, says none', async () => {
    await expect.poll(() => suggested(sheet)).toEqual([...TIERS, 'claude-opus-8-1', 'claude-sonnet-8-2']);
    const labels = await sheet.locator('datalist option').evaluateAll((all) => all.slice(0, 3).map((o) => o.getAttribute('label')));
    expect(labels).toEqual(['Opus 8.1 now', 'Sonnet 8.2 now', null]);
    await expect(model).toHaveValue('claude-opus-7-9');
  });
  await test.step('typed or picked, its name sets the tier, and nothing below the field moves', async () => {
    const save = sheet.getByRole('button', { name: 'Save', exact: true });
    const before = await save.boundingBox();
    await model.fill('newest sonnet');
    await expect(line).toHaveText('Newest Sonnet is Sonnet 8.2 here now.');
    await model.fill('Newest Opus');
    await expect(line).toHaveText('Newest Opus is Opus 8.1 here now.');
    expect(await save.boundingBox()).toEqual(before);
    await save.click();
    await expect.poll(() => arrange.persona(app.rt, 'tiered')?.modelTier).toEqual({ tier: 'high', filled: 'opus' });
  });
  await test.step('the row says the tier, then the version that answered, to a screen reader too', async () => {
    await page.goto(`${app.origin}/#/t/${t.id}`);
    await synced(page, app);
    const row = page.locator('.rail .agent-row').filter({ hasText: 'tiered' }).locator('.agent-btn');
    await expect(row.locator('.agent-model')).toHaveText(' · Newest Opus');
    const se = arrange.agentIn(app.rt, t.id);
    arrange.setSession(app.rt, se.id, { lastModel: 'claude-opus-8-1', askedModel: 'opus', lastEffort: 'medium' });
    await expect(row.locator('.agent-model')).toHaveText(' · Newest Opus (8.1)');
    await expect(row).toHaveAccessibleName(/Newest Opus \(8\.1\).*medium effort/);
    arrange.setSession(app.rt, se.id, { lastModel: 'claude-opus-9-1', askedModel: 'opus' });
    await expect(row, 'a tier that moved').toHaveText(/Newest Opus \(9\.1\)/);
    await expect(row).not.toContainText('not Newest');
  });
});

test('#2980 a new agent’s tier stays when another model answered there last, and is offered though its version isn’t listed', async ({ page }) => {
  backend('claude-code', ['claude-sonnet-8-2']);
  app.rt.adapters.models.runs.record('claude-code', 'claude-sonnet-8-2', 'answered');
  const sheet = await openNewAgent(page);
  await expect.poll(() => suggested(sheet)).toEqual([...TIERS, 'claude-sonnet-8-2']);
  await expect(sheet.getByLabel('Model', { exact: true })).toHaveValue('Newest Opus');
  await expect(sheet.locator('[data-model-ran]')).toHaveText('');
  await sheet.getByLabel('Name', { exact: true }).fill('fresh');
  await sheet.getByRole('button', { name: 'Create agent', exact: true }).click();
  await expect.poll(() => arrange.persona(app.rt, 'fresh')?.modelTier).toEqual({ tier: 'high', filled: 'opus' });
});
