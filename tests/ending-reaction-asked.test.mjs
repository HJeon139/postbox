// #2752: a reaction with end: true on the person’s own question dropped the answer. Asked “What color was each?”, an
// agent read the review’s revision, reacted ✅ to the question with end: true, and wrote the right answer, which wasn’t
// posted: the person saw only the ✅. The reaction doesn’t end a turn that owes the person its answer, and each ending
// the old code made (#2381, #2517) still holds.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { held, settle, setup, sleep } from './side-threads-fixture.mjs';

const ENDS = /Your turn ends here: what you write now isn’t posted\./;
const POSTED = /What you write next is posted/;
/** What the tool says when it holds the turn: true whether the agent has answered already or not (review of #2769). */
const HELD = /\. What you write next is posted: if you’ve answered it already, or it asks nothing of you, write nothing\.$/;
const QUESTION = '@alpha Compare the chart in review “cmp” with the one its revision 1 had. What color was each?';
const ANSWER = 'Revision 1: solid magenta-pink. Revision 2: solid green.';

/** The words each agent’s replies posted, by handle. */
const said = (f, handle) =>
  f.store
    .items(f.t.id)
    .filter((i) => i.kind === 'agent' && i.handle === handle && i.text?.trim())
    .map((i) => i.text);
const failed = (f) => f.store.items(f.t.id).filter((i) => i.status === 'failed');
const lastFromPerson = (f) => f.store.items(f.t.id).findLast((i) => i.kind === 'user');

/**
 * The person sends `text`, and the agent’s turn runs `play` with the message’s item id. Returns the room and what each
 * react call answered. A check that fails inside the turn fails only the turn, so it’s thrown to the test.
 */
async function personAsks(text, play, f = setup()) {
  const answers = [];
  let thrown = null;
  f.adapter.next.push(async (c) => {
    const tools = { ...c.tools, react: (args) => answers.push(c.tools.react(args).message) };
    await Promise.resolve(play({ ...c, tools, rt: f.rt, threadId: f.t.id }, lastFromPerson(f).id)).catch((e) => {
      thrown = e;
    });
  });
  f.rt.sendMessage(f.t.id, { text });
  await settle(f.rt);
  if (thrown) throw thrown;
  return { f, answers };
}

test('#2752: an ending reaction to the person’s own question, before any words, doesn’t drop the answer', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.tools.read_message({ id });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.doesNotMatch(answers[0], ENDS);
  assert.match(answers[0], POSTED);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
  assert.equal(lastFromPerson(f).reactions.length, 1, 'the ✅ is made');
});

test('#2752: the same, when the harness reacts through Postbox’s MCP server', async () => {
  let told = '';
  const { f } = await personAsks(QUESTION, async (c, id) => {
    const turn = new URL(c.mcpUrl).searchParams;
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'react', arguments: { id, emoji: '✅', end: true } } };
    told = (await handleMcp(c.rt, turn.get('session'), call, turn.get('turn'))).result.content[0].text;
    c.text(ANSWER);
  });
  assert.match(told, POSTED);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2752: “Thanks” costs at most one short reply, and wakes no one', async () => {
  const quiet = await personAsks('@alpha thanks', async (c, id) => c.tools.react({ id, emoji: '👍', end: true }));
  assert.match(quiet.answers[0], HELD);
  assert.deepEqual(said(quiet.f, 'alpha'), [], 'one that writes nothing posts nothing');
  assert.deepEqual(failed(quiet.f), [], 'and its turn doesn’t fail as one without a reply');
  const short = await personAsks('@alpha thanks', async (c, id) => {
    c.tools.react({ id, emoji: '👍', end: true });
    c.text('You’re welcome.');
  });
  assert.deepEqual(said(short.f, 'alpha'), ['You’re welcome.']);
  assert.equal(short.f.adapter.calls.length, 1, 'the reply goes back to the person and wakes no agent');
});

test('#2752: an ending reaction after the agent has posted its answer still ends the turn', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.text(ANSWER);
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('I reacted and am not replying.');
  });
  assert.match(answers[0], ENDS);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2752: an answer shown through a tool that acts is an answer, so the reaction after it ends the turn', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    const body = ANSWER;
    c.tools.show_block({ block: { version: 1, id: 'colors', type: 'card', title: 'Colors', body, fallback: body } });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('The card answers it.');
  });
  assert.match(answers[0], ENDS);
  assert.deepEqual(said(f, 'alpha'), []);
});

