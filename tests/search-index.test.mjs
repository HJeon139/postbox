// The conversation search’s index (#866, W4): over items with words it scores as shared/bm25.mjs does, and one item’s
// change rewrites only that item’s entry.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildIndex, search } from '../shared/bm25.mjs';
import { SearchIndex } from '../shared/search-index.mjs';
import { searchText } from '../shared/search-text.mjs';

const DOCS = [
  { id: 'a', text: 'The gate failed on the browser runs, then passed after the lock was free.' },
  { id: 'b', text: 'Search the conversation for a word that only one old message has: zeppelin.' },
  { id: 'c', text: 'The browser runs passed. The gate passed. Zeppelin appears here too, once.' },
  { id: 'd', text: 'Nothing about any of that in this one, only the window and its spacers.' },
];

test('#866 W4 over items that all have words, the index ranks a conversation as shared/bm25.mjs does', () => {
  const ix = new SearchIndex();
  for (const d of DOCS) ix.put(d.id, d.text);
  for (const q of ['browser gate', 'zeppelin', 'window spacers', 'passed lock']) {
    const want = search(buildIndex(DOCS), q).map((h) => [h.id, h.score.toFixed(9), h.terms.join()]);
    const got = ix.search(q).map((h) => [h.id, h.score.toFixed(9), h.terms.join()]);
    assert.deepEqual(got, want, q);
  }
});

test('#866 W4 an item put again rewrites one entry, and finds its new words, not its old ones', () => {
  const ix = new SearchIndex();
  for (const d of DOCS) ix.put(d.id, d.text);
  const before = ix.writes;
  ix.put('d', 'Now this one mentions a zeppelin as well.');
  assert.equal(ix.writes - before, 1, 'one entry written');
  assert.ok(ix.search('zeppelin').some((h) => h.id === 'd'));
  assert.equal(ix.search('spacers').length, 0, 'the old words are gone');
  // And the totals match a fresh build over the new texts.
  const fresh = [...DOCS.slice(0, 3), { id: 'd', text: 'Now this one mentions a zeppelin as well.' }];
  assert.deepEqual(ix.search('zeppelin'), search(buildIndex(fresh), 'zeppelin'));
});

test('#866 W4 a dropped item, or one put with no words, leaves no entry and no counts', () => {
  const ix = new SearchIndex();
  ix.put('a', 'zeppelin zeppelin');
  ix.put('b', '');
  ix.drop('a');
  assert.equal(ix.entries.size, 0);
  assert.equal(ix.postings.size, 0);
  assert.equal(ix.totalLen, 0);
  assert.deepEqual(ix.search('zeppelin'), []);
});

test('a search only reads entries that match its query, regardless of room history', () => {
  for (const size of [3_000, 30_000]) {
    const index = new SearchIndex();
    for (let i = 0; i < size; i++) index.put(String(i), i < 2 ? 'rare needle' : 'ordinary room text');
    const entries = index.entries;
    const all = entries[Symbol.iterator].bind(entries);
    const get = entries.get.bind(entries);
    let visited = 0;
    entries[Symbol.iterator] = function* () {
      for (const row of all()) {
        visited++;
        yield row;
      }
    };
    entries.get = (id) => {
      visited++;
      return get(id);
    };
    assert.deepEqual(
      index.search('needle').map((hit) => hit.id),
      ['0', '1'],
    );
    assert.equal(visited, 2, `${size} entries with two hits`);
    visited = 0;
    assert.deepEqual(index.search('absent'), []);
    assert.equal(visited, 0, `${size} entries with no hits`);
  }
});

test('ties follow the order entries were written, independent of query word order', () => {
  const index = new SearchIndex();
  index.put('a', 'walrus');
  index.put('b', 'otter');
  assert.deepEqual(
    index.search('otter walrus').map((hit) => hit.id),
    ['a', 'b'],
  );
  index.put('a', 'walrus');
  assert.deepEqual(
    index.search('walrus otter').map((hit) => hit.id),
    ['b', 'a'],
  );
});

