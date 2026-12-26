import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';
import { itemsRoute } from '../server/items-routes.mjs';

function ledger(work = Array.from({ length: 600 }, (_, index) => ({ id: `wk_${index}`, turnId: `tu_${index % 2}`, kind: 'file' }))) {
  const store = { epoch: 'ep_work', state: { seq: 1234, threads: { th_work: {}, th_other: {} }, work: { th_work: work } } };
  const get = (query = '', convId = 'th_work') => {
    const url = new URL(`http://127.0.0.1/api/threads/${convId}/work${query}`);
    return itemsRoute(store, { search: () => [] }, url.pathname, 'GET', url);
  };
  return get;
}

test('a page of changes includes each referenced file without counting it toward the page limit', () => {
  const get = ledger([
    { kind: 'file', id: 'file', rel: 'src/example.js' },
    { kind: 'turn', id: 'turn' },
    { kind: 'change', id: 'old', turnId: 'turn', fileId: 'file' },
    { kind: 'change', id: 'new', turnId: 'turn', fileId: 'file' },
  ]);
  for (const query of ['?limit=1', '?turn=turn&limit=1', '?entry=new']) {
    const page = get(query);
    assert.deepEqual(
      page.entries.map(({ index, entry }) => [index, entry.id]),
      [
        [3, 'new'],
        [0, 'file'],
      ],
      query,
    );
    assert.equal(page.before, query.startsWith('?entry=') ? null : 'new');
  }
});

test('work history gives bounded, nonoverlapping pages in ledger order', () => {
  const get = ledger();
  const latest = get('?limit=1000');
  assert.equal(latest.seq, 1234);
  assert.equal(latest.epoch, 'ep_work');
  assert.equal(latest.entries.length, 500);
  assert.equal(latest.before, 'wk_100');
  const earlier = get(`?before=${latest.before}`);
  assert.equal(earlier.before, null);
  assert.deepEqual(
    [...earlier.entries, ...latest.entries].map(({ index }) => index),
    Array.from({ length: 600 }, (_, index) => index),
  );
});

test('work history loads only the requested turn, at the original ledger positions', () => {
  const get = ledger();
  const latest = get('?turn=tu_0&limit=2');
  assert.deepEqual(
    latest.entries.map(({ index }) => index),
    [596, 598],
  );
  assert.equal(latest.before, 'wk_596');
  assert.deepEqual(
    get(`?turn=tu_0&limit=2&before=${latest.before}`).entries.map(({ index }) => index),
    [592, 594],
  );
});

test('turns requested together share the same bounded page and cursor', () => {
  const get = ledger();
  const query = '?turn=tu_1&turn=tu_0&turn=tu_1&limit=3';
  const latest = get(query);
  assert.deepEqual(
    latest.entries.map(({ index }) => index),
    [597, 598, 599],
  );
  assert.deepEqual(
    get(`${query}&before=${latest.before}`).entries.map(({ index }) => index),
    [594, 595, 596],
  );
});

test('work history resolves a direct link only in the conversation that owns the entry', () => {
  const get = ledger();
  assert.deepEqual(get('?entry=wk_0').entries, [{ index: 0, entry: { id: 'wk_0', turnId: 'tu_0', kind: 'file' } }]);
  assert.deepEqual(get('?entry=wk_0', 'th_other').entries, []);
  assert.throws(() => get('', '__proto__'), /conversation doesn’t exist/);
});

test('work history rejects an unknown or wrong-turn cursor', () => {
  const get = ledger();
  assert.throws(() => get('?before=missing'), { status: 404 });
  assert.throws(() => get('?turn=tu_0&before=wk_1'), { status: 404 });
});

test('negative Work page limits are floored', () => {
  assert.equal(ledger()('?limit=-5').entries.length, 1);
});

test('an existing conversation’s private ledger is refused by the Work handlers, and read_worktrees reads none of it', async () => {
  // Load a second copy with work made private at the source of the allowlist.
  const loader = `
    export async function resolve(specifier, context, next) {
      if (context.parentURL?.endsWith('?private-work') && specifier === './public-state.mjs')
        return next(specifier + '?private-work', context);
      if (context.parentURL?.endsWith('?private-work') && specifier === '../shared/state.mjs') {
        const actual = new URL(specifier, context.parentURL).href;
        const module = 'export * from ' + JSON.stringify(actual) + ';' +
          'export const PUBLIC_STATE_KEYS = Object.freeze(["threads"]);';
        return { url: 'data:text/javascript,' + encodeURIComponent(module), shortCircuit: true };
      }
      return next(specifier, context);
    }
  `;
  register('data:text/javascript,' + encodeURIComponent(loader));
  const { workHistory } = await import('../server/work-history.mjs?private-work');
  const state = { seq: 1, threads: { th: { id: 'th' } }, work: { th: [{ id: 'private-file', kind: 'file' }] } };
  const store = { state, epoch: 'ep' };
  const query = new URLSearchParams({ entry: 'private-file' });
  assert.throws(() => workHistory(store, 'th', query), {
    status: 404,
    message: 'This conversation’s work isn’t available.',
  });
  const { workOverview } = await import('../server/work-overview.mjs?private-work');
  let gitAsked = false;
  await assert.rejects(
    workOverview(store, 'th', new URLSearchParams(), async () => {
      gitAsked = true;
      return null;
    }),
    { status: 404, message: 'This conversation’s work isn’t available.' },
  );
  const { workDetail } = await import('../server/work-detail.mjs?private-work');
  await assert.rejects(
    workDetail(store, 'th', new URLSearchParams({ detail: '' }), async () => {
      gitAsked = true;
      return null;
    }),
    { status: 404, message: 'This conversation’s work isn’t available.' },
  );
  assert.equal(gitAsked, false);
  const { readWorktrees } = await import('../server/work-registry.mjs?private-work');
  state.work.th.push({ id: 'private-commit', kind: 'commit', sha: 'a'.repeat(40), branch: 'feat', handle: 'alpha', at: 1 });
  const work = { store, threads: { lineage: () => ['th'] }, workGit: async () => null };
  assert.deepEqual(await readWorktrees(/** @type {any} */ (work), 'th', {}), { ok: true, results: { worktrees: [], total: 0, nextSkip: null } });
});

test('a Work request returns entries for no more than forty named turns', () => {
  const work = Array.from({ length: 41 }, (_, i) => ({ id: `entry_${i}`, kind: 'command', turnId: `turn_${i}` }));
  const q = new URLSearchParams(work.map(({ turnId }) => ['turn', turnId]));
  const { entries } = ledger(work)(`?${q}`);
  assert.equal(entries.length, 40);
  assert.equal(entries.at(-1).entry.id, 'entry_39');
});

test('a Work reference request bounds both the number and length of its names', () => {
  const path = `src/${'a'.repeat(1000)}.js`;
  const q = new URLSearchParams([['ref', path], ...Array.from({ length: 100 }, () => ['ref', 'good.js'])]);
  const { refs } = ledger([
    { id: 'long', kind: 'file', rel: path },
    { id: 'short', kind: 'file', rel: 'good.js' },
  ])(`?${q}`);
  assert.deepEqual(refs, [null, ...Array(99).fill('short')]);
});
