// A failed reply to install from (#732), for tests/remote-install-reconnect.test.mjs: the person’s click on its route,
// and a turn that failed as not installed over tests/remote-e2e-install-rig.mjs’s fake ssh.

import { hostsRoute } from '../server/hosts-routes.mjs';
import { postbox } from './remote-e2e-install-rig.mjs';
import { until } from './remote-hosts-fixtures.mjs';
import { settled } from './remote-turns-helpers.mjs';

/** The person’s click, as the page sends it: the reply’s install route, with nothing in the body unless `body` says. */
export const click = (/** @type {any} */ rt, /** @type {string} */ threadId, /** @type {string} */ itemId, body = {}) =>
  hostsRoute(rt, `/api/threads/${threadId}/items/${itemId}/install`, 'POST', body);

/** The thread’s failed replies. @param {any} p */
const failedIn = (p) => p.store.items(p.threadId).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed');
/** A Postbox whose host has an older Postbox and the consent off, with the person’s messages’ turn failed there. */
/**
 * A Postbox whose host has an older Postbox and the consent off, where one turn took both of the person’s messages and
 * failed there as not installed: a first turn, held at its attach, is stopped with both waiting behind it, so the turn
 * after takes them together. @param {{ fail?: { code: number, stderr: string } }} [o]
 */
export async function failedTurn(o = {}) {
  /** @type {() => void} */
  let release = () => {};
  const p = postbox({ ...o, held: new Promise((r) => (release = () => r())) });
  await p.hosts.setKeepUpdated(p.hostId, false);
  p.rt.sendMessage(p.threadId, { text: 'stopped before it started' });
  const se = Object.values(p.rt.s.sessions).find((x) => x.threadId === p.threadId);
  await until(() => p.rt.s.sessions[se.id].state !== 'idle', 'the first turn to be under way');
  for (const text of ['first, count the lines', 'then say which machine']) p.rt.sendMessage(p.threadId, { text });
  p.rt.stop(se.id, { by: 'you' });
  release();
  await until(() => failedIn(p).length === 1, 'the next turn to fail as not installed', 4000);
  await settled({ rt: p.rt });
  return { p, it: failedIn(p)[0] };
}
