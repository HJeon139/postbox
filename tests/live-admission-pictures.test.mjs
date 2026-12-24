// #2581, round 13: a review ask enters a Claude Code process that outlived its turn with a job running, as on main,
// rather than waiting for the process to exit. Its pictures go as image parts, with no file granted for them; a picture
// that goes only as a file (an SVG, or one larger than a turn carries) is held by the turn without a Read rule in the
// process’s arguments, which would differ from the process’s own, and its permission_prompt allows that one Read.

import assert from 'node:assert/strict';
import { renameSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import * as files from '../server/review-picture-files.mjs';
import { seeCall } from '../server/turn-work.mjs';
import { pictureRoom, SVG } from './live-admission-pictures-room.mjs';
import { lines } from './live-admission-room.mjs';
import { until } from './live-process-room.mjs';
import { png } from './png.mjs';
import { sized } from './review-pictures-room.mjs';

const contentOf = (/** @type {string} */ line) => JSON.parse(line).message.content;
/** The module’s check, read through its namespace so a build without it fails by assertion, not at import. @param {any[]} a */
const grantedRead = (...a) => /** @type {any} */ (files).grantedRead?.(...a);

for (const [what, figures, parts] of /** @type {const} */ ([
  ['a PNG', { 'chart.png': png(40, 30) }, 1],
  ['an SVG', { 'plan.svg': SVG }, 0],
  ['a PNG past a turn’s bytes', { 'big.png': sized(3_000_000) }, 0],
])) {
  test(`#2581 a review ask with ${what} is written into the reviewer’s idle live process at once`, { timeout: 20_000 }, async () => {
    const r = await pictureRoom(figures);
    await until(() => lines(r.spawned[0]).length === 2, 'the ask was written into the running process');
    const exec = r.rt.running.executionOf(r.se.id);
    assert.notEqual(exec?.refused, true, 'the process wasn’t marked refused');
    assert.equal(r.spawned.length, 1, 'no second process');
    const content = contentOf(lines(r.spawned[0])[1]);
    assert.equal(content.filter((/** @type {any} */ p) => p.type === 'image').length, parts);
    const turn = r.rt.turns.get(r.se.id);
    const granted = [...(turn?.pictureReads?.keys() ?? [])];
    if (parts) assert.deepEqual(granted, [], 'a picture sent as a part gets no file');
    else {
      assert.equal(granted.length, 1, 'the picture that goes as a file is the turn’s to open');
      assert.match(content[0].text, new RegExp(granted[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the message names its path');
      assert.equal(grantedRead(turn, 'Read', { file_path: granted[0] }), true, 'its Read is allowed without a card');
      assert.equal(grantedRead(turn, 'Read', { file_path: `${granted[0]}x` }), false, 'no other path is');
      assert.equal(grantedRead(turn, 'Bash', { file_path: granted[0] }), false, 'nor another tool');
      // Through permission_prompt, for the call the stream showed: allowed, with no card.
      seeCall(turn, { id: 'toolu_read', name: 'Read', input: { file_path: granted[0] } });
      const call = {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'permission_prompt', arguments: { tool_use_id: 'toolu_read', tool_name: 'Read', input: { file_path: granted[0] } } },
      };
      const answer = /** @type {any} */ (await handleMcp(r.rt, r.se.id, call, turn.token));
      assert.deepEqual(JSON.parse(answer.result.content[0].text), { behavior: 'allow', updatedInput: { file_path: granted[0] } });
      assert.equal(r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'permission').length, 0, 'no card');
      // Another file at its name is no longer the copy the turn was let open.
      writeFileSync(`${granted[0]}.other`, 'other');
      renameSync(`${granted[0]}.other`, granted[0]);
      assert.equal(grantedRead(turn, 'Read', { file_path: granted[0] }), false, 'a file put in its place isn’t');
    }
    r.go();
    await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited');
  });
}

test('#2581 a message to the reviewer after the ask waits only for the ask’s turn, not for the process to exit', { timeout: 20_000 }, async () => {
  const r = await pictureRoom({ 'chart.png': png(40, 30) });
  await until(() => lines(r.spawned[0]).length === 2, 'the ask was written into the running process');
  // The person’s message, sent while the ask’s turn runs in the process the job keeps alive.
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'One word, please: are you there?' });
  const exec = r.rt.running.executionOf(r.se.id);
  assert.notEqual(exec?.refused, true, 'the process takes messages still');
  assert.equal(exec?.held.length ?? 0, 0, 'nothing waits for the process’s exit');
  assert.equal(r.rt.turns.get(r.se.id)?.pending.length, 1, 'it waits behind the ask’s turn, as any message does');
  r.go();
  // Once the ask’s turn ends, the message goes into the same process, the job still running in it.
  await until(() => lines(r.spawned[0]).length === 3, 'the message was written into the running process');
  assert.match(JSON.parse(lines(r.spawned[0])[2]).message.content[0].text, /are you there\?/);
  assert.equal(r.spawned.length, 1, 'no second process');
});
