// #2975, part 1: a temporary agent whose last reply has a diagram Mermaid can’t parse closes as its turn ends, and
// closing deletes its session before its lint turn goes, so it’s never told. Its starter is, in the result it gets
// (server/child-diagrams.mjs). The parser here answers after 1.8 s (tests/fixtures/diagram-parse/slow-worker.mjs),
// slower than the agent’s exit, as the race on #2975 has it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useParser } from '../server/diagram-parse.mjs';
import { setup } from './blocks-fixture.mjs';

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const REPLY = 'Done. The flow:\n\n```mermaid\nsequenceDiagram\n  A->>S: go\n  Note over S: waits (5 s); each retry doubles\n```';

/** A room where critic is a temporary agent that lead started, with what lead is sent. */
function ledByLead() {
  const { rt, store, t, adapter } = setup();
  const lead = rt.createPersona({ handle: 'lead' });
  const home = rt.createThread({ projectId: 'p1', title: 'Lead', personaIds: [lead.id] });
  const leadSe = /** @type {any} */ (Object.values(store.pending.sessions())).find((s) => s.handle === 'lead');
  const critic = /** @type {any} */ (Object.values(store.pending.sessions())).find((s) => s.handle === 'critic');
  const persona = store.pending.persona(critic.personaId);
  store.emit('persona', { ...persona, child: { by: leadSe.id, topicId: t.id, replyTo: home.id } });
  /** @type {any[]} */
  const sent = [];
  const send = rt.delivery.send.bind(rt.delivery);
  rt.delivery.send = (/** @type {any} */ e) => {
    sent.push(e);
    return send(e);
  };
  return { rt, store, t, adapter, critic, result: () => sent.find((e) => e.sessionId === leadSe.id && e.from === 'critic') };
}

test('a temporary agent’s last reply with a broken diagram, the parser slower than its exit: its starter’s result says so', async () => {
  useParser({ url: new URL('./fixtures/diagram-parse/slow-worker.mjs', import.meta.url), ms: 5000 });
  const { rt, store, t, adapter, critic, result } = ledByLead();
  adapter.next.push(async (/** @type {any} */ c) => c.text(REPLY));
  rt.sendMessage(t.id, { text: 'draw the flow' });
  for (let i = 0; i < 200 && !result(); i++) await sleep(25);
  const r = result();
  assert.ok(r, 'lead got critic’s result');
  assert.equal(store.pending.session(critic.id), undefined, 'critic has left');
  assert.match(r.text, /What it said last:\n\nDone\. The flow:/);
  assert.match(
    r.text,
    /Its last reply has a diagram Mermaid can’t draw, so the person sees Mermaid’s error in its place, and it left before it could be told: diagram 1, line 2 \(“A->>S: go”\)\. Mermaid said: “Parse error on line 2: a slow answer”\./,
  );
  assert.match(r.text, /If the diagram matters, post a fixed copy where it’s read\./);
});

test('a temporary agent whose last reply’s diagrams draw: its starter’s result says nothing of them', async () => {
  useParser({ url: new URL('../server/diagram-parse-worker.mjs', import.meta.url), ms: 5000 });
  const { rt, t, adapter, result } = ledByLead();
  adapter.next.push(async (/** @type {any} */ c) => c.text(REPLY.replace('; each', ', each')));
  rt.sendMessage(t.id, { text: 'draw the flow' });
  for (let i = 0; i < 200 && !result(); i++) await sleep(25);
  assert.ok(result(), 'lead got critic’s result');
  assert.doesNotMatch(result().text, /Mermaid/);
});

test('a temporary agent’s last reply with diagrams that hang the parser: its result comes within one diagram’s limit, naming them unchecked', async () => {
  useParser({ url: new URL('./fixtures/diagram-parse/hanging-worker.mjs', import.meta.url), ms: 400 });
  const { rt, t, adapter, result } = ledByLead();
  const hangs = [1, 2, 3].map((n) => `\`\`\`mermaid\nhang ${n}\n\`\`\``).join('\n\n');
  adapter.next.push(async (/** @type {any} */ c) => c.text(`Three flows:\n\n${hangs}`));
  const began = Date.now();
  rt.sendMessage(t.id, { text: 'draw the flows' });
  for (let i = 0; i < 200 && !result(); i++) await sleep(25);
  const took = Date.now() - began;
  assert.ok(result(), 'lead got critic’s result');
  // The turn-end check parses the same three first, so without a limit of its own the close would wait 6 × 400 ms.
  assert.ok(took < 1500, `the result took ${took} ms`);
  assert.match(result().text, /Postbox couldn’t check diagrams 1, 2 and 3 of its last reply in time, so they may not draw\./);
});
