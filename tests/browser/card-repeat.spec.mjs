// #2003: a fast double click on a card’s answer sends it twice. The first answer lands; the second is refused as a
// repeat (code `answered`), and the page shows no “That didn’t go through” for it, nor throws.
import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** What the agent’s next turns do, by session; a turn with nothing scripted just replies. */
const scripts = new Map();
test.beforeAll(async () => {
  app = await startPostbox('card-repeat');
  const { rt, store } = app;
  arrange.withAdapter(rt, {
    name: 'claude-code',
    async folderFor() {
      return app.root;
    },
    async deliver(session, _message, ctx) {
      const step = scripts.get(session.id)?.shift();
      if (step) await step(ctx);
      ctx.text('Done.');
    },
  });
  store.emit('project', { id: 'pr_repeat', name: 'Repeat', folder: app.root });
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** A persona of its own on Claude Code, in a conversation of its own, open in the page. */
async function agent(page, handle) {
  const { rt } = app;
  const persona = rt.createPersona({ handle, backend: 'claude-code', permissionMode: 'auto', tools: [] });
  const thread = rt.createThread({ projectId: 'pr_repeat', title: `Repeat for ${handle}`, personaIds: [persona.id] });
  const se = arrange.agentIn(rt, thread.id);
  scripts.set(se.id, []);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  const idle = () => expect.poll(() => arrange.running(rt, se.id), { message: 'the agent’s turn to end' }).toBe(false);
  return { thread, script: (step) => scripts.get(se.id).push(step), idle };
}
const card = (page, text) => page.locator('.transcript .block', { hasText: text });

/** Clicks `button` twice in one task, before the first answer comes back to redraw its card, as a fast double click does. */
async function doubleClick(page, button) {
  const answers = [];
  page.on('response', async (r) => r.url().endsWith('/act') && answers.push([r.status(), (await r.json().catch(() => ({}))).code ?? null]));
  allowPageError(page, /status of 409/); // the browser logs the refused repeat itself
  await button.evaluate((b) => {
    b.click();
    b.click();
  });
  await expect.poll(() => answers.length, { message: 'both answers to come back' }).toBe(2);
  expect(answers.sort(), 'the second is refused as a repeat, which the page shows no error for').toEqual([
    [200, null],
    [409, 'answered'],
  ]);
}
const lines = (thread, start) => app.store.items(thread.id).filter((i) => i.kind === 'voice' && i.text.startsWith(start)).length;

test('#2003 a double click on Allow answers a permission card once, and the second click raises no error', async ({ page }) => {
  const { rt } = app;
  const { thread, script, idle } = await agent(page, 'twice');
  const answers = [];
  script(async (ctx) => {
    answers.push(await ctx.askPermission({ tool: 'Bash', summary: 'run the twice check', input: { command: 'npm test' } }));
  });
  rt.sendMessage(thread.id, { text: 'Go.' });
  const allow = card(page, 'run the twice check?').getByRole('button', { name: 'Allow', exact: true });
  await expect(allow).toBeVisible();
  await doubleClick(page, allow);
  await idle();
  expect(answers.length).toBe(1);
  expect(lines(thread, 'Allowed:'), 'one “Allowed” line').toBe(1);
  await expect(page.getByRole('alert'), 'no “That didn’t go through” for a repeat').toHaveCount(0);
});

test('#2003 a double click on Allow once answers a refusal card once, and the second click raises no error', async ({ page }) => {
  const { rt } = app;
  const { thread, script, idle } = await agent(page, 'refusedtwice');
  script((ctx) =>
    ctx.denied({ toolUseId: 'tu-twice', tool: 'Bash', input: { command: 'npm test' }, label: 'Run the tests', reason: 'No.', reasonType: 'classifier' }),
  );
  rt.sendMessage(thread.id, { text: 'Run the tests.' });
  const once = card(page, 'tried to run the tests').getByRole('button', { name: 'Allow once and retry' });
  await expect(once).toBeVisible();
  await idle();
  await doubleClick(page, once);
  await idle();
  expect(lines(thread, 'Allowed once'), 'one “Allowed once” line').toBe(1);
  await expect(page.getByRole('alert'), 'no “That didn’t go through” for a repeat').toHaveCount(0);
});

test('#2003 a double click on Always allow answers a refusal card once, while the first waits on the settings write', async ({ page }) => {
  const { rt } = app;
  const { thread, script, idle } = await agent(page, 'alwaystwice');
  script((ctx) =>
    ctx.denied({ toolUseId: 'tu-always', tool: 'Bash', input: { command: 'npm run lint' }, label: 'Run the lint', reason: 'No.', reasonType: 'classifier' }),
  );
  rt.sendMessage(thread.id, { text: 'Run the lint.' });
  const always = card(page, 'tried to run the lint').getByRole('button', { name: /^Always allow/ });
  await expect(always).toBeVisible();
  await idle();
  await doubleClick(page, always);
  await idle();
  expect(lines(thread, 'Always allowed'), 'one “Always allowed” line').toBe(1);
  await expect(page.getByRole('alert'), 'no “That didn’t go through” for a repeat').toHaveCount(0);
});
