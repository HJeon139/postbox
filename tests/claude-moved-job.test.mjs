// A Bash call Claude Code moved to the background at its timeout, after it had printed something (#2759):
// background-moved-output.jsonl, cut from a UAT run’s stream (2.1.339), which the run’s own shutdown ended.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStreamMapper } from '../server/adapters/claude-stream.mjs';
import { fixture } from './claude-stdin-fixture.mjs';

const CALL = 'toolu_01Y3UVvdLtYefbivygmAEadC';
const LINES = fixture('background-moved-output');
const MOVED = LINES.findIndex((/** @type {any} */ e) => e.type === 'user');

/** The jobs and steps the adapter reports from a stream’s lines. @param {any[]} lines */
function reported(lines) {
  /** @type {{ jobs: any[], steps: any[] }} */
  const out = { jobs: [], steps: [] };
  const map = createStreamMapper({
    status: () => {},
    text: () => {},
    job: (/** @type {any} */ j) => out.jobs.push(j),
    activity: (/** @type {any} */ a) => out.steps.push(a),
  });
  for (const e of lines) map.push(e);
  return out;
}

test('a call that printed something before its timeout moved it to the background is a job, and its step runs on', () => {
  assert.match(LINES[MOVED].message.content[0].content, /^✖ two heavy suites[\s\S]*moved to the background \(ID: bkpv5jj55\)/);
  const { jobs, steps } = reported(LINES.slice(0, MOVED + 1));
  assert.equal(jobs[0]?.id, 'bkpv5jj55');
  assert.match(jobs[0].outputFile, /tasks\/bkpv5jj55\.output$/);
  assert.equal(steps.findLast((s) => s.id === CALL).state, 'running');
  assert.deepEqual(reported(LINES).jobs.at(-1), { id: 'bkpv5jj55', state: 'stopped' });
});

test('the record of a message with two results starts no job, since it can’t say whose it is', () => {
  const { message } = LINES[MOVED];
  const two = { ...LINES[MOVED], message: { ...message, content: [...message.content, { type: 'tool_result', tool_use_id: 'tu_other', content: 'ok' }] } };
  assert.deepEqual(reported([...LINES.slice(0, MOVED), two]).jobs, []);
});
