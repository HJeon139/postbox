// The cards Postbox draws for permissions, driven with real clicks:
// - #237: a card asking for a tool that’s off answers itself when the tool is turned on in the agent’s persona sheet,
//   says it’s on, and the agent carries on.
// - #238: a refusal card for a chained command offers no Allow once or Always allow, and says why and what to do; one
//   for a single command still offers both. None offers Leave it: there’s nothing to acknowledge.
// - A refused call, an agent’s or a subagent’s, is a card that shows what happened: no ring pulses, nothing counts as
//   needing you, and no notification asks for you, since the agent works around it (intent.md, principle 8).
// - #281: one for a command with a * offers neither, and says a * is a wildcard; so does one with a ) that would end
//   its rule early, saying so; one for env or bash -c offers only its exact text, never Bash(env:*).
// - #220: a permission card nobody answered for CARD_WAIT_MS says it expired and how long it waited.
// - #721: an expired card the room still needs you for offers Dismiss, which clears the need; a closed card it doesn’t
//   need you for offers nothing.
// With a scripted Claude Code agent (no real turns), a persona and conversation of its own for each test. Moved from
// tools/checks/permission-cards.mjs (#303).

import { expect, test } from '@playwright/test';
import { ALLOW_ONCE_TRIGGERS } from '../../tools/uat/allowonce-triggers.mjs';
import { readUi } from '../../tools/uat/run-files.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** What the agent’s next turns do, by session; a turn with nothing scripted just replies. And what it heard. */
const scripts = new Map();
const heard = [];
test.beforeAll(async () => {
  app = await startPostbox('permission-cards');
  const { rt, store } = app;
  arrange.withAdapter(rt, {
    name: 'claude-code',
    async folderFor() {
      return app.root;
    },
    async deliver(session, message, ctx) {
      heard.push({ ...message, sessionId: session.id });
      const step = scripts.get(session.id)?.shift();
      if (step) await step(ctx);
      ctx.text('Done.');
    },
  });
  store.emit('project', { id: 'pr_cards', name: 'Cards', folder: app.root });
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);
test.use({ colorScheme: 'light' });

/** A persona of its own on Claude Code, with no tools, in a conversation of its own, open in the page. */
async function agent(page, handle) {
  const { rt } = app;
  const persona = rt.createPersona({ handle, backend: 'claude-code', permissionMode: 'auto', tools: [] });
  const thread = rt.createThread({ projectId: 'pr_cards', title: `Cards for ${handle}`, personaIds: [persona.id] });
  const se = arrange.agentIn(rt, thread.id);
  scripts.set(se.id, []);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  const idle = () => expect.poll(() => arrange.running(rt, se.id), { message: 'the agent’s turn to end' }).toBe(false);
  return { persona, thread, se, script: (step) => scripts.get(se.id).push(step), idle };
}
const card = (page, text) => page.locator('.transcript .block', { hasText: text });

test('#237 Shell turned on in the persona sheet answers the card that asked for it, and the agent carries on', async ({ page }) => {
  const { rt, store } = app;
  const { persona, thread, se, script, idle } = await agent(page, 'shelly');
  script((ctx) => ctx.tools.ask_for_tool({ tool: 'shell', why: 'To run the tests.' }));
  rt.sendMessage(thread.id, { text: 'Run the tests.' });
  const ask = card(page, 'asks you to turn on “Run commands');
  await expect(ask.locator('.block-foot')).toBeVisible();
  await idle();
  await expect.poll(() => store.state.sessions[se.id].needs?.kind, { message: 'the agent to need you' }).toBe('toolask');
  await synced(page, app);
  const turns = heard.filter((m) => m.sessionId === se.id).length;
  // Its name in the sidebar opens its persona sheet, needing you or not (#320), the one place its settings change.
  await page.locator('.rail .agent-row .agent-btn', { has: page.locator('b', { hasText: /^shelly$/ }) }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('button', { name: 'shell', exact: true }).click();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(ask, 'the card answered').toContainText('Turned on.');
  // textContent: the label is drawn in capitals.
  expect(await ask.locator('.kind').evaluate((k) => k.textContent)).toBe('Turned on · shell');
  await expect(ask.locator('.block-foot'), 'no button is left to press').toHaveCount(0);
  expect(store.state.personas[persona.id].tools, 'the persona has Shell').toContain('shell');
  await expect.poll(() => heard.filter((m) => m.sessionId === se.id).length, { message: 'the agent’s next turn' }).toBeGreaterThan(turns);
  await idle();
  const last = heard.filter((m) => m.sessionId === se.id).at(-1);
  expect(last.kind).toBe('notice');
  expect(last.text).toMatch(/turned on shell/);
  expect(store.state.sessions[se.id].needs, 'it no longer needs you').toBe(null);
});

test('#238 a refused chained command offers no Allow once or Always allow, and says why; a single command still does', async ({ page }) => {
  const { rt } = app;
  const { thread, script, idle } = await agent(page, 'tester');
  const refuse = (command, label) =>
    script((ctx) => ctx.denied({ toolUseId: `tu-${label}`, tool: 'Bash', input: { command }, label, reason: '[Data Exfiltration]', reasonType: 'classifier' }));
  refuse('cd src && python -m pytest -q 2>&1 | tail -20', 'Run the chained tests');
  refuse('python -m pytest -q', 'Run the single tests');
  rt.sendMessage(thread.id, { text: 'Run the tests twice.' });
  rt.sendMessage(thread.id, { text: 'And again.' });
  const chained = card(page, 'tried to run the chained tests');
  const single = card(page, 'tried to run the single tests');
  await expect(chained).toBeVisible();
  await expect(single.locator('.block-foot')).toBeVisible();
  await idle();
  await synced(page, app);
  await expect(chained.locator('.block-foot'), 'nothing to allow, and nothing to acknowledge').toHaveCount(0);
  await expect(chained.locator('.block-body')).toContainText(
    /Claude Code checks each part of a chained command \(joined by &&, \|\|, ;, \| or &\) against its rules on its own/,
  );
  await expect(chained.locator('.block-body')).toContainText('ask tester to run the parts as separate commands');
  await expect(single.locator('.block-foot button')).toHaveText(['Allow once and retry', 'Always allow exactly “python -m pytest -q”']);
  // The UAT runner reads these cards from the page the same way, for the allow-once scenario’s trigger (readUi).
  const facts = { threads: [thread.id], state: rt.store.state, ui: { denialCards: (await readUi(page)).denialCards } };
  expect(ALLOW_ONCE_TRIGGERS['chained-refusal-no-allow'].run(facts).length, 'the trigger sees the chained card only').toBe(1);
  // A card’s text is its body, without its buttons.
  expect(
    Object.values(facts.ui.denialCards).filter((c) => c.text.includes('Allow once and retry')),
    'no card’s text holds a button’s label',
  ).toEqual([]);
  // And from wherever the view is: the browser skips a card off screen, where its text read as "" (#2078).
  for (let i = 0; i < 30; i++) arrange.post(rt, thread.id, { kind: 'user', text: `A later line, ${i}.` });
  await synced(page, app);
  await page.evaluate(() => /** @type {Element} */ (document.scrollingElement).scrollTo(0, 1e9));
  await expect.poll(() => chained.evaluate((n) => n.getBoundingClientRect().bottom), { message: 'the cards far above the view' }).toBeLessThan(-400);
  await settled(page);
  expect((await readUi(page)).denialCards, 'the cards read the same off screen').toEqual(facts.ui.denialCards);
});

test('a refused call, the agent’s or a subagent’s, shows what happened and never needs you', async ({ page }) => {
  const { rt, store } = app;
  const { thread, se, script, idle } = await agent(page, 'refused');
  const notes = [];
  const stopHearing = arrange.onNotify(rt, (level) => notes.push(level));
  script((ctx) => {
    ctx.denied({ toolUseId: 'tu-own', tool: 'Bash', input: { command: 'rm -rf build' }, label: 'Clear the build', reason: 'A deny rule.', reasonType: 'rule' });
    ctx.denied({
      ...{ toolUseId: 'tu-sub', tool: 'WebFetch', input: { url: 'https://example.com' }, label: 'Fetch example.com' },
      ...{ reason: 'Not allowed in the background.', reasonType: 'asyncAgent', who: 'researcher' },
    });
  });
  rt.sendMessage(thread.id, { text: 'Clean up, and look it up.' });
  const own = card(page, 'tried to clear the build');
  const sub = card(page, 'tried to fetch example.com');
  await expect(own).toBeVisible();
  await expect(sub).toBeVisible();
  await idle();
  await synced(page, app);
  stopHearing();
  expect(store.state.sessions[se.id].needs, 'no need').toBe(null);
  expect(store.state.sessions[se.id].state).toBe('idle');
  expect(notes, 'no notification asks for you').not.toContain('blocking');
  for (const c of [own, sub]) {
    await expect(c.locator('.g-needs'), 'no needs-you glyph').toHaveCount(0);
    await expect(c.getByRole('button', { name: 'Leave it' }), 'nothing to acknowledge').toHaveCount(0);
  }
  await expect(sub.locator('.title')).toContainText('refused’s subagent (researcher)');
  const rings = page.locator('pb-ring[name="refused"]');
  await expect(rings.first(), 'its ring is drawn').toBeAttached();
  expect(await rings.evaluateAll((all) => all.map((r) => r.getAttribute('state'))), 'no ring says it needs you').not.toContain('needs');
  await expect(page.locator('#next-needs'), 'the top bar says nothing needs you').toHaveText(/Nothing needs you/);
});

test('#281 a refused command with a * offers no rule and says why; one with env offers only its exact text', async ({ page }) => {
  const { rt } = app;
  const { thread, script, idle } = await agent(page, 'wild');
  const refuse = (command, label) =>
    script((ctx) => ctx.denied({ toolUseId: `tu-${label}`, tool: 'Bash', input: { command }, label, reason: '[Data Exfiltration]', reasonType: 'classifier' }));
  refuse('rm -rf build/*', 'Clear the build');
  refuse('env CI=1 make test', 'Run make');
  rt.sendMessage(thread.id, { text: 'Clean and test.' });
  rt.sendMessage(thread.id, { text: 'And again.' });
  const wild = card(page, 'tried to clear the build');
  const env = card(page, 'tried to run make');
  await expect(wild).toBeVisible();
  await expect(env.locator('.block-foot')).toBeVisible();
  await idle();
  await synced(page, app);
  await expect(wild.locator('.block-foot')).toHaveCount(0);
  await expect(wild.locator('.block-body')).toContainText('Claude Code reads * in a rule as a wildcard');
  await expect(wild.locator('.block-body')).toContainText('ask wild to name the files instead of using *');
  await expect(env.locator('.block-foot button')).toHaveText(['Allow once and retry', 'Always allow exactly “env CI=1 make test”']);
});

test('#281 a refused command with a ) that would end its rule early offers no rule, and says why', async ({ page }) => {
  const { rt } = app;
  const { thread, script, idle } = await agent(page, 'paren');
  const command = 'echo "x)" Bash "("';
  script((ctx) =>
    ctx.denied({ toolUseId: 'tu-paren', tool: 'Bash', input: { command }, label: 'Echo a paren', reason: '[Data Exfiltration]', reasonType: 'classifier' }),
  );
  rt.sendMessage(thread.id, { text: 'Echo it.' });
  const paren = card(page, 'tried to echo a paren');
  await expect(paren).toBeVisible();
  await idle();
  await synced(page, app);
  await expect(paren.locator('.block-foot')).toHaveCount(0);
  await expect(paren.locator('.block-body')).toContainText('Claude Code would read a ) in this command as the end of its rule');
  await expect(paren.locator('.block-body')).toContainText('ask paren to run it without the unmatched )');
});

test('#220 a permission card nobody answered for 25 hours says it expired, and how long it waited', async ({ page }) => {
  const { rt, store } = app;
  const { thread, script, idle } = await agent(page, 'waiter');
  const answers = [];
  script(async (ctx) => {
    answers.push(await ctx.askPermission({ tool: 'Bash', summary: 'run the slow tests', input: { command: 'npm run slow' } }));
  });
  rt.sendMessage(thread.id, { text: 'Run the slow tests.' });
  const ask = card(page, 'run the slow tests?');
  await expect(ask.locator('.block-foot')).toBeVisible();
  const open = store.items(thread.id).find((i) => i.kind === 'permission' && i.status === 'open');
  // What the card’s timer does at CARD_WAIT_MS; the server’s tests run that timer on an injected clock.
  arrange.expireWait(rt, open.id);
  await expect(ask.locator('.answered-note')).toHaveText('Expired: nobody answered within 25 hours');
  await expect(ask.locator('.block-foot'), 'nothing is left to answer').toHaveCount(0);
  await expect.poll(() => answers.length, { message: 'the answer to reach the agent' }).toBe(1);
  await idle();
  expect(answers[0].allow).toBe(false);
});

test('#721 an expired card that still needs you offers Dismiss, which clears the need; one that doesn’t offers nothing', async ({ page }) => {
  const { rt, store } = app;
  const { thread, se } = await agent(page, 'stale');
  const base = { kind: 'permission', sessionId: se.id, handle: 'stale', tool: 'Bash', status: 'expired' };
  arrange.post(rt, thread.id, { ...base, summary: 'run git status', detail: 'git status' });
  const stuck = arrange.post(rt, thread.id, { ...base, summary: 'run git push', detail: 'git push' });
  // The need a restart leaves on the card it expired (#633 fixes that path; Dismiss is the backstop).
  arrange.setSession(rt, se.id, { state: 'needs', needs: { kind: 'permission', itemId: stuck.id, text: '@stale asks to run git push' } });
  await page.reload();
  await synced(page, app);
  const ring = page.getByRole('button', { name: /Go to what stale needs/ });
  await expect(ring, 'the room says stale needs you').not.toHaveCount(0);
  const pushCard = page.locator(`[data-key="${stuck.id}"]`);
  await expect(card(page, 'run git status?').getByRole('button'), 'a closed card it doesn’t need you for offers nothing').toHaveCount(0);
  await pushCard.getByRole('button', { name: 'Dismiss' }).click();
  await expect.poll(() => store.state.sessions[se.id].needs, { message: 'the need cleared' }).toBe(null);
  await expect(ring, 'the room no longer says stale needs you').toHaveCount(0);
  await expect(pushCard.getByRole('button'), 'nothing is left to press').toHaveCount(0);
  await expect(pushCard.locator('.answered-note')).toContainText('Expired');
});

for (const [label, button] of [
  ['decline', 'Don’t allow…'],
  ['allow', 'Allow'],
]) {
  test(`#721 a card you ${label} while the agent waits offers no Dismiss afterwards, without a reload`, async ({ page }) => {
    const { rt, store } = app;
    const { thread, se, script, idle } = await agent(page, `live${label}`);
    const answers = [];
    script(async (ctx) => {
      answers.push(await ctx.askPermission({ tool: 'Bash', summary: `run the ${label} check`, input: { command: 'npm run check' } }));
    });
    rt.sendMessage(thread.id, { text: 'Go.' });
    const ask = card(page, `run the ${label} check?`);
    await expect(ask.locator('.block-foot')).toBeVisible();
    await expect.poll(() => store.state.sessions[se.id].needs?.kind).toBe('permission');
    await ask.getByRole('button', { name: button, exact: true }).first().click();
    const send = ask.getByRole('button', { name: 'Don’t allow', exact: true });
    if (label === 'decline' && (await send.count())) await send.last().click();
    await expect.poll(() => answers.length).toBe(1);
    await idle();
    await expect.poll(() => store.state.sessions[se.id].needs).toBe(null);
    await expect(ask.getByRole('button', { name: 'Dismiss' }), 'an answered card has nothing to dismiss').toHaveCount(0);
  });
}

test('a reason typed on a permission card at the end of the conversation, and sent: the view follows what the agent says next', async ({ page }) => {
  const { rt } = app;
  const { thread, se, script, idle } = await agent(page, 'reasoned');
  const says = async (/** @type {string} */ word, /** @type {number} */ n) => {
    for (let i = 0; i < n; i++) arrange.post(rt, thread.id, { kind: 'agent', sessionId: se.id, text: `${word} ${i}. ${'words '.repeat(60)}` });
    await synced(page, app);
    await settled(page);
  };
  await says('Before', 12);
  script((ctx) => ctx.askPermission({ tool: 'Bash', summary: 'run the long tests', input: { command: 'npm run long' } }));
  rt.sendMessage(thread.id, { text: 'Run the long tests.' });
  const ask = card(page, 'run the long tests?');
  await ask.getByRole('button', { name: 'Don’t allow…' }).click();
  const view = page.locator('#main');
  await expect(view).toHaveAttribute('data-view-mode', 'reading');
  await page.keyboard.type('Run the short ones.');
  await page.keyboard.press('Enter');
  await expect(ask.locator('.answered-note')).toBeVisible();
  await idle();
  await says('After', 4);
  await expect(view).toHaveAttribute('data-view-mode', 'following');
  await expect(view.getByText('After 3.')).toBeInViewport();
});
