// Whether an entry waiting in an agent’s inbox may start its turn, by how the agent is. Moved out of Delivery, which holds
// the inbox (server/delivery.mjs).

import { failedForYou } from '../shared/needs.mjs';

/**
 * Sources that are the person’s own action, an app’s event included, since it’s their click: one starts a failed
 * agent’s turn, as it did before entries.
 */
const PERSON = new Set(['person', 'answer', 'command', 'event']);

/**
 * Whether an agent is out of quota now: a failed turn recorded it (turn-quota.mjs), and the reset the harness gave, if
 * any, is still ahead (#442). @param {{ quota?: { until: number | null } | null }} se
 */
const outOfQuota = (se) => Boolean(se.quota) && (se.quota?.until == null || se.quota.until > Date.now());

/**
 * Whether an entry can start a turn: not a notice, and, for an agent whose failure needs the person, their own action or
 * its own scheduled wake, since anything else waits for them; not their messages that were waiting when its turn failed, though
 * (Delivery’s failedWith). Out of quota, the person’s own action alone (#442).
 * @param {{ id: string, source: string }} e @param {any} se  the agent’s session
 * @param {Set<string>} [held]  the person’s messages its failure holds
 */
export function startsTurn(e, se, held) {
  if (e.source === 'notice') return false;
  // Out of quota, only the person’s own action tries again before the reset (#442): anything else would fail the same way.
  if (outOfQuota(se) && !PERSON.has(e.source)) return false;
  if (se.state !== 'failed') return true;
  // One that failed for its quota alone needed no one, and it’s back, so everything that waited for it goes: a mention, an
  // ask to review, the person’s message (#2221). One about to try again by itself takes it then.
  if (!outOfQuota(se) && !failedForYou(se) && !se.autoRetry && !se.wakeRetry) return true;
  // A scheduled wake is the agent’s own, which started a failed agent’s turn before entries, as its retries rely on (#466).
  if (e.source === 'scheduled') return true;
  return PERSON.has(e.source) && !held?.has(e.id);
}
