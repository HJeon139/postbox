// A temporary agent one agent starts for a task (#1614, server/children.mjs), as the page shows it: under the agent that
// started it while it works, with Stop, its thread a click away, and gone once it’s done, with a line that keeps its
// thread. A scripted backend plays the agents; start_agent and all that follows is the runtime’s own.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let room;
/** Lets each child’s turn end, by its name. @type {Map<string, (text: string) => void>} */
const finish = new Map();
/** How many levels of children the next one starts under itself. */
let deeper = 0;

test.beforeAll(async () => {
  app = await startPostbox('child-agents');
  const folder = tempDir('pb-child-agents-'); // not a repository: worktrees are tests/process/children.test.mjs’s
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async folderFor() {
      return folder;
    },
    async deliver(_session, message, ctx) {
      const { child, handle } = ctx.persona;
      if (!child && message.kind === 'notice') return ctx.text('Thanks.');
      if (!child || deeper > 0) {
        if (child) deeper--;
        await ctx.tools.start_agent({ task: 'Check the retry path in the queue, and say what it does.' });
      }
      if (!child) return ctx.text('On it.');
      ctx.status({ state: 'tool', currentStep: 'Reading the queue' });
      ctx.text(
        await new Promise((done, stop) => {
          finish.set(handle, done);
          ctx.signal.addEventListener('abort', () => stop(ctx.signal.reason));
        }),
      );
    },
  });
  room = Object.values(app.store.state.threads).find((/** @type {any} */ t) => t.title === 'Index planning');
});
const children = () => Object.values(app.store.state.personas).filter((/** @type {any} */ p) => p.child);
test.beforeEach(() => finish.clear());
test.afterEach(async () => {
  app.rt.stop(arrange.agentIn(app.rt, room.id, 'indexer').id, { by: 'you' }); // its children stop with it
  await expect.poll(() => children().length).toBe(0);
});
test.afterAll(() => app?.stop());
failOnPageErrors(test);

