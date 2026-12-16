// What a temporary agent says to the others, as a run with real agents on three harnesses showed it on 15 December 2026
// (#1614, server/child-waits.mjs): thanks don’t keep it, and its parent hears from it once.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionOf, setup, sleep, start, turnsOf, until, waits } from './child-room.mjs';

test('its thanks to a teammate is no question: it leaves, and its result keeps what it found', async () => {
  const r = setup();
  const names = () => r.turns.map((x) => x.who);
  r.play.child.push(
    async (c) => c.text('Alpha is written. @critic what is beta?'),
    async (c) => c.text('Beta is a release a few people try first. Thanks @critic, nothing more from me.'),
    async (c) => c.text('I reacted to @critic’s ✅ and am not replying.'),
  );
  for (let i = 0; i < 4; i++)
    r.play.critic.push(async (c) => c.text(i ? `You’re welcome, @${r.child()?.handle ?? 'you'}.` : 'A release that a few people try first.'));
  start(r);
  await r.gone();
  assert.equal(names().filter((w) => w === 'child').length, 2, 'no turn for thanks');
  await until(() => r.results().length === 1, 'the result');
  assert.match(r.results()[0], /Alpha is written/);
  assert.match(r.results()[0], /Beta is a release/);
  await sleep(80);
  assert.ok(names().filter((w) => w === 'critic').length <= 3, `${names().join(' ')}: the two don’t go on thanking each other`);
});

test('a first question to another teammate still holds it open, though that turn only wrote', async () => {
  const r = setup();
  r.rt.createPersona({ handle: 'scribe' });
  const scribe = Object.values(r.store.state.personas).find((/** @type {any} */ p) => p.handle === 'scribe');
  r.rt.sessions.ensure(r.t.id, /** @type {any} */ (scribe).id);
  Object.assign(r.play, { scribe: [async (/** @type {any} */ c) => c.text('In terms.md.')] });
  r.play.critic.push(async (c) => c.text('Tabs.'));
  r.play.child.push(
    async (c) => c.text('@critic tabs or spaces?'),
    async (c) => c.text('@scribe which file?'),
    async (c) => c.text('Tabs, in terms.md.'),
  );
  start(r);
  await r.gone();
  await until(() => r.results().length === 1, 'the result');
  assert.match(r.results()[0], /Tabs, in terms\.md/);
});

test('what it says to its parent wakes it once, with the result, unless its parent asked', async () => {
  const r = setup();
  let go = () => {};
  r.play.critic.push(async (c) => {
    await new Promise((done) => {
      go = () => done(undefined);
    });
    c.text('Tabs.');
  });
  r.play.child.push(
    async (c) => c.text('@planner: alpha is written. @critic tabs or spaces?'),
    async (c) => c.text('@planner: beta is still open.'),
    async (c) => c.text('@planner: all done.'),
  );
  start(r);
  await waits(r);
  assert.equal(turnsOf(r, 'planner').length, 1, 'its progress wakes no one');
  // Its parent asks, and is answered.
  const name = r.child().handle;
  r.play.planner.push(async (c) => c.text(`@${name} how far are you?`));
  r.rt.sendMessage(r.t.id, { text: '@planner ask it' });
  await until(() => turnsOf(r, 'planner').some((/** @type {any} */ x) => /beta is still open/.test(JSON.stringify(x.m))), 'the answer');
  const before = turnsOf(r, 'planner').length;
  go();
  await r.gone();
  await until(() => r.results().length === 1, 'the result');
  await sleep(60);
  assert.equal(turnsOf(r, 'planner').length, before + 1, 'one turn for its end');
});

test('stopped with its parent, its parent’s next turn says so, and nothing wakes it before', async () => {
  const r = setup();
  r.play.child.push((c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason))));
  start(r);
  await until(() => turnsOf(r, 'child').length && !r.rt.turns.has(sessionOf(r, 'planner').id), 'the child at work');
  const name = r.child().handle;
  r.rt.requestStop(sessionOf(r, 'planner').id);
  await r.gone();
  await sleep(40);
  assert.equal(turnsOf(r, 'planner').length, 1);
  r.rt.sendMessage(r.t.id, { text: '@planner what’s pending?' });
  const next = await until(() => turnsOf(r, 'planner')[1], 'its next turn');
  assert.match(JSON.stringify([next.m, next.c.session?.context ?? next.m.context]), new RegExp(`stopped you, and ${name} with you`));
});

