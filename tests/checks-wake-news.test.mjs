// A checks wake also hears of a review or a label change on its pull request (#2643). The integrator reviewed two pull
// requests whose checks had passed, and swapped their labels, and neither agent heard of it for 90 minutes: the checks
// wake, the one wait on a pull request that costs nothing, read only the checks and fired as soon as they had ended.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeNews, pollChecks, whatsNew } from '../server/checks-wake.mjs';
import { ghNewsArgs, newsOf, readNews, readPr } from '../server/checks-wake-gh.mjs';
import { scheduleWakeTool } from '../server/schedule-tools.mjs';
import { setup } from './side-threads-fixture.mjs';

const clear = (f) => {
  for (const sc of Object.values(f.store.state.schedules)) f.rt.cancelSchedule(sc.id);
};
const only = (f) => Object.values(f.store.state.schedules)[0];
const HOUR = 3600_000;
const gh = () => true;
const iso = (ms) => new Date(ms).toISOString();

test('a review or a label change on the pull request wakes the agent once, saying what it was (#2643)', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const sc = only(f);
  const fired = [];
  const fire = (_rt, id) => fired.push(id);
  const green = [{ name: 'build', bucket: 'pass', completedAt: iso(Date.now() - HOUR) }];
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: green, news: [] }));
  assert.deepEqual(fired, [], 'checks that had ended before the wake aren’t news: it waits on');
  assert.equal(f.rt.timers.has(`${sc.id}:checks`), true, 'it looks again later');
  const later = iso(Date.now() + 1000);
  const news = [
    { kind: 'review', at: later, by: 'integrator', state: 'COMMENTED' },
    { kind: 'unlabeled', at: later, label: 'ready for integrator' },
    { kind: 'labeled', at: later, label: 'changes requested' },
  ];
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: green, news }));
  assert.deepEqual(fired, [sc.id]);
  const note = only(f).note;
  assert.match(
    note,
    /acme\/web#12, from GitHub, not from the room: “integrator” reviewed it \(commented\); the label “ready for integrator” was removed; the label “changes requested” was added\./,
  );
  assert.match(note, /acme\/web#12’s checks ended: all 1 passed or were skipped\./);
});

test('news from before the wake was scheduled wakes no one, and a review while checks run says they haven’t ended', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const sc = only(f);
  const fired = [];
  const fire = (_rt, id) => fired.push(id);
  const running = [{ name: 'build', bucket: 'pending', completedAt: '0001-01-01T00:00:00Z' }];
  const old = [{ kind: 'labeled', at: iso(Date.now() - HOUR), label: 'ready for integrator' }];
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: running, news: old }));
  assert.deepEqual(fired, []);
  const review = [{ kind: 'review', at: iso(Date.now() + 1000), by: 'gem', state: 'CHANGES_REQUESTED' }];
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: running, news: review }));
  assert.deepEqual(fired, [sc.id]);
  assert.match(only(f).note, /acme\/web#12, from GitHub, not from the room: “gem” reviewed it \(changes requested\)\. Its checks haven’t ended\./);
});

test('checks that end during the wait still wake it, though one of them had ended before', () => {
  const since = Date.now();
  const checks = [
    { name: 'lint', bucket: 'pass', completedAt: iso(since - HOUR) },
    { name: 'build', bucket: 'fail', completedAt: iso(since + 60_000) },
  ];
  assert.equal(
    whatsNew('acme/web#12', { since }, { checks, news: [] }),
    'acme/web#12’s checks ended: 1 of 2 failed or were canceled, named on GitHub “build”.',
  );
  assert.equal(whatsNew('acme/web#12', {}, { checks: [], news: [] }), 'acme/web#12’s checks ended: it has no checks.');
  assert.equal(
    whatsNew('acme/web#12', {}, { checks: [checks[0]], news: [] }),
    'acme/web#12’s checks ended: all 1 passed or were skipped.',
    'a wake from before #2643 fires as it did',
  );
});

