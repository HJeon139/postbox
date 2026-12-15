// An Antigravity agent’s subagents (#2301), from a turn recorded with two at once on agy 1.5.31 and Gemini 4 Hydrogen, on
// 15 December 2026: the agent’s stream (tests/fixtures/antigravity-cli/subagent.jsonl, its tools’ list and paths
// removed), and each subagent’s own log beside it (subagent-logs/), where agy writes what the stream leaves out.

import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { addedTo, agySubagents } from '../server/adapters/agy-subagents.mjs';
import { createAgyMapper } from '../server/adapters/antigravity-cli.mjs';
import { tempDir } from './temp-dirs.mjs';

const recorded = (/** @type {string} */ name) =>
  readFileSync(new URL(`fixtures/antigravity-cli/${name}`, import.meta.url), 'utf8')
    .trim()
    .split('\n');
const until = async (/** @type {() => boolean} */ met) => {
  for (let i = 0; i < 500 && !met(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(met(), 'it came in time');
};

/** The recorded turn, with its subagents’ logs in a folder of the test’s. @param {string} [uri]  a log named in their place @param {typeof addedTo} [read] */
function turn(uri, read) {
  const brain = tempDir('postbox-agy-brain-');
  const logFile = (/** @type {string} */ id) => join(brain, `${id}.jsonl`);
  const got = { text: '', steps: new Map(), subagents: /** @type {any[]} */ ([]), seen: /** @type {any[]} */ ([]) };
  const mapper = createAgyMapper(
    {
      persona: { permissionMode: 'auto', model: 'gemini-4-hydrogen-medium' },
      state: {},
      text: (/** @type {string} */ d) => (got.text += d),
      activity: (/** @type {any} */ a) => got.steps.set(a.id, { ...got.steps.get(a.id), ...a }),
      status: (/** @type {any} */ s) => {
        if (!s.subagents) return;
        got.subagents = structuredClone(s.subagents);
        got.seen.push(...got.subagents);
      },
    },
    { io: { brain, everyMs: 1, read } },
  );
  const lines = recorded('subagent.jsonl').map((l) => JSON.parse(l));
  /** @type {string[]} */
  const ids = [];
  for (const l of lines)
    for (const x of l.step_update?.subagent_info?.subagents ?? [])
      if (x.log_uri) {
        ids.push(x.conversation_id);
        writeFileSync(logFile(x.conversation_id), '');
        x.log_uri = uri ?? pathToFileURL(logFile(x.conversation_id)).href;
      }
  const started = lines.findLastIndex((l) => l.step_update?.step_type === 'subagent') + 1;
  return { got, mapper, ids, logFile, before: lines.slice(0, started), after: lines.slice(started) };
}

test('#2301: each Antigravity subagent shows while it works, with its step and its tokens from its own log', async () => {
  const { got, mapper, ids, logFile, before, after } = turn();
  for (const l of before) mapper.push(l);
  assert.deepEqual(
    got.subagents.map((s) => [s.name, s.ctx, s.bg]),
    [
      ['AB Line Counter', null, true],
      ['C Line Counter', null, true],
    ],
  );
  const [ab, c] = ids.map((id) => recorded(`subagent-logs/${id.slice(0, 8)}.jsonl`));
  appendFileSync(logFile(ids[1]), `${c.slice(0, 4).join('\n')}\n${c[4].slice(0, 20)}`); // a line still on its way
  await until(() => got.subagents[1]?.tokens === 16_726);
  assert.equal(got.subagents[1].doing, 'Read c.txt');
  assert.equal(got.subagents[1].ctx.toFixed(2), '1.67', 'of 1,000,000, since agy names no window for this model');
  appendFileSync(logFile(ids[0]), `${ab.join('\n')}\n`);
  await until(() => got.subagents.length === 1);
  assert.equal(got.subagents[0].name, 'C Line Counter', 'one that answered is done, and the other works on');
  assert.ok(got.seen.some((s) => s.doing === 'Ran wc -l a.txt b.txt'));
  for (const l of after) mapper.push(l);
  assert.deepEqual(got.subagents, [], 'none outlives the turn');
  assert.deepEqual(
    [...got.steps.values()].filter((s) => s.kind === 'agent').map((s) => [s.label, s.state]),
    [
      ['Subagent: AB Line Counter', 'done'],
      ['Subagent: C Line Counter', 'done'],
    ],
  );
  assert.match(got.text, /Both subagents finished: a\.txt has 7 lines/);
});

test('#2301: a log outside agy’s own folder isn’t read, and its subagent still shows', async () => {
  const outside = join(tempDir('postbox-agy-outside-'), 'log.jsonl');
  writeFileSync(outside, `${recorded('subagent-logs/dd3c9ded.jsonl').join('\n')}\n`);
  for (const uri of [pathToFileURL(outside).href, 'https://example.com/log.jsonl', 'nonsense']) {
    const { got, mapper, before } = turn(uri);
    for (const l of before) mapper.push(l);
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(
      got.subagents.map((s) => s.ctx),
      [null, null],
    );
    mapper.close();
    assert.deepEqual(got.subagents, [], 'and it ends with the turn');
  }
});

test('#2301: each look at a subagent’s log reads only what it gained, and a line on its way is read once it’s whole', async () => {
  const read = new Map();
  let looks = 0;
  const { got, mapper, ids, logFile, before } = turn(undefined, async (path, from) => {
    const lines = await addedTo(path, from);
    looks += 1;
    read.set(path, (read.get(path) ?? '') + lines);
    return lines;
  });
  for (const l of before) mapper.push(l);
  const log = `${recorded(`subagent-logs/${ids[1].slice(0, 8)}.jsonl`)
    .slice(0, 5)
    .join('\n')}\n`;
  const bytes = Buffer.from(log);
  // In pieces that cut lines anywhere, a character of more than one byte included.
  for (let i = 0; i < bytes.length; i += 301) {
    appendFileSync(logFile(ids[1]), bytes.subarray(i, i + 301));
    const was = looks;
    await until(() => looks > was + 4);
  }
  mapper.close();
  assert.equal(read.get(logFile(ids[1])), log, 'every line once, however many looks');
  assert.ok(got.seen.some((s) => s.doing === 'Read c.txt'));
});

test('#2301: two looks at once, as one more subagent starts, tell each line once', async () => {
  const brain = tempDir('postbox-agy-brain-');
  const said = (/** @type {number} */ tokens) =>
    `${JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', input_tokens: tokens, tool_calls: [{ name: 'view_file' }] })}\n`;
  const log = join(brain, 'a.jsonl');
  writeFileSync(log, said(1));
  /** @type {number[]} */
  const told = [];
  /** @type {(() => void)[]} */
  const held = [];
  const subagents = agySubagents((e) => e.kind === 'context' && told.push(e.tokens), {
    windowOf: () => null,
    brain,
    everyMs: 1,
    read: async (path, from) => {
      const lines = await addedTo(path, from);
      if (held.length < 2) await new Promise((go) => held.push(() => go(undefined)));
      return lines;
    },
  });
  subagents.step({ step_index: 1, state: 'DONE', subagent_info: { subagents: [{ log_uri: pathToFileURL(log).href }] } });
  await until(() => held.length === 1);
  subagents.step({ step_index: 2, state: 'DONE', subagent_info: { subagents: [{}] } });
  await until(() => held.length === 2);
  for (const go of held) go();
  await until(() => told.length > 0);
  appendFileSync(log, said(2));
  await until(() => told.includes(2));
  subagents.close();
  assert.deepEqual(told, [1, 2]);
});
