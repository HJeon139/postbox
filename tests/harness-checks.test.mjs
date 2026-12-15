// The live harness checks’ verdicts (tools/harness/verdict.mjs), with rooms that start nothing, and the coverage map that
// says what each is for (tests/uat/e2e/coverage.md). The checks themselves run real agents: tools/harness-checks.mjs.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHECKS } from '../tools/harness/checks.mjs';
import { HARNESSES } from '../tools/harness/room.mjs';
import { exitOf, judge, table } from '../tools/harness/verdict.mjs';

/** A room on Codex whose harness sent this, and what was ended in it. @param {string} [stream] */
function fakeRoom(stream = '') {
  /** @type {string[]} */
  const ended = [];
  return { harness: 'codex', ended, stream: () => stream, end: async (/** @type {string} */ name) => void ended.push(name) };
}
/** A check that fails as many times as it’s told, then works. @param {number} fails @param {any} [more] */
function check(fails, more = {}) {
  let left = fails;
  return {
    id: 'one',
    says: 'One thing',
    async run() {
      if (left-- > 0) throw new Error('it didn’t');
    },
    ...more,
  };
}

test('a check that works once is done; one that fails once and then works says so', async () => {
  const room = fakeRoom();
  assert.equal((await judge(check(0), room)).tries, 1);
  const again = await judge(check(1), room);
  assert.deepEqual([again.verdict, again.tries, again.why], ['works', 2, 'once: it didn’t']);
  assert.deepEqual(room.ended, ['one-1', 'one-1', 'one-2'], 'every try is ended and kept');
});

test('a check that fails twice is broken only if the harness’s stream shows the agent went for it', async () => {
  const tried = /spawn_agent/;
  assert.equal((await judge(check(2, { tried }), fakeRoom('… spawn_agent …'))).verdict, 'broken');
  const quiet = await judge(check(2, { tried }), fakeRoom('I can’t do that here.'));
  assert.deepEqual([quiet.verdict, quiet.why], ['not tried', 'it didn’t']);
  assert.equal((await judge(check(2), fakeRoom())).verdict, 'broken', 'a check every turn takes is always tried');
});

test('a harness that can’t do a thing isn’t asked to', async () => {
  const room = fakeRoom();
  const r = await judge(check(9, { not: { codex: 'It has none.' } }), room);
  assert.deepEqual([r.verdict, r.why, room.ended], ['can’t', 'It has none.', []]);
});

test('the command fails on anything broken, and says apart a run that showed nothing', () => {
  const r = (/** @type {any} */ verdict) => ({ harness: 'codex', check: 'one', verdict });
  assert.equal(exitOf([r('works'), r('can’t')]), 0);
  assert.equal(exitOf([r('works'), r('not tried')]), 2);
  assert.equal(exitOf([r('not tried'), r('broken')]), 1);
  assert.equal(exitOf([]), 2, 'no result at all is no pass');
});

test('the table has a row for each check, a column for each harness that ran, and why each isn’t a pass', () => {
  const text = table(
    [
      { harness: 'codex', check: 'one', verdict: 'works', tries: 2, why: 'once: it didn’t' },
      { harness: 'antigravity-cli', check: 'one', verdict: 'broken', why: 'no step' },
    ],
    HARNESSES,
    [check(0)],
  );
  assert.match(
    text,
    /^\| Check \| What it shows \| Codex \| Antigravity \|\n\|---\|---\|---\|---\|\n\| `one` \| One thing \| ✔ works, second try \| ✖ broken \|$/m,
  );
  assert.match(text, /- \*\*Antigravity, `one`, broken:\*\* no step/);
});

test('the coverage map has every live check, and names no check or scenario that isn’t there', () => {
  const map = readFileSync(new URL('uat/e2e/coverage.md', import.meta.url), 'utf8');
  const rows = map.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Function') && !l.startsWith('|---'));
  const cell = (/** @type {number} */ n) => rows.flatMap((l) => [...(l.split('|')[n] ?? '').matchAll(/`([\w-]+)`/g)].map((m) => m[1]));
  assert.ok(rows.length > 20);
  assert.deepEqual(cell(2).toSorted(), CHECKS.map((c) => c.id).toSorted());
  for (const name of cell(3)) assert.ok(existsSync(new URL(`uat/e2e/scenarios/${name}.md`, import.meta.url)), name);
});

test('a check that a harness can’t do names that harness as Postbox does', () => {
  for (const c of CHECKS) for (const h of Object.keys(c.not ?? {})) assert.ok(Object.hasOwn(HARNESSES, h), `${c.id}: ${h}`);
});
