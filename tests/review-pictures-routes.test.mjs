// Each route a turn’s pictures take, with the stand-in backend of its capabilities: an SVG, which no model takes as an
// image, is never recorded as received, but as a file to open, which its turn lets its agent open (#2731), and a
// text-only revision doesn’t send the unchanged PNG again (designs/architecture/review-pictures.md, “The verdict’s
// flag” and “Unchanged pictures”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { png } from './png.mjs';
import { room } from './review-pictures-room.mjs';

const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');
const ROUTES = /** @type {const} */ ([
  ['Claude Code’s parts', { promptImages: 'parts', images: true }],
  ['Codex’s localImage', { promptImages: 'paths', images: true }],
  ['Kiro’s and Antigravity’s files', { promptImages: 'files', images: true }],
]);

for (const [label, capabilities] of ROUTES) {
  test(`#2731 an approval of a review with an SVG, given as a file to open, records files-given, on ${label}`, async () => {
    const f = await room({ 'chart.png': png(40, 30), 'plan.svg': SVG }, capabilities, {
      before: (adapter, { rt, sb }) =>
        adapter.queue('beta', async (/** @type {any} */ c) => {
          const { handleMcp } = await import('../server/mcp.mjs');
          const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'review_block', arguments: { blockId: 'viz', verdict: 'approve' } } };
          await handleMcp(rt, sb.id, call, new URL(c.mcpUrl).searchParams.get('turn'));
          c.text('Approved.');
        }),
    });
    assert.equal((f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'beta').at(-1)?.pictures, 'files-given');
  });

  test(`#2581 a text-only revision sends the unchanged PNG again on no route: ${label}`, async () => {
    const f = await room({ 'chart.png': png(40, 30) }, capabilities);
    const updated = await f.during('alpha', (c) => f.mcp(c, f.sa, 'update_block', { block: f.block('![chart.png](figs/chart.png)\nRevised words.') }));
    assert.equal(updated.result.isError, false, updated.result.content[0].text);
    await f.during('beta');
    const sent = f
      .turnsOf('beta')
      .slice(1)
      .flatMap((g) => (g.message.pictures?.given ?? []).map((/** @type {any} */ p) => p.name));
    assert.deepEqual(sent, [], 'no later turn carried it');
  });
}
