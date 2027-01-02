// An agent’s changes to its blocks and apps are made in the order it sent them. One of a review waits for the disk
// (review-store.mjs), and so does one of an app under review; the next, which may not, would overtake it: a withdrawal
// made before the update it follows, which then opened the review again. Two calls come so at once from a host, whose
// agent hears “sent” as each is queued, and from a backend that calls tools side by side.

import { stoppedSince } from './review-change.mjs';

/** The tools that change a block or an app, or read one to change it. */
const ORDERED = ['show_block', 'update_block', 'review_block', 'show_app', 'update_app', 'retire_app'];

/** Each agent’s last such call still under way, by its Apps. @type {WeakMap<any, Map<string, Promise<any>>>} */
const UNDER_WAY = new WeakMap();

/**
 * The tools with those in order: one called while another of the agent’s is under way starts once that ends, however it
 * does, unless its turn was stopped, or between turns its background period ended, meanwhile. With none under way it’s
 * called at once, and answers at once if the tool does. @param {any} apps @param {string} sessionId
 * @param {Record<string, Function>} tools @param {any} [turn]  the one they’re called in @param {any} [period]  between turns, the one they write in
 */
export function orderedTools(apps, sessionId, tools, turn, period = null) {
  const last = UNDER_WAY.get(apps) ?? new Map();
  UNDER_WAY.set(apps, last);
  // A tool that calls another through `this` reaches the bare one, which waits for nothing.
  const raw = { ...tools };
  for (const name of ORDERED)
    tools[name] = (/** @type {any[]} */ ...args) => {
      const before = last.get(sessionId);
      const call = () => raw[name].apply(raw, args);
      const done = before ? before.then(() => stoppedSince(turn, period) ?? call()) : call();
      if (typeof done?.then !== 'function') return done;
      const ended = done.then(
        () => {},
        () => {}, // its caller hears it
      );
      last.set(sessionId, ended);
      void ended.then(() => last.get(sessionId) === ended && last.delete(sessionId));
      return done;
    };
  return tools;
}