test('naming its parent doesn’t keep its reply from the teammate that asked it, and a tool that posts doesn’t wake its parent', async () => {
  const r = setup();
  let go = () => {};
  r.play.critic.push(
    async (c) => c.text(`@${r.child().handle} which lines are yours?`),
    async (c) => {
      await new Promise((done) => {
        go = () => done(undefined);
      });
      c.text('Fine.');
    },
  );
  r.play.child.push(
    async (c) => {
      c.tools.bring_to_conversation({ text: 'For @planner: alpha is written.' });
      c.text('@critic is alpha right?');
    },
    async (c) => c.text('Alpha is mine. For @planner: the rest is open.'),
  );
  start(r);
  const heard = await until(() => turnsOf(r, 'critic')[1], 'the teammate’s answer');
  assert.match(JSON.stringify(heard.m), /Alpha is mine/);
  assert.equal(turnsOf(r, 'planner').length, 1);
  go();
  await r.gone();
});

/** Turns that only say these words, one each. */
const says = (/** @type {string[]} */ ...words) => words.map((text) => async (/** @type {any} */ c) => c.text(text));
const beta = 'A “beta” is a release that a few people try first.';

test('the room of that run from 22:33:03: the child’s report is its end, and @gem and @gpt go on without it', async () => {
  const r = setup();
  // @critic is @gpt, whose answer the child waits out, and @scribe is @gem, which asks the child meanwhile.
  r.rt.createPersona({ handle: 'scribe' });
  const scribe = /** @type {any} */ (Object.values(r.store.state.personas).find((/** @type {any} */ p) => p.handle === 'scribe'));
  r.rt.sessions.ensure(r.t.id, scribe.id);
  let reported = false;
  let answer = () => {};
  Object.assign(r.play, { scribe: says('All set on my side.', 'Thanks, noted.', 'Done.', '✅', 'All done.', '✅', '✅') });
  r.play.critic.push(
    async (c) => {
      await new Promise((done) => {
        answer = () => done(undefined);
      });
      c.text(beta);
    },
    // It was still on what the child had said meanwhile as the child reported.
    async (c) => {
      await until(() => reported, 'the report');
      await sleep(20);
      c.text(beta);
    },
    ...says('✅', '✅', '✅'),
  );
  // What it wrote, by what it had been told: where it is, its report once @gpt has answered, and then only that it’s done,
  // naming whom it won’t answer.
  let told = 0;
  const done = [
    'I’m not sending anything more to @scribe.',
    'I reacted to @scribe’s "Done." and am not replying.',
    'I reacted to @critic’s ✅ and am not replying.',
  ];
  const speak = async (/** @type {any} */ c, /** @type {any} */ m) => {
    if (reported) return c.text(`My part is finished. ${done.shift() ?? 'I reacted to @scribe’s ✅ and am not replying.'}`);
    if (m.kind === 'agent') return c.text('@planner: alpha is written in my worktree. Beta is still waiting on @critic, which is busy.');
    if (!JSON.stringify(m).includes(beta)) return c.text(told++ ? 'Still waiting.' : '@scribe: nothing new from me. Beta is still waiting on @critic.');
    reported = true;
    c.activity({ id: 'step-1', label: 'Ran git diff', state: 'done' });
    c.text('@planner: both lines are done in my worktree. gpt answered my beta question, so I used it in my own wording.');
  };
  r.play.child.push(...Array.from({ length: 20 }, () => speak));
  start(r);
  await waits(r);
  r.rt.agentWake(sessionOf(r, 'scribe').id, r.child().handle, 'What are you defining?');
  await until(() => turnsOf(r, 'scribe').length >= 2, '@scribe to be answered');
  await waits(r);
  const before = turnsOf(r, 'child').length;
  answer();
  await r.gone();
  await until(() => r.results().length === 1, 'its result');
  await sleep(150);
  const after = turnsOf(r, 'child').length - before;
  assert.ok(after <= 2, `${after} turns after the answer: its report, and one more at most`);
  assert.match(r.results()[0], /both lines are done in my worktree/);
  assert.equal(turnsOf(r, 'planner').length, 2, 'the turn that started it, and one for its result');
});
