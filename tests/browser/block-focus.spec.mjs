// #2241: an agent’s update to a block that asks the person something keeps the person’s focus on the control they
// were on, so the next key goes to it. A choice’s option, a confirm’s button or a form’s Send button fell to the page,
// since a redraw kept focus only on a control with an id (#739). The review’s own controls are held in
// review-stability.spec.mjs (#2208).

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let asker;
test.beforeAll(async () => {
  app = await startPostbox('block-focus');
  arrange.withAdapter(app.rt, { name: 'mock', async deliver() {} });
  asker = app.rt.createPersona({ handle: 'asker' });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

const choice = (prompt, multiple = false) => ({
  id: 'pick',
  type: 'choice',
  version: 1,
  title: 'Which bucket?',
  fallback: 'Which bucket?',
  prompt,
  multiple,
  options: [
    { id: 'default', label: 'The default' },
    { id: 'new', label: 'A new one' },
    { id: 'old', label: 'The old one' },
  ],
});
const confirm = (statement) => ({
  id: 'go',
  type: 'confirm',
  version: 1,
  title: 'Delete the bucket?',
  fallback: 'Delete the bucket?',
  statement,
  confirmLabel: 'Delete it',
  cancelLabel: 'Keep it',
});
const form = (prompt) => ({
  id: 'name',
  type: 'form',
  version: 1,
  title: 'Name the bucket',
  fallback: 'Name the bucket',
  prompt,
  fields: [
    { id: 'bucket', label: 'Bucket name', kind: 'text' },
    { id: 'public', label: 'Public', kind: 'toggle' },
  ],
});

let n = 0;
/** Shows the block in a conversation of its own, and returns its tools and its block on the page. */
async function shown(page, block) {
  const { rt } = app;
  const thread = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title: `Block focus ${++n}`, personaIds: [asker.id] });
  const tools = rt.toolsFor(arrange.agentIn(rt, thread.id).id);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  tools.show_block({ block });
  await expect.poll(() => rt.store.items(thread.id).some((i) => i.kind === 'block' && i.block.id === block.id)).toBe(true);
  const id = rt.store.items(thread.id).find((i) => i.kind === 'block' && i.block.id === block.id).id;
  const el = page.locator(`[data-block-item="${id}"]`);
  await expect(el).toBeVisible();
  return { tools, el };
}

/** Updates the block from the agent’s side and waits for the page to draw it, and a frame after. */
async function updated(page, s, block, text) {
  s.tools.update_block({ block });
  await expect(s.el).toContainText(text);
  await synced(page, app);
  await frames(page);
}

const cases = [
  {
    kind: 'a single choice’s option',
    block: choice('Pick one.'),
    next: choice('Pick one. The old one is empty.'),
    text: 'The old one is empty',
    control: (el) => el.getByRole('radio', { name: 'A new one' }),
  },
  {
    kind: 'a multiple choice’s option',
    block: choice('Pick any.', true),
    next: choice('Pick any. The old one is empty.', true),
    text: 'The old one is empty',
    control: (el) => el.getByRole('button', { name: 'The old one' }),
  },
  {
    kind: 'a choice’s Send button',
    block: choice('Pick one.'),
    next: choice('Pick one. The old one is empty.'),
    text: 'The old one is empty',
    control: (el) => el.getByRole('button', { name: 'Send choice' }),
  },
  {
    kind: 'a confirm’s cancel button',
    block: confirm('This deletes **logs**.'),
    next: confirm('This deletes **logs** and **backups**.'),
    text: 'backups',
    control: (el) => el.getByRole('button', { name: 'Keep it' }),
  },
  {
    kind: 'a form’s toggle',
    block: form('Name it.'),
    next: form('Name it. Lowercase only.'),
    text: 'Lowercase only',
    control: (el) => el.getByRole('switch', { name: 'Public' }),
  },
  {
    kind: 'a form’s Send button',
    block: form('Name it.'),
    next: form('Name it. Lowercase only.'),
    text: 'Lowercase only',
    control: (el) => el.getByRole('button', { name: 'Send form' }),
  },
];

for (const c of cases) {
  test(`an agent’s update keeps focus on ${c.kind}`, async ({ page }) => {
    const s = await shown(page, c.block);
    const control = c.control(s.el);
    await control.focus();
    await updated(page, s, c.next, c.text);
    await expect(c.control(s.el)).toBeFocused();
  });
}

test('an agent’s update keeps focus and the caret in a form’s text field, and the next key lands there', async ({ page }) => {
  const s = await shown(page, form('Name it.'));
  const field = s.el.getByRole('textbox', { name: 'Bucket name' });
  await field.click();
  await page.keyboard.type('my-bucket');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await updated(page, s, form('Name it. Lowercase only.'), 'Lowercase only');
  await expect.soft(field, 'its focus').toBeFocused();
  expect.soft(await field.evaluate((f) => /** @type {HTMLInputElement} */ (f).selectionStart), 'its caret').toBe(6);
  await page.keyboard.type('X');
  await expect.soft(field, 'the next key goes in at the caret').toHaveValue('my-bucXket');
});

test('focus on a choice’s option stays on that option when the agent adds one above it', async ({ page }) => {
  const s = await shown(page, choice('Pick one.'));
  await s.el.getByRole('radio', { name: 'A new one' }).focus();
  const next = choice('Pick one. Or a shared one.');
  next.options.unshift({ id: 'shared', label: 'A shared one' });
  await updated(page, s, next, 'A shared one');
  await expect(s.el.getByRole('radio', { name: 'A new one' }), 'a key would pick another option').toBeFocused();
});

test('an agent’s update leaves focus the person put elsewhere where it is', async ({ page }) => {
  const s = await shown(page, confirm('This deletes **logs**.'));
  await s.el.getByRole('button', { name: 'Keep it' }).focus();
  const composer = page.locator('#composer-input');
  await composer.focus();
  await updated(page, s, confirm('This deletes **logs** and **backups**.'), 'backups');
  await expect(composer).toBeFocused();
});
