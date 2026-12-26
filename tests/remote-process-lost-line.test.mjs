// The look for a held-stdin line lost in a drop, through the fake daemon (designs/architecture/remote-hosts.md, “A held
// line lost in a drop”, #2703). The order of events is forced: a test appends a decline to the fake’s in.jsonl where its
// case needs one, and drops the connection in the same tick as the write, so its `written` never arrives. The module’s
// own cases are in remote-process-receive.test.mjs.

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { codexDeclineLine } from '../server/remote/host/broker-codex.mjs';
import { remoteSpawn } from '../server/remote/process.mjs';
import { RECORDED } from './codex-remote-fixture.mjs';
import { createFakeDaemon } from './fake-daemon.mjs';
import { connectTo, FOLDER, sent, until, watch } from './remote-process-fixtures.mjs';

const APPROVAL = 'item/commandExecution/requestApproval';
/** Postbox’s denial of Codex’s request 12, the line lost in the drop. */
const MINE = codexDeclineLine(APPROVAL, 12);
/** The daemon’s decline of request 13: the same length as MINE. */
const SAME = codexDeclineLine(APPROVAL, 13);
/** The daemon’s decline of request 130: one byte longer. */
const LONGER = codexDeclineLine(APPROVAL, 130);
const FIRST = '{"id":1,"method":"initialize"}';
const AFTER = '{"id":2,"method":"thread/start"}';

/**
 * A held Codex turn on the fake daemon, its first line written. `lost` holds the turns whose next write the drop
 * takes before it reaches the daemon; any other write reaches it, so a drop right after one takes only its `written`.
 * @param {{ turns?: string[], holdCaughtUp?: ('in' | 'out')[] }} [o]
 */
async function heldTurns({ turns = ['tl'], holdCaughtUp = [] } = {}) {
  const d = createFakeDaemon({ autoEnd: false, lines: [], holdCaughtUp });
  const connection = connectTo(d);
  const real = connection.send.bind(connection);
  const lost = new Set();
  connection.send = (msg) => {
    if (msg.type === 'write' && lost.delete(msg.turn)) return true;
    return real(msg);
  };
  const children = turns.map((turn) => remoteSpawn({ connection, harness: 'codex', folder: FOLDER, stdin: 'held', turn })('codex', []));
  const watches = children.map((child) => watch(child));
  for (const child of children) child.stdin.write(`${FIRST}\n`);
  await until(() => children.every((child) => child.inUpTo > 0), 'each first line written');
  return { d, connection, children, watches, lost, t: (turn) => d.turns.get(turn) };
}

/** Writes AFTER and waits until the host has it, so the look has ended and the queue moved on. */
async function afterLands(s, i = 0) {
  const child = s.children[i];
  child.stdin.write(`${AFTER}\n`);
  await until(() => s.t(child.turn).writes.includes(AFTER), 'the line after it');
  await new Promise((r) => setTimeout(r, 20));
}

/** What reached the harness, by who wrote it: Postbox’s writes, and in.jsonl’s lines whoever wrote them. */
const host = (s, turn = 'tl') => ({ writes: s.t(turn).writes, inLog: s.t(turn).in.map((l) => l.text) });

for (const [name, decline] of [
  ['the same length', SAME],
  ['another length', LONGER],
]) {
  test(`#2703: a held line that arrived after a decline of ${name} isn’t sent again`, async () => {
    const s = await heldTurns();
    s.d.appendIn('tl', decline); // the daemon declines, between Postbox taking base and the runner taking the line
    s.children[0].stdin.write(`${MINE}\n`);
    s.connection.drop(); // the same tick: the line reached the host, its written didn’t reach Postbox
    s.connection.reconnect();
    await afterLands(s);
    assert.deepEqual(host(s), { writes: [FIRST, MINE, AFTER], inLog: [FIRST, decline, MINE, AFTER] }, 'each line once');
    assert.doesNotMatch(s.watches[0].err, /sent again/);
    s.d.end('tl');
    await s.watches[0].close;
  });

  test(`#2703: a held line lost before a decline of ${name} is sent again once, after it`, async () => {
    const s = await heldTurns();
    s.d.appendIn('tl', decline);
    s.lost.add('tl');
    s.children[0].stdin.write(`${MINE}\n`);
    s.connection.drop();
    s.connection.reconnect();
    await afterLands(s);
    assert.deepEqual(host(s), { writes: [FIRST, MINE, AFTER], inLog: [FIRST, decline, MINE, AFTER] });
    assert.match(s.watches[0].err, /sent again/);
    s.d.end('tl');
    await s.watches[0].close;
  });
}

test('#2703: a decline that lands during the drop, after the line, leaves the line found', async () => {
  const s = await heldTurns();
  s.children[0].stdin.write(`${MINE}\n`);
  s.connection.drop();
  s.d.appendIn('tl', SAME);
  s.connection.reconnect();
  await afterLands(s);
  assert.deepEqual(host(s), { writes: [FIRST, MINE, AFTER], inLog: [FIRST, MINE, SAME, AFTER] });
  assert.doesNotMatch(s.watches[0].err, /sent again/);
  s.d.end('tl');
  await s.watches[0].close;
});

