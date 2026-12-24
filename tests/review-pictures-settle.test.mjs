// What a review’s pictures count as having reached a reviewer (#2581, server/review-pictures.mjs, the header): only
// what a turn’s own message carried. A picture a turn only named, past the limits, never came with it; and a read’s
// pictures never settle, since Postbox can’t see a tool’s answer reach the agent.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onTool } from '../server/remote/turns-tools.mjs';
import { imageParts, room, sized } from './review-pictures-room.mjs';

/** The names of the pictures a turn’s message carried. @param {any} g */
const carried = (g) => (g?.message?.pictures?.given ?? []).map((/** @type {any} */ p) => p.name);

/** read_message on the review from a host turn of the session’s, as the daemon sends it: its answer’s text. @param {any} f @param {any} se */
async function hostRead(f, se) {
  /** @type {any} */
  let wire;
  const running = f.rt.turns.get(se.id);
  const rts = {
    rt: f.rt,
    needed: new Map([
      [
        'h1',
        {
          link: {
            send: (/** @type {any} */ m) => {
              wire = m;
              return true;
            },
          },
        },
      ],
    ]),
    applying: new Set(),
    byTurn: new Map([['ht_read', { sessionId: se.id, rt: { ...running, remote: { hostId: 'h1' } } }]]),
  };
  await onTool(/** @type {any} */ (rts), 'h1', { turn: 'ht_read', id: 'call_1', name: 'read_message', args: { id: 'viz' } });
  assert.equal(wire.ok, true, wire.text);
  return String(wire.text);
}

test('a read in a turn that only named a picture past the limits says so, with the reason, never that it came', async () => {
  const f = await room({ 'chart.png': sized(2_750_000) }, { promptImages: 'files' });
  f.rt.sessions.update(f.sb.id, { reviewPictures: {} });
  const { pictures, text } = await f.during('beta', async () => ({
    pictures: f.turnsOf('beta').at(-1).message.pictures,
    text: await hostRead(f, f.sb),
  }));
  assert.deepEqual(pictures.given, []);
  assert.deepEqual(
    pictures.left.map((/** @type {any} */ l) => [l.name, l.why]),
    [['chart.png', 'whole']],
  );
  assert.doesNotMatch(text, /came with this turn’s message/);
  assert.match(text, /Not here, larger than 2\.5 MB, more than any turn or read carries: chart\.png\. Postbox has no route/);
  assert.deepEqual(
    pictures.taken.map((/** @type {any} */ t) => [t.carried, t.omitted]),
    [[[], [{ name: 'chart.png', why: 'whole' }]]],
    'named, so not looked at again, but not carried',
  );
});

test('a picture a local read returned is its reader’s after the turn, and only read_message’s pictures gives it again', async () => {
  const f = await room({ 'a.png': sized(1_400_000, 1), 'b.png': sized(1_400_000, 2) });
  f.rt.sessions.update(f.sb.id, { reviewPictures: {} });
  const first = await f.during('beta', async (c) => {
    const out = await f.mcp(c, f.sb, 'read_message', { id: 'viz' });
    // The answer’s images, which a dropped response would lose after this point.
    return { turn: carried(f.turnsOf('beta').at(-1)), read: imageParts(out).length };
  });
  assert.deepEqual(first, { turn: ['a.png'], read: 1 }, 'the turn carried a.png, the read returned b.png');
  assert.deepEqual([...f.rt.store.pending.session(f.sb.id).reviewPictures[f.item().id].names].sort(), ['a.png', 'b.png'], 'what the read gave is had too');
  const next = await f.during('beta', async (c) => ({
    turn: carried(f.turnsOf('beta').at(-1)),
    reread: imageParts(await f.mcp(c, f.sb, 'read_message', { id: 'viz' })).length,
    again: imageParts(await f.mcp(c, f.sb, 'read_message', { id: 'viz', pictures: ['b.png'] })).length,
  }));
  assert.deepEqual(next, { turn: [], reread: 0, again: 1 }, 'neither the next turn nor a reread gives it again; naming it does');
});

for (const [label, capabilities] of /** @type {const} */ ([
  ['images (Claude Code)', { promptImages: 'parts', images: true }],
  ['paths (Codex here)', { promptImages: 'paths', images: false }],
])) {
  test(`#2581 a reader no turn carried them to rereads in later turns and gets them once, ${label}`, async () => {
    // As a Claude reviewer whose ask is held behind its background job: the record has nothing, and it reads each turn.
    const f = await room(undefined, capabilities, { author: 'gamma' });
    const reads = [];
    for (let i = 0; i < 3; i++)
      reads.push(
        await f.during('alpha', async (c) => {
          const out = await f.mcp(c, f.sa, 'read_message', { id: 'viz' });
          return { images: imageParts(out).length, path: /- chart\.png: \//.test(out.result.content[0].text) };
        }),
      );
    const got = reads.map((r) => (r.images || r.path ? 1 : 0));
    assert.deepEqual(got, [1, 0, 0], 'the first read gives it; the rereads give none');
  });
}
