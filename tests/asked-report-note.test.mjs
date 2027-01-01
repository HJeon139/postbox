// #2868: the private note (#2824) asked alpha to get its final commit checked. Alpha asked beta, whose check led to a
// second commit, which alpha reported as not yet reviewed; beta then reviewed that one too. Alpha reacted ✅ with `end`
// and wrote that beta had reviewed both, which was dropped: its ask came from the turn that took the note, which
// asked for no one, and the note’s own hold was used up by the first report. A turn that took the note asks for the person.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commit, ready, room } from './review-note-fixture.mjs';
import { settle } from './side-threads-fixture.mjs';

const SHA2 = 'abcdef2'.padEnd(40, '3');
const REPORT = 'beta reviewed both commits: abcdef1 and abcdef2, the final one. Ready to merge.';
const ASKED = /still owed a report/;
const ENDS = /Your turn ends here/;

const from = (f, handle) => f.store.items(f.t.id).filter((x) => x.kind === 'agent' && x.handle === handle && x.text);
const lastFrom = (f, handle) => from(f, handle).at(-1);

/** Alpha’s ask, beta’s finding, alpha’s second commit and report, beta’s second look; then alpha’s turn runs `last`. */
const checked = (last) => [
  async (c) => c.text('@beta please rerun your cases on abcdef1.'),
  async (c) => c.text('Reran the cases on abcdef1: the export’s header is misspelled.'),
  async (c) => {
    commit(c, SHA2);
    c.text('Fixed the header in abcdef2. beta hasn’t reviewed that commit yet.');
  },
  async (c) => c.text('Checked abcdef2 too: the header is right, and the cases pass.'),
  last,
];

test('the room’s order: after the note’s check, the ending reaction to the second look is held once, and the report is posted', async () => {
  const f = room();
  const told = [];
  f.adapter.next.push(
    ready,
    ...checked(async (c) => {
      told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
      c.text(REPORT);
    }),
  );
  f.send();
  await settle(f.rt);
  assert.equal(f.asks.length, 1, 'the note went out once');
  assert.deepEqual(
    f.adapter.calls.map((x) => x.handle),
    ['alpha', 'alpha', 'beta', 'alpha', 'beta', 'alpha'],
  );
  assert.match(told[0], ASKED);
  assert.equal(lastFrom(f, 'alpha').text, REPORT);
});

test('a turn that took another check, such as a formatting warning, asks for no one: its answer’s reaction ends the turn', async () => {
  const f = room();
  const told = [];
  f.adapter.next.push(
    async (c) => c.text('@beta please rerun your cases on the export.'),
    async (c) => c.text('Reran the cases: all pass.'),
    async (c) => {
      told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
      c.text('I reacted and am not replying.');
    },
  );
  const text = '1 problem in your last reply';
  f.rt.delivery.send({ sessionId: f.alpha.id, threadId: f.t.id, source: 'check', text, message: { kind: 'notice', text } });
  await settle(f.rt);
  assert.deepEqual(
    f.adapter.calls.map((x) => x.handle),
    ['alpha', 'beta', 'alpha'],
  );
  assert.match(told[0], ENDS);
  assert.equal(from(f, 'alpha').length, 1, 'only the ask is posted');
});
