// #2213's guards, each held by a test: only Postbox marks a thread outdated, at show_block and on the kept block; a new
// thread sent as outdated is open; an excerpt never ends on half a character; an agent reads an outdated thread's place
// on its revision; and the advertised schema leaves the outdated status out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import { excerptOf } from '../shared/review-diff.mjs';
import * as arrange from './arrange.mjs';

const draft = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.\nCut “this”.\nTwo.' };

function room() {
  const store = new Store(null);
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({ name: 'mock', async folderFor() {}, fork() {}, async deliver() {} }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: ['researcher', 'critic'].map((handle) => rt.createPersona({ handle }).id) });
  const [mine, theirs] = ['researcher', 'critic'].map((h) => arrange.agentIn(rt, t.id, h));
  const item = () => store.items(t.id).find((i) => i.block?.id === 'plan');
  return { rt, t, mine, theirs, item };
}

test('#2213 show_block refuses a thread marked outdated without Postbox’s record', () => {
  const { rt, mine } = room();
  const r = rt
    .toolsFor(mine.id)
    .show_block({ block: { ...draft, threads: [{ id: 'x', status: 'outdated', line: 1, comments: [{ author: '@researcher', text: 'Hm.' }] }] } });
  assert.equal(r.ok, false);
  assert.match(r.message, /only Postbox marks a thread outdated/);
});

test('#2213 a stored thread outdated without its record, sent back, is refused on the kept block; a new one sent outdated is open', () => {
  const { rt, t, mine, item } = room();
  assert.equal(rt.toolsFor(mine.id).show_block({ block: draft }).ok, true);
  // As a review stored by hand, or before the record, could hold one.
  const forged = { id: 'x', status: 'outdated', line: 1, comments: [{ author: '@researcher', text: 'Hm.' }] };
  arrange.setItem(rt, t.id, item().id, { block: { ...item().block, threads: [forged] } });
  const refused = rt.toolsFor(mine.id).update_block({ block: { ...draft, content: 'One.\nTwo.', threads: [forged] } });
  assert.equal(refused.ok, false);
  assert.match(refused.message, /only Postbox marks a thread outdated/);
  arrange.setItem(rt, t.id, item().id, { block: { ...item().block, threads: [] } });
  const own = { id: 'own-1', status: 'outdated', line: 2, comments: [{ author: '@researcher', text: 'Mine.' }] };
  const r = rt.toolsFor(mine.id).update_block({ block: { ...draft, threads: [own] } });
  assert.equal(r.ok, true, r.message);
  assert.equal(item().block.threads[0].status, 'open', 'a new thread sent as outdated is open');
});

test('#2213 an excerpt around a line of odd length never leaves half a character at either edge', () => {
  const wide = '😀'.repeat(600);
  for (const own of ['S', 'Sh', 'Sho', 'Shor', 'Short']) {
    const x = excerptOf([wide, wide, own, wide, wide], 3, 3);
    assert.doesNotMatch(x, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/, own);
  }
});

test('#2213 an agent reads an outdated quote by its quote, and a correction on it names its revision', async () => {
  const { rt, t, mine, theirs, item } = room();
  assert.equal(rt.toolsFor(mine.id).show_block({ block: draft }).ok, true);
  const quote = { line: 2, col: 5, endLine: 2, endCol: 10, quote: '“this”', text: 'Why?' };
  assert.equal(rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [quote] }).ok, true);
  rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ line: 1, text: 'Hm.' }] }, 1);
  item().answer.read = true;
  assert.equal(rt.toolsFor(mine.id).update_block({ block: { ...draft, content: 'Two.', previous: draft.content } }).ok, true);
  const read = rt.toolsFor(theirs.id).read_message({ id: 'plan' });
  assert.match(read.message, /“this”” of revision 1, whose text is gone \(outdated/, 'its quote, with no “it was” line');
  /** @type {any[]} */
  const sent = [];
  const send = rt.delivery.send.bind(rt.delivery);
  rt.delivery.send = (/** @type {any} */ e) => {
    sent.push(e);
    return send(e);
  };
  const mineThread = item().block.threads.find((/** @type {any} */ x) => x.id.startsWith('you-'));
  assert.equal(mineThread.status, 'outdated');
  rt.act(t.id, item().id, '@correct', { threadId: mineThread.id, text: 'Hm, really.' });
  const ev = sent.find((e) => e.message?.event?.action === 'correct')?.message.event;
  assert.equal(ev?.values.onRevision, 1, 'the correction names the revision its place is on');
});

test('#2213 the advertised schema leaves the outdated status out: an agent sends back what it read', () => {
  const update = TOOL_DEFS.find((d) => d.name === 'update_block').inputSchema.properties.block;
  const review = (update.anyOf ?? []).find((s) => s.properties?.type?.enum?.[0] === 'review') ?? update;
  const status = review.properties.threads.items.properties.status;
  assert.equal(status.enum.includes('outdated'), false);
  assert.ok(status.enum.includes('open'));
});

test('#2213 an outdated quote’s excerpt holds every line it was on, and two on each side', () => {
  const { rt, mine, theirs, item } = room();
  const lines = ['Zero.', 'One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.'];
  const block = { ...draft, content: lines.join('\n') };
  assert.equal(rt.toolsFor(mine.id).show_block({ block }).ok, true);
  const quote = { line: 3, col: 1, endLine: 5, endCol: 5, quote: 'Two.\nThree.\nFour.', text: 'Why these?' };
  assert.equal(rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [quote] }).ok, true);
  const r = rt.toolsFor(mine.id).update_block({ block: { ...block, content: 'Zero.\nSeven.' } });
  assert.equal(r.ok, true, r.message);
  assert.equal(item().block.threads[0].outdated.excerpt, lines.slice(0, 7).join('\n'));
});
