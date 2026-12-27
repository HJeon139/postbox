// process-receive.mjs’s look for a held-stdin line lost in a drop, on the module’s inputs alone (designs/architecture/
// remote-hosts.md, “A held line lost in a drop”, #2703): only the line itself, read from base, means it arrived, and only
// in.jsonl’s caught-up for that read, or its bad-offset, means it didn’t. The cases through the fake daemon, with the
// order of events forced, are in remote-process-lost-line.test.mjs.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexDeclineLine } from '../server/remote/host/broker-codex.mjs';
import { applyIn, handle, onDaemonError, settle } from '../server/remote/process-receive.mjs';
import { read } from '../server/remote/process-send.mjs';

const APPROVAL = 'item/commandExecution/requestApproval';
/** Postbox’s denial of Codex’s request 12, the line lost in the drop. */
const MINE = codexDeclineLine(APPROVAL, 12);
/** The daemon’s decline of request 13: the same length as MINE. */
const SAME = codexDeclineLine(APPROVAL, 13);
/** The daemon’s decline of request 130: one byte longer. */
const LONGER = codexDeclineLine(APPROVAL, 130);

test('#2703: the lines a test plays are the lengths each case needs', () => {
  assert.equal(MINE.length, SAME.length);
  assert.equal(LONGER.length, MINE.length + 1);
});

// The issue’s own check, on the module’s inputs: the read from base shows the decline, then the line.
test('#2703: a decline of the same length at base doesn’t send the held line again', () => {
  const base = 500;
  const sentLines = [];
  const p = {
    checking: { line: MINE, base, end: base + MINE.length + 1 },
    inNext: base,
    inFlight: { line: MINE },
    queue: [],
    note() {},
    emit() {},
    pump() {
      sentLines.push(...p.queue);
      p.queue = [];
    },
    settle(arrived) {
      settle(p, arrived);
    },
  };
  applyIn(p, { offset: base, next: base + SAME.length + 1, text: SAME });
  applyIn(p, { offset: base + SAME.length + 1, next: base + 2 * (SAME.length + 1), text: MINE });
  assert.deepEqual(sentLines, [], 'the line that arrived isn’t sent again');
  assert.equal(p.checking, null, 'the look is over');
});

/** A child on the module’s inputs alone, looking for MINE from base 500. */
function looking() {
  const p = {
    turn: 't1',
    ended: false,
    checking: { line: MINE, base: 500 },
    inNext: 500,
    inFlight: { line: MINE },
    queue: [],
    notes: [],
    events: [],
    sentLines: [],
    note(text) {
      p.notes.push(text);
    },
    emit(...e) {
      p.events.push(e);
    },
    pump() {
      p.sentLines.push(...p.queue);
      p.queue = [];
    },
    settle(arrived) {
      settle(p, arrived);
    },
    applyIn(m) {
      applyIn(p, m);
    },
  };
  return p;
}

test('#2703: the line goes again only once in.jsonl’s caught-up says the read from base showed everything', () => {
  const p = looking();
  handle(p, { type: 'line', turn: 't1', log: 'in', offset: 500, next: 500 + SAME.length + 1, text: SAME });
  assert.deepEqual(p.sentLines, [], 'a line that isn’t it decides nothing');
  handle(p, { type: 'caught-up', turn: 't1', log: 'out', size: 9000 });
  assert.deepEqual(p.sentLines, [], 'out.jsonl’s caught-up decides nothing');
  handle(p, { type: 'caught-up', turn: 't2', log: 'in', size: 600 });
  assert.deepEqual(p.sentLines, [], 'another turn’s caught-up decides nothing');
  handle(p, { type: 'caught-up', turn: 't1', log: 'in', size: 500 + SAME.length + 1 });
  assert.deepEqual(p.sentLines, [MINE], 'sent again, once');
  assert.match(p.notes.join('\n'), /sent again/);
  assert.equal(p.checking, null);
  assert.deepEqual(p.events.at(-1), ['caught-up', { log: 'in', size: 500 + SAME.length + 1 }], 'the adapter still hears the caught-up');
});

test('#2703: the line found after any number of other lines is found, and a caught-up after it changes nothing', () => {
  const p = looking();
  let at = 500;
  for (const text of [SAME, LONGER, SAME]) {
    handle(p, { type: 'line', turn: 't1', log: 'in', offset: at, next: at + text.length + 1, text });
    at += text.length + 1;
  }
  handle(p, { type: 'line', turn: 't1', log: 'in', offset: at, next: at + MINE.length + 1, text: MINE });
  handle(p, { type: 'caught-up', turn: 't1', log: 'in', size: at + MINE.length + 1 });
  assert.deepEqual(p.sentLines, []);
  assert.deepEqual(p.notes, []);
});