test('#2752: in a turn the person started, a reaction to an agent’s message still ends it', async () => {
  const f = setup();
  f.adapter.next.push(async (c) => c.text('The parser drops entries whose year sits in a note field.'));
  f.rt.sendMessage(f.t.id, { text: '@alpha why is the list short?' });
  await settle(f.rt);
  const reply = f.store.items(f.t.id).find((i) => i.kind === 'agent');
  const { answers } = await personAsks(
    '@beta anything to add?',
    async (c) => {
      c.tools.react({ id: reply.id, emoji: '👍', end: true });
      c.text('Nothing to add.');
    },
    f,
  );
  assert.match(answers[0], ENDS);
  assert.deepEqual(said(f, 'beta'), []);
});

test('#2752: an agent-to-agent acknowledgment still ends on a reaction (#2381)', async () => {
  const f = setup();
  f.adapter.next.push(async (c) => c.text('@beta the parser is fixed.'));
  let answer = '';
  f.adapter.next.push(async (c) => {
    const handed = f.store.items(f.t.id).findLast((i) => i.handle === 'alpha');
    answer = c.tools.react({ id: handed.id, emoji: '✅', end: true }).message;
    c.text('✅ Noted. @alpha');
  });
  f.rt.sendMessage(f.t.id, { text: '@alpha fix the parser' });
  await settle(f.rt);
  assert.match(answer, ENDS);
  assert.deepEqual(said(f, 'beta'), []);
  assert.deepEqual(
    f.adapter.calls.map((c) => c.handle),
    ['alpha', 'beta'],
    'alpha isn’t woken again',
  );
});

test('#2752: a turn a wake or a teammate started still ends on a reaction to the person’s earlier message', async () => {
  for (const source of ['scheduled', 'mention']) {
    const f = setup();
    f.adapter.next.push(async (c) => c.text('Started the batch.'));
    f.rt.sendMessage(f.t.id, { text: '@alpha start the batch' });
    await settle(f.rt);
    const asked = lastFromPerson(f);
    let answer = '';
    f.adapter.next.push(async (c) => {
      answer = c.tools.react({ id: asked.id, emoji: '✅', end: true }).message;
      c.text('I reacted and am not replying.');
    });
    f.rt.delivery.send({ sessionId: f.alpha.id, threadId: f.t.id, source, text: 'Check the batch.', from: 'beta', retryId: `${source}:x` });
    await settle(f.rt);
    assert.match(answer, ENDS, source);
    assert.deepEqual(said(f, 'alpha'), ['Started the batch.'], `${source}: the line after it isn’t posted`);
  }
});

test('#2752: a message the person sent to every agent still ends on a reaction, as its own line asks', async () => {
  const { f, answers } = await personAsks('@all the build is green.', async (c, id) => {
    c.tools.react({ id, emoji: '👍', end: true });
    c.text('Noted.');
  });
  assert.match(answers[0], ENDS);
  assert.deepEqual(said(f, 'alpha'), []);
});

test('#2752: untold work works as on main: its report is posted after the ending reaction', async () => {
  const { f, answers } = await personAsks('@alpha edit terms.md', async (c, id) => {
    c.activity({ id: 's1', label: 'Edit terms.md', state: 'done' });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('terms.md is done.');
  });
  assert.match(answers[0], /You haven’t said what you did this turn, so what you write next is posted\./);
  assert.deepEqual(said(f, 'alpha'), ['terms.md is done.']);
});

// Found in review of #2769: words written before the answer was known, or to another of the person’s messages, aren’t
// the answer to the one reacted to.

test('#2752: a line written before the read isn’t the answer, so the answer after the reaction is posted', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.text('Let me look at revision 1.');
    c.tools.read_message({ id });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.match(answers[0], POSTED);
  assert.match(said(f, 'alpha').join(''), /Revision 1: solid magenta-pink/);
});

test('#2752: a line between two reads isn’t the answer either', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.tools.read_message({ id });
    c.text('Now revision 1.');
    c.tools.read_conversation({});
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.match(answers[0], POSTED);
  assert.match(said(f, 'alpha').join(''), /Revision 1: solid magenta-pink/);
});

test('#2752: words after the last read are the answer, after a block too, so the reaction ends the turn', async () => {
  for (const shown of [false, true]) {
    const { f, answers } = await personAsks(QUESTION, async (c, id) => {
      c.tools.read_message({ id });
      if (shown) c.tools.show_block({ block: { version: 1, id: 'look', type: 'card', title: 'Looking', body: 'Reading.', fallback: 'Reading.' } });
      c.text(ANSWER);
      c.tools.react({ id, emoji: '✅', end: true });
      c.text('I reacted and am not replying.');
    });
    assert.match(answers[0], ENDS, `block shown: ${shown}`);
    assert.deepEqual(said(f, 'alpha'), [ANSWER], `block shown: ${shown}`);
  }
});

