// A conversation’s items by range, and its search (#1155): what the page loads instead of every item of every
// conversation. Each answer carries the seq it’s as of, and only a conversation that’s here answers.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ALL_MOST, asksIn, rangeOf } from '../server/items-routes.mjs';
import { threadSearch } from '../server/thread-search.mjs';
import { MOST_TERMS, SearchIndex } from '../shared/search-index.mjs';
import { fakeRequest } from './fake-http.mjs';
import { tempDir } from './temp-dirs.mjs';

process.env.POSTBOX_BACKENDS = 'mock';
const { start } = await import('../server/index.mjs');

const PORT = 4497;
let app;
before(async () => {
  const dir = await tempDir('pb-items-');
  app = await start({ port: PORT, dataDir: dir, fresh: true, demo: false, quiet: true, claudeHome: dir, listen: false });
  app.store.emit('thread', { id: 'room', members: [] });
  // More than MOST (500), so the cap on a range's length shows.
  for (let i = 0; i < 600; i++)
    app.store.emit('item.add', { threadId: 'room', item: { id: `i${i}`, kind: 'user', text: i === 7 ? 'the walrus plan' : `message ${i}`, at: i } });
});
after(async () => {
  await app.close();
});

const get = (/** @type {string} */ path) => fakeRequest(app.handle, { host: `127.0.0.1:${PORT}`, path });
const ids = (/** @type {any} */ r) => r.json.items.map((/** @type {any} */ it) => it.id);

test('with no anchor, the latest page; with before, after or around an item, the range there', async () => {
  const latest = await get('/api/threads/room/items');
  assert.equal(latest.status, 200);
  assert.equal(latest.json.items.length, 100);
  assert.deepEqual([latest.json.start, latest.json.total, latest.json.seq], [500, 600, app.store.state.seq]);
  assert.equal(ids(latest).at(-1), 'i599');
  const before = await get('/api/threads/room/items?before=i150&limit=20');
  assert.deepEqual([before.json.start, ids(before)[0], ids(before).at(-1)], [130, 'i130', 'i149']);
  const afterIt = await get('/api/threads/room/items?after=i590&limit=20');
  assert.deepEqual(ids(afterIt), ['i591', 'i592', 'i593', 'i594', 'i595', 'i596', 'i597', 'i598', 'i599']);
  const around = await get('/api/threads/room/items?around=i3&limit=10');
  assert.deepEqual([around.json.start, ids(around).length], [0, 10], 'around the start: as many as asked, from the first');
  const fraction = await get('/api/threads/room/items?before=i300&limit=10.6');
  assert.deepEqual([fraction.json.start, ids(fraction).length], [290, 10], 'a fractional limit is floored');
  const first = await get('/api/threads/room/items?first&limit=20');
  assert.deepEqual([first.json.start, ids(first)[0], ids(first).at(-1)], [0, 'i0', 'i19'], 'the first, for Home');
  const whole = await get('/api/threads/room/items?limit=all');
  assert.deepEqual([whole.json.start, whole.json.items.length], [0, 600], 'all of them, for a page with the window off');
  const withHead = await get('/api/threads/room/items?limit=20&head=5');
  assert.deepEqual(
    withHead.json.head.map((/** @type {any} */ x) => x.id),
    ['i0', 'i1', 'i2', 'i3', 'i4'],
    'the first five, for Home',
  );
  assert.equal((await get('/api/threads/room/items?first&limit=20&head=5')).json.head, undefined, 'none for a range that starts there');
  assert.equal((await get('/api/threads/room/items?limit=20&head=100000')).json.head.length, 500, 'at most MOST');
  const capped = await get('/api/threads/room/items?limit=100000');
  assert.equal(capped.json.items.length, 500, 'a limit is capped at MOST');
  assert.deepEqual([capped.json.start, ids(capped).at(-1)], [100, 'i599'], 'the latest 500');
});

test('an item or a conversation that isn’t here is a 404 that says so', async () => {
  assert.equal((await get('/api/threads/room/items?around=nope')).status, 404);
  assert.equal((await get('/api/threads/nowhere/items')).status, 404);
  assert.equal((await get('/api/threads/__proto__/items')).status, 404);
  assert.equal((await get('/api/threads/%E0/items')).status, 404, 'an id that isn’t valid percent-encoding');
});

test('search finds items the page hasn’t loaded, with their words, and follows a new one', async () => {
  const r = await get(`/api/threads/room/search?q=${encodeURIComponent('walrus')}`);
  assert.equal(r.status, 200);
  assert.deepEqual(
    r.json.hits.map((/** @type {any} */ h) => [h.id, h.kind, h.text]),
    [['i7', 'user', 'the walrus plan']],
  );
  const own = threadSearch(app.store);
  await own.search('room', 'walrus', 5);
  const writes = own.indexOf('room')?.writes ?? 0;
  app.store.emit('item.add', { threadId: 'room', item: { id: 'late', kind: 'user', text: 'another walrus', at: 300 } });
  assert.equal((own.indexOf('room')?.writes ?? 0) - writes, 1, 'one entry written for one new item, not the room’s');
  const again = await get('/api/threads/room/search?q=walrus');
  assert.deepEqual(again.json.hits.map((/** @type {any} */ h) => h.id).sort(), ['i7', 'late']);
});

