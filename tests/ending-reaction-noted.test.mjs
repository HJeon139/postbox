// #2752: three conditions of the ending reaction that had no test that fails without them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { ANSWER, HELD, personAsks, QUESTION, said } from './ending-reaction-asked-fixture.mjs';
import { rig, running, settled, until } from './remote-turns-helpers.mjs';

/** A call through Postbox’s MCP server, as Claude Code makes one: the text the agent reads. */
async function mcp(c, name, args) {
  const u = new URL(c.mcpUrl).searchParams;
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
  return (await handleMcp(c.rt, u.get('session'), call, u.get('turn'))).result.content[0].text;
}

test('#2752: blank text after a line and a look isn’t words, so the answer after the reaction is posted', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.text('Let me look at revision 1.');
    c.tools.read_message({ id });
    c.text('\n\n');
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.match(answers[0], HELD);
  assert.match(said(f, 'alpha').join(''), /Revision 1: solid magenta-pink/);
});

test('#2752 MCP: a look that isn’t the runtime’s own tool, list_assets, is noted too', async () => {
  let told = '';
  const { f } = await personAsks(QUESTION, async (c, id) => {
    c.text('Let me look at the assets.');
    await mcp(c, 'list_assets', {});
    told = await mcp(c, 'react', { id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.match(told, HELD);
  assert.match(said(f, 'alpha').join(''), /Revision 1: solid magenta-pink/);
});

test('#2752 host: a look that isn’t the runtime’s own tool, list_assets, is noted too', async () => {
  const r = rig();
  const turn = await running(r, '@coder what color was revision 1?');
  const live = r.rt.turns.get(r.se().id);
  live.saidSinceRead = true; // as a line written before the look leaves it (ending-reaction.mjs, wroteWords)
  const call = r.d.tool(turn, 'list_assets', {});
  await until(() => r.link.sent.some((m) => m.type === 'reply' && m.id === call), 'the reply');
  assert.equal(live.saidSinceRead, false);
  r.d.end(turn);
  await settled(r);
});
