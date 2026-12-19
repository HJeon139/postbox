// A draft that grows the composer at the end of the conversation keeps the newest message above it, and the next
// reply is followed (#422), in the conversation and in the thread panel; a composer that shrinks as the draft is sent
// leaves the view following (#360). Scrolled up, a growing draft moves nothing you’re reading. The view’s rules are
// #508’s design, “Browser”. Each test has a conversation of its own; every step waits for the page to hold still and
// then measures once.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { clearance, composerHeight, LONG, open, room, sixLines } from './composer-fixture.mjs';
import { failOnPageErrors, frames, settled, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('composer-grow');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** Streams a reply a few words a frame, ends it, and waits for the page to draw its end. */
async function stream(page, t, se, text) {
  const { rt, store } = app;
  const it = arrange.post(rt, t.id, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text: '', status: 'streaming' });
  for (const chunk of text.match(/\S+\s*/g) ?? []) {
    store.emit('item.text', { threadId: t.id, id: it.id, text: chunk });
    await frames(page);
  }
  arrange.setItem(rt, t.id, it.id, { status: 'done' });
  await expect(page.locator(`[data-key="${it.id}"] .caret`)).toHaveCount(0);
  await settled(page);
  return it;
}

for (const width of [1280, 375]) {
  test(`#422 at ${width} px: at the end, a six-line draft keeps the newest message above the composer`, async ({ page }) => {
    const { t } = room(app, `Draft at the end, ${width}`);
    await open(app, page, t, width);
    await sixLines(page);
    expect(await clearance(page), 'the newest message is still above the composer').toBeGreaterThanOrEqual(0);
  });

  test(`#422 at ${width} px: after a six-line draft, a reply that streams in is followed`, async ({ page }) => {
    const { t, se } = room(app, `Reply after a draft, ${width}`);
    await open(app, page, t, width);
    await sixLines(page);
    await stream(page, t, se, LONG(99));
    expect(await clearance(page), 'the reply ends above the composer').toBeGreaterThanOrEqual(0);
  });
}

test('#422: scrolled up, a growing draft moves nothing you’re reading', async ({ page }) => {
  const { t } = room(app, 'Draft while reading back');
  await open(app, page, t, 1280);
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, -600);
  await expect.poll(() => clearance(page), 'the wheel has scrolled the newest message out of view').toBeLessThan(0);
  await settled(page);
  // The first message that ends below a third of the window: that line itself can fall in the space between two.
  const reading = () =>
    page.evaluate(() => {
      const items = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('#main .item')]);
      const n = items.find((x) => x.getBoundingClientRect().bottom > innerHeight / 3);
      return n ? { key: n.dataset.key ?? '', top: Math.round(n.getBoundingClientRect().top) } : null;
    });
  const before = await reading();
  expect(before, 'a message is in view').not.toBeNull();
  await sixLines(page);
  expect(await reading(), 'the same message, where it was').toEqual(before);
});

test('#360: at the end, sending a six-line draft shrinks the composer, and the reply that streams in is followed', async ({ page }) => {
  const { rt } = app;
  const release = Promise.withResolvers();
  // Resolved when the stream's last chunk is sent: a chunk waits two of the page's frames, and on CI's WebKit those took
  // about 200 ms each, so a fixed poll of 5 s ran out mid-stream with nothing wrong.
  const streamed = Promise.withResolvers();
  const text = LONG(98);
  arrange.withAdapter(rt, {
    name: 'claude-code',
    async folderFor() {
      return app.root;
    },
    async deliver(_session, _message, ctx) {
      // This turn is the only reply. Start its stream after the real send has shrunk the composer.
      await release.promise;
      // Resolved however the stream ends, so a broken one fails on the checks below, not on the test's timeout.
      try {
        for (const chunk of text.match(/\S+\s*/g) ?? []) {
          ctx.text(chunk);
          await frames(page);
        }
      } finally {
        streamed.resolve();
      }
    },
  });
  const persona = rt.createPersona({ handle: 'draft-reviewer', backend: 'claude-code' });
  const { t, se } = room(app, 'Sending a long draft', persona.id);
  try {
    await open(app, page, t, 1280);
    await sixLines(page);
    const grown = await composerHeight(page);
    await page.locator('#composer-input').press('Enter');
    await expect.poll(() => composerHeight(page), { message: 'the composer to shrink once the draft is sent' }).toBeLessThan(grown - 60);
    await expect.poll(() => arrange.running(rt, se.id), { message: 'the draft to start a turn' }).toBe(true);
  } finally {
    release.resolve();
  }
  await streamed.promise;
  await expect.poll(() => arrange.running(rt, se.id), { message: 'the reply’s turn to end once it has streamed' }).toBe(false);
  await synced(page, app);
  await expect(page.locator('#main .item').last()).toContainText(text);
  await settled(page);
  expect(await clearance(page), 'the reply ends above the composer').toBeGreaterThanOrEqual(0);
});

