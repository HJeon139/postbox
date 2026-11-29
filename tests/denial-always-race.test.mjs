// #2003: Always allow on a refusal card awaits the agent's folder and the settings write before it patches the card.
// A second answer to the same card (a double click, a second tab, or Leave refused) waits for the one in progress and
// makes no write, so the card and the saved rules always agree. A card another writer closes during that write takes its
// rule back, as allowAlways does for a permission card.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { resolveDenial } from '../server/permission-cards.mjs';
import { settingsFiles } from '../server/permission-rules.mjs';
import * as arrange from './arrange.mjs';
import { setup } from './stop-reply-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A refusal card whose agent reads rules from `folder`, as a Claude Code agent does. @param {any} f @param {string} folder */
function alwaysCard(f, folder) {
  f.rt.placement.requestAdapter = () => ({ folderFor: async () => folder });
  f.rt.readsRules = () => true;
  return arrange.post(f.rt, f.t.id, {
    kind: 'denial',
    sessionId: f.se.id,
    handle: f.se.handle,
    turnId: 'turn_last',
    summary: 'run npm test',
    status: 'open',
    rules: { once: 'Bash(npm test)', always: 'Bash(npm test)', alwaysWords: 'npm test', why: null },
  });
}

/** The allow rules saved in an agent folder’s local settings. @param {string} folder */
function savedRules(folder) {
  const local = settingsFiles(folder, '').local;
  return existsSync(local) ? (JSON.parse(readFileSync(local, 'utf8')).permissions?.allow ?? []) : [];
}

/** Answers run at once on one card: each outcome, and the room lines and notes they made. */
async function atOnce(/** @type {any} */ f, /** @type {string} */ itemId, /** @type {string[]} */ actions) {
  /** @type {any[]} */
  const notes = [];
  const send = f.rt.delivery.send.bind(f.rt.delivery);
  f.rt.delivery.send = (/** @type {any} */ d) => {
    notes.push(d);
    return send(d);
  };
  const voices = () => f.rt.store.items(f.t.id).filter((/** @type {any} */ i) => i.kind === 'voice').length;
  const before = voices();
  const results = await Promise.allSettled(actions.map((a) => resolveDenial(f.rt, f.t.id, itemId, a)));
  return { results, lines: voices() - before, notes: notes.length };
}

test('#2003 Always allow clicked twice on a refusal card is answered once: the second is refused while the first writes', async () => {
  const f = await setup(async () => {});
  const folder = tempDir('pb-always-twice-');
  const it = alwaysCard(f, folder);
  const r = await atOnce(f, it.id, ['always', 'always']);
  assert.deepEqual(
    r.results.map((x) => x.status),
    ['fulfilled', 'rejected'],
  );
  assert.match(/** @type {any} */ (r.results[1]).reason.message, /already answered/);
  assert.equal(/** @type {any} */ (r.results[1]).reason.code, 'answered', 'once the first lands, a repeat the page shows no error for');
  assert.deepEqual([r.lines, r.notes], [1, 1], 'one “Always allowed” line, one note');
  assert.deepEqual(savedRules(folder), ['Bash(npm test)']);
});

test('#2003 Always, Always and Leave on one refusal card at once: the first answer wins, and the card and the rules agree', async () => {
  const f = await setup(async () => {});
  const folder = tempDir('pb-always-three-');
  const it = alwaysCard(f, folder);
  const r = await atOnce(f, it.id, ['always', 'always', 'leave']);
  assert.deepEqual(
    r.results.map((x) => x.status),
    ['fulfilled', 'rejected', 'rejected'],
  );
  for (const x of r.results.slice(1)) assert.equal(/** @type {any} */ (x).reason.code, 'answered');
  assert.equal(f.rt.store.item(f.t.id, it.id).status, 'allowed-always');
  assert.deepEqual(savedRules(folder), ['Bash(npm test)'], 'the rule the card says it saved, once');
  assert.deepEqual([r.lines, r.notes], [1, 1], 'one “Always allowed” line, one note');
});

test('#2003 Always allow whose card another writer closes during its settings write takes its rule back', async () => {
  const f = await setup(async () => {});
  const folder = tempDir('pb-always-closed-');
  const it = alwaysCard(f, folder);
  const always = resolveDenial(f.rt, f.t.id, it.id, 'always'); // awaits the agent’s folder, then the settings write
  f.rt.threads.patchItem(f.t.id, it.id, { status: 'expired' }); // a sweep, meanwhile
  await assert.rejects(always, /already answered/);
  assert.deepEqual(savedRules(folder), [], 'no rule left behind for a card that didn’t allow it');
});

test('#2003 an answer that waited on a refusal card’s failed Always allow is told to answer again, not silenced', async () => {
  const f = await setup(async () => {});
  const it = alwaysCard(f, tempDir('pb-always-failed-'));
  f.rt.placement.requestAdapter = () => ({
    folderFor: async () => {
      throw new Error('The agent’s folder is gone.');
    },
  });
  const r = await atOnce(f, it.id, ['always', 'once']);
  assert.deepEqual(
    r.results.map((x) => x.status),
    ['rejected', 'rejected'],
  );
  const second = /** @type {any} */ (r.results[1]).reason;
  assert.deepEqual([second.status, second.code], [409, undefined], 'a plain refusal, which the page shows');
  assert.match(second.message, /answer it again/);
  assert.equal(f.rt.store.item(f.t.id, it.id).status, 'open', 'the card still asks');
});

test('#2003 an answer that waited on an Always allow whose card another writer closed is a repeat, not an error', async () => {
  const f = await setup(async () => {});
  const it = alwaysCard(f, tempDir('pb-always-closed-twice-'));
  const answers = [resolveDenial(f.rt, f.t.id, it.id, 'always'), resolveDenial(f.rt, f.t.id, it.id, 'always')];
  f.rt.threads.patchItem(f.t.id, it.id, { status: 'expired' }); // a sweep, while the first awaits the settings write
  const results = await Promise.allSettled(answers);
  const codes = results.map((x) => /** @type {any} */ (x).reason?.code);
  assert.deepEqual(codes, ['answered', 'answered'], 'nothing is left to answer, so the page shows no error for either');
});