test('commit-status checks, which gh gives no end time, wake the agent when they end (#2643)', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const sc = only(f);
  const fired = [];
  const fire = (_rt, id) => fired.push(id);
  // gh reports Prow’s and Jenkins’ commit statuses with completedAt at year 1, before any since.
  const prow = (bucket) => [{ name: 'pull-postbox-e2e', bucket, completedAt: '0001-01-01T00:00:00Z' }];
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: prow('pending'), news: [] }));
  assert.deepEqual(fired, []);
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: prow('pass'), news: [] }));
  assert.deepEqual(fired, [sc.id], 'it fires when they end, not at the 6-hour limit');
  assert.match(only(f).note, /acme\/web#12’s checks ended: all 1 passed or were skipped\./);
  const since = Date.now();
  const unknown = [{ name: 'jenkins', bucket: 'fail' }];
  const seen = {};
  assert.match(String(whatsNew('acme/web#12', { since, seen }, { checks: unknown, news: [] })), /1 of 1 failed/, 'nor with no end time at all');
});

test('a review between one checks wake firing and the next call still wakes the agent (#2643)', async (t) => {
  const t0 = Date.parse('2026-12-24T17:00:00.400Z');
  t.mock.timers.enable({ apis: ['Date'], now: t0 });
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const fire = (_rt, id) => f.rt.cancelSchedule(id);
  const green = [{ name: 'build', bucket: 'pass', completedAt: iso(t0) }];
  await pollChecks(f.rt, only(f).id, fire, async () => ({ checks: green, news: [] }));
  assert.equal(only(f), undefined, 'the checks ending at 17:00 fired it');
  // The review comes at 17:02, and the agent calls again at 17:04.
  t.mock.timers.tick(4 * 60_000);
  const review = [{ kind: 'review', at: '2026-12-24T17:02:00Z', by: 'integrator', state: 'APPROVED' }];
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const next = only(f);
  assert.equal(next.checks.since, Date.parse('2026-12-24T17:00:00Z'), 'its news starts from the last read, to the second');
  const fired = [];
  await pollChecks(
    f.rt,
    next.id,
    (_rt, id) => fired.push(id),
    async () => ({ checks: green, news: review }),
  );
  assert.deepEqual(fired, [next.id]);
  assert.match(only(f).note, /^acme\/web#12, from GitHub, not from the room: “integrator” reviewed it \(approved\)\. acme\/web#12’s checks ended/);
});

test('a wake on another pull request starts its news from its own call', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  await pollChecks(
    f.rt,
    only(f).id,
    (_rt, id) => f.rt.cancelSchedule(id),
    async () => ({ checks: [], news: [] }),
  );
  const before = Math.floor(Date.now() / 1000) * 1000;
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#13' }, gh);
  assert.ok(only(f).checks.since >= before);
});

test('a pull request with no checks wakes no one by that alone, though a run that starts later and ends does', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const sc = only(f);
  const fired = [];
  const fire = (_rt, id) => fired.push(id);
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: [], news: [] }));
  assert.deepEqual(fired, [], 'a wait for a review on a repository with no CI waits');
  assert.equal(f.rt.timers.has(`${sc.id}:checks`), true, 'it looks again later');
  const run = [{ name: 'build', bucket: 'pass', completedAt: iso(Date.now() + 1000) }];
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: run, news: [] }));
  assert.deepEqual(fired, [sc.id]);
  assert.match(only(f).note, /acme\/web#12’s checks ended: all 1 passed or were skipped\./);
});

test('gh is asked for the news with the pull request and the time as GraphQL variables, from the second before since', () => {
  const since = Date.parse('2026-12-24T17:00:00Z');
  const args = ghNewsArgs({ repo: 'acme/web.js', number: 12, since });
  assert.deepEqual(args.slice(0, 3), ['api', 'graphql', '-f']);
  assert.match(args[3], /^query=query\(\$owner: String!, \$name: String!, \$number: Int!, \$since: DateTime!\)/);
  assert.match(args[3], /itemTypes: \[PULL_REQUEST_REVIEW, LABELED_EVENT, UNLABELED_EVENT\]/);
  assert.deepEqual(args.slice(4), ['-f', 'owner=acme', '-f', 'name=web.js', '-f', 'since=2026-12-24T16:59:59.000Z', '-F', 'number=12']);
});

