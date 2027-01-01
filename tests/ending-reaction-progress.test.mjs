// #2781, #2814: a progress block never counts as the answer to the person’s message, shown or updated, before or after
// a look. It says work is under way; the answer is text written with it. Any other block still answers.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { ANSWER, ENDS, failed, HELD, personAsks, QUESTION, said } from './ending-reaction-asked-fixture.mjs';
import { rig, running, settled, until } from './remote-turns-helpers.mjs';

/** A progress block, its one step in `state`. */
const progress = (state) => ({
  block: {
    version: 1,
    id: 'work',
    type: 'progress',
    title: 'Comparing',
    fallback: 'Comparing the charts.',
    steps: [{ id: 'read', label: 'Read revision 1', state }],
  },
});

/** A call through Postbox’s MCP server, as Claude Code makes one: the text the agent reads. */
async function mcp(c, name, args) {
  const u = new URL(c.mcpUrl).searchParams;
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
  return (await handleMcp(c.rt, u.get('session'), call, u.get('turn'))).result.content[0].text;
}

test('#2781: a progress block shown before a look isn’t the answer, so the answer after the reaction is posted', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    assert.equal(c.tools.show_block(progress('done')).ok, true);
    c.tools.read_message({ id });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.match(answers[0], HELD);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2781: nor is an update to it before the look', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.tools.show_block(progress('running'));
    c.tools.read_message({ id });
    assert.equal(c.tools.update_block(progress('done')).ok, true);
    c.tools.read_conversation({});
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.match(answers[0], HELD);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2781: the same through Postbox’s MCP server, where each call is noted once', async () => {
  const told = [];
  const { f } = await personAsks(QUESTION, async (c, id) => {
    told.push(await mcp(c, 'show_block', progress('done')));
    told.push(await mcp(c, 'read_message', { id }));
    told.push(await mcp(c, 'react', { id, emoji: '✅', end: true }));
    c.text(ANSWER);
  });
  assert.match(told[0], /^Shown block work\./);
  assert.match(told[2], HELD);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2814: a progress block shown, a look, the block marked done, an ending reaction: the answer after it is posted once', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    assert.equal(c.tools.show_block(progress('running')).ok, true);
    c.tools.read_message({ id });
    assert.equal(c.tools.update_block(progress('done')).ok, true);
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.match(answers[0], HELD);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
  assert.deepEqual(failed(f), []);
});

test('#2814: nor is a progress block shown after the last look, or in a turn that never looked', async () => {
  for (const look of [true, false]) {
    const { f, answers } = await personAsks(QUESTION, async (c, id) => {
      if (look) c.tools.read_message({ id });
      c.tools.show_block(progress('done'));
      c.tools.react({ id, emoji: '✅', end: true });
      c.text(ANSWER);
    });
    assert.match(answers[0], HELD, `look: ${look}`);
    assert.deepEqual(said(f, 'alpha'), [ANSWER], `look: ${look}`);
  }
});

test('#2781: any other block shown before a look is still the answer, so the reaction ends the turn', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    const body = ANSWER;
    c.tools.show_block({ block: { version: 1, id: 'colors', type: 'card', title: 'Colors', body, fallback: body } });
    c.tools.read_conversation({});
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('The card answers it.');
  });
  assert.match(answers[0], ENDS);
  assert.deepEqual(said(f, 'alpha'), []);
});

// The look fails, a subagent shows the block, and a host notes the calls.

test('#2781: a look that failed still makes the progress block before it no answer', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.tools.show_block(progress('done'));
    assert.equal(c.tools.read_message({ id: 'it_nowhere' }).ok, false);
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.match(answers[0], HELD);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2781: a subagent’s progress block before the look is no answer either', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.toolUse({ id: 'u1', name: 'mcp__postbox__show_block', who: 'helper', input: progress('done') });
    c.tools.show_block(progress('done'));
    c.tools.read_message({ id });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.match(answers[0], HELD);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2781 host: a progress block, then a look, then an ending reaction holds the turn', async () => {
  const r = rig();
  const turn = await running(r, '@coder what color was revision 1?');
  const asked = r.store.items(r.t.id).find((i) => i.kind === 'user');
  const told = async (name, args) => {
    const call = r.d.tool(turn, name, args);
    await until(() => r.link.sent.some((m) => m.type === 'reply' && m.id === call), `${name}’s reply`);
    return r.link.sent.find((m) => m.type === 'reply' && m.id === call).text;
  };
  assert.match(await told('show_block', progress('done')), /^Shown block work\./);
  await told('read_message', { id: asked.id });
  const reacted = await told('react', { id: asked.id, emoji: '✅', end: true });
  r.d.end(turn);
  await settled(r);
  assert.match(reacted, HELD);
});
