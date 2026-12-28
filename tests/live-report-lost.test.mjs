// #2791: a turn Claude Code starts itself while a Postbox turn still holds the agent (a review ask reading its pictures,
// or a result read in one chunk with the next init) is posted under a turn of its own, once, and the message still
// gets its answer (designs/architecture/background-processes.md, “What the room shows of a turn the CLI starts
// itself”). The stand-in CLI plays live-admission-room.mjs’s recording: a message’s turn (lines 13 to 19), then the
// job’s end and its report (20 to 25).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seenCall } from '../server/turn-work.mjs';
import * as arrange from './arrange.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { holdRead, pictureRoom } from './live-admission-pictures-room.mjs';
import { idleProcess, lines, RECORDING } from './live-admission-room.mjs';
import { heldRoom, init, messageTurn, reportTurn, running } from './live-held-room.mjs';
import { room, sleep, until } from './live-process-room.mjs';
import { png } from './png.mjs';

const T = { timeout: 20_000 };
const recorded = fixture(RECORDING);
/** The recording’s lines, numbered from 1 as its header names them. @param {number} from @param {number} to */
const played = (from, to) => recorded.slice(from - 1, to);
const REPORT = /The background `sleep 10` finished with exit code 0/;
const ANSWER = /STEER-OK:PINEAPPLE-7 acknowledged/;

/** One chunk of the CLI’s output, read before this returns. @param {any} r @param {any[]} events */
async function feed(r, events) {
  r.children[0].stdout.write(events.map((e) => `${JSON.stringify(e)}\n`).join(''));
  await sleep(20);
}

/**
 * Its one job reported, the process holds nothing: its stdin closes, and the stand-in exits as the CLI does then.
 * @param {any} r
 */
async function exits(r) {
  await until(() => r.children[0].stdin.writableEnded, 'the process’s stdin closed');
  r.children[0].emit('exit', 0, null);
  r.children[0].emit('close', 0, null);
}

/** What coder posted with words, in order. @param {any} r */
const said = (r) =>
  r.store
    .items(r.t.id)
    .filter((/** @type {any} */ i) => i.kind === 'agent' && i.sessionId === r.se.id && String(i.text ?? '').trim())
    .map((/** @type {any} */ i) => i.text);

/** Each of these is posted once, in this order, each under a turn of its own. @param {any} r @param {RegExp[]} expected */
function postedOnce(r, expected) {
  const all = said(r);
  const at = expected.map((x) => all.findIndex((t) => x.test(t)));
  for (const [i, x] of expected.entries()) {
    assert.equal(all.filter((t) => x.test(t)).length, 1, `${x} was posted once: ${all.join(' | ')}`);
    if (i) assert.ok(at[i] > at[i - 1], `${x} came after ${expected[i - 1]}: ${all.join(' | ')}`);
  }
  const turns = r.store
    .items(r.t.id)
    .filter((/** @type {any} */ i) => i.kind === 'agent' && expected.some((x) => x.test(String(i.text ?? ''))))
    .map((/** @type {any} */ i) => i.turnId);
  assert.equal(new Set(turns).size, expected.length, 'each under a turn of its own');
}

for (const when of ['before', 'after'])
  test(
    `#2791 a report turn that starts while a review ask reads its pictures is posted, and the ask answered (the report ends ${when} the read)`,
    T,
    async () => {
      const hold = holdRead(1);
      try {
        const r = await pictureRoom({ 'chart.png': png(40, 30) }, { before: hold.before });
        await hold.ready;
        // The job ends and the CLI starts its report turn, while the ask’s turn reads its picture.
        await feed(r, played(20, 23));
        if (when === 'before') await feed(r, played(24, 25));
        hold.restore();
        if (when === 'after') await feed(r, played(24, 25));
        await exits(r);
        assert.equal(lines(r.spawned[0]).length, 1, 'the ask wasn’t written into the closed process');
        await until(() => r.spawned.length === 2 && /chart\.png/.test(r.spawned[1].stdin), 'the ask started a process of its own');
        await until(() => !r.rt.turns.has(r.se.id), 'its turn ended');
        postedOnce(r, [REPORT, /Tea or coffee\? Pick one above/]); // its answer, the second process’s recording (block)
      } finally {
        hold.restore();
      }
    },
  );

test(
  '#2791 a report turn that starts while a review ask reads its pictures, with another job running, is posted before the ask enters the same process',
  T,
  async () => {
    const hold = holdRead(1);
    try {
      const r = await pictureRoom({ 'chart.png': png(40, 30) }, { before: hold.before });
      await hold.ready;
      // The job ends with another listed as running, which keeps the process open past the report.
      await feed(r, [...played(20, 22), running('b9'), ...played(23, 25)]);
      hold.restore();
      await until(() => lines(r.spawned[0]).length === 2, 'the ask was written into the process after the report');
      assert.notEqual(r.rt.running.executionOf(r.se.id)?.refused, true, 'the process still takes messages');
      await feed(r, played(13, 19));
      await until(() => !r.rt.turns.has(r.se.id), 'its turn ended');
      postedOnce(r, [REPORT, ANSWER]);
      assert.equal(r.spawned.length, 1, 'in the same process');
    } finally {
      hold.restore();
    }
  },
);

