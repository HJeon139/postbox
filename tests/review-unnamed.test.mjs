// A new review that names no one, by who asked for its turn (#1613; server/review-required.mjs, newReviewers).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { personAsked } from '../server/turn-marks.mjs';
import { room } from './review-required-fixture.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

const DRAFT = { id: 'plan', type: 'review', version: 1, title: '#2096 progress', fallback: 'In progress', format: 'markdown', content: 'Still in progress.' };

/** A room where @beta shows `block` on its first turn. @param {any} block */
function showing(block) {
  const f = setup();
  /** @type {any[]} */
  const said = [];
  const show = async (/** @type {any} */ c) => {
    said.push(await c.tools.show_block({ block }));
    await c.text('Done.');
  };
  const review = () => f.store.items(f.t.id).find((/** @type {any} */ i) => i.kind === 'block');
  return { ...f, said, show, review };
}
const wake = (/** @type {any} */ f) =>
  f.rt.delivery.send({ sessionId: f.beta.id, threadId: f.t.id, source: 'scheduled', text: 'Go on.', message: { kind: 'wake', note: 'Go on.' } });

test('#1613 in a turn its own wake started, a review that names no one isn’t shown, and its agent is told whom it can name', async () => {
  const f = showing(DRAFT);
  f.adapter.next.push(f.show);
  wake(f);
  await settle(f.rt);
  assert.equal(f.said[0].ok, false);
  assert.match(
    f.said[0].message,
    /doesn’t say who must approve it[\s\S]*It can name alpha, and “you” for the person\.|It can name alpha and “you” for the person\./,
  );
  assert.match(f.said[0].message, /as with a status update, write it as a message\. The block wasn’t shown\.$/);
  assert.equal(f.review(), undefined);
  assert.equal(f.store.state.sessions[f.beta.id].needs ?? null, null, 'and nothing waits on the person');
});

test('#1613 the same in a turn a teammate started', async () => {
  const f = showing(DRAFT);
  f.adapter.next.push(async (/** @type {any} */ c) => c.text('@beta how far are you?'), f.show);
  f.rt.sendMessage(f.t.id, { text: '@alpha ask beta how far it is' });
  await settle(f.rt);
  assert.equal(f.said[0].ok, false);
});

test('#1613 named, it’s shown there, and only “you” waits on the person', async () => {
  for (const [required, waits] of /** @type {[string[], boolean][]} */ ([
    [['alpha'], false],
    [['you'], true],
  ])) {
    const f = showing({ ...DRAFT, required });
    f.adapter.next.push(f.show);
    wake(f);
    await settle(f.rt);
    assert.equal(f.said[0].ok, true, required[0]);
    assert.equal(f.review().asked.you === 'waits', waits, required[0]);
  }
});

test('a review in a turn the person asked for waits on them when it names no one, as before', async () => {
  const f = showing(DRAFT);
  f.adapter.next.push(f.show);
  f.rt.sendMessage(f.t.id, { text: '@beta show me the plan' });
  await settle(f.rt);
  assert.equal(f.said[0].ok, true);
  assert.equal(f.review().asked.you, 'waits');
});

test('an agent alone with the person needn’t name them, whatever started its turn', async () => {
  const f = showing(DRAFT);
  const alone = f.rt.createThread({ projectId: f.t.projectId, title: 'Alone', personaIds: [f.beta.personaId] });
  const se = f.rt.sessions.in(alone.id)[0];
  f.adapter.next.push(f.show);
  f.rt.delivery.send({ sessionId: se.id, threadId: alone.id, source: 'scheduled', text: 'Go on.', message: { kind: 'wake', note: 'Go on.' } });
  await settle(f.rt);
  assert.equal(f.said[0].ok, true);
});

test('#1613 Postbox’s own word to an agent, a job’s end and a teammate’s message aren’t the person asking; what they sent is', () => {
  const took = (/** @type {string[]} */ ...sources) => ({ asked: { message: { kind: 'input', entries: sources.map((source) => ({ source })) } } });
  for (const turn of [
    took('check'),
    took('review'),
    took('mention', 'notice'),
    { kind: 'cli', asked: null },
    { asked: { message: { kind: 'wake', note: 'x' } } },
  ])
    assert.equal(personAsked(turn), false, JSON.stringify(turn));
  for (const turn of [took('person'), took('mention', 'answer'), took('command'), took('event'), { asked: { message: { kind: 'user', text: 'x' } } }, null])
    assert.equal(personAsked(turn), true, JSON.stringify(turn));
});

test('#1613 in a turn the CLI started itself, as when a background job ends, the author is asked too', () => {
  const s = room({ shown: false });
  const turn = { id: 'turn_cli', kind: 'cli', asked: null, threadId: s.t.id };
  const r = s.rt.toolsFor(s.se('author').id, turn).show_block({ block: DRAFT });
  assert.equal(r.ok, false);
  assert.match(r.message, /critic[\s\S]*perf/);
});
