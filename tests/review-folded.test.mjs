// What a review’s list of who said what keeps once its comments are in a journal (#2217, sheet 7, row 7.12): whatever is
// left out, every answer shared/review-states.mjs gives is the same.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { folded, lastOf, othersThreads, personFor, personSpoke, reviewersOf, standing, standOf, verdictsOn, withEntry } from '../shared/review-states.mjs';
import { random } from './review-true-lines.mjs';

const AGENTS = ['pe_critic', 'pe_perf'];
const PEOPLE = ['ada', 'bob'];

/** @param {any} item */
const answers = (item) => ({
  stand: { ...standOf(item), each: standOf(item).each.map((/** @type {any} */ r) => [r.who, r.turn, r.stands, r.latest?.awaits]) },
  reviewers: reviewersOf(item),
  verdicts: [1, 2, 3].map((r) => verdictsOn(item, r).map((/** @type {any} */ v) => [v.handle ?? v.personId, v.verdict])),
  standing: [...AGENTS, 'you'].map((who) => [standing(item, who), lastOf(item, who)?.unheard]),
  people: PEOPLE.map((id) => standing(item, 'you', id)),
  objectors: personFor(item),
  spoke: personSpoke(item),
});

test('7.12 every answer about a review is the same with its list folded at each entry, and the list stays short', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const r = random(seed);
    const open = new Set(Array.from({ length: 6 }, (_v, i) => `t${i}`));
    let whole = /** @type {any} */ ({
      block: { threads: [] },
      revision: 1,
      ...(r(2) ? { required: AGENTS.map((who) => ({ who, handle: who.slice(3) })) } : {}),
    });
    let kept = whole;
    let [decided, unnamed] = [0, 0];
    /** @type {Map<string, string>} */
    const starter = new Map();
    /** The threads that finished at some point: only those can differ, folded. */
    const finished = new Set();
    for (let i = 0; i < 25; i++) {
      if (r(6) === 0) whole = { ...whole, revision: Math.min(3, whole.revision + 1) };
      // One finishes, or is opened again, by whoever.
      const ends = `t${r(6)}`;
      if (r(5) === 0 && open.delete(ends)) finished.add(ends);
      if (r(8) === 0) open.add(`t${r(6)}`);
      const who = [...AGENTS, ...PEOPLE][r(4)];
      const verdict = ['comment', 'comment', 'approve', 'request_changes'][r(4)];
      // One in five of the person’s is from before people were named.
      const named = r(5) > 0;
      const by = AGENTS.includes(who) ? { handle: who.slice(3), personaId: who } : { person: true, ...(named ? { personId: who } : {}) };
      if (by.person && !named) unnamed++;
      const entry = { ...by, verdict, revision: whole.revision, threads: [...open].filter(() => r(3) === 0), ...(r(8) ? {} : { unheard: true }) };
      if (verdict !== 'comment') decided++;
      const resolved = r(4) ? [] : [`t${r(6)}`];
      // Who started each thread, as the journal keeps it: the first person named who spoke in it.
      for (const t of entry.threads) if (by.person && named && !starter.has(t)) starter.set(t, who);
      kept = { ...whole, reviews: folded(withEntry({ ...whole, reviews: kept.reviews }, entry, resolved), (id) => open.has(id), whole.revision) };
      whole = { ...whole, reviews: withEntry(whole, entry, resolved) };
      assert.deepEqual(answers(kept), answers(whole), `seed ${seed}, entry ${i}`);
      sameOthers({ whole, kept }, { open, finished, starter }, `seed ${seed}, entry ${i}`);
      assert.ok(kept.reviews.length <= decided + unnamed + 5, 'its verdicts, one comment of each reviewer’s, and who spoke after one that names no one');
      // Every finished thread goes, a person’s too: the journal keeps who started it, so one opened again is still theirs
      // to clear (row 3a.36a).
      const was = new Set(open);
      assert.ok(
        folded(kept.reviews, (id) => was.has(id)).every((/** @type {any} */ e) => !e.awaits || e.threads.every((/** @type {string} */ t) => was.has(t))),
      );
    }
  }
});

/**
 * Another person’s threads, folded and not, as an approval settles them: the threads a rule works on are the open ones,
 * each with who started it. Folded, another’s are the open ones they spoke in, and those they started, finished and
 * opened again or not; one they only replied in, finished and opened again since, is no longer theirs (accepted, #2217).
 * @param {{ whole: any, kept: any }} items @param {{ open: Set<string>, finished: Set<string>, starter: Map<string, string> }} threads
 * @param {string} at
 */
function sameOthers({ whole, kept }, { open, finished, starter }, at) {
  const working = [...open].map((id) => ({ id, ...(starter.has(id) ? { person: starter.get(id) } : {}) }));
  const others = (/** @type {any} */ item, /** @type {string} */ id) =>
    [...othersThreads({ ...item, block: { threads: working } }, id)].filter((t) => open.has(t));
  for (const id of PEOPLE) {
    const all = others(whole, id);
    const folds = others(kept, id);
    assert.ok(
      folds.every((t) => all.includes(t)),
      `${at}: never more than unfolded`,
    );
    // Another person whose request for changes stands.
    const objects = (/** @type {string} */ p) => p !== id && standing(whole, 'you', p) === 'request_changes';
    const theirs = working.filter((t) => t.person && objects(t.person)).map((t) => t.id);
    const same = [...new Set([...all.filter((t) => !finished.has(t)), ...theirs])];
    assert.deepEqual(
      same.filter((t) => !folds.includes(t)),
      [],
      `${at}: one never finished, or started by the one whose request stands, is theirs folded too`,
    );
  }
}