const rowOf = (/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ name) =>
  page.locator('.agents-sec li.agent-row').filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${name}$`) }) });
const namesIn = (/** @type {import('@playwright/test').Page} */ page) => page.locator('.agents-sec .agent-btn b').allTextContents();

/** The room open, and @indexer’s child at work. Returns the child’s name. */
async function started(/** @type {import('@playwright/test').Page} */ page, levels = 1) {
  deeper = levels - 1;
  const indexer = arrange.agentIn(app.rt, room.id, 'indexer');
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  app.rt.turnService.run(indexer.id, { kind: 'user', text: 'Go' });
  await expect.poll(() => finish.size).toBe(levels);
  return [...finish.keys()][0];
}

test('it shows under the agent that started it while it works, in the thread of that agent’s message, and leaves when it’s done', async ({ page }) => {
  const name = await started(page);
  await expect(rowOf(page, name)).toBeVisible();
  const names = await namesIn(page);
  expect(names.indexOf(name)).toBe(names.indexOf('indexer') + 1);
  const [parent, child] = await Promise.all(['indexer', name].map((n) => rowOf(page, n).locator('.agent-btn').boundingBox()));
  expect(/** @type {any} */ (child).x).toBeGreaterThan(/** @type {any} */ (parent).x + 10);
  // The conversation has its parent’s message, with its thread, and nothing of the child’s.
  await expect(page.locator('.sys-line', { hasText: 'at work' })).toHaveCount(0);
  await page.locator('a.replies').last().click();
  const thread = page.locator('aside.sidepanel');
  await expect(thread.locator('.sys-line')).toHaveText([`indexer started ${name} · at work`]);
  await expect(thread.getByText('Check the retry path in the queue, and say what it does.'), 'the task, once').toHaveCount(1);

  finish.get(name)?.('It retries three times.');
  await expect(rowOf(page, name)).toHaveCount(0);
  await expect(thread.locator('.sys-line')).toHaveText([`indexer started ${name} · finished`]);
  await expect(thread.getByText('It retries three times.')).toBeVisible();
});

test('its Stop ends it, and its thread keeps how', async ({ page }) => {
  const name = await started(page);
  await page
    .locator('.agents-sec')
    .getByRole('button', { name: `Stop ${name}` })
    .click();
  await expect(rowOf(page, name)).toHaveCount(0);
  await page.locator('a.replies').last().click();
  await expect(page.locator('aside.sidepanel .sys-line', { hasText: 'stopped' }).filter({ hasText: name })).toBeVisible();
});

test('its name opens its settings, as any agent’s does: its model changes there, and Remove ends it', async ({ page }) => {
  const name = await started(page);
  arrange.withAdapter(app.rt, { name: 'claude-code', capabilities: { models: ['claude-haiku-5-5'] } }); // a stand-in: CI has no CLI
  const { personaId } = arrange.agentIn(app.rt, room.id, name);
  app.store.emit('persona', { ...app.store.state.personas[personaId], backend: 'claude-code', model: 'gpt-6.2-astra' });
  await expect(rowOf(page, name)).toContainText('gpt-6.2-astra');
  await rowOf(page, name).locator('.agent-btn').click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await expect(sheet.getByText(name, { exact: true })).toBeVisible();
  await sheet.getByLabel('Model', { exact: true }).fill('claude-haiku-5-5');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => app.store.state.personas[personaId].model).toBe('claude-haiku-5-5');
  await page.keyboard.press('Escape');
  await expect(rowOf(page, name)).toContainText('Haiku 5.5');

  await rowOf(page, name).locator('.agent-btn').click();
  await expect(sheet.getByRole('button', { name: 'Retire' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Remove…' }).click();
  const ask = page.getByRole('alertdialog', { name: `Remove ${name} from Index planning?` });
  await expect(ask).toContainText('The agent that started it is told');
  await ask.getByRole('button', { name: `Remove ${name}` }).click();
  await expect(rowOf(page, name)).toHaveCount(0);
  expect(children()).toEqual([]);
});

test('its row shows its whole model, under its name', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const name = await started(page);
  const { personaId } = arrange.agentIn(app.rt, room.id, name);
  const model = rowOf(page, name).locator('.agent-model');
  // Each model waits for its own text: one that matched the last model’s too measured the old row (#2635).
  const shows = { 'claude-haiku-5-5': /Haiku\s5\.5/, 'gemini-4-hydrogen-xhigh': 'gemini-4-hydrogen-xhigh' };
  for (const [id, shown] of Object.entries(shows)) {
    app.store.emit('persona', { ...app.store.state.personas[personaId], backend: 'antigravity-cli', model: id });
    await expect(model).toContainText(shown);
    const cut = await rowOf(page, name).evaluate((row) =>
      [...row.querySelectorAll('.name > span:first-child, .agent-model')].some((el) => el.scrollWidth > el.clientWidth),
    );
    expect(cut, `${id} cut off`).toBe(false);
    const [text, stop] = await Promise.all([model.boundingBox(), rowOf(page, name).locator('.child-stop').boundingBox()]);
    expect(/** @type {any} */ (text).x + /** @type {any} */ (text).width).toBeLessThanOrEqual(/** @type {any} */ (stop).x);
  }
});

test('its room’s Members list has it, and − removes it', async ({ page }) => {
  const name = await started(page);
  await expect(rowOf(page, name)).toBeVisible(); // the page has it, with its events late too
  await page
    .locator('.agents-sec')
    .getByRole('button', { name: /Manage/ })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  const member = sheet.getByRole('option', { name: new RegExp(`@${name}`) });
  await expect(member).toContainText('temporary agent');
  await member.click();
  await sheet.getByRole('button', { name: `Remove @${name} from Index planning…` }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: `Remove ${name}` })
    .click();
  await expect(member).toHaveCount(0);
  await expect.poll(() => children().length).toBe(0);
});

test('#2406 one that comes and goes leaves the thread you have open, your draft there and the sidebar you showed as they are', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const post = arrange.post(app.rt, room.id, { kind: 'user', text: 'Keep this open.' });
  const { threadId } = app.rt.startTopic(room.id, post.id);
  await page.goto(`${app.origin}/#/t/${room.id}/side/${threadId}`);
  await synced(page, app);
  const rail = page.locator('.app > .rail');
  await expect(rail).toBeHidden(); // the pane took its room
  await page.getByRole('button', { name: 'Show the sidebar' }).click();
  await expect(rail).toBeVisible();
  const draft = page.locator('#side-input');
  await draft.fill('Half a thought');
  await page.locator('aside.sidepanel').evaluate((el) => Object.assign(el, { mark: true }));
  const same = () => page.locator('aside.sidepanel').evaluate((el) => /** @type {any} */ (el).mark === true);

  app.rt.turnService.run(arrange.agentIn(app.rt, room.id, 'indexer').id, { kind: 'user', text: 'Go' });
  await expect.poll(() => finish.size).toBe(1);
  const [name] = finish.keys();
  await expect(rowOf(page, name)).toBeVisible();
  expect(await same(), 'the same panel as it came').toBe(true);
  finish.get(name)?.('Done.');
  await expect(rowOf(page, name)).toHaveCount(0);
  expect(await same(), 'and as it left').toBe(true);
  await expect(rail).toBeVisible();
  await expect(draft).toHaveValue('Half a thought');
});

test('#2406 an agent that joins leaves the sidebar you showed beside a thread', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const post = arrange.post(app.rt, room.id, { kind: 'user', text: 'Keep this open too.' });
  const { threadId } = app.rt.startTopic(room.id, post.id);
  await page.goto(`${app.origin}/#/t/${room.id}/side/${threadId}`);
  await synced(page, app);
  await page.getByRole('button', { name: 'Show the sidebar' }).click();
  const joined = app.rt.createPersona({ handle: 'late-joiner', backend: 'mock' });
  app.rt.ensureSession(room.id, joined.id);
  await expect(page.locator('.rail .agent-row', { hasText: 'late-joiner' })).toBeVisible();
  await expect(page.locator('aside.sidepanel')).toBeVisible();
  arrange.agentIn(app.rt, room.id, 'late-joiner');
  app.rt.deletePersona(joined.id);
  await expect(page.locator('.rail .agent-row', { hasText: 'late-joiner' })).toHaveCount(0);
  await expect(page.locator('.app > .rail')).toBeVisible();
});

