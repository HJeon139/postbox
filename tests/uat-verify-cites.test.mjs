// #483: a verifier’s verdict cites the run’s records, or it isn’t recorded. In the hostwakes run of 27 October 2026 the
// verifier called the notice finding not reproduced, “only agents’ paraphrases”, though the notice was in the run’s
// events, and confirmed a wake “reported as success” whose own answer said it was queued. The records here hold those
// two cases’ deciding lines. The verifier and gh are stand-ins: what a model judges isn’t tested here.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { reviewFindings } from '../tools/uat/review.mjs';
import { tempDir } from './temp-dirs.mjs';

const NOTICE = 'Your mention of @critic woke no one: it wasn’t sent: another request is waiting.';
const QUEUED = 'Woke @critic: it’s busy, so it answers when its current turn ends.';

/** A run’s folder with the two cases’ records, and the report’s own findings beside them. */
function runFolder() {
  const dir = tempDir('uat-cites-');
  mkdirSync(join(dir, 'data'));
  mkdirSync(join(dir, 'streams'));
  mkdirSync(join(dir, 'shots'));
  writeFileSync(join(dir, 'data', 'events-1.jsonl'), `{"seq":1}\n${JSON.stringify({ seq: 2, data: { context: NOTICE } })}\n`);
  writeFileSync(join(dir, 'streams', '1-researcher.jsonl'), `${JSON.stringify({ content: QUEUED })}\n`);
  writeFileSync(join(dir, 'shots', '01.png'), 'png');
  writeFileSync(join(dir, 'findings.json'), JSON.stringify({ evidence: 'Refused wake reported as success' }));
  return dir;
}

/** Runs the new-findings pass with a verifier that answers these results, one per finding. */
async function review(results, files = {}) {
  const findings = results.map((_, i) => ({ source: 'tester', title: `Finding ${i}`, evidence: 'E', step: i + 1 }));
  const logged = [];
  const dir = runFolder();
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  await reviewFindings({
    root: '.',
    testerModel: 'm',
    dir,
    scenario: { title: 'Host wakes' },
    findings,
    timeline: [],
    log: (l) => logged.push(l),
    verify: true,
    file: false,
    ask: async () => ({ value: { results: results.map((r, index) => ({ index, verdict: 'not-reproduced', note: 'Why.', ...r })) }, cost: 0 }),
    gh: () => ({ status: 0, stdout: '[]', stderr: '' }),
  });
  return { findings, logged };
}

test('#483 a verdict that cites the notice and the queued wake is recorded with where they are', async () => {
  const { findings } = await review([
    { verdict: 'confirmed', cites: [{ file: 'data/events-1.jsonl', line: 2, quote: 'wasn’t sent: another request' }] },
    { cites: [{ file: 'streams/1-researcher.jsonl', line: 1, quote: 'it’s busy, so it answers when its current turn ends' }] },
    { verdict: 'confirmed', cites: [{ file: 'shots/01.png', line: 0, quote: '' }] },
  ]);
  assert.deepEqual(
    findings.map((f) => [f.verdict, f.note]),
    [
      ['confirmed', 'Why. (Cites data/events-1.jsonl:2.)'],
      ['not-reproduced', 'Why. (Cites streams/1-researcher.jsonl:1.)'],
      ['confirmed', 'Why. (Cites shots/01.png.)'],
    ],
  );
});

test('#483 a short line can decide a verdict', async () => {
  const { findings } = await review([{ cites: [{ file: 'streams/1-researcher.jsonl', line: 1, quote: 'Woke' }] }]);
  assert.equal(findings[0].note, 'Why. (Cites streams/1-researcher.jsonl:1.)');
});

test('#483 a folder, or punctuation alone, is no cite, and the other verdicts are still recorded', async () => {
  const { findings } = await review([
    { cites: [{ file: 'data/', line: 1, quote: 'wasn’t sent' }] },
    { cites: [{ file: 'shots/', line: 0, quote: '' }] },
    { cites: [{ file: 'data/events-1.jsonl', line: 1, quote: '{' }] },
    { cites: [{ file: 'data/events-1.jsonl', line: 2, quote: 'wasn’t sent: another request' }] },
  ]);
  assert.deepEqual(
    findings.map((f) => f.verdict),
    [undefined, undefined, undefined, 'not-reproduced'],
  );
});

test('#483 a quote of the decoded text matches a line whose JSON escapes it', async () => {
  // Escapes only the cite check reads: \/ and \uXXXX, which JSON.stringify never writes, and each control escape.
  const line = '{"content":"sent to a\\/b\\r\\nthen\\bwas\\f\\u0071ueued"}';
  const { findings } = await review([{ cites: [{ file: 'streams/2-escapes.jsonl', line: 1, quote: 'sent to a/b then was queued' }] }], {
    'streams/2-escapes.jsonl': `${line}\n`,
  });
  assert.equal(findings[0].note, 'Why. (Cites streams/2-escapes.jsonl:1.)');
});

test('#483 a file under shots/ that isn’t a screenshot is no cite', async () => {
  const { findings } = await review([{ cites: [{ file: 'shots/notes.txt', line: 0, quote: '' }] }], { 'shots/notes.txt': 'not a picture' });
  assert.equal(findings[0].verdict, undefined);
});

test('#483 a verdict that cites nothing in the run’s records isn’t recorded, so a recheck asks again', async () => {
  const quote = 'it’s busy, so it answers when its current turn ends';
  const { findings, logged } = await review([
    {},
    { cites: [] },
    // A paraphrase of the notice, the right words on the wrong line, an empty quote, and no file.
    { cites: [{ file: 'data/events-1.jsonl', line: 2, quote: 'refused: a request was already waiting' }] },
    { cites: [{ file: 'data/events-1.jsonl', line: 1, quote: 'wasn’t sent: another request' }] },
    { cites: [{ file: 'streams/1-researcher.jsonl', line: 1, quote: ' ' }] },
    { cites: [{ file: 'streams/2-critic.jsonl', line: 1, quote }] },
    // The report’s own claim is no record of what happened, however the path is spelled.
    { cites: [{ file: 'findings.json', line: 1, quote: 'Refused wake reported as success' }] },
    { cites: [{ file: 'data/../findings.json', line: 1, quote: 'Refused wake reported as success' }] },
  ]);
  assert.deepEqual(
    findings.map((f) => f.verdict),
    findings.map(() => undefined),
  );
  assert.equal(logged.filter((l) => /cites nothing in the run’s records/.test(l)).length, findings.length);
});
