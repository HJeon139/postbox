// #2241: an agent’s update to a block keeps the person’s focus on the control they were on, so the next key goes to
// it. A choice’s option, a confirm’s button, a form’s Send, a table’s row action or a card’s action fell to the page,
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
const confirm = (statement, confirmLabel = 'Delete it') => ({
  id: 'go',
  type: 'confirm',
  version: 1,
  title: 'Delete the bucket?',
  fallback: 'Delete the bucket?',
  statement,
  confirmLabel,
  cancelLabel: 'Keep it',
});
const form = (prompt, submitLabel = undefined) => ({
  id: 'name',
  type: 'form',
  version: 1,
  title: 'Name the bucket',
  fallback: 'Name the bucket',
  prompt,
  submitLabel,
  fields: [
    { id: 'bucket', label: 'Bucket name', kind: 'text' },
    { id: 'public', label: 'Public', kind: 'toggle' },
  ],
});

const table = (rows) => ({
  id: 'runs',
  type: 'table',
  version: 1,
  title: 'Runs',
  fallback: 'Runs',
  columns: [{ id: 'name', label: 'Name' }],
  rows: rows.map((name) => ({ id: name, cells: { name } })),
  rowAction: { id: 'open', label: 'Open' },
});
const card = (body, actions) => ({ id: 'job', type: 'card', version: 1, title: 'The job', fallback: 'The job', body, actions });
const code = (text) => ({ id: 'snippet', type: 'code', version: 1, title: 'A snippet', fallback: 'A snippet', language: 'js', code: text });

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

// A control whose label the update changes is still the same control (#2242’s review).
const renamed = [
  {
    kind: 'a multiple choice’s Send, once the option picked is gone',
    block: choice('Pick any.', true),
    pick: (el) => el.getByRole('button', { name: 'The old one' }).click(),
    next: { ...choice('Pick any. Not the old one.', true), options: choice('', true).options.slice(0, 2) },
    text: 'Not the old one',
    before: (el) => el.getByRole('button', { name: 'Send 1 choice' }),
    after: (el) => el.getByRole('button', { name: 'Send choices' }),
  },
  {
    kind: 'a confirm’s button with a new label',
    block: confirm('This deletes **logs**.'),
    next: confirm('This deletes **logs** and **backups**.', 'Delete both'),
    text: 'backups',
    before: (el) => el.getByRole('button', { name: 'Delete it' }),
    after: (el) => el.getByRole('button', { name: 'Delete both' }),
  },
  {
    kind: 'a form’s Send with a new label',
    block: form('Name it.'),
    next: form('Name it. Lowercase only.', 'Save the name'),
    text: 'Lowercase only',
    before: (el) => el.getByRole('button', { name: 'Send form' }),
    after: (el) => el.getByRole('button', { name: 'Save the name' }),
  },
  {
    kind: 'a choice’s option the agent renames',
    block: choice('Pick one.'),
    next: { ...choice('Pick one.'), prompt: 'Pick one. Renamed.', options: [...choice('').options.slice(0, 1), { id: 'new', label: 'A fresh one' }] },
    text: 'Renamed',
    before: (el) => el.getByRole('radio', { name: 'A new one' }),
    after: (el) => el.getByRole('radio', { name: 'A fresh one' }),
  },
  {
    kind: 'a table’s row action, with a row added above its row',
    block: table(['alpha', 'beta']),
    next: table(['zero', 'alpha', 'beta']),
    text: 'zero',
    before: (el) => el.getByRole('row', { name: /beta/ }).getByRole('button', { name: 'Open' }),
    after: (el) => el.getByRole('row', { name: /beta/ }).getByRole('button', { name: 'Open' }),
  },
  {
    kind: 'a card’s action with a new label, and another added before it',
    block: card('It failed.', [{ id: 'retry', label: 'Retry' }]),
    next: card('It failed twice.', [
      { id: 'logs', label: 'Show logs' },
      { id: 'retry', label: 'Retry again' },
    ]),
    text: 'failed twice',
    before: (el) => el.getByRole('button', { name: 'Retry' }),
    after: (el) => el.getByRole('button', { name: 'Retry again' }),
  },
  {
    kind: 'a code block’s Copy',
    block: code('let a = 1;'),
    next: code('let a = 2;'),
    text: 'let a = 2;',
    before: (el) => el.getByRole('button', { name: 'Copy' }),
    after: (el) => el.getByRole('button', { name: 'Copy' }),
  },
];

for (const c of renamed) {
  test(`an agent’s update keeps focus on ${c.kind}`, async ({ page }) => {
    const s = await shown(page, c.block);
    await c.pick?.(s.el);
    await c.before(s.el).focus();
    await updated(page, s, c.next, c.text);
    await expect(c.after(s.el)).toBeFocused();
  });
}

test('Expand keeps focus on the toggle once it’s drawn as Collapse', async ({ page }) => {
  const s = await shown(page, table(['a', 'b']));
  await s.el.getByRole('button', { name: 'Expand table' }).click();
  await frames(page);
  await expect(s.el.getByRole('button', { name: 'Collapse table' })).toBeFocused();
});

test('an agent’s update keeps focus on a sort button whose column it renames', async ({ page }) => {
  const s = await shown(page, table(['a', 'b']));
  await s.el.getByRole('button', { name: /^Name/ }).focus();
  const next = table(['a', 'b', 'zed']);
  next.columns = [{ id: 'name', label: 'Run name' }];
  await updated(page, s, next, 'zed');
  await expect(s.el.getByRole('button', { name: /^Run name/ })).toBeFocused();
});

// An option the update removes takes focus with it: another option given focus would take the next key as a pick.
for (const multiple of [false, true]) {
  test(`a ${multiple ? 'multiple' : 'single'} choice’s option the agent removes gives focus to no other option`, async ({ page }) => {
    const s = await shown(page, choice('Pick.', multiple));
    await s.el.getByRole(multiple ? 'button' : 'radio', { name: 'A new one' }).focus();
    const next = choice('Pick. Not a new one.', multiple);
    next.options = next.options.filter((o) => o.id !== 'new');
    await updated(page, s, next, 'Not a new one');
    await expect(s.el.locator('.chip:focus')).toHaveCount(0);
  });
}

test('an agent’s update leaves focus the person put elsewhere where it is', async ({ page }) => {
  const s = await shown(page, confirm('This deletes **logs**.'));
  await s.el.getByRole('button', { name: 'Keep it' }).focus();
  const composer = page.locator('#composer-input');
  await composer.focus();
  await updated(page, s, confirm('This deletes **logs** and **backups**.'), 'backups');
  await expect(composer).toBeFocused();
});
