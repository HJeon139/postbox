// The Model field’s “Try it” (#1977, server/model-try.mjs): a press sends the model in the field one short turn, and the
// field says how it ended. The backends are fakes whose answer the spec holds: no CLI and no model runs.
import { expect, test } from '@playwright/test';
import { withQuota } from '../../server/harness-failure.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';
import { axe, overflowing } from './remote-hosts.mjs';

let app;
test.beforeAll(async () => {
  app = await startPostbox('model-try');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const REFUSED = 'API Error: 403 anthropic.claude-opus-5-5 is not available for this account';
let n = 0;

/** A Claude Code that lists models and holds each try until the spec ends it, and an agent on it whose sheet is open. */
async function openAgent(page, { model = 'claude-opus-5-5', models = ['claude-opus-5-5', 'claude-sonnet-5-5'] } = {}) {
  /** @type {{ model: string, answer: () => void, fail: (e: Error) => void }[]} */
  const tries = [];
  arrange.withAdapter(app.rt, {
    name: 'claude-code',
    capabilities: {},
    listModels: async () => models,
    deliver: async () => {},
    tryModel: (tried) => new Promise((answer, fail) => tries.push({ model: tried, answer: () => answer(undefined), fail })),
  });
  const persona = app.rt.createPersona({ handle: `tries-${++n}`, backend: 'claude-code', model });
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate((id) => import('/app/js/sheets.mjs').then((m) => m.openSettings('personas', id)), persona.id);
  const sheet = page.getByRole('dialog');
  await expect(sheet.locator('#pe-models option')).not.toHaveCount(0);
  const tryIt = sheet.getByRole('button', { name: 'Try it', exact: true });
  return { sheet, tries, tryIt, field: sheet.getByLabel('Model', { exact: true }), line: sheet.locator('[data-model-ran]') };
}
/** The models suggested, after the tiers (model-field.spec.mjs), and what each says beside its name. */
const marks = (sheet) =>
  sheet
    .locator('#pe-models option')
    .evaluateAll((all) => all.map((o) => [/** @type {HTMLOptionElement} */ (o).value, o.getAttribute('label')]).filter(([id]) => !id?.startsWith('Newest')));

test('a press tries the model in the field once, says how it ended, and orders the suggestions by it', async ({ page }) => {
  const { sheet, tries, tryIt, field, line } = await openAgent(page);
  await test.step('nothing runs until the press, and the button says what it does', async () => {
    await expect(tryIt).toHaveAccessibleDescription(
      'Try it sends the model one short message here and says whether it answered. It uses a little of your Claude Code usage.',
    );
    expect(tries).toHaveLength(0);
    // Right under the field, with the result after it, so the room kept for a reason is never above words.
    const [help, result] = await Promise.all([sheet.locator('#pe-m-try-help').boundingBox(), line.boundingBox()]);
    expect(result?.y).toBeGreaterThan(Number(help?.y));
  });
  await test.step('while it runs the line says so, and more presses start nothing', async () => {
    await tryIt.click();
    await expect(line).toHaveText('Trying claude-opus-5-5 here…');
    await expect(tryIt).toHaveAttribute('aria-disabled', 'true');
    await tryIt.click({ force: true });
    await tryIt.press('Enter');
    await expect.poll(() => tries.map((t) => t.model)).toEqual(['claude-opus-5-5']);
  });
  const save = sheet.getByRole('button', { name: 'Save', exact: true });
  await test.step('a refusal is said with the harness’s words, marks the model and puts it last, and moves nothing below', async () => {
    await settled(page);
    const before = await save.boundingBox();
    tries[0].fail(new Error(REFUSED));
    await expect(line).toHaveText(`This model’s last turn here failed before its first step, just now: ${REFUSED}.`);
    await expect(tryIt).toHaveAttribute('aria-disabled', 'false');
    await expect(tryIt).toBeFocused();
    expect(await marks(sheet)).toEqual([
      ['claude-sonnet-5-5', null],
      ['claude-opus-5-5', 'failed just now'],
    ]);
    await settled(page);
    expect(await save.boundingBox(), 'Save where it was before the answer').toEqual(before);
    await expect(field).toHaveValue('claude-opus-5-5');
  });
  await test.step('a typed model that answers comes first', async () => {
    await field.fill('my-gateway/sonnet'.replace('/', '.'));
    await tryIt.click();
    await expect.poll(() => tries.length).toBe(2);
    tries[1].answer();
    await expect(line).toHaveText('This model’s last turn here answered, just now.');
    expect((await marks(sheet))[0]).toEqual(['my-gateway.sonnet', 'answered just now']);
  });
  await test.step('the next sheet knows it', async () => {
    const next = await openAgent(page);
    await expect(next.line).toHaveText(/failed before its first step, just now: .* It may run now\. Try it to find out\.$/);
    expect((await marks(next.sheet)).map(([id]) => id)).toEqual(['my-gateway.sonnet', 'claude-sonnet-5-5', 'claude-opus-5-5']);
  });
});

test('an end that says nothing of the model says why, and marks nothing', async ({ page }) => {
  const { sheet, tries, tryIt, field, line } = await openAgent(page, { model: 'claude-fable-5-2', models: ['claude-fable-5-2'] });
  const before = await marks(sheet);
  await tryIt.click();
  await expect.poll(() => tries.length).toBe(1);
  tries[0].fail(withQuota(new Error('You’ve hit your weekly limit.'), { until: null }));
  await expect(line).toHaveText('Postbox couldn’t tell whether this model runs here. You’ve hit your weekly limit.');
  expect(await marks(sheet)).toEqual(before);
  await field.fill('');
  await tryIt.click();
  await expect(line).toHaveText('Type a model’s ID first.');
  expect(tries).toHaveLength(1);
});

test('what they type while a try runs stays, caret and all, and the line is about the model in the field', async ({ page }) => {
  const { sheet, tries, tryIt, field, line } = await openAgent(page, { model: 'claude-haiku-5-5' });
  await tryIt.click();
  await expect.poll(() => tries.length).toBe(1);
  await field.fill('claude-son');
  await expect(line).toHaveText('');
  await field.press('ArrowLeft');
  tries[0].answer();
  await expect.poll(async () => (await marks(sheet)).find(([id]) => id === 'claude-haiku-5-5')?.[1]).toBe('answered just now');
  await expect(line).toHaveText('');
  await page.keyboard.type('X');
  await expect(field).toHaveValue('claude-soXn');
  await field.fill('claude-haiku-5-5');
  await expect(line).toHaveText('This model’s last turn here answered, just now.');
});

test('#2980 Try it on a tier tries the model it means now, by the name its harness takes, and the line names the tier', async ({ page }) => {
  const { tries, tryIt, field, line } = await openAgent(page, { model: 'high', models: ['claude-opus-8-1', 'claude-sonnet-8-2'] });
  await expect(field).toHaveValue('Newest Opus');
  await tryIt.click();
  await expect(line).toHaveText('Newest Opus is Opus 8.1 here now. Trying Newest Opus here…');
  await expect.poll(() => tries.map((t) => t.model)).toEqual(['opus']);
  tries[0].answer();
  await expect(line).toHaveText('Newest Opus is Opus 8.1 here now. This model’s last turn here answered, just now.');
  await expect(field).toHaveValue('Newest Opus');
});

test('the field and its button fit a phone, and axe finds nothing', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { tries, tryIt, line } = await openAgent(page);
  await tryIt.click();
  await expect.poll(() => tries.length).toBe(1);
  tries[0].fail(new Error(REFUSED));
  await expect(line).toHaveText(/failed before its first step/);
  expect(await overflowing(page, '[role="dialog"] .field *')).toEqual([]);
  expect(await axe(page)).toEqual([]);
});
