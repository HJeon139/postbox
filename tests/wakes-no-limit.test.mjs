// Nothing limits agents that wake each other (the owner, 31 December 2026: “Remove all limits and controls concerned on
// infinite patterns”; designs/intent.md, principle 6). Until then a chain stopped at 1,000 wakes, and a room may still
// hold what that left: its count, its one line, and, from before #1623, a wake-limit card, which closes at startup.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guideText, roomText } from '../server/adapters/guide.mjs';
import { Runtime } from '../server/runtime.mjs';
import * as arrange from './arrange.mjs';
import { settle, setup, sleep } from './side-threads-fixture.mjs';

test('two agents that keep waking each other go on past 1,000 wakes, with no card, line or need for the person', async () => {
  const f = setup();
  const WAKES = 1100;
  let turns = 0;
  f.adapter.unscripted = (/** @type {any} */ se) => async (/** @type {any} */ c) => {
    turns++;
    if (turns <= WAKES) c.text(`@${se.handle === 'alpha' ? 'beta' : 'alpha'} check it once more`);
    else c.tools.react({ id: f.store.items(f.t.id).at(-1).id, emoji: '👍' }); // the agent’s own choice ends it
  };
  f.rt.sendMessage(f.t.id, { text: '@alpha check it with beta' });
  while (f.rt.turns.size || f.rt.exiting.size) await settle(f.rt);
  assert.equal(turns, WAKES + 1, 'every wake started a turn');
  const items = f.store.items(f.t.id);
  assert.deepEqual([...new Set(items.map((/** @type {any} */ x) => x.kind))].sort(), ['agent', 'user']);
  for (const se of [f.alpha, f.beta]) assert.equal(f.store.state.sessions[se.id].needs ?? null, null);
});

test('the person’s Stop on the agent at work ends an exchange that never would, past 1,000 wakes', async () => {
  const f = setup();
  let turns = 0;
  f.adapter.unscripted = () => async (/** @type {any} */ c) => {
    turns++;
    if (turns > 1000) await sleep(20);
    if (!c.signal.aborted) c.text(turns === 1 ? '@beta and again' : 'And again.');
  };
  f.rt.sendMessage(f.t.id, { text: '@alpha check it with beta' });
  while (turns < 1010) await sleep(2);
  const atWork = [f.alpha, f.beta].find((se) => f.rt.turns.has(se.id));
  const at = turns;
  arrange.stopTurn(f.rt, atWork.id);
  await sleep(150);
  assert.equal(turns, at, 'no turn starts after the Stop');
  assert.equal(f.rt.turns.size, 0);
});

test('a room that reached the old cap goes on with no message from the person: its stored count stops nothing', async () => {
  const f = setup();
  arrange.setThread(f.rt, f.t.id, { hops: 1000 });
  arrange.post(f.rt, f.t.id, { kind: 'system', variant: 'chain-stopped', wakes: 1000 });
  assert.equal(f.rt.agentWake(f.alpha.id, 'beta', 'One more look.').ok, true);
  await settle(f.rt);
  assert.ok(f.adapter.calls.some((/** @type {any} */ c) => c.handle === 'beta'));
});

test('#1623 a wake-limit card from before, still open at startup, closes: its need goes and its agents are told, and an add card stays', () => {
  const f = setup();
  const old = arrange.post(f.rt, f.t.id, {
    kind: 'hop',
    fromSessionId: f.alpha.id,
    from: 'alpha',
    to: 'beta',
    text: 'Check it.',
    status: 'open',
    n: 1001,
    limit: 1000,
    held: [{ fromSessionId: f.beta.id, from: 'beta', to: 'alpha', text: 'And this.', at: Date.now() }],
  });
  arrange.setSession(f.rt, f.alpha.id, { needs: { kind: 'hop', itemId: old.id, text: 'hop' }, state: 'needs' });
  new Runtime({ store: f.store, adapters: f.rt.adapters, config: f.rt.config });
  assert.equal(f.store.item(f.t.id, old.id).status, 'closed');
  assert.equal(f.store.state.sessions[f.alpha.id].needs, null);
  const told = (se) => (f.store.state.sessions[se.id]?.context ?? []).join(' | ');
  assert.match(
    told(f.alpha),
    /Your request to wake @beta .*was closed: Postbox no longer asks the person to continue a chain of wakes\. Send your message again if you still need it\./,
  );
  assert.match(told(f.beta), /“And this\.”.*didn’t go: Postbox no longer asks/);
  const g = setup();
  g.rt.agentWake(g.alpha.id, 'gamma', 'Check the numbers.');
  new Runtime({ store: g.store, adapters: g.rt.adapters, config: g.rt.config });
  assert.equal(g.store.items(g.t.id).find((x) => x.kind === 'hop').status, 'open', 'an add card is still the person’s');
});

test('#1623 a wake-limit card from before can’t be answered: Allow on one still open is refused, and adds no one', () => {
  const f = setup();
  const old = arrange.post(f.rt, f.t.id, {
    kind: 'hop',
    fromSessionId: f.alpha.id,
    from: 'alpha',
    to: 'gamma',
    text: 'Check it.',
    status: 'open',
    n: 1001,
    limit: 1000,
  });
  assert.throws(() => f.rt.resolveHop(f.t.id, old.id, true), { status: 409 });
  assert.equal(f.store.item(f.t.id, old.id).status, 'open');
  assert.equal(arrange.agentIn(f.rt, f.t.id, 'gamma'), undefined, 'gamma wasn’t added');
});

test('#492, #1623 the guide names no limit on wakes', () => {
  for (const text of [guideText(), roomText([{ handle: 'beta', role: 'Reviews' }])])
    assert.doesNotMatch(text, /between the same two agents|chain limit|must allow|1,000|second in a row/);
});
