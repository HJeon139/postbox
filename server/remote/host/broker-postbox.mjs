// Postbox’s messages to the daemon’s broker (#120): the snapshot, answers and replies, and what the broker sends
// again after each Postbox hello.

import { REMOTE_READ_TIMEOUT_MS } from '../../../shared/limits.mjs';
import { armReadTimer, settled, settleOffline, settleTaken } from './broker-offline.mjs';
import { sendTool } from './broker-pictures.mjs';
import { endPrompt, onAnswer, orphaned, promptBody } from './broker-prompts.mjs';
import { CLOSING, ended, exists, note } from './broker-records.mjs';
import { saveSnapshot, snapshotItems } from './broker-snapshot.mjs';
import { CANCELED, otherDriver } from './broker-state.mjs';
import { onReply } from './broker-tools.mjs';

/** @typedef {import('./broker-state.mjs').Broker} Broker */

/** The message types onMessage takes. */
const HANDLED = new Set(['snapshot', 'snapshot-items', 'answer', 'reply']);

/**
 * snapshot, snapshot-items, answer and reply; false for any other.
 * @param {Broker} b @param {any} m
 * @param {{ send: (type: string, body: Record<string, unknown>) => void, fail: (code: string, text: string) => void }} reply
 */
export async function onMessage(b, m, reply) {
  // A closed broker takes nothing from Postbox (#426): a reply would take a new claim, whose record the close isn't
  // waiting for. A reply or answer is left for the next daemon, which Postbox sends it to again; a snapshot is dropped.
  if (b.closed) {
    if (m.type === 'reply' || m.type === 'answer' || m.type === 'snapshot-items')
      reply.fail('internal', `${CLOSING[0].toUpperCase()}${CLOSING.slice(1)}. Send it again.`);
    return HANDLED.has(m.type);
  }
  switch (m.type) {
    case 'snapshot':
      await saveSnapshot(b, m.turn, { turn: m.turn, home: m.home, threads: m.threads });
      return true;
    case 'snapshot-items':
      await snapshotItems(b, m, reply);
      return true;
    case 'answer':
      await onAnswer(b, m, reply);
      return true;
    case 'reply':
      await onReply(b, m, reply);
      return true;
  }
  return false;
}

/**
 * After each welcome: everything still waiting for Postbox, again. A prompt whose turn has ended can’t be answered,
 * nor one no shim waits for (orphaned), so it’s ended instead.
 * @param {Broker} b @param {(type: string, body: Record<string, unknown>) => void} send
 */
export async function onHello(b, send) {
  const turns = new Set([...b.tools.values(), ...b.prompts.values(), ...b.expiries.values()].map((x) => x.turn));
  const gone = new Set();
  const over = new Set();
  for (const turn of turns) {
    if (!(await exists(b.p.turn(turn)))) gone.add(turn);
    else if (await ended(b, turn)) over.add(turn);
  }
  // A folder that went (H5’s cleanup) takes its records with it.
  for (const map of [b.tools, b.prompts, b.expiries]) for (const [k, x] of map) if (gone.has(x.turn)) map.delete(k);
  await Promise.all(
    [...b.prompts.values()]
      .filter((q) => !q.answer && (over.has(q.turn) || orphaned(b, q)))
      .map((q) => endPrompt(b, q.turn, q.id, b.now(), over.has(q.turn) ? CANCELED : 'expired', true)),
  );
  for (const t of b.tools.values()) {
    // Sent on unless answered, or being answered offline. A live reply still being written is neither: if that write fails,
    // nothing else would send the call (the integrator's review of #616).
    if (!t.replied && !t.offline) {
      // Another Postbox can’t answer for this turn (#612): a read is answered here, an asked call refused, and a queued
      // one waits for its own Postbox.
      if (otherDriver(b, t.turn)) {
        if (t.route === 'read') settleOffline(b, t).catch(b.log);
        else if (t.route === 'ask') settleTaken(b, t).catch(b.log);
        continue;
      }
      if (t.route === 'read') {
        const elapsed = Math.max(0, b.now() - (t.arrived ?? b.now()));
        if (elapsed >= REMOTE_READ_TIMEOUT_MS) {
          settleOffline(b, t).catch(b.log);
          continue;
        }
      }
      sendTool(b, t, send);

      if (t.route === 'read') armReadTimer(b, t);
    }
  }
  for (const q of b.prompts.values()) if (!q.answer && !otherDriver(b, q.turn)) send('prompt', promptBody(q));
  for (const [k, x] of [...b.expiries]) {
    if (otherDriver(b, x.turn)) continue;
    send('prompt-expired', { id: x.id, turn: x.turn, at: x.at, reason: x.reason });
    b.expiries.delete(k);
    note(b, x.turn, 'prompts', { op: 'expiry-sent', id: x.id });
  }
}

/**
 * Postbox’s connection is gone and no replacement has said hello: every unsettled read is answered from the snapshot now
 * (#582, link.md). When another Postbox took over, every open asked call is refused too (#612).
 * @param {Broker} b @param {string} [reason]
 */
export function driverLost(b, reason) {
  // The daemon closes the broker before its connections, so the last close of a driver can arrive here after it: the
  // folders may be gone, and nothing is waiting for the answer.
  if (b.closed) return;
  for (const t of b.tools.values()) {
    if (settled(t)) continue;
    if (t.route === 'read') settleOffline(b, t).catch(b.log);
    else if (t.route === 'ask' && reason === 'taken-over') settleTaken(b, t).catch(b.log);
  }
}
