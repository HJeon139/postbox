// A host’s shim gives the harness a tool result’s pictures (#2581): read_message’s of a review, which the daemon’s
// result carries, as MCP image content after the text, each after its name, as the laptop’s server/mcp.mjs does.

import assert from 'node:assert/strict';
import test from 'node:test';
import { png } from '../png.mjs';
import { setup, textOf } from './remote-shim-fixtures.mjs';

test('#2581 an asked call’s result with pictures reaches the harness as image content', async (t) => {
  const { shim, daemon } = await setup(t);
  await daemon.connected();
  const id = shim.tool('read_message', { id: 'viz' });
  const call = await daemon.next('call');
  const data = png(40, 30).toString('base64');
  daemon.send('result', { id: call.id, ok: true, text: 'The review.', images: [{ name: 'chart.png', mimeType: 'image/png', data }] });
  const res = await shim.response(id);
  assert.equal(textOf(res), 'The review.');
  assert.deepEqual(res.result.content.slice(1), [
    { type: 'text', text: 'Picture chart.png:' },
    { type: 'image', data, mimeType: 'image/png' },
  ]);
});

test('#2581 the shim says it takes a result’s pictures right after its hello, and an older daemon’s refusal of that changes nothing', async (t) => {
  const { shim, daemon } = await setup(t);
  await daemon.connected();
  assert.deepEqual(
    daemon.received.slice(0, 2).map((m) => m.type),
    ['hello', 'features'],
  );
  assert.deepEqual(await daemon.next('features'), { type: 'features', images: true });
  // A daemon from before `features` refuses it as a message it doesn’t carry (broker-shim.mjs, parseLine), with no `re`.
  daemon.send('error', { code: 'bad-message', message: '“features” isn’t a message on this channel; the daemon knows hello, call, permission.' });
  const id = shim.tool('read_message', { id: 'viz' });
  const call = await daemon.next('call');
  daemon.send('result', { id: call.id, ok: true, text: 'The review.' });
  const res = await shim.response(id);
  assert.equal(textOf(res), 'The review.');
  assert.equal(shim.stderr, '', 'nothing to say of it');
});
