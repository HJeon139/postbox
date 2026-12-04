// What needs-far.spec.mjs and needs-late.spec.mjs share (#2100): a Postbox whose agents do what a case scripts, long
// rooms with a card that asks far back in them, a latch on the loads of items, and what “landed” means.

import { expect } from '@playwright/test';
import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** Items before and after each card: enough for the transcript window and several ranges of 200. */
export const BEFORE = 1500;
export const AFTER = 2000;

const choice = (handle) => ({
  ...{ id: `ask-${handle}`, type: 'choice', version: 1, title: `${handle}: which source first?`, fallback: `@${handle}: which source first?` },
  options: [
    { id: 'a', label: 'The papers' },
    { id: 'b', label: 'The notes' },
  ],
});
export const asks = async (ctx, handle) => {
  ctx.tools.show_block({ block: choice(handle) });
  ctx.text('I asked.');
};

/** Whether the card is on screen with the keyboard in it. */
export const landed = (page, itemId) =>
  page.evaluate((id) => {
    const node = document.querySelector(`[data-key="${CSS.escape(id)}"]`);
    const b = node?.getBoundingClientRect();
    return !!node && !!b && b.bottom > 0 && b.top < innerHeight && b.height > 0 && node.contains(document.activeElement);
  }, itemId);
export const notHere = (page) => page.locator('.toast').filter({ hasText: 'That message isn’t here' });

export async function heldLoads(page) {
  const waiting = [];
  let open = false;
  await page.route('**/api/threads/*/items*', async (route) => {
    if (!open) await new Promise((go) => waiting.push(go));
    await route.continue();
  });
  return {
    asked: () => waiting.length,
    letGo: () => {
      open = true;
      for (const go of waiting.splice(0)) go(undefined);
    },
  };
}

export const onScreen = (page, itemId) =>
  page.evaluate((id) => {
    const b = document.querySelector(`[data-key="${CSS.escape(id)}"]`)?.getBoundingClientRect();
    return !!b && b.bottom > 0 && b.top < innerHeight && b.height > 0;
  }, itemId);

/** A Postbox for a spec file, with its hooks, and what its cases arrange rooms with. */
class FarRooms {
  /** @param {import('@playwright/test').TestType<any, any>} test @param {string} name */
  constructor(test, name) {
    /** The Postbox, once the file’s cases run. @type {Awaited<ReturnType<typeof startPostbox>>} */
    this.app = /** @type {any} */ (null);
    /** Each held turn’s release. @type {(() => void)[]} */
    this.releases = [];
    /** What an agent’s turn does, by its handle. @type {Map<string, (ctx: any) => Promise<void>>} */
    this.scripts = new Map();
    this.rooms = 0;
    test.beforeAll(() => this.start(name));
    // A turn one case held open is let go before the next waits for the agents to finish.
    test.afterEach(() => {
      for (const release of this.releases.splice(0)) release();
    });
    test.afterAll(async () => this.app?.stop());
  }
  /** @param {string} name */
  async start(name) {
    const app = await startPostbox(name);
    this.app = app;
    arrange.withAdapter(app.rt, {
      name: 'claude-code',
      folderFor: async () => app.root,
      deliver: async (session, message, ctx) => {
        if (message.kind === 'lint') return;
        await this.scripts.get(session.handle)?.(ctx);
      },
    });
    app.store.emit('project', { id: 'pr_far', name: 'Far', folder: app.root });
  }
  /** A handle no room has used yet, from a word. @param {string} word */
  handle(word) {
    return `${word}${this.rooms + 1}`;
  }
  idle() {
    return expect.poll(() => arrange.liveTurns(this.app.rt) + arrange.exitingTurns(this.app.rt), { message: 'the agents to finish' }).toBe(0);
  }
  /** The store with nothing held behind a snapshot, so what was written is what a reader finds. */
  async written() {
    await this.app.store.flush();
    await expect.poll(() => this.app.store.snapshotting || this.app.store.held, { message: 'the store to settle' }).toBeFalsy();
  }
  sessionOf(handle) {
    return /** @type {any} */ (Object.values(this.app.store.state.sessions).find((se) => se.handle === handle));
  }
  async fill(threadId, count, seed) {
    await this.written();
    seedBigRoom(this.app.store, threadId, { count, seed });
    await this.written();
  }
  /** A room with an agent that asks, and a short room to come from. */
  async roomWith(handle) {
    const { app } = this;
    const n = ++this.rooms;
    const persona = app.rt.createPersona({ handle, backend: 'claude-code', permissionMode: 'auto', tools: [] });
    const room = app.rt.createThread({ projectId: 'pr_far', title: `Far ${n}`, personaIds: [persona.id] });
    const other = app.rt.createThread({ projectId: 'pr_far', title: `Elsewhere ${n}`, personaIds: [] });
    await this.written();
    arrange.post(app.rt, other.id, { kind: 'user', text: 'A short room.' });
    return { room, other };
  }
  /** Only this agent needs you, so the top bar’s button goes to its card. */
  onlyNeed(handle) {
    const { app } = this;
    for (const se of Object.values(app.store.state.sessions)) if (se.handle !== handle && se.needs) arrange.setSession(app.rt, se.id, { needs: null });
  }
  /** Opens a room at its end. */
  async open(page, thread) {
    await page.goto(`${this.app.origin}/#/t/${thread.id}`);
    await synced(page, this.app);
    await expect(page.locator('#main > .item').last()).toBeVisible();
  }
  /** A card that asks, far back in a topic thread of a long room, and a short room to come from; only it needs you. */
  async cardInAThread(handle) {
    const { app } = this;
    const { room, other } = await this.roomWith(handle);
    this.scripts.set(handle, (ctx) => asks(ctx, handle));
    await this.fill(room.id, BEFORE, 8);
    const topic = app.rt.startTopic(room.id, app.store.items(room.id)[700].id);
    await this.written();
    await this.fill(topic.threadId, 400, 9);
    app.rt.sendMessage(topic.threadId, { text: `@${handle} where do we start?` });
    await this.idle();
    await this.fill(topic.threadId, 600, 10);
    this.onlyNeed(handle);
    return { room, other, topic, need: this.sessionOf(handle).needs };
  }
}

/** Starts one for a spec file, whose pages’ errors fail its cases. @param {import('@playwright/test').TestType<any, any>} test @param {string} name */
export function farRooms(test, name) {
  failOnPageErrors(test);
  return new FarRooms(test, name);
}