test('a child’s own child is one step further in', async ({ page }) => {
  const name = await started(page, 2);
  await expect.poll(async () => (await namesIn(page)).indexOf(name) - (await namesIn(page)).indexOf('indexer')).toBe(2);
  const names = await namesIn(page);
  const at = names.indexOf('indexer');
  const xs = await Promise.all(
    [0, 1, 2].map(
      async (i) =>
        /** @type {any} */ (
          await rowOf(page, names[at + i])
            .locator('.agent-btn')
            .boundingBox()
        ).x,
    ),
  );
  expect(xs[1] - xs[0]).toBeGreaterThan(10);
  expect(Math.round(xs[2] - xs[1])).toBe(Math.round(xs[1] - xs[0]));
});

test('no list of personas has it, and only its own conversation’s mention menu offers it', async ({ page }) => {
  const name = await started(page);
  const other = Object.values(app.store.state.threads).find((/** @type {any} */ t) => t.kind !== 'topic' && t.id !== room.id && t.members.length);
  const menu = async (/** @type {string} */ threadId) => {
    await page.goto(`${app.origin}/#/t/${threadId}`);
    await synced(page, app);
    await page
      .locator('.composer textarea')
      .first()
      .fill(`@${name.slice(0, 4)}`);
    return page.locator('.mention-menu', { hasText: name });
  };
  await expect(await menu(room.id)).toBeVisible();
  await expect(await menu(/** @type {any} */ (other).id)).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('tab', { name: 'Personas' }).click();
  await expect(dialog.locator('.persona-row', { hasText: 'indexer' })).toBeVisible();
  await expect(dialog.locator('.persona-row', { hasText: name })).toHaveCount(0);
});

test('/stop reaches a child through its parent, whose own turn is over, or by its name, and one that waits has its Stop', async ({ page }) => {
  for (const to of ['', '@indexer ', 'its own']) {
    const name = await started(page);
    await expect(rowOf(page, name)).toBeVisible(); // the page has it, with its events late too
    const command = to === 'its own' ? `@${name} /stop` : `${to}/stop`;
    const box = page.locator('.composer textarea').first();
    await box.fill(command);
    await box.press('Enter');
    await expect(rowOf(page, name), command).toHaveCount(0);
    finish.clear();
  }
  const waiting = await started(page);
  const se = arrange.agentIn(app.rt, room.id, waiting);
  arrange.setSession(app.rt, se.id, { state: 'idle', currentStep: '' });
  await expect(page.locator('.agents-sec').getByRole('button', { name: `Stop ${waiting}` })).toBeVisible();
});

test('a line the release before left in a conversation still opens its thread', async ({ page }) => {
  const { rt } = app;
  const line = rt.threads.addItem(room.id, { kind: 'system', variant: 'child', by: 'indexer', handle: 'old-otter', text: 'Read the queue', state: 'done' });
  const { threadId } = rt.startTopic(room.id, line.id);
  arrange.post(rt, threadId, { kind: 'agent', handle: 'old-otter', text: 'It was read long ago.', status: 'done' });
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  await expect(page.locator('.sys-line', { hasText: 'old-otter' })).toContainText('finished · Read the queue');
  await page.getByRole('link', { name: 'old-otter: open its thread' }).click();
  await expect(page.locator('aside.sidepanel').getByText('It was read long ago.')).toBeVisible();
});

test('two in one thread, at 375 px: each line is one line, with its branch once it has ended', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const { rt } = app;
  const se = arrange.agentIn(rt, room.id, 'indexer');
  const post = arrange.post(rt, room.id, {
    kind: 'agent',
    sessionId: se.id,
    personaId: se.personaId,
    handle: 'indexer',
    text: 'Two are on it.',
    status: 'done',
  });
  const { threadId } = rt.startTopic(room.id, post.id);
  const line = { kind: 'system', variant: 'child', by: 'indexer', text: 'Check the retry path in the queue, and say what it does.' };
  rt.threads.addItem(threadId, { ...line, handle: 'calm-heron', state: 'working' });
  rt.threads.addItem(threadId, { ...line, handle: 'proud-walnut', state: 'done', branch: 'postbox/proud-walnut' });
  await page.goto(`${app.origin}/#/t/${room.id}/side/${threadId}`);
  await synced(page, app);
  const lines = page.locator('aside.sidepanel .sys-line');
  await expect(lines).toHaveText(['indexer started calm-heron · at work', 'indexer started proud-walnut · finished · postbox/proud-walnut']);
  const tall = await lines.evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().height)));
  expect(tall[0]).toBeLessThan(24);
  expect(tall[1], 'the branch may wrap once').toBeLessThan(44);
});
