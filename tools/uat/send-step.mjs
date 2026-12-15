// The tester’s `send` action (tools/uat-run.mjs): it writes a message in the conversation, and says where a message
// went that names an agent without its @. Moved from tools/uat-run.mjs, which is at its size.

import { setTimeout as sleep } from 'node:timers/promises';
import { unaddressed } from './tester.mjs';
import { WAIT_MAX_S } from './turns.mjs';

/**
 * Sends the tester’s message, and returns what the tester should know about where it went, or null.
 * @param {{ send: (text: string) => Promise<unknown> }} d  the driver
 * @param {{ text?: string, second?: { after?: number, text?: string } }} a  the action. second: another message, so many
 *   seconds after the first, whether or not an agent is at work by then. A step of its own would wait for a busy agent
 *   to finish first (settle), so a message to one could only be Send now’s (#1614)
 * @param {{ state: any, mainThread: string, pause?: (ms: number) => Promise<unknown> }} o  state: Postbox’s state as the step read it
 * @returns {Promise<string | null>}
 */
export async function sendStep(d, a, { state: st, mainThread, pause = sleep }) {
  const second = a.second ? secondOf(a.second) : null;
  await d.send(a.text ?? '');
  // A message that addresses an agent by name without its @ goes to the last speaker, not to that agent: say
  // so, so the tester knows where it went. The first mixed-room run wrote “critic: …” and “researcher: …”.
  // Who Postbox sends it to: the last speaker, or before anyone has spoken, the conversation’s first agent.
  const t = st?.threads?.[mainThread];
  const last = st?.sessions?.[t?.lastSpeaker ?? t?.members?.[0]]?.handle ?? null;
  const named = unaddressed(
    a.text ?? '',
    Object.values(st?.personas ?? {}).map((p) => p.handle),
    { lastSpeaker: last },
  );
  const notes = [];
  if (named.length)
    notes.push(
      `It addresses “${named[0]}” without the @, so it mentions no agent and went to ${last ? `@${last}, who spoke last` : 'whichever agent spoke last'}. Write @${named[0]} to address it.`,
    );
  if (second) {
    await pause(second.after * 1000);
    await d.send(second.text);
    notes.push(`Sent the second message ${second.after} s after the first, with Enter.`);
  }
  return notes.join(' ') || null;
}

/** The second message, checked before the first is sent. @param {{ after?: number, text?: string }} second */
function secondOf({ after, text }) {
  const seconds = Number(after);
  if (!(seconds >= 1 && seconds <= WAIT_MAX_S)) throw new Error(`A second message goes 1 to ${WAIT_MAX_S} seconds after the first: say how many in after.`);
  if (!String(text ?? '').trim()) throw new Error('A second message needs its text.');
  return { after: seconds, text: String(text) };
}
