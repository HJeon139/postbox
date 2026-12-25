// Up and Down in the composer step through the person’s own earlier messages (#2641):
// - Up on the first line, or in an empty box, brings the previous message; Down on the last line goes newer, and past
//   the newest brings back what was typed;
// - inside multi-line text they move the caret, and an open menu takes them;
// - a thread’s composer recalls only that thread’s messages;
// - a recalled message sent is a new message, and the old one stays.
// On the demo’s mock agents, each test in a room of its own.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('composer-recall');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/**
 * A room of its own with @researcher, holding the person’s messages in order with a reply after each, and `between`
 * more replies after the first, so the page doesn’t hold the oldest when it opens.
 * @param {string} title @param {string[]} asks @param {number} [between]
 */
function room(title, asks, between = 0) {
  const { rt, store } = app;
  const t = rt.createThread({ projectId: Object.keys(store.state.projects)[0], title, personaIds: [arrange.persona(rt, 'researcher').id] });
  const se = arrange.agentIn(rt, t.id, 'researcher');
  const reply = (text) => arrange.post(rt, t.id, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: 'researcher', text, status: 'done' });
  let said;
  asks.forEach((text, i) => {
    arrange.post(rt, t.id, { kind: 'user', text });
    said = reply(`Answer to ${text}`);
    if (i === 0) for (let n = 1; n <= between; n++) reply(`More on it, part ${n}.`);
  });
  return { t, said };
}

/** Opens a conversation and clicks into its composer. */
async function open(page, t) {
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const input = page.locator('#composer-input');
  await input.click();
  return input;
}

/** Where the caret is in a composer. */
const caret = (input) => input.evaluate((/** @type {HTMLTextAreaElement} */ ta) => ta.selectionStart);

test('#2641 Up steps back through your messages, Down forward, and past the newest the draft comes back', async ({ page }) => {
  // 150 replies after the first ask: the page opens on the latest 100 items, so the oldest comes from a load.
  const { t } = room('Recall', ['First ask', 'Second ask', 'Third ask'], 150);
  const input = await open(page, t);
  await input.pressSequentially('half typed');
  await input.press('ArrowUp');
  await expect(input, 'the newest message').toHaveValue('Third ask');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('Second ask');
  await input.press('ArrowUp');
  await expect(input, 'one the page loads as Up goes past what it held').toHaveValue('First ask');
  await input.press('ArrowUp');
  await expect(input, 'past the oldest, nothing changes').toHaveValue('First ask');
  await input.press('ArrowDown');
  await expect(input).toHaveValue('Second ask');
  await input.press('ArrowDown');
  await expect(input).toHaveValue('Third ask');
  await input.press('ArrowDown');
  await expect(input, 'the draft, exactly as it was').toHaveValue('half typed');
  await input.press('ArrowDown');
  await expect(input, 'Down past the draft does nothing').toHaveValue('half typed');

  // An empty box recalls too, and Escape keeps what’s shown.
  await input.press('ControlOrMeta+a');
  await input.press('Backspace');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('Third ask');
  await input.press('Escape');
  await expect(input).toHaveValue('Third ask');
  await expect(page.locator('#live'), 'a screen reader hears it').toHaveText('Third ask');
});

test('#2641 inside multi-line text, Up and Down move the caret, and history starts at the first or last line', async ({ page }) => {
  const { t } = room('Lines', ['Only ask']);
  const input = await open(page, t);
  await input.pressSequentially('line one');
  await input.press('Shift+Enter');
  await input.pressSequentially('line two');
  await input.press('Shift+Enter');
  await input.pressSequentially('line three');
  const draft = 'line one\nline two\nline three';
  await input.press('ArrowUp');
  await expect(input, 'the caret moves to line two').toHaveValue(draft);
  expect(await caret(input)).toBeGreaterThan('line one'.length);
  await input.press('ArrowUp');
  await expect(input, 'and to line one').toHaveValue(draft);
  expect(await caret(input)).toBeLessThanOrEqual('line one'.length);
  await input.press('ArrowDown');
  await expect(input, 'Down from line one moves the caret too').toHaveValue(draft);
  expect(await caret(input)).toBeGreaterThan('line one'.length);
  await input.press('ArrowUp');
  await input.press('ArrowUp');
  await expect(input, 'from the first line, Up recalls').toHaveValue('Only ask');
  await input.press('ArrowDown');
  await expect(input, 'and Down brings the draft back whole').toHaveValue(draft);
});

test('#2641 while the mention menu is open, Up and Down drive the menu', async ({ page }) => {
  const { rt, store } = app;
  const t = rt.createThread({
    projectId: Object.keys(store.state.projects)[0],
    title: 'Menu',
    personaIds: ['critic', 'researcher'].map((h) => arrange.persona(rt, h).id),
  });
  arrange.post(rt, t.id, { kind: 'user', text: 'An earlier ask' });
  const input = await open(page, t);
  await input.pressSequentially('@');
  await expect(page.locator('#mention-list')).toBeVisible();
  const active = () => input.getAttribute('aria-activedescendant');
  const first = await active();
  await input.press('ArrowDown');
  await expect.poll(active, { message: 'Down moves the menu’s choice' }).not.toBe(first);
  await input.press('ArrowUp');
  await expect.poll(active, { message: 'Up moves it back' }).toBe(first);
  await expect(input, 'nothing recalled').toHaveValue('@');
});

test('#2641 a thread’s composer recalls only that thread’s messages', async ({ page }) => {
  const { t, said } = room('Thread', ['Conversation ask']);
  const { threadId } = app.rt.startTopic(t.id, said.id);
  arrange.post(app.rt, threadId, { kind: 'user', text: 'Thread ask one' });
  arrange.post(app.rt, threadId, { kind: 'user', text: 'Thread ask two' });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await page.goto(`${app.origin}/#/t/${t.id}/side/${threadId}`);
  await synced(page, app);
  const input = page.locator('#side-input');
  await input.click();
  await input.press('ArrowUp');
  await expect(input).toHaveValue('Thread ask two');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('Thread ask one');
  await input.press('ArrowUp');
  await expect(input, 'not the conversation’s message').toHaveValue('Thread ask one');
});

test('#2641 sending a recalled message sends a new one and leaves the old one as it was', async ({ page }) => {
  const { t } = room('Resend', ['Run the tests again']);
  const input = await open(page, t);
  await input.press('ArrowUp');
  await expect(input).toHaveValue('Run the tests again');
  await input.press('End');
  await input.pressSequentially(', with traces');
  await input.press('Enter');
  await expect(input, 'sent').toHaveValue('');
  const mine = () =>
    app.store
      .items(t.id)
      .filter((i) => i.kind === 'user')
      .map((i) => i.text);
  await expect.poll(mine, { message: 'a new message after the old, which is unchanged' }).toEqual(['Run the tests again', 'Run the tests again, with traces']);
  await input.press('ArrowUp');
  await expect(input, 'the new message is now the newest').toHaveValue('Run the tests again, with traces');
});
