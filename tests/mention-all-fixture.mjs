// What the @all tests share (#2261): a room of three, who had a turn, and the line that says a message went to all.

import { settle, setup } from './side-threads-fixture.mjs';

/** A room of alpha, beta and gamma. */
export function room() {
  const f = setup();
  const gamma = f.rt.ensureSession(f.t.id, f.c.id);
  const turnsOf = (/** @type {any} */ se) => f.adapter.calls.filter((c) => c.sessionId === se.id);
  const items = () => f.store.items(f.t.id);
  return { ...f, gamma, turnsOf, items };
}
/** Who had a turn, in order. */
export const woken = (/** @type {any} */ f) => f.adapter.calls.map((/** @type {any} */ c) => c.handle);
/** Alpha answers the person with `text`; then everyone’s turns run out. */
export async function alphaSays(/** @type {any} */ f, /** @type {string} */ text) {
  f.adapter.next.push(async (/** @type {any} */ c) => c.text(text));
  f.rt.sendMessage(f.t.id, { text: '@alpha go' });
  await settle(f.rt);
  return f.items().find((/** @type {any} */ x) => x.text === text);
}
export const NOTE =
  /\(This went to every agent here\. If it asks anything of you, answer for your part, even if only to say you have nothing\. If it only tells you something, react to (it_\w+) and end with no words\.\)/;
