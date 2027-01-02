// What a follow holds for the agent’s next turn rather than start one (#2900): in the first live room, 10 of its 14
// turns led to no work. Checks that pass again on work already reviewed are held, whoever merged main into it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pollChecks } from '../server/checks-wake.mjs';
import { readNews } from '../server/checks-wake-gh.mjs';
import { scheduleWakeTool } from '../server/schedule-tools.mjs';
import { fireScheduledWake } from '../server/scheduled-wakes.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const pending = (f) => Object.values(f.store.state.schedules);
const turns = (f) => f.adapter.calls.filter((c) => c.handle === 'alpha').length;
const context = (f) => (f.store.state.sessions[f.alpha.id].context ?? []).join('\n');
const check = (bucket = 'pass') => [{ name: 'build', bucket, completedAt: iso(Date.now() - 30_000) }];
const WORK = { head: { oid: 'work' } };
const MERGED_MAIN = { head: { oid: 'merge', base: 'work' } };

/** One read of GitHub for the agent’s only wake, two minutes after the last, and the turn it starts, if any. */
async function read(t, f, got) {
  await pollChecks(f.rt, pending(f)[0].id, fireScheduledWake, async () => ({ checks: [], news: [], reviewed: [], state: 'OPEN', ...got }));
  await settle(f.rt);
  t.mock.timers.tick(2 * MIN);
}

/** An agent whose own wait ended as its checks did, and whose pull request Postbox follows since. */
async function followed(t, first = { checks: null }) {
  const f = setup();
  t.after(() => {
    for (const sc of pending(f)) f.rt.cancelSchedule(sc.id);
  });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T04:16:00Z') });
  assert.equal(scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12', note: 'Label it ready if green.' }, () => true).ok, true);
  t.mock.timers.tick(MIN);
  await read(t, f, { ...WORK, ...first, checks: first.checks ?? check() });
  assert.equal(turns(f), 1, 'its own wait woke it');
  return f;
}

test('checks that pass again once main is merged into reviewed work start no turn, and the next turn reads them', async (t) => {
  const f = await followed(t);
  const again = { ...MERGED_MAIN, checks: check(), reviewed: ['work'] };
  await read(t, f, again);
  assert.equal(turns(f), 1);
  assert.match(context(f), /acme\/web#12’s checks ended: all 1 passed or were skipped\./);
  await read(t, f, again);
  assert.equal(context(f).match(/checks ended/g).length, 1, 'held once, not at every read');
  await read(t, f, { ...again, checks: check('fail') });
  assert.equal(turns(f), 2, 'a failure after that starts one');
});

test('checks that pass on anything else start a turn', async (t) => {
  const cases = {
    'a new commit': { head: { oid: 'fix' }, reviewed: ['work'] },
    'main merged into work no one reviewed': { ...MERGED_MAIN, reviewed: [] },
    'main merged into a commit it never heard pass': { head: { oid: 'merge', base: 'other' }, reviewed: ['other'] },
    'a pull request whose head gh didn’t say': { head: undefined, reviewed: ['work'] },
  };
  for (const [name, got] of Object.entries(cases)) {
    t.mock.timers.reset();
    const f = await followed(t);
    await read(t, f, { ...got, checks: check() });
    assert.equal(turns(f), 2, name);
  }
});

test('a first pass after a review still starts a turn: the agent may have its ready label to set', async (t) => {
  const f = await followed(t, { checks: check('fail') });
  await read(t, f, { ...WORK, checks: check(), reviewed: ['work'] });
  assert.equal(turns(f), 2);
});

test('an agent’s own wait is never held', async (t) => {
  const f = await followed(t);
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, () => true);
  await read(t, f, { ...MERGED_MAIN, checks: check(), reviewed: ['work'] });
  assert.equal(turns(f), 2);
});

test('the read asks for the head, the commit main was merged into, and the commits the team reviewed', async () => {
  const review = (authorAssociation, oid) => ({ authorAssociation, commit: oid && { oid } });
  const answer = (parents) => ({
    state: 'OPEN',
    timelineItems: { nodes: [] },
    commits: { nodes: [{ commit: { oid: 'head', parents: { totalCount: parents.length, nodes: parents.slice(0, 1).map((oid) => ({ oid })) } } }] },
    reviews: { nodes: [review('OWNER', 'work'), review('NONE', 'stranger'), review('MEMBER', null)] },
  });
  const gh = (pullRequest) => async () => ({ err: null, stderr: '', stdout: JSON.stringify({ data: { repository: { pullRequest } } }) });
  const pr = { repo: 'acme/web', number: 12, since: Date.now() };
  const got = await readNews(pr, gh(answer(['work', 'main'])));
  assert.deepEqual([got.head, got.reviewed], [{ oid: 'head', base: 'work' }, ['work']]);
  assert.deepEqual((await readNews(pr, gh(answer(['before'])))).head, { oid: 'head' }, 'a plain commit has no base');
});
