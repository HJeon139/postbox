// @all in the composer and on the sent message (#2261; designs/rooms-at-scale.md, “@all: every agent in the room”):
// the @ menu offers it where Enter on a bare @ can’t pick it, the hint names whom it wakes, and the message keeps a
// line that says whom it went to, in the conversation and in a topic thread, at a desktop’s and a phone’s width.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { expectTidyText } from './text-layout.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('mention-all');
  arrange.withAdapter(app.rt, { name: 'claude-code', folderFor: async () => app.root, deliver: async (_se, _message, ctx) => ctx.text('Noted.') });
  for (const handle of ['ann', 'ben', 'cam', 'allison']) app.rt.createPersona({ handle, backend: 'claude-code' });
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** A room of these agents, open in the page. */
async function room(page, title, names = ['ann', 'ben', 'cam']) {
  const t = app.rt.createThread({
    projectId: Object.keys(app.store.state.projects)[0],
    title,
    personaIds: names.map((h) => arrange.persona(app.rt, h).id),
  });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  return t;
}
const input = (page) => page.locator('#composer-input');
const hint = (page) => page.locator('.composer:has(#composer-input) .hint');
const options = (page) => page.locator('#mention-list [role=option]');
async function typed(page, text) {
  await input(page).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(text);
}

test('the @ menu offers the room last, and first once @all is typed whole', async ({ page }) => {
  await room(page, 'Menu');
  await typed(page, '@');
  await expect(options(page).last()).toContainText('all');
  await expect(options(page).last()).toContainText('Every agent here');
  await expect(options(page).first(), 'Enter on a bare @ picks one agent').toHaveAttribute('aria-selected', 'true');
  await expect(options(page).first()).toContainText('ann');
  await typed(page, '@al');
  await expect(options(page)).toHaveText([/allison/, /Every agent here/]);
  await typed(page, '@all');
  await expect(options(page)).toHaveText([/Every agent here/, /allison/]);
  await page.keyboard.press('Enter');
  await expect(input(page)).toHaveValue('@all ');
  await expect(hint(page)).toContainText('Wakes ann, ben, cam');
});

test('the menu doesn’t offer the room where one agent is in it', async ({ page }) => {
  await room(page, 'Alone', ['ann']);
  await typed(page, '@al');
  await expect(options(page)).toHaveText([/allison/]);
});

test('a command after @all says it goes to everyone as a message', async ({ page }) => {
  await room(page, 'Command');
  await typed(page, '@all /compact');
  await expect(hint(page)).toContainText('A command runs for one agent, so Enter sends this to ann, ben, cam as a message');
});

for (const width of [1280, 375])
  test(`at ${width} px the sent message marks @all and says whom it went to, also after another agent joins`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const t = await room(page, `Sent ${width}`);
    await typed(page, '@all the API changed');
    await page.keyboard.press('Enter');
    const mine = page.locator('.turn.me').filter({ hasText: 'the API changed' });
    await expect(mine.locator('.mention')).toHaveText('@all');
    await expect(mine.locator('.went-back')).toHaveText('Sent to @ann, @ben and @cam');
    await expect(page.locator('.turn:not(.me)').filter({ hasText: 'Noted.' })).toHaveCount(3);
    app.rt.ensureSession(t.id, arrange.persona(app.rt, 'allison').id);
    await synced(page, app);
    await page.reload();
    await synced(page, app);
    await expect(mine.locator('.went-back')).toHaveText('Sent to @ann, @ben and @cam');
    await expectTidyText(page);
  });

test('in a topic thread the hint names the whole room', async ({ page }) => {
  const t = await room(page, 'Topic');
  const said = arrange.post(app.rt, t.id, { kind: 'user', text: 'The plan', to: ['ann'] });
  const { threadId } = app.rt.startTopic(t.id, said.id);
  await synced(page, app);
  await page.goto(`${app.origin}/#/t/${t.id}/side/${threadId}`);
  await page.locator('#side-input').fill('@all is this right?');
  await expect(page.locator('.composer:has(#side-input) .hint')).toContainText('Wakes ann, ben, cam');
});
