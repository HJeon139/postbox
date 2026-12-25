// Up and Down in the composer step through the person’s own earlier messages (#2641):
// - Up at the box’s start brings the previous message, Down at its end a newer one, then what was typed;
// - elsewhere, wrapped rows included, they move the caret, and a menu or a modifier keeps them;
// - the messages load a page at a time, kept between runs of presses;
// - a thread recalls only its own messages, and a recalled message sent is a new one.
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

/** A room of its own with @researcher, and what posts the person’s messages and its replies there. @param {string} title */
function room(title) {
  const { rt, store } = app;
  const t = rt.createThread({ projectId: Object.keys(store.state.projects)[0], title, personaIds: [arrange.persona(rt, 'researcher').id] });
  const se = arrange.agentIn(rt, t.id, 'researcher');
  const ask = (/** @type {string} */ text) => arrange.post(rt, t.id, { kind: 'user', text });
  const reply = (/** @type {string} */ text) =>
    arrange.post(rt, t.id, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: 'researcher', text, status: 'done' });
  return { t, ask, reply };
}

/** Opens a conversation and clicks into its composer, counting the loads of the person’s messages from then on. */
async function open(page, t) {
  const loads = { n: 0 };
  page.on('request', (r) => {
    if (r.url().includes('said=')) loads.n++;
  });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const input = page.locator('#composer-input');
  await input.click();
  return { input, loads };
}

/**
 * Presses Up n times on a composer whose caret is at its start, in one step: the same keydown the composer handles, sent
 * by the page, so a long walk doesn’t cost a traced action a press. The real key’s path is pressed in every other step.
 */
const upTimes = (input, n) =>
  input.evaluate((/** @type {HTMLTextAreaElement} */ ta, n) => {
    for (let i = 0; i < n; i++) ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
  }, n);

/** Where the caret is in a composer. */
const caret = (input) => input.evaluate((/** @type {HTMLTextAreaElement} */ ta) => ta.selectionStart);

test('#2641 Up steps back through your messages, Down forward, and past the newest the draft comes back', async ({ page }) => {
  const { t, ask, reply } = room('Recall');
  ask('First ask');
  // More than the 200 items the page opens with: the oldest isn’t on the page.
  for (let i = 0; i < 250; i++) reply(`Reply ${i}.`);
  ask('Second ask');
  reply('Done.');
  ask('Third ask');
  const { input, loads } = await open(page, t);
  await input.pressSequentially('half typed');
  await input.press('ArrowUp');
  await expect.poll(() => caret(input), { message: 'from the end of one row, Up goes to the start' }).toBe(0);
  await expect(input).toHaveValue('half typed');
  await input.press('ArrowUp');
  await expect(input, 'the newest message').toHaveValue('Third ask');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('Second ask');
  await input.press('ArrowUp');
  await expect(input, 'the oldest, 250 replies back').toHaveValue('First ask');
  expect(loads.n, 'one load brought all three').toBe(1);
  await input.press('ArrowUp');
  await expect(input, 'past the oldest, nothing changes').toHaveValue('First ask');
  await input.press('ArrowDown');
  await expect.poll(() => caret(input), { message: 'from the start of one row, Down goes to the end' }).toBe('First ask'.length);
  await input.press('ArrowDown');
  await expect(input).toHaveValue('Second ask');
  await input.press('ArrowDown');
  await expect(input).toHaveValue('Third ask');
  await input.press('ArrowDown');
  await expect(input, 'the draft, exactly as it was').toHaveValue('half typed');
  await input.press('ArrowDown');
  await expect(input, 'Down past the draft does nothing').toHaveValue('half typed');

  // An empty box recalls at once, from what the last run found, and Escape keeps what’s shown.
  await input.press('ControlOrMeta+a');
  await input.press('Backspace');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('Third ask');
  expect(loads.n, 'nothing new since, so nothing loaded').toBe(1);
  await input.press('Escape');
  await expect(input).toHaveValue('Third ask');
  await expect(page.locator('#live'), 'a screen reader hears it').toHaveText('Third ask');
});

test('#2641 past a page of messages, the next loads as Up reaches it, and Down during that load keeps it', async ({ page }) => {
  const { t, ask, reply } = room('Pages');
  for (let i = 1; i <= 60; i++) {
    ask(`Ask ${i}`);
    reply(`Answer ${i}.`);
  }
  let release = () => {};
  let hold = false;
  await page.route(/said=/, async (route) => {
    if (hold) await new Promise((r) => (release = () => r(undefined)));
    await route.continue();
  });
  const { input, loads } = await open(page, t);
  await input.press('ArrowUp');
  await expect(input).toHaveValue('Ask 60');
  await upTimes(input, 48);
  await expect(input).toHaveValue('Ask 12');
  await input.press('ArrowUp');
  await expect(input, 'the page’s last').toHaveValue('Ask 11');
  expect(loads.n, 'the first page').toBe(1);
  hold = true;
  await input.press('ArrowUp');
  await expect.poll(() => loads.n, { message: 'Up past the page loads the next' }).toBe(2);
  await input.press('ArrowDown');
  await expect.poll(() => caret(input), { message: 'Down from the start goes to the end' }).toBe('Ask 11'.length);
  await input.press('ArrowDown');
  await expect(input, 'Down while it loads').toHaveValue('Ask 12');
  const landed = page.waitForResponse(/said=/);
  hold = false;
  release();
  await landed;
  await input.press('ArrowUp');
  await expect.poll(() => caret(input), { message: 'Up from the end goes to the start' }).toBe(0);
  await input.press('ArrowUp');
  await expect(input).toHaveValue('Ask 11');
  await input.press('ArrowUp');
  await expect(input, 'the loaded message is still there to reach').toHaveValue('Ask 10');
  await upTimes(input, 8);
  await expect(input).toHaveValue('Ask 2');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('Ask 1');
  await input.press('ArrowUp');
  await expect(input, 'past the oldest, nothing changes').toHaveValue('Ask 1');
  expect(loads.n, 'no load past the oldest').toBe(2);
});