test('#422 in the thread panel: a six-line draft keeps the panel’s newest message above its composer', async ({ page }) => {
  const { rt } = app;
  const { t, se } = room(app, 'Draft in the panel');
  const root = rt.store.items(t.id).find((i) => i.kind === 'agent');
  const { threadId } = rt.startTopic(t.id, root.id);
  for (let i = 1; i <= 30; i++)
    arrange.post(rt, threadId, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text: LONG(i), status: 'done' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${app.origin}/#/t/${t.id}/side/${threadId}`);
  await synced(page, app);
  await expect(page.locator(`.sidepanel .transcript[data-thread="${threadId}"] .item`).first()).toBeVisible();
  await settled(page);
  const panelClearance = () =>
    page.evaluate(() => {
      const items = document.querySelectorAll('.sidepanel .sp-body .item');
      const foot = document.querySelector('.sidepanel .sp-foot');
      return Math.round((foot?.getBoundingClientRect().top ?? 0) - (items[items.length - 1]?.getBoundingClientRect().bottom ?? 0));
    });
  expect(await panelClearance(), 'the panel’s newest message starts above its composer').toBeGreaterThanOrEqual(0);
  const input = page.locator('.sidepanel textarea');
  const height = () => page.locator('.sidepanel .sp-foot').evaluate((c) => Math.round(c.getBoundingClientRect().height));
  const before = await height();
  await input.click();
  for (let i = 1; i <= 6; i++) {
    await input.pressSequentially(`Line ${i} of the draft`);
    if (i < 6) await input.press('Shift+Enter');
  }
  await expect.poll(height, { message: 'the panel’s composer to grow with the draft' }).toBeGreaterThan(before + 60);
  await settled(page);
  expect(await panelClearance(), 'the panel’s newest message is still above its composer').toBeGreaterThanOrEqual(0);
});

/**
 * In one task, as sending a draft does: empty the composer and size it, so the page shortens and the browser clamps the
 * view. Then, after the page’s own reactions to that change have run but before the frame’s scroll event, hand it an
 * agent’s reply. Without the clamp being noted, the reply finds the view above the new end and reads it as a scroll up.
 * @param {import('@playwright/test').Page} page @param {string} threadId @param {string} input  the textarea’s selector
 */
const sendThenReply = (page, threadId, input) =>
  page.evaluate(
    async ({ threadId, input }) => {
      const { client } = await import('/app/js/client.mjs');
      const { apply } = await import('/shared/state.mjs');
      const { fitDraft } = await import('/app/js/composer-size.mjs');
      const ta = /** @type {HTMLTextAreaElement} */ (document.querySelector(input));
      const item = { id: 'it_afterSend', kind: 'agent', handle: 'researcher', text: 'The reply that comes in after the send.', status: 'done', at: Date.now() };
      ta.value = '';
      fitDraft(ta);
      await Promise.resolve();
      apply(client.state, 'item.add', { threadId, item });
      client.emit({ type: 'item.add', data: { threadId, item } });
    },
    { threadId, input },
  );

test('#360: at the end, a composer that shrinks as a draft is sent leaves the view following the next reply', async ({ page }) => {
  const { t } = room(app, 'Shrink, then a reply');
  await open(app, page, t, 1280);
  await sixLines(page);
  await sendThenReply(page, t.id, '#composer-input');
  await settled(page);
  expect(await clearance(page), 'the reply ends above the composer').toBeGreaterThanOrEqual(0);
  await expect(page.locator('.jump'), 'no Jump to latest: the view still follows').toBeHidden();
});

/**
 * In one frame, as a busy page hears them: the agent’s thinking row goes, then its short reply comes, then another. The
 * first reply releases the room the composer left, and the view is clamped up to the shorter page; the second makes the
 * page longer again before the frame’s scroll event. The frame’s one note was already taken by the row going.
 * @param {import('@playwright/test').Page} page @param {string} threadId @param {string} sessionId
 */
const twoRepliesInAFrame = (page, threadId, sessionId) =>
  page.evaluate(
    async ({ threadId, sessionId }) => {
      const { client } = await import('/app/js/client.mjs');
      const { apply } = await import('/shared/state.mjs');
      apply(client.state, 'session.patch', { id: sessionId, state: 'gen' });
      client.emit({ type: 'session', data: client.state.sessions[sessionId] });
      for (const [id, text] of [
        ['it_shortReply', 'A short reply.'],
        ['it_nextReply', 'The next reply, which comes in the same frame.'],
      ]) {
        await Promise.resolve();
        const item = { id, kind: 'agent', handle: 'researcher', sessionId, text, status: 'done', at: Date.now() };
        apply(client.state, 'item.add', { threadId, item });
        client.emit({ type: 'item.add', data: { threadId, item } });
      }
    },
    { threadId, sessionId },
  );

test('#360: at the end, replies that come in the frame the composer’s room is released are followed', async ({ page }) => {
  const { t, se } = room(app, 'Shrink, then two replies');
  await open(app, page, t, 1280);
  arrange.setSession(app.rt, se.id, { state: 'think' });
  await expect(page.locator('#main .working .work-row')).toHaveCount(1);
  await sixLines(page);
  await page.evaluate(async () => {
    const { fitDraft } = await import('/app/js/composer-size.mjs');
    const ta = /** @type {HTMLTextAreaElement} */ (document.querySelector('#composer-input'));
    ta.value = '';
    fitDraft(ta);
  });
  await settled(page);
  expect(await page.locator('#main').evaluate((m) => m.style.marginBottom), 'the room the composer left is held').not.toBe('');
  await twoRepliesInAFrame(page, t.id, se.id);
  await settled(page);
  expect(await clearance(page), 'the newest reply ends above the composer').toBeGreaterThanOrEqual(0);
  await expect(page.locator('.jump'), 'no Jump to latest: the view still follows').toBeHidden();
});

test('#360 in the thread panel: a composer that shrinks as a draft is sent leaves the panel following the next reply', async ({ page }) => {
  const { rt } = app;
  const { t, se } = room(app, 'Shrink in the panel');
  const root = rt.store.items(t.id).find((i) => i.kind === 'agent');
  const { threadId } = rt.startTopic(t.id, root.id);
  for (let i = 1; i <= 30; i++)
    arrange.post(rt, threadId, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text: LONG(i), status: 'done' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${app.origin}/#/t/${t.id}/side/${threadId}`);
  await synced(page, app);
  await expect(page.locator(`.sidepanel .transcript[data-thread="${threadId}"] .item`).first()).toBeVisible();
  await settled(page);
  const input = page.locator('.sidepanel textarea');
  await input.click();
  for (let i = 1; i <= 6; i++) {
    await input.pressSequentially(`Line ${i} of the draft`);
    if (i < 6) await input.press('Shift+Enter');
  }
  await settled(page);
  await sendThenReply(page, threadId, '.sidepanel textarea');
  await settled(page);
  const gap = await page.evaluate(() => {
    const b = /** @type {HTMLElement} */ (document.querySelector('.sidepanel .sp-body'));
    return Math.round(b.scrollHeight - b.scrollTop - b.clientHeight);
  });
  expect(gap, 'the panel is still at its end').toBeLessThanOrEqual(2);
});
