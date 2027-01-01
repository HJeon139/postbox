// #2726: a reply drawn again whole replaces its links and buttons, so a press that began on one and ends after the
// redraw ended on a new node, and the browser fired no click. Each case holds the mouse down on a control in a reply,
// has the page hear what draws it again (the turn’s end, a change to the reply, a reaction, a glossary term), then lets
// go: the click lands, and the redraw it held lands after it. With no press, the redraw comes at once, and a press
// elsewhere doesn’t hold a running reply’s streaming text.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { scriptedRoom } from './live-scripts.mjs';
import { frames, PHONE, synced } from './postbox.mjs';

const scripted = scriptedRoom(test, 'reply-press');
const { scripts, hold, go, at, room } = scripted;

const LINK = 'the design notes';
const REPLY = `The parser counts each widget once. See [${LINK}](https://example.com/notes) for why.`;

/**
 * Runs in the page before Postbox does: notes each click on a link or a button, by its name, and keeps a link to
 * example.com from opening.
 */
function noteClicks() {
  const w = /** @type {any} */ (window);
  w.clicked = [];
  addEventListener(
    'click',
    (e) => {
      const c = e.target instanceof Element ? e.target.closest('a, button') : null;
      if (!c) return;
      w.clicked.push((c.getAttribute('aria-label') ?? c.textContent ?? '').trim());
      if (c.matches('a[href^="https://example.com"]')) e.preventDefault();
    },
    { capture: true },
  );
}
const clicked = (page) => page.evaluate(() => /** @type {any} */ (window).clicked);

/** Opens a room of one agent with a finished reply from it. @param {import('@playwright/test').Page} page @param {string} title @param {string} handle */
async function withReply(page, title, handle) {
  const { rt } = scripted.app;
  const t = room(title, [handle]);
  const se = arrange.agentIn(rt, t.id);
  const it = arrange.post(rt, t.id, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text: REPLY, status: 'done' });
  await page.addInitScript(noteClicks);
  await page.goto(`${scripted.app.origin}/#/t/${t.id}`);
  await synced(page, scripted.app);
  const reply = page.locator(`[data-key="${it.id}"]`);
  await expect(reply.getByRole('link', { name: LINK })).toBeVisible();
  return { t, se, it, reply };
}

/** Puts the mouse down on a control, and has the page hear `change` before it lets go. */
async function pressAcross(page, control, change) {
  await control.scrollIntoViewIfNeeded();
  await control.hover();
  await page.mouse.down();
  await change();
  await synced(page, scripted.app);
  await frames(page);
}

test('#2726 a press on a link in a running reply that’s down as its turn ends still clicks, and the reply is drawn after', async ({ page }) => {
  scripts.set('ender', async ({ emit, who }) => {
    emit({ kind: 'text', text: REPLY });
    await hold(who, 1);
  });
  const t = room('Press at the end', ['ender']);
  await page.addInitScript(noteClicks);
  await page.goto(`${scripted.app.origin}/#/t/${t.id}`);
  await synced(page, scripted.app);
  scripted.app.rt.sendMessage(t.id, { text: '@ender write it up' });
  await expect.poll(() => at('ender')).toBe(1);
  const reply = page.locator('.item').filter({ has: page.getByRole('link', { name: LINK }) });
  const link = reply.getByRole('link', { name: LINK });
  await expect(link).toBeVisible();
  await expect(reply.getByRole('button', { name: 'Copy link' }), 'no actions while it runs').toHaveCount(0);
  await pressAcross(page, link, async () => {
    go('ender');
    await expect.poll(() => arrange.liveTurns(scripted.app.rt)).toBe(0);
  });
  await page.mouse.up();
  await expect.poll(() => clicked(page), { message: 'the click landed on the link' }).toContain(LINK);
  await expect(reply.getByRole('button', { name: 'Copy link' }), 'the finished reply, drawn once the press ended').toBeVisible();
});

for (const { width, height, phone } of [
  { width: 1280, height: 900, phone: false },
  { width: 375, height: 812, phone: true },
])
  test.describe(`${width} px`, () => {
    test.use(phone ? { viewport: { width, height }, ...PHONE } : { viewport: { width, height } });

    test(`${width} px: a press on Copy link that’s down as its reply changes still clicks, and the change is drawn after`, async ({ page }) => {
      const { t, it, reply } = await withReply(page, `Amended ${width}`, `amender${width}`);
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await pressAcross(page, reply.getByRole('button', { name: 'Copy link' }), async () => {
        arrange.setItem(scripted.app.rt, t.id, it.id, { text: `${REPLY} Amended.` });
      });
      await expect.soft(reply, 'the change waits while the press is down').not.toContainText('Amended.');
      await page.mouse.up();
      await expect.poll(() => clicked(page), { message: 'the click landed on Copy link' }).toContain('Copy link');
      await expect(reply, 'the change, once the press ended').toContainText('Amended.');
    });

    test(`${width} px: with no press, a change to a reply is drawn as soon as it’s heard`, async ({ page }) => {
      const { t, it, reply } = await withReply(page, `No press ${width}`, `still${width}`);
      arrange.setItem(scripted.app.rt, t.id, it.id, { text: `${REPLY} Amended.` });
      await synced(page, scripted.app);
      await frames(page);
      expect(await reply.textContent(), 'drawn in the frame it was heard').toContain('Amended.');
    });
  });

