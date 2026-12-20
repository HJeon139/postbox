// Visual protocol 2’s B1 (20 December 2026): in 3 of 5 hand-offs, agents put their screenshots in a review block from
// /tmp, Postbox skipped each as outside the agent’s folders and said so in the answer, and the agents went on as if
// they were shown. The critic approved a review with no picture in it. A review shown with skipped pictures now also
// goes back in the turn’s lint, with each file’s why.

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { formatLint, lintMessage, lintWantsReply } from '../server/checks.mjs';
import { handleMcp } from '../server/mcp.mjs';
import { skippedPictureProblems } from '../server/visual-checks.mjs';
import { png, reviewBlock, setup } from './review-files-fixture.mjs';

const OUTSIDE = 'It’s outside its agent’s folders, so Postbox didn’t read it. Copy it into one of them, then send it again.';
const review = (skipped, files = []) => ({ kind: 'block', valid: true, block: { id: 'shots', type: 'review', title: 'The new cards' }, files, skipped });

test('a review shown with skipped pictures is a problem of that block, with each file and why', () => {
  const problems = skippedPictureProblems([
    review([
      { name: 'wide.png', why: OUTSIDE },
      { name: 'narrow.png', why: OUTSIDE },
    ]),
  ]);
  assert.deepEqual(
    problems.map((p) => [p.code, p.scope]),
    [['pictures-skipped', { kind: 'block', id: 'shots', title: 'The new cards' }]],
  );
  assert.match(problems[0].message, /2 of its pictures weren’t shown/);
  assert.match(problems[0].message, /“wide\.png”: It’s outside its agent’s folders/);
  assert.match(problems[0].message, /update_block/);
  // One that took every picture, and other blocks, are fine.
  assert.deepEqual(skippedPictureProblems([review([], [{ name: 'wide.png' }]), { kind: 'block', valid: true, block: { id: 'c', type: 'choice' } }]), []);
  // It’s fixed with tools, so its lint turn asks for no reply.
  const text = formatLint(lintMessage(problems));
  assert.match(text, /Your block “The new cards” \(id shots\)/);
  assert.equal(lintWantsReply(lintMessage(problems)), false);
});

test('through MCP: a review whose picture is outside the folders gets a lint turn naming it', async () => {
  const f = await setup();
  await writeFile(join(f.root, 'outside.png'), png(4, 3));
  const sent = [];
  const send = f.rt.checks.send;
  f.rt.checks.send = (sessionId, message, opts) => {
    sent.push(message);
    return send(sessionId, message, opts);
  };
  await f.during(async (c) => {
    const block = await reviewBlock('shots', [{ path: join(f.root, 'outside.png') }], '![wide](outside.png)');
    const msg = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'show_block', arguments: block } };
    await handleMcp(f.rt, f.se.id, msg, new URL(c.mcpUrl).searchParams.get('turn'));
    c.text('Done: the screenshot is in the review above.');
  });
  for (let i = 0; i < 40 && !sent.length; i++) await new Promise((r) => setTimeout(r, 25));
  const codes = sent.flatMap((m) => m.problems?.map((p) => p.code) ?? []);
  assert.ok(codes.includes('pictures-skipped'), JSON.stringify(codes));
});
