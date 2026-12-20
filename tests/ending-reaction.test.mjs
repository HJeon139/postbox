// #2381: an agent ends its turn with just a reaction. Told it may react and write nothing, an agent reacted and wrote a
// line anyway (“✅”, “I reacted to @gem’s ✅ and am not replying.”), and the line woke the next agent. react’s `end`
// makes the reaction the turn’s end: what is written after it isn’t posted. The lines here are those of the room of
// 15 December 2026, whose agents ran on Claude, GPT and Gemini.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { reactTool } from '../server/reactions.mjs';
import * as arrange from './arrange.mjs';
import { hitLimit, playsFrom, room, settle } from './bounce-loop-fixture.mjs';
import { setup } from './side-threads-fixture.mjs';

const ASK = { text: '@planner define the three terms' };
const said = (f, handle) =>
  f.store
    .items(f.t.id)
    .filter((i) => i.kind === 'agent' && i.handle === handle && i.text?.trim())
    .map((i) => i.text);
/** planner closes by naming gem, and never reacts; gem reacts and writes a line, as both did in the room. */
const closing = (gem) => ({
  planner: [
    { text: 'All three terms are defined. @gem, your question is answered.' },
    { text: 'Nothing is waiting on me. @gem’s ✅ closes the exchange, so I’m not replying.' },
  ],
  gem: [gem],
});

test('#2381: a line written after a reaction keeps two agents going, and stops them once the reaction ends the turn', async () => {
  const before = room(closing({ react: true, text: '✅' }));
  before.rt.sendMessage(before.t.id, ASK);
  await settle(before.rt);
  assert.ok(hitLimit(before.adapter), 'the control: an ordinary reaction and a line go on to the player’s limit');

  const f = room(closing({ ends: true, text: '✅' }));
  f.rt.sendMessage(f.t.id, ASK);
  await settle(f.rt);
  assert.deepEqual(
    f.adapter.calls.map((c) => c.handle),
    ['planner', 'gem'],
    'gem’s reaction ends it',
  );
  assert.deepEqual(said(f, 'gem'), [], 'gem’s line isn’t posted');
  const first = f.store.items(f.t.id).find((i) => i.handle === 'planner');
  assert.deepEqual(
    first.reactions.map((r) => [r.emoji, r.handle]),
    [['✅', 'gem']],
    'its reaction shows',
  );
  assert.ok(!f.store.items(f.t.id).some((i) => i.status === 'failed'), 'and no reply failed');
});

test('#2381: a name written after the ending reaction wakes no one, as it isn’t posted (assets-room)', async () => {
  const plays = (how) => ({
    researcher: playsFrom('assets-room', 'researcher', 44).map((p) => (p.react ? { ...p, ...how } : p)),
    critic: playsFrom('assets-room', 'critic', 45).map((p) => (p.react ? { ...p, ...how } : p)),
  });
  const ask = { text: '@researcher quote Postbox’s refusal of your stale write word for word' };
  const before = room(plays({}));
  before.rt.sendMessage(before.t.id, ask);
  await settle(before.rt);
  assert.ok(hitLimit(before.adapter), 'the control: the recording loops');
  const f = room(plays({ react: false, ends: true }));
  f.rt.sendMessage(f.t.id, ask);
  await settle(f.rt);
  assert.ok(f.adapter.calls.length <= 4, `it took ${f.adapter.calls.length} turns`);
});

/** An agent tells of something through a tool of Postbox’s that acts: a card. */
function shows(c, body) {
  const r = c.tools.show_block({ block: { version: 1, id: 'report', type: 'card', title: 'Status', body, fallback: body } });
  assert.notEqual(r.ok, false, r.message);
}

/** A room where alpha replied to the person, and beta’s next turn runs `play` with the reply’s id. */
async function betaPlays(play) {
  const f = setup();
  f.adapter.next.push(async (c) => c.text('The parser drops entries whose year sits in a note field.'));
  f.rt.sendMessage(f.t.id, { text: '@alpha why is the list short?' });
  await settle(f.rt);
  const reply = f.store.items(f.t.id).find((x) => x.kind === 'agent');
  // A check that fails inside the turn fails only the turn, so it’s kept and thrown to the test.
  let failed = null;
  f.adapter.next.push((c) =>
    play({ ...c, rt: f.rt, threadId: f.t.id }, reply.id).catch((e) => {
      failed = e;
    }),
  );
  f.rt.sendMessage(f.t.id, { text: '@beta anything to add?' });
  await settle(f.rt);
  if (failed) throw failed;
  return { ...f, reply };
}

test('#2381: an ordinary reaction changes nothing: the answer after it posts', async () => {
  const f = await betaPlays(async (c, id) => {
    c.tools.react({ id, emoji: '👍' });
    c.text('Yes: the month is dropped too.');
  });
  assert.deepEqual(said(f, 'beta'), ['Yes: the month is dropped too.']);
});

