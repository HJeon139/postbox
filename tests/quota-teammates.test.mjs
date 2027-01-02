// An agent out of quota with work under way (#2653): its teammates in the room hear who is out, until when, and what it
// had under way, once when it runs out and once when it’s back, so one of them takes the work over or says why not.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scheduleWakeTool } from '../server/schedule-tools.mjs';
import { fireScheduledWake } from '../server/scheduled-wakes.mjs';
import * as arrange from './arrange.mjs';
import { HOUR, linesOf, outWithPart, reached, refused, room } from './quota-teammates-fixture.mjs';
import { settle } from './side-threads-fixture.mjs';

test('#2653 an agent runs out of quota: the teammate that handed it work hears who, until when, and what it had under way', async () => {
  const until = Date.UTC(2030, 0, 2, 19, 25);
  const f = await outWithPart(until);
  assert.ok(f.store.state.sessions[f.beta.id].quota, '@beta is out of quota');
  const [line] = linesOf(f, 'quota-out');
  assert.ok(line, 'one line in the room says so');
  assert.match(line.text, /@beta is out of quota until 2030-01-02 19:25 UTC/);
  assert.match(line.text, /from @alpha: .*take part 3: move the parser’s comments into designs\//, 'what it had under way, in its sender’s words');
  assert.match(line.text, /take it over/, 'asks for someone to take it over');
  assert.match(line.text, /or say why it waits/, 'or say why not');
  assert.ok(
    f.store.state.inbox[f.alpha.id].some((e) => e.itemId === line.id),
    '@alpha, whose message the turn took, is sent it',
  );
  assert.equal(f.other.calls.at(-1)?.handle, 'alpha', 'and woken by it, on its own harness');
  assert.match(JSON.stringify(f.other.calls.at(-1).message), /beta is out of quota until 2030-01-02 19:25 UTC/, 'its turn reads the line');
  assert.equal(
    f.store.state.inbox[f.beta.id].some((e) => e.itemId === line.id),
    false,
    'not the agent that is out',
  );
  assert.equal(
    (f.store.state.inbox[f.gamma.id] ?? []).some((e) => e.itemId === line.id),
    false,
    'nor gamma, who sent it nothing',
  );
});

test('#2653 a refused turn that took only the person’s message still wakes the agent that asked it for work', async () => {
  const f = room();
  // alpha’s hand-off from earlier, which beta hasn’t finished: no reply of beta’s has finished since.
  f.rt.threads.addItem(f.t.id, {
    kind: 'agent',
    sessionId: f.alpha.id,
    personaId: f.alpha.personaId,
    handle: 'alpha',
    text: '@beta take part 5: the review copies',
    status: 'done',
  });
  f.mine.next.push(refused(Date.now() + HOUR));
  f.rt.sendMessage(f.t.id, { text: '@beta how is it going?' });
  await settle(f.rt);
  const [line] = linesOf(f, 'quota-out');
  assert.ok(line, 'the room is told');
  assert.match(line.text, /from the person: "@beta how is it going\?"/);
  assert.match(line.text, /from @alpha: "@beta take part 5: the review copies"/, 'the hand-off it had, from the conversation');
  assert.deepEqual(reached(f, line), ['alpha'], 'alpha, who asked it for work, and not gamma');
});

test('#2653 a refused turn no agent asked for, as a check’s, wakes one teammate: the one that spoke here last', async () => {
  const f = room();
  f.rt.threads.addItem(f.t.id, {
    kind: 'agent',
    sessionId: f.gamma.id,
    personaId: f.gamma.personaId,
    handle: 'gamma',
    text: 'Tests pass on my side.',
    status: 'done',
  });
  f.mine.next.push(refused(Date.now() + HOUR));
  f.rt.delivery.send({ sessionId: f.beta.id, threadId: f.t.id, source: 'check', text: 'CI finished: 1 failing.' });
  await settle(f.rt);
  const [line] = linesOf(f, 'quota-out');
  assert.ok(line, 'the room is told');
  assert.deepEqual(reached(f, line), ['gamma'], 'one turn, whatever the room’s size, so no two take the same part');
  assert.equal(linesOf(f, 'quota-out').length, 1);
});

test('#2653 a helper’s refused task marks its parent out: the parent’s room hears it, with its hand-off and its helper', async () => {
  const f = room();
  f.rt.threads.addItem(f.t.id, {
    kind: 'agent',
    sessionId: f.alpha.id,
    personaId: f.alpha.personaId,
    handle: 'alpha',
    text: '@beta take parts 3, 5 and 7',
    status: 'done',
  });
  // beta’s helper on beta’s harness, as early-lotus was gpt’s in #2630’s room.
  const helper = f.rt.createPersona({ handle: 'early-lotus' });
  f.store.emit('persona', { ...f.store.state.personas[helper.id], child: { by: f.beta.id, parent: f.beta.personaId } });
  const own = f.rt.createThread({ projectId: 'p1', title: 'early-lotus', personaIds: [helper.id] });
  const [lotus] = arrange.sessionsIn(f.rt, own.id);
  f.mine.next.push(refused(Date.now() + HOUR));
  f.rt.delivery.send({ sessionId: lotus.id, threadId: own.id, source: 'task', text: 'Move the comments of part 3.', from: 'beta' });
  await settle(f.rt);
  assert.ok(f.store.state.sessions[f.beta.id].quota, 'beta is marked out with its helper');
  const [line] = linesOf(f, 'quota-out');
  assert.ok(line, 'beta’s room is told, though beta’s own turn was never refused');
  assert.match(line.text, /^@beta is out of quota until /);
  assert.match(line.text, /from @alpha: "@beta take parts 3, 5 and 7"/);
  assert.match(line.text, /its helpers: @early-lotus \(out too\)/);
  assert.deepEqual(reached(f, line), ['alpha'], 'alpha, who handed beta the parts');
  assert.equal(
    f.store.items(own.id).some((i) => i.variant === 'quota-out'),
    false,
    'the helper’s own thread gets no line: its parent hears of it',
  );
});

test('#2653 an agent the refusal marks out with nothing under way gets no line', async () => {
  const f = room();
  const lone = f.rt.createThread({
    projectId: 'p1',
    title: 'U',
    personaIds: [f.store.state.sessions[f.beta.id].personaId, f.store.state.sessions[f.gamma.id].personaId],
  });
  arrange.sessionsIn(f.rt, lone.id); // beta’s and gamma’s sessions there
  f.mine.next.push(refused(Date.now() + HOUR));
  f.rt.delivery.send({ sessionId: f.beta.id, threadId: f.t.id, source: 'check', text: 'CI finished.' });
  await settle(f.rt);
  assert.equal(linesOf(f, 'quota-out').length, 1, 'the refused agent’s room is told');
  assert.equal(
    f.store.items(lone.id).some((i) => i.variant === 'quota-out'),
    false,
    'its other conversation, where nothing was asked of it, isn’t',
  );
});

/** beta waits on a pull request’s checks with schedule_wake. @param {ReturnType<typeof room>} f @param {string} pr */
function waitsOn(t, f, pr) {
  t.after(() => {
    for (const sc of Object.values(f.store.state.schedules)) f.rt.cancelSchedule(sc.id);
  });
  assert.equal(scheduleWakeTool(f.rt, f.beta.id, { checks: pr }, () => true).ok, true);
  return Object.values(f.store.state.schedules).at(-1);
}

test('#2937 the line names the pull requests the agent was watching: a wait, a watch after one, and one whose wake was refused', async (t) => {
  const f = room();
  const watched = waitsOn(t, f, 'acme/web#7');
  f.store.emit('schedule', { ...watched, checks: { ...watched.checks, follow: Date.now() } });
  waitsOn(t, f, 'acme/web#8');
  const fired = waitsOn(t, f, 'acme/web#9');
  f.rt.schedule(f.beta.id, { inMs: HOUR, note: 'Look again.' });
  f.rt.schedule(f.gamma.id, { inMs: HOUR, checks: { repo: 'acme/web', number: 10 } });
  f.mine.next.push(refused(Date.now() + HOUR));
  fireScheduledWake(f.rt, fired.id);
  await settle(f.rt);
  const [line] = linesOf(f, 'quota-out');
  const named = line.text.split('\n').find((l) => l.startsWith('- pull requests it was watching: '));
  assert.deepEqual(named?.split(': ')[1].split(', ').sort(), ['acme/web#7', 'acme/web#8', 'acme/web#9'], 'each once, and not gamma’s');
});

test('#2937 a watched pull request alone gets an agent the refusal marks out no line, so it starts no turn', async (t) => {
  const f = room();
  waitsOn(t, f, 'acme/web#7');
  const own = f.rt.createThread({ projectId: 'p1', title: 'U', personaIds: [f.beta.personaId, f.gamma.personaId] });
  const other = arrange.sessionsIn(f.rt, own.id).find((se) => se.handle === 'beta');
  f.mine.next.push(refused(Date.now() + HOUR));
  f.rt.delivery.send({ sessionId: other.id, threadId: own.id, source: 'check', text: 'CI finished.' });
  await settle(f.rt);
  assert.ok(f.store.state.sessions[f.beta.id].quota, 'beta is marked out in the first room too');
  assert.deepEqual(linesOf(f, 'quota-out'), []);
});

test('#2653 a reset nobody dated says so, and names no time', async () => {
  const f = await outWithPart(null);
  const [line] = linesOf(f, 'quota-out');
  assert.match(line.text, /@beta is out of quota, and its harness didn’t say until when/);
});

test('#2653 said once: another refusal before it’s back adds no second line', async () => {
  const f = await outWithPart(Date.now() + HOUR);
  f.mine.next.push(refused(Date.now() + HOUR));
  f.rt.sendMessage(f.t.id, { text: '@beta are you there?' });
  await settle(f.rt);
  assert.equal(f.mine.calls.filter((c) => c.handle === 'beta').length, 2, 'the person’s message tried it again');
  assert.equal(linesOf(f, 'quota-out').length, 1);
});

test('#2653 once it’s back: one line says so, and it is told to leave what a teammate took over', async () => {
  const f = await outWithPart(Date.now() + HOUR);
  // The person’s own message tries before the reset (#442), and its turn ends well: the quota is back.
  f.rt.sendMessage(f.t.id, { text: '@beta try now' });
  await settle(f.rt);
  const back = linesOf(f, 'quota-back');
  assert.equal(back.length, 1, 'one line says it’s back');
  assert.match(back[0].text, /@beta can work again/);
  assert.equal(f.store.state.sessions[f.beta.id].quotaTold ?? null, null, 'its next run-out is said again');
  const told = JSON.stringify(
    f.mine.calls
      .filter((c) => c.handle === 'beta')
      .slice(1)
      .map((c) => c.message),
  );
  assert.match(told, /Postbox told your teammates/, 'what it had goes again with word that others may have taken it');
  await settle(f.rt);
  assert.equal(linesOf(f, 'quota-back').length, 1, 'said once');
});