test('limit=all gives at most ALL_MOST, the latest, so a huge conversation can’t hold the server', () => {
  const list = Array.from({ length: ALL_MOST + 5 }, (_, i) => ({ id: `x${i}` }));
  const { start, end } = rangeOf(list, new URLSearchParams('limit=all'));
  assert.deepEqual([start, end], [5, ALL_MOST + 5]);
});

test('a search scores at most MOST_TERMS distinct words of its query', () => {
  const ix = new SearchIndex();
  ix.put('a', 'zebra');
  const words = Array.from({ length: MOST_TERMS }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${i}`);
  assert.equal(ix.search(`${words.join(' ')} zebra`).length, 0, 'the word past the cap isn’t scored');
  assert.equal(ix.search(`${words.slice(1).join(' ')} zebra`).length, 1, 'within the cap it is');
});

/** An asking block of a session's, open until it's answered. */
const askOf = (/** @type {number} */ i, /** @type {string} */ sessionId) => ({
  id: `a${i}`,
  kind: 'block',
  sessionId,
  valid: true,
  block: { id: `b${i}`, type: 'choice', version: 1, title: 'Which?', fallback: 'Which?', options: [{ id: 'x', label: 'X' }] },
  at: i,
});

test('asks=N: the N items around each agent’s need and its first other open ask, not the rest, nor what the answer holds', async () => {
  // In 300 items, @one asked at 40, 120 and 200 and needs you at 120; @two asked at 260, in the latest range, and needs you there.
  app.store.emit('thread', { id: 'asking', members: [] });
  const at = { 40: 'se_one', 120: 'se_one', 200: 'se_one', 260: 'se_two' };
  for (let i = 0; i < 300; i++)
    app.store.emit('item.add', { threadId: 'asking', item: at[i] ? askOf(i, at[i]) : { id: `q${i}`, kind: 'user', text: `m${i}`, at: i } });
  app.store.emit('session', { id: 'se_one', handle: 'one', threadId: 'asking', state: 'needs', needs: { kind: 'block', itemId: 'a120' } });
  app.store.emit('session', { id: 'se_two', handle: 'two', threadId: 'asking', state: 'needs', needs: { kind: 'block', itemId: 'a260' } });
  const r = await get('/api/threads/asking/items?limit=100&asks=10');
  const kept = r.json.asks.map((/** @type {any} */ a) => [a.id, a.start, a.items.length, a.items[5].id]);
  assert.deepEqual(
    kept.sort(),
    [
      ['a120', 115, 10, 'a120'],
      ['a40', 35, 10, 'a40'],
    ],
    '@one’s need and its first other open ask; not its third, and not @two’s, which the range holds',
  );
  assert.equal((await get('/api/threads/asking/items?limit=100')).json.asks, undefined, 'none unless asked for');
  assert.equal((await get('/api/threads/asking/items?limit=100&asks=10&head=60')).json.asks.length, 1, 'none the head holds');
  assert.deepEqual([...asksIn(app.store.state, 'asking', [])], ['a120', 'a260'], 'with no open asks, the needs alone');
});

test('#2641 said=n gives the latest n messages the person wrote, newest first, with their places and whether more are left', async () => {
  const r = await get('/api/threads/room/items?said=3&below=600');
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.at, ids(r), r.json.more], [[599, 598, 597], ['i599', 'i598', 'i597'], true]);
  const first = await get('/api/threads/room/items?said=3&below=2');
  assert.deepEqual([first.json.at, first.json.more], [[1, 0], false], 'below a place, down to the first');
  const between = await get('/api/threads/room/items?said=5&below=10&from=8');
  assert.deepEqual([between.json.at, between.json.more], [[9, 8], false], 'from a place, and no further back');
});

test('#2641 said=n leaves out agents’ replies and / commands, however many lie between', async () => {
  app.store.emit('thread', { id: 'said-room', members: [] });
  const add = (/** @type {string} */ id, /** @type {any} */ item) => app.store.emit('item.add', { threadId: 'said-room', item: { id, at: 0, ...item } });
  add('ask', { kind: 'user', text: 'Run the tests' });
  for (let i = 0; i < 700; i++) add(`reply${i}`, { kind: 'agent', text: `Reply ${i}`, status: 'done' });
  add('command', { kind: 'user', text: '/compact' });
  add('again', { kind: 'user', text: 'And once more' });
  const r = await get('/api/threads/said-room/items?said=5');
  assert.deepEqual([r.json.at, ids(r), r.json.more], [[702, 0], ['again', 'ask'], false]);
});

test('#2641 said=n with bad input answers within its bounds and never throws', async () => {
  const at = async (/** @type {string} */ q) => {
    const r = await get(`/api/threads/room/items?${q}`);
    assert.equal(r.status, 200, q);
    return [r.json.at.length, r.json.at[0], r.json.more];
  };
  assert.deepEqual(await at('said=100000&below=600'), [500, 599, true], 'a huge said is cut to the most a range has');
  assert.deepEqual(await at('said=abc&below=600'), [100, 599, true], 'one that isn’t a number is a page');
  assert.deepEqual(await at('said=-3&below=600'), [1, 599, true], 'a negative one is one');
  assert.deepEqual(await at('said=5&below=-5'), [0, undefined, false], 'a negative place is the start');
  assert.deepEqual((await at('said=1&below=nope'))[0], 1, 'a place that isn’t a number is the end');
  assert.deepEqual(await at('said=5&below=10&from=50'), [0, undefined, false], 'from above below is nothing');
  assert.deepEqual(await at('said=5&below=3&from=-9'), [3, 2, false], 'a negative from is the start');
});