test('#2726 a press on a reaction that’s down as an agent reacts still clicks', async ({ page }) => {
  const { t, se, it, reply } = await withReply(page, 'Reactions', 'reactor');
  const good = reply.getByRole('button', { name: /^Good/ });
  await pressAcross(page, good, async () => {
    arrange.react(scripted.app.rt, t.id, it.id, '✅', se);
  });
  await expect
    .soft(reply.getByRole('button', { name: /^Done/ }), 'the agent’s reaction waits while the press is down')
    .toHaveAttribute('aria-label', 'Done: react');
  await page.mouse.up();
  await expect.poll(() => clicked(page), { message: 'the click landed on Good' }).toContain('Good: react');
  await expect(good, 'your reaction').toHaveAttribute('aria-pressed', 'true');
  await expect(reply.getByRole('button', { name: /^Done/ }), 'the agent’s, once the press ended').toHaveAttribute('aria-label', /from reactor/);
});

test('#2726 a press on a side thread’s line that’s down as its agent finishes there still opens it', async ({ page }) => {
  const { rt } = scripted.app;
  const { t, se } = await withReply(page, 'Side link', 'sider');
  const side = arrange.putThread(rt, {
    ...{ id: `th_side${t.id.slice(3)}`, projectId: t.projectId, title: 'sider ↔ critic', kind: 'side', parentId: t.id },
    ...{ pair: 'critic|sider', woke: 'sider', members: [], lastSpeaker: null, hops: 0, queue: [], createdAt: Date.now() },
  });
  arrange.post(rt, t.id, { kind: 'sidelink', sideThreadId: side.id, from: 'critic', to: 'sider', count: 1 });
  arrange.setSession(rt, se.id, { state: 'tool', sideTurn: { threadId: side.id } });
  await synced(page, scripted.app);
  const line = page.getByRole('link', { name: /critic asked sider/ });
  await expect(line).toContainText('sider is calling tools');
  await pressAcross(page, line, async () => {
    arrange.setSession(rt, se.id, { state: 'idle', sideTurn: null });
  });
  await expect.soft(line, 'the line waits while the press is down').toContainText('sider is calling tools');
  await page.mouse.up();
  await expect(page, 'the click landed: the side thread opened').toHaveURL(new RegExp(`/side/${side.id}$`));
  await expect(line, 'the line, once the press ended').not.toContainText('calling tools');
});

test('#2726 a press on a link in a reply that’s down as a term it uses is defined still clicks', async ({ page }) => {
  const { se, reply } = await withReply(page, 'Glossary', 'definer');
  await pressAcross(page, reply.getByRole('link', { name: LINK }), async () => {
    scripted.app.rt.toolsFor(se.id).define_term({ term: 'widget', definition: 'One part the parser counts.' });
  });
  await page.mouse.up();
  await expect.poll(() => clicked(page), { message: 'the click landed on the link' }).toContain(LINK);
  await expect(reply.locator('.term'), 'the term, marked once the press ended').toHaveCount(1);
});

test('#2726 a press elsewhere doesn’t hold a running reply’s streaming text', async ({ page }) => {
  scripts.set('streamer', async ({ emit, who }) => {
    emit({ kind: 'text', text: 'First part.' });
    await hold(who, 1);
    emit({ kind: 'text', text: ' Second part.' });
    await hold(who, 2);
  });
  const { t, it, reply } = await withReply(page, 'Streaming', 'streamer');
  scripted.app.rt.sendMessage(t.id, { text: '@streamer go on' });
  await expect.poll(() => at('streamer')).toBe(1);
  const running = page.locator('.item').filter({ hasText: 'First part.' });
  await expect(running).toBeVisible();
  await pressAcross(page, reply.getByRole('button', { name: 'Copy link' }), async () => {
    // A change to the pressed reply, which waits for the press: while it waits, the press is still down.
    arrange.setItem(scripted.app.rt, t.id, it.id, { text: `${REPLY} Amended.` });
    go('streamer');
    await expect.poll(() => at('streamer')).toBe(2);
  });
  await expect(running, 'the streaming text, while the press is down').toContainText('Second part.');
  await expect.soft(reply, 'the pressed reply’s change still waits').not.toContainText('Amended.');
  await page.mouse.up();
  await expect(reply).toContainText('Amended.');
  await expect
    .poll(() => {
      go('streamer');
      return arrange.liveTurns(scripted.app.rt);
    })
    .toBe(0);
});

test('#2726 two replies changed under one press, then reacted to under another, are each drawn once it ends', async ({ page }) => {
  const { rt } = scripted.app;
  const { t, se, it: first, reply: one } = await withReply(page, 'Two at once', 'pair');
  const second = arrange.post(rt, t.id, {
    kind: 'agent',
    sessionId: se.id,
    personaId: se.personaId,
    handle: se.handle,
    text: 'A second reply.',
    status: 'done',
  });
  const two = page.locator(`[data-key="${second.id}"]`);
  await expect(two).toBeVisible();
  const both = /** @type {const} */ ([
    ['the first', first, one],
    ['the second', second, two],
  ]);
  const inThread = one.getByRole('button', { name: 'Reply in thread' });
  /** Lets go away from the button, so the press ends with no click. */
  const letGo = async () => {
    await page.mouse.move(0, 0);
    await page.mouse.up();
  };

  await pressAcross(page, inThread, async () => {
    for (const [, it] of both) arrange.setItem(rt, t.id, it.id, { text: `${it.text} Amended.` });
  });
  for (const [name, , reply] of both) await expect.soft(reply, `${name}’s change waits while the press is down`).not.toContainText('Amended.');
  await letGo();
  for (const [name, , reply] of both) await expect.soft(reply, `${name}’s change, once the press ended`).toContainText('Amended.');

  await pressAcross(page, inThread, async () => {
    for (const [, it] of both) arrange.react(rt, t.id, it.id, '✅', se);
  });
  await letGo();
  for (const [name, , reply] of both)
    await expect.soft(reply.getByRole('button', { name: /^Done/ }), `${name}’s reaction, once the press ended`).toHaveAttribute('aria-label', /from pair/);
});
