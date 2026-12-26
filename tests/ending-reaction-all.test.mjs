// #2781: a question the person sends to every agent at once (@all) is held like one sent to a single agent (#2752), so
// each agent’s answer after an ending reaction is posted. A statement to everyone that asks nothing still costs nothing
// from an agent that writes nothing after its reaction, and what an agent posts this way wakes no other agent.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { ENDS, failed, HELD, lastFromPerson, said } from './ending-reaction-asked-fixture.mjs';
import { rig, running, settled, until } from './remote-turns-helpers.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

const ASKED = '@all what color was revision 1 of the chart in review “cmp”?';
const ANSWER = 'Revision 1 was solid magenta-pink.';

/**
 * The person sends `text`, and each agent the message wakes runs `play` with the message’s item id and its own handle.
 * Returns the room and what each agent’s react calls answered, by handle.
 */
async function personSends(text, play, f = setup()) {
  /** @type {Record<string, string[]>} */
  const answers = {};
  let thrown = null;
  const step = async (c, _message, se) => {
    const tools = { ...c.tools, react: (args) => (answers[se.handle] ??= []).push(c.tools.react(args).message) };
    await Promise.resolve(play({ ...c, tools, rt: f.rt }, lastFromPerson(f).id, se.handle)).catch((e) => {
      thrown = e;
    });
  };
  f.adapter.next.push(step, step);
  f.rt.sendMessage(f.t.id, { text });
  await settle(f.rt);
  if (thrown) throw thrown;
  return { f, answers };
}

/** A react call through Postbox’s MCP server, as Claude Code makes one: the text the agent reads. */
async function reactByMcp(c, args) {
  const u = new URL(c.mcpUrl).searchParams;
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'react', arguments: args } };
  return (await handleMcp(c.rt, u.get('session'), call, u.get('turn'))).result.content[0].text;
}

test('#2781: a question the person sends to every agent is held, so each agent’s answer after its reaction is posted', async () => {
  const told = {};
  const { f, answers } = await personSends(ASKED, async (c, id, handle) => {
    c.tools.read_message({ id });
    if (handle === 'alpha') c.tools.react({ id, emoji: '✅', end: true });
    else told[handle] = await reactByMcp(c, { id, emoji: '✅', end: true });
    c.text(`${ANSWER} (${handle})`);
  });
  assert.match(answers.alpha[0], HELD);
  assert.match(told.beta, HELD, 'through Postbox’s MCP server too');
  assert.deepEqual(said(f, 'alpha'), [`${ANSWER} (alpha)`]);
  assert.deepEqual(said(f, 'beta'), [`${ANSWER} (beta)`]);
});

test('#2781: a statement to everyone that asks nothing costs nothing from an agent that writes nothing after its reaction', async () => {
  for (const text of ['@all thanks, all', '@all I’ve merged it.']) {
    const { f, answers } = await personSends(text, (c, id) => c.tools.react({ id, emoji: '👍', end: true }));
    for (const handle of ['alpha', 'beta']) assert.match(answers[handle][0], /it asks nothing of you, write nothing\.$/, `${text}: ${handle}`);
    assert.deepEqual([...said(f, 'alpha'), ...said(f, 'beta')], [], `${text}: no round of replies`);
    assert.deepEqual(failed(f), [], `${text}: and no turn fails as one without a reply`);
    assert.equal(lastFromPerson(f).reactions.length, 2, `${text}: each reaction is made`);
  }
});

test('#2781: what an agent posts after its held reaction to everyone wakes no other agent', async () => {
  const { f } = await personSends('@all I’ve merged it.', (c, id) => {
    c.tools.react({ id, emoji: '👍', end: true });
    c.text('Noted. beta and alpha can rebase now.');
  });
  assert.deepEqual(said(f, 'alpha'), ['Noted. beta and alpha can rebase now.']);
  assert.deepEqual(f.adapter.calls.map((c) => c.handle).sort(), ['alpha', 'beta'], 'each agent takes one turn, and no reply wakes another');
});

test('#2781: an agent’s message to every agent still ends on a reaction, as #2381 intends', async () => {
  const f = setup();
  let answer = '';
  f.adapter.next.push(async (c) => c.text('@all the parser is fixed.'));
  f.adapter.next.push(async (c) => {
    const sent = f.store.items(f.t.id).findLast((i) => i.handle === 'alpha');
    answer = c.tools.react({ id: sent.id, emoji: '✅', end: true }).message;
    c.text('✅ Noted.');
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

// Tried as a second look: the look fails, a subagent reacts, and a host notes the calls.

test('#2781: a line before a look that failed isn’t the answer to everyone’s question either', async () => {
  const { f, answers } = await personSends(ASKED, async (c, id, handle) => {
    c.text('Let me look.');
    assert.equal(c.tools.read_message({ id: 'it_nowhere' }).ok, false);
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(`${ANSWER} (${handle})`);
  });
  assert.match(answers.alpha[0], HELD);
  assert.match(said(f, 'alpha').join(''), /Revision 1 was solid magenta-pink\. \(alpha\)/);
});

const REACT = 'mcp__postbox__react';

test('#2781: a subagent’s reaction to everyone’s question holds nothing for its parent, whose own then ends the turn', async () => {
  const { f, answers } = await personSends(ASKED, async (c, id) => {
    c.toolUse({ id: 'u1', name: REACT, who: 'helper', input: { id, emoji: '👍', end: true } });
    c.tools.react({ id, emoji: '👍', end: true });
    c.text(ANSWER);
    c.toolUse({ id: 'u2', name: REACT, input: { id, emoji: '✅', end: true } });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('I’m not replying.');
  });
  assert.match(answers.alpha[0], HELD);
  assert.match(answers.alpha[1], ENDS);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2781 host: a look, then an ending reaction to everyone’s question, holds the turn', async () => {
  const r = rig();
  const turn = await running(r, '@all what color was revision 1?');
  const asked = r.store.items(r.t.id).find((i) => i.kind === 'user');
  const told = async (name, args) => {
    const call = r.d.tool(turn, name, args);
    await until(() => r.link.sent.some((m) => m.type === 'reply' && m.id === call), `${name}’s reply`);
    return r.link.sent.find((m) => m.type === 'reply' && m.id === call).text;
  };
  await told('read_message', { id: asked.id });
  const reacted = await told('react', { id: asked.id, emoji: '👍', end: true });
  r.d.end(turn);
  await settled(r);
  assert.ok(asked.toAll, 'the message went to every agent');
  assert.match(reacted, HELD);
});