test('#2381: what the agent wrote before the ending reaction stays posted', async () => {
  const f = await betaPlays(async (c, id) => {
    c.text('Yes: the month is dropped too.');
    c.tools.react({ id, emoji: '👍', end: true });
    c.text('I reacted and am not replying.');
  });
  assert.deepEqual(said(f, 'beta'), ['Yes: the month is dropped too.']);
});

test('#2381: an agent that goes on to work after the ending reaction is heard again', async () => {
  const step = await betaPlays(async (c, id) => {
    c.tools.react({ id, emoji: '👍', end: true });
    c.activity({ id: 's1', label: 'Ran npm test', state: 'done' });
    c.text('The tests fail on it.');
  });
  assert.deepEqual(said(step, 'beta'), ['The tests fail on it.'], 'after a step of its own');
  const beside = await betaPlays(async (c, id) => {
    c.activity({ id: 's1', label: 'Ran npm test', state: 'running' });
    c.tools.react({ id, emoji: '👍', end: true });
    c.activity({ id: 's1', label: 'Ran npm test', state: 'done' });
    c.text('The tests fail on it.');
  });
  assert.deepEqual(said(beside, 'beta'), ['The tests fail on it.'], 'after a step made beside it finishes');
  const read = await betaPlays(async (c, id) => {
    c.tools.react({ id, emoji: '👍', end: true });
    c.tools.read_message({ id });
    c.text('That isn’t the whole list.');
  });
  assert.deepEqual(said(read, 'beta'), ['That isn’t the whole list.'], 'after reading a message');
});

test('#2381: the reaction a harness makes through Postbox’s MCP server ends the turn too', async () => {
  const f = await betaPlays(async (c, id) => {
    const turn = new URL(c.mcpUrl).searchParams;
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'react', arguments: { id, emoji: '👍', end: true } } };
    const answer = await handleMcp(c.rt, turn.get('session'), call, turn.get('turn'));
    c.text(`Told: ${JSON.stringify(answer)}`);
  });
  assert.deepEqual(said(f, 'beta'), []);
  assert.equal(f.store.item(f.t.id, f.reply.id).reactions.length, 1);
});

test('#2381: an agent that worked and hasn’t said so yet still reports, after an ending reaction', async () => {
  const f = await betaPlays(async (c, id) => {
    c.activity({ id: 's1', label: 'Edit terms.md', state: 'done' });
    const r = c.tools.react({ id, emoji: '✅', end: true });
    assert.match(r.message, /You haven’t said what you did this turn, so what you write next is posted/);
    c.text('terms.md is done.');
  });
  assert.deepEqual(said(f, 'beta'), ['terms.md is done.']);
  // In the paid run of 16 December 2026 planner had posted its report with bring_to_conversation, and then wrote it again.
  const told = await betaPlays(async (c, id) => {
    c.activity({ id: 's1', label: 'Edit terms.md', state: 'done' });
    c.text('terms.md is done.');
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('terms.md is done, and nothing is waiting on me.');
  });
  assert.deepEqual(said(told, 'beta'), ['terms.md is done.'], 'one it has posted isn’t repeated');
});

test('#2381: only what is said after the last step reports it: an opening line doesn’t, nor a report before more work', async () => {
  const opened = await betaPlays(async (c, id) => {
    c.text('Let me run the tests.');
    c.activity({ id: 's1', label: 'Ran npm test', state: 'done' });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('Two tests fail: the month is dropped, and the year too.');
  });
  assert.match(said(opened, 'beta').join(' '), /Let me run the tests\..*Two tests fail/s);
  const committed = await betaPlays(async (c, id) => {
    c.activity({ id: 's1', label: 'Ran npm test', state: 'done' });
    c.text('All tests pass.');
    c.activity({ id: 's2', label: 'Ran git commit', state: 'done' });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('The commit was refused.');
  });
  assert.match(said(committed, 'beta').join(' '), /All tests pass\..*The commit was refused\./s);
  const brought = await betaPlays(async (c, id) => {
    shows(c, 'I’ll fix the parser.');
    c.activity({ id: 's1', label: 'Edit the parser', state: 'done' });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('The parser is fixed.');
  });
  assert.deepEqual(said(brought, 'beta').at(-1), 'The parser is fixed.', 'nor one posted with a tool before the work');
});

test('#2381: a report posted with one of Postbox’s tools after the work is the report, so the line after it isn’t posted', async () => {
  const f = await betaPlays(async (c, id) => {
    c.activity({ id: 's1', label: 'Edit terms.md', state: 'done' });
    shows(c, 'terms.md is done.');
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('terms.md is done, and nothing is waiting on me.');
  });
  assert.ok(!said(f, 'beta').some((x) => x.includes('nothing is waiting on me')), said(f, 'beta').join(' | '));
});

