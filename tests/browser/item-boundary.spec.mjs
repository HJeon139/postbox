// One item that can’t be drawn doesn’t stop its conversation (#2094). A stored item can hold a shape the code that
// draws it never expected: what a crash, an older Postbox or a partial patch left (#2091). Drawing one threw, and with
// no boundary between one item and the page, that one throw left every conversation at “Loading Postbox…”. Each such
// item now shows as a line that says it couldn’t be drawn, the console is told once with its id, and the rest draws.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('item-boundary', { demo: false });
  app.store.emit('project', { id: 'pr_bound', name: 'Boundary', folder: app.root });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

const reply = { kind: 'agent', status: 'done', handle: 'reader' };
/** Items in shapes the page doesn’t expect, each of which stopped the page from loading: its id, and the item. */
const BROKEN = /** @type {const} */ ([
  ['steps_not_a_list', { ...reply, text: 'Done.', activity: { steps: 'two' } }],
  ['block_without_its_block', { kind: 'block', valid: true, handle: 'reader' }],
  ['invalid_block_without_errors', { kind: 'block', valid: false, handle: 'reader' }],
  ['attachment_null', { kind: 'user', text: 'See the file.', attachments: [null] }],
  ['source_null', { ...reply, text: 'As the paper says.', sources: [null] }],
  ['error_not_text', { ...reply, status: 'failed', error: { message: 'It broke.' } }],
  ['permission_bare', { kind: 'permission' }],
  ['reactions_not_a_list', { kind: 'user', text: 'Yes.', reactions: 'thumbs up' }],
]);
const LINE = 'Postbox couldn’t draw this item.';

/** A conversation with one agent. @param {string} title @param {string} handle */
function room(title, handle) {
  const { rt } = app;
  return rt.createThread({ projectId: 'pr_bound', title, personaIds: [rt.createPersona({ handle }).id] });
}
/** Stores an item as it is, with no check, as a replayed log does. @param {string} threadId @param {string} id @param {object} item */
const store = (threadId, id, item) => app.store.emit('item.add', { threadId, item: { id, at: Date.now(), ...item } });

/** What the page logs as errors, which the test also allows. @param {import('@playwright/test').Page} page @param {number} times */
function consoleErrors(page, times) {
  /** @type {string[]} */
  const logged = [];
  page.on('console', (m) => m.type() === 'error' && logged.push(m.text()));
  allowPageError(page, /couldn’t draw the item/, { times });
  return logged;
}

test('a conversation with items that can’t be drawn loads, with a line for each and every other item', async ({ page }) => {
  const t = room('Items that can’t be drawn', 'reader');
  const first = arrange.post(app.rt, t.id, { kind: 'user', text: 'The first message.' });
  for (const [id, item] of BROKEN) {
    store(t.id, id, item);
    arrange.post(app.rt, t.id, { kind: 'user', id: `after_${id}`, text: `The message after ${id}.` });
  }
  const logged = consoleErrors(page, BROKEN.length);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const item = (/** @type {string} */ id) => page.locator(`.transcript [data-key="${id}"]`);
  await expect(item(first.id), 'the page loads, and the conversation draws').toContainText('The first message.');
  for (const [id] of BROKEN) {
    await expect.soft(item(id), `${id} shows as a line that says so`).toHaveText(`${LINE} Its data is kept, and the browser’s console has the error.`);
    await expect.soft(item(`after_${id}`), `and the message after ${id} draws`).toContainText(`The message after ${id}.`);
  }
  for (const [id] of BROKEN)
    expect
      .soft(
        logged.filter((l) => l.includes(`couldn’t draw the item ${id},`)),
        `the console hears of ${id} once`,
      )
      .toHaveLength(1);
  expect(logged, 'and of nothing else').toHaveLength(BROKEN.length);
});

test('an item that arrives while you read and can’t be drawn shows as its line, and later ones still arrive', async ({ page }) => {
  const t = room('One that arrives', 'writer');
  arrange.post(app.rt, t.id, { kind: 'user', text: 'Before any of it.' });
  const logged = consoleErrors(page, 1);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.locator('.transcript')).toContainText('Before any of it.');
  store(t.id, 'arrives_broken', { kind: 'block', valid: true, handle: 'writer' });
  const later = arrange.post(app.rt, t.id, { kind: 'user', text: 'And one after it.' });
  await expect(page.locator('.transcript [data-key="arrives_broken"]')).toContainText(LINE);
  await expect(page.locator(`.transcript [data-key="${later.id}"]`), 'the stream’s later events still draw').toContainText('And one after it.');
  // Drawn again, as a change to it does, it says nothing more to the console.
  arrange.setItem(app.rt, t.id, 'arrives_broken', { handle: 'writer', at: Date.now() });
  await synced(page, app);
  await expect(page.locator('.transcript [data-key="arrives_broken"]')).toContainText(LINE);
  expect(logged, 'the console hears of it once').toHaveLength(1);
});

test('an item with no kind shows as the line an unknown kind does, and the conversation loads', async ({ page }) => {
  const t = room('No kind', 'namer');
  store(t.id, 'no_kind', {});
  const after = arrange.post(app.rt, t.id, { kind: 'user', text: 'The message after it.' });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.locator(`.transcript [data-key="${after.id}"]`), 'the conversation draws').toContainText('The message after it.');
  await expect(page.locator('.transcript [data-key="no_kind"]')).toHaveText('Unknown item “undefined”.');
});