test('#2641 inside multi-line text, Up and Down move the caret, and history starts at its very start or end', async ({ page }) => {
  const { t, ask } = room('Lines');
  ask('Only ask');
  const { input } = await open(page, t);
  await input.pressSequentially('line one');
  await input.press('Shift+Enter');
  await input.pressSequentially('line two');
  await input.press('Shift+Enter');
  await input.pressSequentially('line three');
  const draft = 'line one\nline two\nline three';
  await input.press('ArrowUp');
  await expect.poll(() => caret(input), { message: 'the caret moves to line two' }).toBeGreaterThan('line one'.length);
  await input.press('ArrowUp');
  await expect.poll(() => caret(input), { message: 'and to line one' }).toBeLessThanOrEqual('line one'.length);
  await expect(input).toHaveValue(draft);
  await input.press('ArrowDown');
  await expect.poll(() => caret(input), { message: 'Down from line one moves the caret too' }).toBeGreaterThan('line one'.length);
  await input.press('ArrowUp');
  await input.press('ArrowUp');
  await expect.poll(() => caret(input), { message: 'Up on the first line goes to the start' }).toBe(0);
  await expect(input).toHaveValue(draft);
  await input.press('ArrowUp');
  await expect(input, 'from the start, Up recalls').toHaveValue('Only ask');
  await input.press('ArrowDown');
  await expect.poll(() => caret(input), { message: 'Down from the start goes to the end' }).toBe('Only ask'.length);
  await input.press('ArrowDown');
  await expect(input, 'and Down brings the draft back whole').toHaveValue(draft);
});

test('#2641 in a long line that wraps, Up from its last row moves the caret up a row', async ({ page }) => {
  const { t, ask } = room('Wrapped');
  ask('Earlier ask');
  const { input } = await open(page, t);
  const draft = 'This prompt wraps over several rows of the message box without a single newline in it. '.repeat(5).trim();
  await input.fill(draft);
  await input.press('End');
  const rows = await input.evaluate((/** @type {HTMLTextAreaElement} */ ta) =>
    Math.round(ta.scrollHeight / Number.parseFloat(getComputedStyle(ta).lineHeight)),
  );
  expect(rows, 'the draft wraps').toBeGreaterThan(2);
  await input.press('ArrowUp');
  await expect.poll(() => caret(input), { message: 'the caret moved up a row' }).toBeLessThan(draft.length);
  expect(await caret(input), 'not to the start').toBeGreaterThan(0);
  await expect(input, 'nothing recalled').toHaveValue(draft);
});

test('#2641 an open menu, a modifier or a selection keeps Up and Down', async ({ page }) => {
  const { rt, store } = app;
  const t = rt.createThread({
    projectId: Object.keys(store.state.projects)[0],
    title: 'Menu',
    personaIds: ['critic', 'researcher'].map((h) => arrange.persona(rt, h).id),
  });
  arrange.post(rt, t.id, { kind: 'user', text: 'An earlier ask' });
  arrange.post(rt, t.id, { kind: 'user', text: 'The newest ask' });
  const { input } = await open(page, t);
  await input.pressSequentially('@');
  await expect(page.locator('#mention-list')).toBeVisible();
  const active = () => input.getAttribute('aria-activedescendant');
  const first = await active();
  await input.press('ArrowDown');
  await expect.poll(active, { message: 'Down moves the menu’s choice' }).not.toBe(first);
  await input.press('ArrowUp');
  await expect.poll(active, { message: 'Up moves it back' }).toBe(first);
  await expect(input, 'nothing recalled with the menu open').toHaveValue('@');
  await input.press('Escape');
  await input.press('Backspace');
  // Each guarded press is followed by a plain Up: had the guarded one recalled, the plain one would go a message older.
  await input.press('Shift+ArrowUp');
  await input.press('ArrowUp');
  await expect(input, 'Shift+Up recalled nothing, so Up brings the newest').toHaveValue('The newest ask');
  await input.fill('a draft');
  await input.press('ControlOrMeta+a');
  await input.press('ArrowUp');
  await expect.poll(() => caret(input), { message: 'Up only collapses a selection' }).toBe(0);
  await input.press('ArrowUp');
  await expect(input, 'so the next Up brings the newest').toHaveValue('The newest ask');
});

test('#2641 a thread’s composer recalls only that thread’s messages', async ({ page }) => {
  const { t, ask, reply } = room('Thread');
  ask('Conversation ask');
  const said = reply('Answer.');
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
  const { t, ask } = room('Resend');
  ask('Run the tests again');
  const { input } = await open(page, t);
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

test('#2641 two messages sent in a row are each recalled once, heard yet or not', async ({ page }) => {
  const { t, ask } = room('Two sends');
  ask('Seeded ask');
  const { input } = await open(page, t);
  await input.fill('one');
  await input.press('Enter');
  await input.fill('two');
  await input.press('Enter');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('two');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('one');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('Seeded ask');
  await input.press('ArrowUp');
  await expect(input, 'past the oldest, nothing changes').toHaveValue('Seeded ask');
});