test('#2381: an ending reaction’s answer doesn’t point at a newer message, which would start the agent again', async () => {
  // Each in a turn of its own: a newer message is pointed at once a turn.
  const answerTo = async (end) => {
    let text = '';
    const f = await betaPlays(async (c, id) => {
      c.rt.sendMessage(c.threadId, { text: '@beta one more thing' });
      const turn = new URL(c.mcpUrl).searchParams;
      const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'react', arguments: { id, emoji: '👍', end } } };
      text = (await handleMcp(c.rt, turn.get('session'), call, turn.get('turn'))).result.content[0].text;
    });
    assert.equal(f.adapter.calls.length, 3, 'the message starts beta’s next turn either way');
    return text;
  };
  assert.match(await answerTo(false), /A newer message from/, 'the control: an ordinary reaction’s answer does');
  assert.match(await answerTo(true), /^You reacted 👍/);
});

test('#2381: a subagent’s ending reaction doesn’t end its parent’s turn', async () => {
  const name = 'mcp__postbox__react';
  const f = await betaPlays(async (c, id) => {
    c.toolUse({ id: 'u1', name, who: 'helper', input: { id, emoji: '👍', end: true } });
    c.tools.react({ id, emoji: '👍', end: true });
    c.text('My helper found nothing more.');
    c.toolUse({ id: 'u2', name, input: { id, emoji: '✅', end: true } });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('I’m not replying.');
  });
  assert.deepEqual(said(f, 'beta'), ['My helper found nothing more.'], 'and its own still does');
});

test('#2381: a thought or a subagent’s step doesn’t undo the ending', async () => {
  const f = await betaPlays(async (c, id) => {
    c.tools.react({ id, emoji: '👍', end: true });
    c.activity({ id: 's2', label: 'Read a file', state: 'done', who: 'helper' });
    c.activity({ id: 't1', label: 'Nothing to add', state: 'done', kind: 'thought' });
    c.text('I’m not replying.');
  });
  assert.deepEqual(said(f, 'beta'), []);
});

test('#2381: an ending reaction that couldn’t be made ends nothing, and one made before isn’t taken back', async () => {
  const f = await betaPlays(async (c, id) => {
    c.tools.react({ id: 'it_nowhere', emoji: '👍', end: true });
    c.text('I couldn’t react.');
    c.tools.react({ id, emoji: '👍' });
    c.tools.react({ id, emoji: '👍', end: true });
    c.text('I’m not replying.');
  });
  assert.deepEqual(said(f, 'beta'), ['I couldn’t react.']);
  assert.equal(f.store.item(f.t.id, f.reply.id).reactions.length, 1, 'the second call keeps the 👍');
  const beta = arrange.agentIn(f.rt, f.t.id, 'beta');
  assert.match(reactTool(f.rt.threads, beta, { id: f.reply.id, emoji: '👍', end: true }).message, /Your turn ends here/);
});

test('#2517: a turn woken by a result that reacts to end it still posts the report it writes next', async () => {
  const f = setup();
  f.adapter.next.push(async (c) => c.text('Started the batch.'));
  f.rt.sendMessage(f.t.id, { text: '@alpha start the batch' });
  await settle(f.rt);
  const asked = f.store.items(f.t.id).find((x) => x.kind === 'user');
  const se = Object.values(f.rt.s.sessions).find((s) => s.handle === 'alpha');
  let answer = '';
  f.adapter.next.push(async (c) => {
    const r = c.tools.react({ id: asked.id, emoji: '✅', end: true });
    answer = r.message;
    c.text('The batch is done: 3 of 3 passed.');
  });
  f.rt.delivery.send({ sessionId: se.id, threadId: f.t.id, source: 'result', text: 'Both tasks finished.', from: 'beta', retryId: 'child:x' });
  await settle(f.rt);
  assert.match(answer, /what you write next is posted/);
  assert.ok(said(f, 'alpha').includes('The batch is done: 3 of 3 passed.'), said(f, 'alpha').join(' | '));
});

test('#2517: a turn woken by a review or an event, not a result, still ends on its ending reaction', async () => {
  for (const source of ['review', 'event']) {
    const f = setup();
    f.adapter.next.push(async (c) => c.text('Started the batch.'));
    f.rt.sendMessage(f.t.id, { text: '@alpha start the batch' });
    await settle(f.rt);
    const asked = f.store.items(f.t.id).find((x) => x.kind === 'user');
    const se = Object.values(f.rt.s.sessions).find((s) => s.handle === 'alpha');
    let answer = '';
    f.adapter.next.push(async (c) => {
      answer = c.tools.react({ id: asked.id, emoji: '✅', end: true }).message;
      c.text('I reacted and am not replying.');
    });
    f.rt.delivery.send({ sessionId: se.id, threadId: f.t.id, source, text: 'Seen.', from: 'beta', retryId: `${source}:x` });
    await settle(f.rt);
    assert.match(answer, /Your turn ends here/, source);
    assert.deepEqual(said(f, 'alpha'), ['Started the batch.'], `${source}: the line after it isn’t posted`);
  }
});