test('GitHub’s answer becomes the news, oldest first, without a review not yet submitted', () => {
  const answer = {
    data: {
      repository: {
        pullRequest: {
          timelineItems: {
            nodes: [
              {
                __typename: 'PullRequestReview',
                state: 'COMMENTED',
                submittedAt: '2026-12-24T17:15:13Z',
                authorAssociation: 'OWNER',
                author: { login: 'HJeon139' },
              },
              { __typename: 'UnlabeledEvent', createdAt: '2026-12-24T17:15:14Z', label: { name: 'ready for integrator' } },
              { __typename: 'LabeledEvent', createdAt: '2026-12-24T17:15:14Z', label: { name: 'changes requested' } },
              { __typename: 'PullRequestReview', state: 'PENDING', submittedAt: null, authorAssociation: 'OWNER', author: { login: 'gem' } },
            ],
          },
        },
      },
    },
  };
  const news = newsOf(answer);
  assert.deepEqual(news, [
    { kind: 'review', at: '2026-12-24T17:15:13Z', by: 'HJeon139', state: 'COMMENTED' },
    { kind: 'unlabeled', at: '2026-12-24T17:15:14Z', label: 'ready for integrator' },
    { kind: 'labeled', at: '2026-12-24T17:15:14Z', label: 'changes requested' },
  ]);
  assert.equal(describeNews(news), '“HJeon139” reviewed it (commented); the label “ready for integrator” was removed; the label “changes requested” was added');
  assert.deepEqual(newsOf({ data: { repository: { pullRequest: null } } }), []);
});

/** A stand-in for gh: the checks answer with checks, and GitHub’s GraphQL with graphql, each a gh result. */
const fakeGh = (checks, graphql) => async (args) => (args[0] === 'pr' ? checks : graphql);
const answered = (value) => ({ err: null, stdout: JSON.stringify(value), stderr: '' });
const down = { err: new Error('exit 1'), stdout: '', stderr: 'HTTP 502: Bad Gateway' };

test('a review read that fails keeps the checks read, and says it was the reviews it couldn’t read', async () => {
  const pending = [{ name: 'build', bucket: 'pending', completedAt: '0001-01-01T00:00:00Z' }];
  const got = await readPr({ repo: 'acme/web', number: 12, since: Date.now() }, fakeGh(answered(pending), down));
  assert.deepEqual(got, { checks: pending, news: null, unread: [{ what: 'reviews and labels', why: 'HTTP 502: Bad Gateway' }] });
});

test('checks read while the reviews can’t be: three such reads wake the agent naming the reviews, with the checks', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const sc = only(f);
  const fired = [];
  const fire = (_rt, id) => fired.push(id);
  const unread = [{ what: 'reviews and labels', why: 'HTTP 502: Bad Gateway' }];
  const half = async () => ({ checks: [{ name: 'build', bucket: 'pending' }], news: null, unread });
  for (let i = 0; i < 3; i++) await pollChecks(f.rt, sc.id, fire, half);
  assert.deepEqual(fired, [sc.id]);
  assert.equal(only(f).note, 'acme/web#12’s checks haven’t ended. Postbox couldn’t read acme/web#12’s reviews and labels: HTTP 502: Bad Gateway');
});

test('checks that end wake the agent at once, though the reviews couldn’t be read, saying so', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const sc = only(f);
  const fired = [];
  const unread = [{ what: 'reviews and labels', why: 'HTTP 502: Bad Gateway' }];
  await pollChecks(
    f.rt,
    sc.id,
    (_rt, id) => fired.push(id),
    async () => ({ checks: [{ name: 'build', bucket: 'fail' }], news: null, unread }),
  );
  assert.deepEqual(fired, [sc.id]);
  assert.match(
    only(f).note,
    /^acme\/web#12’s checks ended: 1 of 1 failed or were canceled, named on GitHub “build”\. Postbox couldn’t read acme\/web#12’s reviews and labels: HTTP 502/,
  );
});