test('#2791 a review ask turned away while a report turn waits keeps the notice it took, and its message carries it when it enters', T, async () => {
  const hold = holdRead(1);
  try {
    const r = await pictureRoom(
      { 'chart.png': png(40, 30) },
      {
        before: (room) => {
          hold.before(room);
          arrange.tell(room.rt, room.se.id, 'Your message to bo was delivered.');
        },
      },
    );
    await hold.ready;
    await feed(r, [...played(20, 22), running('b9'), ...played(23, 25)]);
    hold.restore();
    await until(() => lines(r.spawned[0]).length === 2, 'the ask was written into the process after the report');
    assert.match(lines(r.spawned[0])[1], /Your message to bo was delivered\./, 'the ask’s message carries the notice');
    assert.deepEqual(r.store.state.sessions[r.se.id].context ?? [], [], 'and it was taken once, by that message');
  } finally {
    hold.restore();
  }
});

test('#2791 a report turn that waits for a review ask’s picture read is posted even when the process exits first', T, async () => {
  const hold = holdRead(1);
  try {
    const r = await pictureRoom({ 'chart.png': png(40, 30) }, { before: hold.before });
    await hold.ready;
    await feed(r, played(20, 25));
    await exits(r);
    await sleep(20);
    assert.ok(r.rt.running.executionOf(r.se.id), 'the process’s record waits for the report to be read');
    hold.restore();
    await until(() => r.spawned.length === 2 && /chart\.png/.test(r.spawned[1].stdin), 'the ask started a process of its own');
    await until(() => !r.rt.turns.has(r.se.id), 'its turn ended');
    postedOnce(r, [REPORT, /Tea or coffee\? Pick one above/]);
  } finally {
    hold.restore();
  }
});

test('#2791 a background subagent’s call in a report turn that waits is seen at once, for its permission prompt', T, async () => {
  const hold = holdRead(1);
  try {
    const r = await pictureRoom({ 'chart.png': png(40, 30) }, { before: hold.before });
    await hold.ready;
    // background-subagent (2.1.296), line 34: a background subagent’s Bash call.
    const call = fixture('background-subagent')[33];
    await feed(r, [...played(20, 23), call]);
    const asker = r.rt.running.executionOf(r.se.id)?.asker;
    assert.ok(seenCall(asker, call.message.content[0].id), 'its permission prompt finds the call while the turn waits');
    hold.restore();
    await feed(r, played(24, 25));
    await exits(r);
    await until(() => r.spawned.length === 2, 'the ask started a process of its own');
    await until(() => !r.rt.turns.has(r.se.id), 'its turn ended');
    postedOnce(r, [REPORT, /Tea or coffee\? Pick one above/]);
  } finally {
    hold.restore();
  }
});

for (const queued of [false, true])
  test(
    `#2791 a report turn whose init comes in one chunk with a message’s result is posted (${queued ? 'a message queued' : 'nothing queued'})`,
    T,
    async () => {
      const r = await idleProcess();
      r.rt.turnService.run(r.se.id, { kind: 'user', text: 'URGENT: please acknowledge STEER-OK:PINEAPPLE-7' });
      await until(() => lines(r.spawned[0]).length === 2, 'the message was written into the process');
      if (queued) r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
      await feed(r, played(13, 18));
      // The message’s result, the job’s end and the report turn’s init, read together.
      await feed(r, played(19, 23));
      await feed(r, played(24, 25));
      postedOnce(r, [ANSWER, REPORT]);
      assert.equal(lines(r.spawned[0]).length, 2, 'nothing more was written into the process');
      await exits(r);
      if (queued) await until(() => r.spawned.length === 2 && /And then this\./.test(r.spawned[1].stdin), 'the queued message started a process of its own');
      else assert.equal(r.spawned.length, 1, 'and nothing else started');
    },
  );

test(
  '#2791 a report turn whose init comes in one chunk with the result of the report before it is posted, and the message queued behind both answered',
  T,
  async () => {
    const r = await heldRoom();
    const [start, ...rest] = reportTurn('b1 passed.');
    await r.feed(running('b2', 'b3'), start);
    r.send('one');
    // b1’s report ends, b2 ends, and b2’s report starts, read together.
    await r.feed(...rest, running('b3'), ...reportTurn('b2 passed.'));
    assert.equal(r.written().length, 1, 'the message entered after both reports');
    await r.feed(...messageTurn('Answer one.'));
    assert.deepEqual(r.replies(), ['Started three jobs.', 'b1 passed.', 'b2 passed.', 'Answer one.']);
    assert.equal(r.rt.turns.has(r.se.id), false);
  },
);

test('#2791 a report turn whose init comes in one chunk with the first turn’s result is posted', T, async () => {
  let go = () => {};
  const resume = new Promise((ok) => (go = () => ok(undefined)));
  const echo = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Go' }] }, parent_tool_use_id: null, isReplay: true };
  const first = [
    init,
    echo,
    running('b1', 'b2'),
    { type: 'assistant', session_id: 's1', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'Started two jobs.' }] } },
  ];
  const r = room([first, 'block'], { pauseAfter: first.length, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the jobs in the background' });
  await until(() => r.spawned[0]?.paused === true, 'the first turn is under way');
  // Its result, b1’s end and b1’s report turn, read together.
  const [start, ...rest] = reportTurn('b1 passed.');
  await feed(r, [{ type: 'result', subtype: 'success', session_id: 's1' }, running('b2'), start]);
  await feed(r, rest);
  const replies = said(r);
  assert.deepEqual(replies, ['Started two jobs.', 'b1 passed.']);
  assert.equal(r.rt.turns.has(r.se.id), false);
  go();
});