test('#2703: a decline that lands during the drop, where the lost line would be, doesn’t stop it going again', async () => {
  const s = await heldTurns();
  s.lost.add('tl');
  s.children[0].stdin.write(`${MINE}\n`);
  s.connection.drop();
  s.d.appendIn('tl', SAME);
  s.connection.reconnect();
  await afterLands(s);
  assert.deepEqual(host(s), { writes: [FIRST, MINE, AFTER], inLog: [FIRST, SAME, MINE, AFTER] });
  assert.match(s.watches[0].err, /sent again/);
  s.d.end('tl');
  await s.watches[0].close;
});

test('#2703: a decline that lands after the reconnect, before in.jsonl’s caught-up, is read and the line goes again once', async () => {
  const s = await heldTurns({ holdCaughtUp: ['in'] });
  s.lost.add('tl');
  s.children[0].stdin.write(`${MINE}\n`);
  s.connection.drop();
  const reads = sent(s.d, 'read').length;
  s.connection.reconnect();
  await until(() => sent(s.d, 'read').length >= reads + 2, 'the reads after the reconnect');
  s.d.appendIn('tl', SAME);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(s.t('tl').writes, [FIRST], 'nothing goes before in.jsonl has shown everything');
  s.d.caughtUp('tl', 'in');
  await afterLands(s);
  assert.deepEqual(host(s), { writes: [FIRST, MINE, AFTER], inLog: [FIRST, SAME, MINE, AFTER] });
  s.d.end('tl');
  await s.watches[0].close;
});

for (const arrived of [true, false]) {
  test(`#2703: two drops in a row, the second before in.jsonl’s caught-up: a line that ${arrived ? 'arrived' : 'was lost'} reaches the harness once`, async () => {
    const s = await heldTurns({ holdCaughtUp: ['in'] });
    s.d.appendIn('tl', SAME);
    if (!arrived) s.lost.add('tl');
    s.children[0].stdin.write(`${MINE}\n`);
    s.connection.drop();
    let reads = sent(s.d, 'read').length;
    s.connection.reconnect();
    await until(() => sent(s.d, 'read').length >= reads + 2, 'the first reconnect’s reads');
    await new Promise((r) => setTimeout(r, 20));
    s.connection.drop();
    reads = sent(s.d, 'read').length;
    s.connection.reconnect();
    await until(() => sent(s.d, 'read').length >= reads + 2, 'the second reconnect’s reads');
    s.d.caughtUp('tl', 'in');
    await afterLands(s);
    assert.deepEqual(host(s), { writes: [FIRST, MINE, AFTER], inLog: [FIRST, SAME, MINE, AFTER] });
    assert.equal(/sent again/.test(s.watches[0].err), !arrived);
    s.d.end('tl');
    await s.watches[0].close;
  });
}

test('#2703: three turns lose a line in one drop, and each look decides only its own', async () => {
  const s = await heldTurns({ turns: ['ta', 'tb', 'tc'] });
  s.d.appendIn('ta', SAME); // arrived after a decline
  s.d.appendIn('tb', SAME); // lost behind a decline
  s.lost.add('tb');
  // tc: arrived, alone
  for (const child of s.children) child.stdin.write(`${MINE}\n`);
  s.connection.drop();
  s.connection.reconnect();
  for (let i = 0; i < 3; i++) await afterLands(s, i);
  assert.deepEqual(host(s, 'ta'), { writes: [FIRST, MINE, AFTER], inLog: [FIRST, SAME, MINE, AFTER] });
  assert.deepEqual(host(s, 'tb'), { writes: [FIRST, MINE, AFTER], inLog: [FIRST, SAME, MINE, AFTER] });
  assert.deepEqual(host(s, 'tc'), { writes: [FIRST, MINE, AFTER], inLog: [FIRST, MINE, AFTER] });
  assert.deepEqual(
    s.watches.map((w) => /sent again/.test(w.err)),
    [false, true, false],
  );
  for (const turn of ['ta', 'tb', 'tc']) s.d.end(turn);
  await Promise.all(s.watches.map((w) => w.close));
});

for (const arrived of [true, false]) {
  test(`#2703: a line the same as the one written before it is looked for past that one, and reaches the harness once when it ${arrived ? 'arrived' : 'was lost'}`, async () => {
    const s = await heldTurns();
    s.children[0].stdin.write(`${MINE}\n`);
    await until(() => s.t('tl').writes.length === 2, 'the first copy written');
    await until(() => s.children[0].inFlight === null, 'its written');
    if (!arrived) s.lost.add('tl');
    s.children[0].stdin.write(`${MINE}\n`);
    s.connection.drop();
    s.connection.reconnect();
    await afterLands(s);
    assert.deepEqual(host(s).writes, [FIRST, MINE, MINE, AFTER]);
    assert.equal(/sent again/.test(s.watches[0].err), !arrived);
    s.d.end('tl');
    await s.watches[0].close;
  });
}

