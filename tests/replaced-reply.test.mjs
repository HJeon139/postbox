// A reply its replay replaced is never what an agent needs you for (#2294): the page draws nothing for it. One test,
// replacedReply (shared/marked-items.mjs), says which those are, for the page, the cards that can wait and the need;
// and one function marks a reply so, which lets go of what named it (server/remote/turns-resume.mjs, replaceReply).

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { nextNeed } from '../server/card-needs.mjs';
import { markedItemsOf } from '../shared/marked-items.mjs';
import * as arrange from './arrange.mjs';
import { room } from './card-needs-fixture.mjs';

test('#2294 a reply that failed or asked the person stops waiting once it’s replaced, whatever marks it kept', () => {
  const r = room();
  const reply = { kind: 'agent', sessionId: r.alpha.id, handle: 'alpha', turnId: 'turn_last', text: 'Ready, @you', status: 'failed', asks: [] };
  const it = arrange.post(r.rt, r.t.id, reply);
  const se = () => r.store.state.sessions[r.alpha.id];
  assert.equal(nextNeed(r.rt, se())?.itemId, it.id);
  arrange.setItem(r.rt, r.t.id, it.id, { status: 'replaced', text: '' });
  assert.equal(nextNeed(r.rt, se()), null);
  assert.deepEqual(markedItemsOf(r.store.items(r.t.id), 'cards'), [], 'nor is it among the cards that can wait');
});

test('#2294 only replaceReply marks a reply replaced, so nothing that named it is left behind', () => {
  const server = new URL('../server/', import.meta.url);
  const sources = readdirSync(server, { recursive: true }).filter((f) => String(f).endsWith('.mjs'));
  const marking = sources.flatMap((f) => {
    const text = readFileSync(new URL(String(f), server), 'utf8');
    return [...text.matchAll(/status: 'replaced'/g)].map((m) => `${f}:${[...text.slice(0, m.index).matchAll(/function (\w+)\(/g)].at(-1)?.[1]}`);
  });
  assert.deepEqual(marking, ['remote/turns-resume.mjs:replaceReply']);
});
