// A room whose @coder’s Claude Code process outlived its first turn with background jobs b1, b2 and b3 running, and a
// stand-in CLI the test feeds: each feed() is one chunk of output, so events that come together are read together. For
// the messages held while a report is owed (live-held-enters). The events are hand-written after a real room’s recording.

import { lines } from './live-admission-room.mjs';
import { room, sleep, until } from './live-process-room.mjs';

export const init = { type: 'system', subtype: 'init', session_id: 's1' };
const echo = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Go' }] }, parent_tool_use_id: null, isReplay: true };
const result = { type: 'result', subtype: 'success', session_id: 's1' };
const says = (/** @type {string} */ text) => ({
  type: 'assistant',
  session_id: 's1',
  message: { id: `m_${text}`, role: 'assistant', content: [{ type: 'text', text }] },
});
export const running = (/** @type {string[]} */ ...ids) => ({
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: ids.map((task_id) => ({ task_id, task_type: 'local_bash' })),
});
/** The turn that reports a job, from its init to its result. @param {string} text */
export const reportTurn = (text) => [init, says(text), { ...result, origin: { kind: 'task-notification' } }];
/** A written message’s turn. @param {string} text */
export const messageTurn = (text) => [init, echo, says(text), result];

export async function heldRoom() {
  let end = () => {};
  const resume = new Promise((r) => {
    end = () => r(undefined);
  });
  const first = [init, echo, running('b1', 'b2', 'b3'), says('Started three jobs.'), result];
  const r = room([first, 'block'], { pauseAfter: first.length, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the jobs in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  const execution = /** @type {any} */ (r.rt.running.executionOf(r.se.id));
  return {
    ...r,
    execution,
    /** One chunk of the CLI’s output, read before this returns. @param {any[]} events */
    async feed(...events) {
      r.children[0].stdout.write(events.map((e) => `${JSON.stringify(e)}\n`).join(''));
      await sleep(20);
    },
    send: (/** @type {string} */ text) => r.rt.sendMessage(r.t.id, { text: `@coder ${text}` }),
    /** The messages written into the process after its first, as text. */
    written: () => lines(r.spawned[0]).slice(1),
    /** What the agent’s replies say, in order. */
    replies: () =>
      r.store
        .items(r.t.id)
        .filter((/** @type {any} */ i) => i.kind === 'agent')
        .map((/** @type {any} */ i) => i.text),
    /** How the agent reads: waiting on its process, or its state. */
    reads: () => {
      const se = r.store.state.sessions[r.se.id];
      return se.state === 'tool' && se.background === true ? 'waiting' : se.state;
    },
    /** The process ends: its output closes once its stdin has. */
    end,
  };
}
