// Rooms for a review whose last required agent leaves (#2545): who started whom, what each turn began with, and a close
// held where it waits for the agent’s process to exit.
import assert from 'node:assert/strict';
import { room } from './review-required-fixture.mjs';

/** What each of an agent’s turns began with, as text. @param {any} s @param {string} handle */
export const startedBy = (s, handle) => s.heard.filter((/** @type {any} */ x) => x.handle === handle).map((/** @type {any} */ x) => JSON.stringify(x.message));

/** A room whose author, and with critic: true its reviewer too, lead started, as a temporary agent. @param {{ critic?: boolean }} [o] */
export function ledRoom({ critic = false } = {}) {
  const s = room({ required: ['critic'], handles: ['author', 'critic', 'lead'] });
  const lead = s.se('lead');
  for (const handle of critic ? ['author', 'critic'] : ['author']) {
    const persona = s.store.pending.persona(s.se(handle).personaId);
    s.store.emit('persona', { ...persona, child: { by: lead.id } });
  }
  return { s, lead };
}

/** Holds an agent’s close where it waits for its process to exit, until release. @param {any} s @param {string} handle */
export function holdExit(s, handle) {
  const id = s.se(handle).id;
  const { running } = s.rt;
  const own = running.afterExit.bind(running);
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => {
    release = () => r(undefined);
  });
  running.afterExit = (/** @type {string} */ sessionId) => (sessionId === id ? held.then(() => own(sessionId)) : own(sessionId));
  return () => release();
}

/** Settles until an agent has gone. @param {any} s @param {string} handle */
export async function gone(s, handle) {
  for (let i = 0; i < 40 && s.se(handle); i++) await s.settle();
  assert.equal(s.se(handle), undefined, `${handle} closed`);
}

/** Removes an agent whose removal fails partway, after its reviews are left; the retry removes it. @param {any} s @param {string} handle */
export function failOnce(s, handle) {
  const id = s.se(handle).id;
  const { remote } = s.rt;
  const drop = remote.dropJobs.bind(remote);
  remote.dropJobs = (/** @type {string[]} */ ids) => {
    if (ids.includes(id)) throw new Error('injected');
    return drop(ids);
  };
  assert.throws(() => s.rt.deleteSession(id), /injected/);
  return () => {
    remote.dropJobs = drop;
    s.rt.deleteSession(id);
  };
}