test('GitHub’s GraphQL errors fail the news read with GitHub’s message, as the reviews the wake couldn’t read', async () => {
  const missing = answered({ data: { repository: { pullRequest: null } }, errors: [{ message: 'Could not resolve to a PullRequest with the number of 99.' }] });
  const pr = { repo: 'acme/web', number: 99, since: Date.now() };
  await assert.rejects(readNews(pr, fakeGh(answered([]), missing)), /^Error: Could not resolve to a PullRequest with the number of 99\.$/);
  const got = await readPr(pr, fakeGh(answered([]), missing));
  assert.deepEqual(got.unread, [{ what: 'reviews and labels', why: 'Could not resolve to a PullRequest with the number of 99.' }]);
  assert.deepEqual(got.checks, [], 'the checks read still counts');
});

test('a wake from before #2643, with no since, asks gh for its checks and not its news', async () => {
  const asked = [];
  const run = async (args) => {
    asked.push(args[0]);
    return answered([{ name: 'build', bucket: 'pass' }]);
  };
  const got = await readPr({ repo: 'acme/web', number: 12 }, run);
  assert.deepEqual(asked, ['pr']);
  assert.deepEqual(got, { checks: [{ name: 'build', bucket: 'pass' }], news: [], unread: [] });
});

test('a wake’s news starts at the start of the second it was called in, and whatsNew counts news in that second', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T17:00:00.999Z') });
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const since = only(f).checks.since;
  assert.equal(since, Date.parse('2026-12-24T17:00:00Z'), 'rounded down, not up, since GitHub’s times are whole seconds');
  const running = [{ name: 'build', bucket: 'pending' }];
  const sameSecond = [{ kind: 'labeled', at: '2026-12-24T17:00:00Z', label: 'ready for integrator' }];
  assert.equal(
    whatsNew('acme/web#12', { since }, { checks: running, news: sameSecond }),
    'acme/web#12, from GitHub, not from the room: the label “ready for integrator” was added. Its checks haven’t ended.',
    'a label added in the same second as the call is news',
  );
  const secondBefore = [{ kind: 'labeled', at: '2026-12-24T16:59:59Z', label: 'ready for integrator' }];
  assert.equal(whatsNew('acme/web#12', { since }, { checks: running, news: secondBefore }), null, 'the second before isn’t news');
});

test('news in the second of the last wait’s firing read reaches the next wait once: what came after it, not what it told', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T17:00:00.100Z') });
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const running = [{ name: 'build', bucket: 'pending' }];
  // A review at 17:01:00.2; the read at 17:01:00.4 fires the wake with it.
  const review = { kind: 'review', at: '2026-12-24T17:01:00Z', by: 'integrator', state: 'COMMENTED' };
  t.mock.timers.setTime(Date.parse('2026-12-24T17:01:00.400Z'));
  await pollChecks(
    f.rt,
    only(f).id,
    (_rt, id) => f.rt.cancelSchedule(id),
    async () => ({ checks: running, news: [review] }),
  );
  assert.equal(only(f), undefined, 'the review fired it');
  // A label at 17:01:00.7, in the same second, after that read; the agent calls again at 17:03.
  const label = { kind: 'labeled', at: '2026-12-24T17:01:00Z', label: 'ready for integrator' };
  t.mock.timers.setTime(Date.parse('2026-12-24T17:03:00Z'));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const next = only(f);
  assert.equal(next.checks.since, Date.parse('2026-12-24T17:01:00Z'));
  const fired = [];
  await pollChecks(
    f.rt,
    next.id,
    (_rt, id) => fired.push(id),
    async () => ({ checks: running, news: [review, label] }),
  );
  assert.deepEqual(fired, [next.id], 'the label is news');
  assert.equal(
    only(f).note,
    'acme/web#12, from GitHub, not from the room: the label “ready for integrator” was added. Its checks haven’t ended.',
    'the review isn’t told twice',
  );
});