test('a repeated word keeps its frequency when its posting gains a second document', () => {
  const index = new SearchIndex();
  const first = { id: 'first', text: 'walrus walrus walrus' };
  const second = { id: 'second', text: 'walrus river current' };
  index.put(first.id, first.text);
  assert.deepEqual(index.search('walrus'), search(buildIndex([first]), 'walrus'));
  index.put(second.id, second.text);
  assert.deepEqual(index.search('walrus'), search(buildIndex([first, second]), 'walrus'));
});

test('deleting and compacting postings preserves later frequencies and tie order', () => {
  const index = new SearchIndex();
  const docs = [
    { id: 'first', text: 'walrus' },
    { id: 'repeat', text: 'walrus walrus' },
    { id: 'middle', text: 'walrus' },
    { id: 'later', text: 'walrus' },
  ];
  for (const d of docs) index.put(d.id, d.text);
  for (const id of ['middle', 'first']) index.drop(id);
  assert.deepEqual(index.search('walrus'), search(buildIndex([docs[1], docs[3]]), 'walrus'));
  index.drop('later');
  assert.deepEqual(index.search('walrus'), search(buildIndex([docs[1]]), 'walrus'));
  index.drop('repeat');
  assert.equal(index.postings.has('walrus'), false);
});

test('a query skips a deleted position before compaction and counts only live documents', () => {
  const index = new SearchIndex();
  const docs = [
    { id: 'first', text: 'walrus' },
    { id: 'repeat', text: 'walrus walrus' },
    { id: 'last', text: 'walrus current' },
    { id: 'other', text: 'penguin' },
  ];
  for (const d of docs) index.put(d.id, d.text);
  const droppedPosition = index.entries.get('repeat').position;
  index.drop('repeat');
  assert.equal(index.ids.size, docs.length - 1);
  const posting = index.postings.get('walrus');
  assert.deepEqual(posting.docs, [1, -droppedPosition, 3]);
  assert.equal(posting.counts.has(droppedPosition), false);
  assert.deepEqual(index.search('walrus'), search(buildIndex([docs[0], docs[2], docs[3]]), 'walrus'));
});

test('replacing many entries leaves a posting proportional to the number of live matches', () => {
  const index = new SearchIndex();
  for (let i = 0; i < 100; i++) index.put(String(i), 'walrus');
  for (let i = 0; i < 99; i++) index.put(String(i), 'penguin');
  const posting = index.postings.get('walrus');
  assert.ok(typeof posting === 'number' || posting.docs.length <= 2);
  assert.deepEqual(
    index.search('walrus').map((hit) => hit.id),
    ['99'],
  );
});

test('#866 W4 what an item is searched by: what it shows, not tool output, and nothing while streaming or replaced', () => {
  assert.equal(searchText({ kind: 'agent', text: 'Hello there' }), 'Hello there');
  assert.equal(searchText({ kind: 'agent', text: 'half a reply', status: 'streaming' }), '');
  assert.equal(searchText({ kind: 'agent', text: 'the replayed start', status: 'replaced' }), '');
  assert.equal(searchText({ kind: 'tool', text: 'npm run check output' }), '');
  const block = (b) => searchText({ kind: 'block', valid: true, block: b });
  assert.match(
    block({ type: 'card', title: 'T', body: 'card body', facts: [{ label: 'Head', value: 'abc' }], fallback: 'f' }),
    /card body[\s\S]*Head[\s\S]*abc/,
  );
  assert.match(
    block({ type: 'choice', prompt: 'Pick', options: [{ id: 'x', label: 'Option X', description: 'about x' }], fallback: 'f' }),
    /Option X[\s\S]*about x/,
  );
  assert.match(block({ type: 'form', fields: [{ id: 'q', label: 'Who reads it?', kind: 'text' }], fallback: 'f' }), /Who reads it\?/);
  assert.match(block({ type: 'review', format: 'markdown', content: 'the draft text', fallback: 'f' }), /the draft text/);
  assert.match(block({ type: 'code', code: 'const zeppelin = 1', fallback: 'f' }), /zeppelin/);
  assert.equal(block({ type: 'app', title: 'Explorer', fallback: 'its sandboxed content' }), 'Explorer');
  assert.equal(searchText({ kind: 'block', valid: false, block: { type: 'card', title: 'bad' } }), '');
});
