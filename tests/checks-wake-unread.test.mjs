// A checks wake reads a pull request’s checks and its news each on its own (#2643): what gh can’t answer, or answers
// with an error, is named in the wake’s note as what Postbox couldn’t read, and the other read still counts.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pollChecks } from '../server/checks-wake.mjs';
import { readNews, readPr } from '../server/checks-wake-gh.mjs';
import { scheduleWakeTool } from '../server/schedule-tools.mjs';
import { setup } from './side-threads-fixture.mjs';

const clear = (f) => {
  for (const sc of Object.values(f.store.state.schedules)) f.rt.cancelSchedule(sc.id);
};
const only = (f) => Object.values(f.store.state.schedules)[0];
const gh = () => true;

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
  assert.equal(only(f).note, 'acme/web#12’s checks haven’t ended. Postbox couldn’t read acme/web#12’s reviews and labels: gh said “HTTP 502: Bad Gateway”');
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
    /^acme\/web#12’s checks ended: 1 of 1 failed or were canceled, named on GitHub “build”\. Postbox couldn’t read acme\/web#12’s reviews and labels: gh said “HTTP 502/,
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

test('gh exiting with an error and a JSON body, such as a rate limit, fails the news read rather than reading no news', async () => {
  const limited = { err: new Error('exit 1'), stdout: '{"message":"API rate limit exceeded"}', stderr: 'gh: API rate limit exceeded (HTTP 403)' };
  const pr = { repo: 'acme/web', number: 12, since: Date.now() };
  await assert.rejects(readNews(pr, fakeGh(answered([]), limited)), /^Error: gh: API rate limit exceeded \(HTTP 403\)$/);
  const got = await readPr(pr, fakeGh(answered([]), limited));
  assert.deepEqual(got, { checks: [], news: null, unread: [{ what: 'reviews and labels', why: 'gh: API rate limit exceeded (HTTP 403)' }] });
});

test('why a read failed reaches the note on one line, without characters that hide or reorder text', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const sc = only(f);
  const unread = [{ what: 'reviews and labels', why: 'HTTP 502:\nBad‮ Gateway' }];
  await pollChecks(
    f.rt,
    sc.id,
    () => {},
    async () => ({ checks: [{ name: 'build', bucket: 'fail' }], news: null, unread }),
  );
  assert.doesNotMatch(only(f).note, /[\n‮]/);
  assert.match(only(f).note, /reviews and labels: gh said “HTTP 502: Bad ?Gateway”$/);
});

test('why a read failed reaches the note quoted after “gh said”, like other GitHub text', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const sc = only(f);
  const unread = [{ what: 'reviews and labels', why: 'gh: "Bad credentials" (HTTP 401)' }];
  await pollChecks(
    f.rt,
    sc.id,
    () => {},
    async () => ({ checks: [{ name: 'build', bucket: 'fail' }], news: null, unread }),
  );
  assert.match(only(f).note, /Postbox couldn’t read acme\/web#12’s reviews and labels: gh said “gh: Bad credentials \(HTTP 401\)”$/);
});