test('#2811: a copy seen before its written was lost still settles the look without another stdin-line', () => {
  const p = looking();
  const line = { offset: 500, next: 500 + MINE.length + 1, text: MINE };
  p.inNext = line.next;
  applyIn(p, line);
  assert.equal(p.checking, null);
  assert.equal(p.inFlight, null);
  assert.deepEqual(p.events, []);
  assert.deepEqual(p.sentLines, []);
  assert.deepEqual(p.notes, []);
});

test('#2811: a cut input line advances the offset without reporting or settling an empty line', () => {
  const p = looking();
  p.checking.line = '';
  p.inFlight.line = '';
  applyIn(p, { offset: 500, next: 900, text: '', cut: true });
  assert.equal(p.inNext, 900);
  assert.deepEqual(p.events, []);
  assert.equal(p.checking?.line, '');
  assert.deepEqual(p.sentLines, []);
});

test('#2811: finding a line doesn’t settle a new look started by a stdin-line listener', () => {
  const p = looking();
  const next = p.inNext + MINE.length + 1;
  const replacement = { line: SAME, base: next };
  p.emit = () => {
    assert.equal(p.inNext, next);
    assert.equal(p.checking?.line, MINE);
    handle(p, { type: 'written', turn: p.turn, upTo: next });
    p.checking = replacement;
    p.inFlight = { line: SAME };
  };
  applyIn(p, { offset: 500, next, text: MINE });
  assert.equal(p.checking, replacement);
  assert.equal(p.inFlight.line, SAME);
});

test('#2703: a line before base that matches isn’t taken for the lost one', () => {
  const p = looking();
  handle(p, { type: 'line', turn: 't1', log: 'in', offset: 400, next: 400 + MINE.length + 1, text: MINE });
  handle(p, { type: 'caught-up', turn: 't1', log: 'in', size: 500 });
  assert.deepEqual(p.sentLines, [MINE], 'an earlier copy of the same line is a line of its own');
});

test('#2703: the look reads in.jsonl once, from base or from the end of the lines read, whichever is earlier', () => {
  const from = (base, inNext) => {
    const p = { ...looking(), kind: 'held', next: 0, inNext, checking: { line: MINE, base }, reads: [] };
    p.send = (_type, m) => p.reads.push(m);
    read(p);
    return p.reads.filter((m) => m.log === 'in').map((m) => m.from);
  };
  assert.deepEqual(from(500, 600), [500], 'the line came back from in.jsonl before the drop took its written: it’s read again, and found');
  assert.deepEqual(from(500, 300), [300], 'lines not read yet, before base, aren’t skipped');
});

test('#2703: the look ends when in.jsonl no longer reaches base, and any other failed read ends the child', () => {
  const p = looking();
  const failed = [];
  p.fail = (e) => failed.push(e.code);
  onDaemonError(p, { re: 'read', code: 'internal', message: 'Couldn’t read it.' });
  assert.deepEqual([failed, p.sentLines], [['internal'], []], 'a log that can’t be read doesn’t show the line is absent');
  onDaemonError(p, { re: 'read', code: 'bad-offset', log: 'in', message: '500 is past the end.' });
  assert.deepEqual([failed, p.sentLines, p.checking], [['internal'], [MINE], null]);
});

for (const [log, code] of [
  ['out', 'bad-offset'],
  [undefined, 'bad-offset'],
  ['in', 'internal'],
  ['in', 'no-turn'],
]) {
  test(`#2811: ${code} on ${log ?? 'an older daemon’s unnamed log'} doesn’t prove a held line absent`, () => {
    const p = looking();
    const failed = [];
    p.fail = (e) => failed.push(e.code);
    onDaemonError(p, { re: 'read', code, message: 'Couldn’t read it.', log });
    assert.deepEqual(p.sentLines, []);
    assert.deepEqual(p.notes, []);
    assert.deepEqual(failed, [code]);
  });
}

test('#2811: an unexpected input offset error without a look still fails the turn', () => {
  const p = looking();
  p.checking = null;
  const failed = [];
  p.fail = (e) => failed.push(e.code);
  onDaemonError(p, { re: 'read', code: 'bad-offset', message: 'Past the end.', log: 'in' });
  assert.deepEqual(failed, ['bad-offset']);
  assert.deepEqual(p.sentLines, []);
});