// Each entry names what a drop takes from one write attempt. An “ok” lets the retry and its written through.
for (const [name, attempts] of [
  ['only the second copy is lost', ['written', 'write', 'ok']],
  ['only the first copy is lost', ['write', 'ok', 'written']],
  ['both copies are lost', ['write', 'ok', 'write', 'ok']],
  ['neither copy is lost', ['written', 'written']],
  ['the first retry loses its written and a third drop takes the second copy', ['write', 'written', 'write', 'ok']],
]) {
  test(`#2811: two identical held lines reach the harness in order when ${name}`, async () => {
    const d = createFakeDaemon({ autoEnd: false, lines: [] });
    const connection = connectTo(d);
    const child = remoteSpawn({ connection, harness: 'codex', folder: FOLDER, stdin: 'held', turn: 'tl' })('codex', []);
    const w = watch(child);
    await once(child, 'caught-up');

    const send = connection.send;
    let tries = 0;
    connection.send = (msg) => {
      if (msg.type !== 'write' || msg.line !== MINE) return send(msg);
      const loss = attempts[tries++];
      if (loss === 'ok' || !loss) return send(msg);
      if (loss === 'written') assert.equal(send(msg), true);
      connection.drop();
      connection.reconnect();
      return true;
    };

    const seen = [];
    const after = new Promise((resolve) => {
      child.on('stdin-line', ({ text }) => {
        seen.push(text);
        if (text === AFTER) resolve();
      });
    });
    child.stdin.write(`${MINE}\n${MINE}\n${AFTER}\n`);
    await after;
    assert.equal(child.checking, null);
    assert.equal(child.inFlight, null);
    d.end('tl');
    await w.close;
    assert.deepEqual(d.turns.get('tl').writes, [MINE, MINE, AFTER], 'both copies before the next line');
    assert.deepEqual(seen, [MINE, MINE, AFTER], 'one stdin-line per copy');
    assert.equal(tries, attempts.length);
    assert.equal(w.err.match(/sent again/g)?.length ?? 0, attempts.filter((loss) => loss === 'write').length);
  });
}

test('#2703: a drop before a line is held, or after its written, sends it once and looks for nothing', async () => {
  const s = await heldTurns();
  s.connection.drop();
  s.children[0].stdin.write(`${MINE}\n`); // held while there’s no channel: it never left
  s.connection.reconnect();
  await until(() => s.t('tl').writes.length === 2, 'the held line sent at the welcome');
  await until(() => s.children[0].inFlight === null, 'its written');
  s.connection.drop(); // after its written
  s.connection.reconnect();
  await afterLands(s);
  assert.deepEqual(host(s).writes, [FIRST, MINE, AFTER]);
  assert.doesNotMatch(s.watches[0].err, /lost|sent again/);
  s.d.end('tl');
  await s.watches[0].close;
});

test('#2703: a lost line whose turn ended during the drop reaches nothing, and the turn ends', async () => {
  const s = await heldTurns();
  s.lost.add('tl');
  s.children[0].stdin.write(`${MINE}\n${AFTER}\n`);
  s.connection.drop();
  s.d.end('tl');
  s.connection.reconnect();
  await s.watches[0].close;
  assert.deepEqual(host(s).writes, [FIRST], 'nothing reached an ended turn');
  assert.deepEqual(await s.watches[0].exit, { code: 0, signal: null });
});

test('#2811: a shortened output log during a look fails the turn without sending the held line again', async () => {
  const d = createFakeDaemon({ autoEnd: false, lines: [RECORDED[0]], holdCaughtUp: ['in'] });
  const connection = connectTo(d);
  const child = remoteSpawn({ connection, harness: 'codex', folder: FOLDER, stdin: 'held', turn: 'tl' })('codex', []);
  const w = watch(child);
  const errors = [];
  child.on('error', (e) => errors.push(e.code));
  await once(child, 'applied');
  assert.ok(child.next > 0);
  const send = connection.send;
  connection.send = (msg) => msg.type === 'write' || send(msg);
  child.stdin.write(`${MINE}\n`);
  connection.drop();
  connection.send = send;
  const turn = d.turns.get('tl');
  turn.out.length = 0;
  const refused = new Promise((resolve) => {
    connection.on('message', (m) => {
      if (m.type === 'error' && m.re === 'read') resolve();
    });
  });
  connection.reconnect();
  await refused;
  assert.deepEqual(turn.writes, []);
  assert.deepEqual(errors, ['bad-offset']);
  assert.deepEqual(await w.exit, { code: null, signal: null });
  await w.close;
  assert.equal(w.err, '');
});