/**
 * The person sends two messages while alpha is busy, so its next turn takes both, and that turn runs `play` with the
 * two messages’ item ids, oldest first. Returns the room and what each react call answered.
 */
async function personAsksTwice(first, second, play) {
  const f = setup();
  const busy = held();
  f.adapter.next.push(busy.step);
  f.rt.sendMessage(f.t.id, { text: '@alpha start the batch' });
  await sleep(20);
  f.rt.sendMessage(f.t.id, { text: first });
  f.rt.sendMessage(f.t.id, { text: second });
  const ids = f.store
    .items(f.t.id)
    .filter((i) => i.kind === 'user')
    .slice(-2)
    .map((i) => i.id);
  const answers = [];
  f.adapter.next.push(async (c) => {
    const tools = { ...c.tools, react: (args) => answers.push(c.tools.react(args).message) };
    await play({ ...c, tools }, ids);
  });
  busy.release();
  await settle(f.rt);
  assert.equal(f.adapter.calls.length, 2, 'one turn took both messages');
  return { f, answers };
}

test('#2752: in a turn that took two of the person’s questions, an answer to one isn’t the answer to the other', async () => {
  const { f, answers } = await personAsksTwice('@alpha what color was revision 1?', '@alpha and revision 2?', async (c, [, second]) => {
    c.text('Revision 1 was magenta-pink.');
    c.tools.react({ id: second, emoji: '✅', end: true });
    c.text('Revision 2 was green.');
    c.tools.react({ id: second, emoji: '✅', end: true });
    c.text('I reacted and am not replying.');
  });
  assert.match(answers[0], POSTED);
  assert.match(answers[1], ENDS, 'once it has answered after the reaction, the next one ends the turn');
  const words = said(f, 'alpha').join('');
  assert.match(words, /Revision 2 was green\./);
  assert.doesNotMatch(words, /not replying/);
});

test('#2752: a reaction to the question the turn took first, after it answered the second, doesn’t drop the answer', async () => {
  const { f, answers } = await personAsksTwice('@alpha what color was revision 1?', '@alpha and revision 2?', async (c, [first]) => {
    c.text('Revision 2 was green.');
    c.tools.react({ id: first, emoji: '✅', end: true });
    c.text('Revision 1 was magenta-pink.');
  });
  assert.match(answers[0], POSTED);
  assert.match(said(f, 'alpha').join(''), /Revision 1 was magenta-pink\./);
});

test('#2752: a block that answers one of two questions isn’t the answer to the other', async () => {
  const { f, answers } = await personAsksTwice('@alpha what color was revision 1?', '@alpha and revision 2?', async (c, [, second]) => {
    const body = 'Revision 1 was magenta-pink.';
    c.tools.show_block({ block: { version: 1, id: 'r1', type: 'card', title: 'Revision 1', body, fallback: body } });
    c.tools.react({ id: second, emoji: '✅', end: true });
    c.text('Revision 2 was green.');
  });
  assert.match(answers[0], POSTED);
  assert.match(said(f, 'alpha').join(''), /Revision 2 was green\./);
});

// Found in the second review of #2769: a turn held open after it answered was told it hadn’t, and an agent told so may
// post its answer again. What the tool says is true either way, and writing nothing then posts nothing more.

test('#2752: an answer, then a read, then an ending reaction: the tool doesn’t say the agent hasn’t answered', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.text(ANSWER);
    c.tools.read_conversation({});
    c.tools.react({ id, emoji: '✅', end: true });
  });
  assert.match(answers[0], HELD);
  assert.doesNotMatch(answers[0], /haven’t answered/);
  assert.deepEqual(said(f, 'alpha'), [ANSWER], 'writing nothing then posts nothing more');
  assert.deepEqual(failed(f), []);
});

test('#2752: two questions answered in words, then a reaction to each: neither hold says the agent hasn’t answered', async () => {
  const { f, answers } = await personAsksTwice('@alpha what color was revision 1?', '@alpha and revision 2?', async (c, ids) => {
    c.text('Revision 1 was magenta-pink. Revision 2 was green.');
    for (const id of ids) c.tools.react({ id, emoji: '✅', end: true });
  });
  assert.equal(answers.length, 2);
  for (const answer of answers) {
    assert.match(answer, HELD);
    assert.doesNotMatch(answer, /haven’t answered/);
  }
  assert.deepEqual(said(f, 'alpha').slice(-1), ['Revision 1 was magenta-pink. Revision 2 was green.']);
});