test('a partial block with fallback data is drawn as an invalid block', async ({ page }) => {
  const t = room('Partial block fallback', 'fallback');
  store(t.id, 'before_partial', { kind: 'user', text: 'Before the block.' });
  store(t.id, 'partial_block', { kind: 'block', valid: true, handle: 'fallback', fallback: 'The saved fallback.', errors: [] });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.locator('.transcript [data-key="partial_block"]')).toContainText('The saved fallback.');
  app.store.emit('item.move', { threadId: t.id, id: 'before_partial', stub: { id: 'partial_stub', kind: 'moved', itemId: 'before_partial' }, patch: {} });
  await synced(page, app);
  await expect(page.locator('.transcript [data-key="partial_block"]')).toContainText('The saved fallback.');
});

test('an allowed push with a partial record leaves the conversation readable', async ({ page }) => {
  const t = room('Partial push', 'pusher');
  store(t.id, 'partial_push', { kind: 'allowedcall', handle: 'pusher', status: 'done', push: {} });
  const after = arrange.post(app.rt, t.id, { kind: 'user', text: 'After the push.' });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.locator('.transcript [data-key="partial_push"]')).toContainText('Push details are incomplete');
  await expect(page.locator(`.transcript [data-key="${after.id}"]`)).toContainText('After the push.');
});

test('a partial refusal card is still readable', async ({ page }) => {
  const t = room('Partial refusal', 'refused');
  store(t.id, 'partial_denial', { kind: 'denial', status: 'open', handle: 'refused' });
  store(t.id, 'unnamed_denial', { kind: 'denial', status: 'open' });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const card = page.locator('.transcript [data-key="partial_denial"]');
  await expect(card).toContainText('Refused: refused tried to run a call');
  await expect(card).toContainText('The refusal’s rule details are unavailable.');
  await expect(page.locator('.transcript [data-key="unnamed_denial"]')).toContainText('Refused: the agent tried to run a call');
});

test('a side-thread link without its target does not offer a broken link', async ({ page }) => {
  const t = room('Partial side thread', 'side');
  store(t.id, 'partial_side', { kind: 'sidelink', from: 'side', to: 'other' });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const item = page.locator('.transcript [data-key="partial_side"]');
  await expect(item).toContainText('Side thread details are unavailable.');
  await expect(item.locator('a')).toHaveCount(0);
});

test('an incomplete permission card is contained with its missing field identified', async ({ page }) => {
  const t = room('Partial permission', 'guard');
  store(t.id, 'no_permission_status', { kind: 'permission', handle: 'guard' });
  store(t.id, 'no_rule_lines', { kind: 'permission', status: 'open', always: {}, handle: 'guard' });
  store(t.id, 'no_rule_text', { kind: 'permission', status: 'open', always: { lines: [{}] }, handle: 'guard' });
  store(t.id, 'no_draft_text', { kind: 'permission', status: 'open', draft: { field: 'body' }, handle: 'guard' });
  const logged = consoleErrors(page, 4);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.locator('.transcript [data-key="no_permission_status"]')).toContainText(LINE);
  expect(logged.join('\n')).toContain('Permission status is missing');
  expect(logged.join('\n')).toContain('Permission rule lines are missing');
  expect(logged.join('\n')).toContain('Permission rule text is missing');
  expect(logged.join('\n')).toContain('Permission draft is incomplete');
});

test('a partial teammate proposal cannot offer creation', async ({ page }) => {
  const t = room('Partial proposal', 'proposer');
  store(t.id, 'no_proposal', { kind: 'proposal', status: 'open' });
  store(t.id, 'no_proposal_tools', { kind: 'proposal', status: 'open', proposal: { handle: 'new' } });
  store(t.id, 'no_extra_tools', { kind: 'proposal', status: 'open', proposal: { handle: 'new', tools: [] } });
  const logged = consoleErrors(page, 3);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.locator('.transcript [data-key="no_proposal"]')).toContainText(LINE);
  await expect(page.locator('.transcript [data-key="no_extra_tools"] button')).toHaveCount(0);
  expect(logged.join('\n')).toContain('Proposed teammate is missing');
  expect(logged.join('\n')).toContain('Proposed tools are missing');
  expect(logged.join('\n')).toContain('Extra tools are missing');
});

test('a partial choice answer keeps the rest of the conversation readable', async ({ page }) => {
  const t = room('Partial choice answer', 'answerer');
  store(t.id, 'partial_choice_answer', {
    kind: 'block',
    valid: true,
    handle: 'answerer',
    answered: true,
    answer: { at: Date.now(), values: { selected: {} } },
    block: { type: 'choice', options: [{ id: 'yes', label: 'Yes' }] },
  });
  const after = arrange.post(app.rt, t.id, { kind: 'user', text: 'After the choice.' });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.locator('.transcript [data-key="partial_choice_answer"]')).toContainText('Answered at');
  await expect(page.locator(`.transcript [data-key="${after.id}"]`)).toContainText('After the choice.');
});
