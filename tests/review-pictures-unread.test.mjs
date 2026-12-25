// #2581, round 13: a picture whose file can’t be read just now, as when writing its typed copy fails with ENOSPC, isn’t
// lost for its revision. It isn’t counted as had or as received, its turn says it couldn’t be read just now (not that
// it isn’t a picture), and the next turn, or a read, tries again and gives it. A picture whose size was never recorded
// can’t be decoded at all, which is its own why (undecodable), named once as before.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import * as arrange from './arrange.mjs';
import { png } from './png.mjs';
import { imageParts, room } from './review-pictures-room.mjs';

/** Fails the next write of a typed copy’s temporary file with ENOSPC, once. */
function failNextCopy() {
  const real = fs.promises.open;
  let failed = 0;
  // @ts-expect-error a stand-in that fails one open of a temporary copy to write
  fs.promises.open = async (/** @type {any} */ path, /** @type {any[]} */ ...args) => {
    if (!failed && String(path).endsWith('.tmp') && String(path).includes('.typed')) {
      failed += 1;
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    }
    return real(path, ...args);
  };
  syncBuiltinESMExports();
  return {
    failed: () => failed,
    restore: () => {
      fs.promises.open = real;
      syncBuiltinESMExports();
    },
  };
}

const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');

test('#2581 a copy that fails to write once: not had or received, and a read in the same turn gives the picture', async () => {
  const fail = failNextCopy();
  /** @type {any} */
  const seen = {};
  /** @type {any} */
  let f;
  try {
    f = await room({ 'chart.png': png(40, 30) }, undefined, {
      before: (adapter, { rt, sb }) =>
        adapter.queue('beta', async (/** @type {any} */ c) => {
          const { handleMcp } = await import('../server/mcp.mjs');
          const turn = new URL(c.mcpUrl).searchParams.get('turn');
          const call = (/** @type {string} */ name, /** @type {any} */ args) =>
            handleMcp(rt, sb.id, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, turn);
          seen.record = structuredClone(rt.store.pending.session(sb.id).reviewPictures);
          seen.read = await call('read_message', { id: 'viz' });
          const out = await call('review_block', { blockId: 'viz', verdict: 'approve' });
          assert.equal(out.result.isError, false, out.result.content[0].text);
          c.text('Approved.');
        }),
    });
  } finally {
    fail.restore();
  }
  assert.equal(fail.failed(), 1, 'the copy’s write failed once');
  const first = formatMessage(f.asked().message);
  assert.doesNotMatch(first, /Couldn’t be read as a picture/, 'it isn’t said not to be a picture');
  assert.match(first, /Couldn’t be read just now: chart\.png/);
  const held = Object.values(seen.record ?? {})[0]?.held?.[0];
  assert.deepEqual(held?.omitted ?? [], [], 'its turn holds it as neither delivered nor named');
  assert.deepEqual(held?.later, ['chart.png'], 'but as one to come again');
  assert.equal(imageParts(seen.read).length, 1, 'the read tries again and gives the picture');
  assert.doesNotMatch(seen.read.result.content[0].text, /already/);
  const entry = (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'beta').at(-1);
  assert.equal(entry.pictures, 'received', 'the read in its turn gave it');
});

test('#2581 a copy that fails to write once is carried by the next turn, in which a verdict records received', async () => {
  const fail = failNextCopy();
  /** @type {any} */
  let f;
  try {
    f = await room({ 'chart.png': png(40, 30) });
  } finally {
    fail.restore();
  }
  assert.equal(fail.failed(), 1, 'the copy’s write failed once');
  // Its first turn said nothing on the review, so it still waits on beta’s word; its next turn carries what it lacks.
  await f.during('beta', async (/** @type {any} */ c) => {
    const out = await f.mcp(c, f.sb, 'review_block', { blockId: 'viz', verdict: 'approve' });
    assert.equal(out.result.isError, false, out.result.content[0].text);
    c.text('Approved.');
  });
  const next = f.turnsOf('beta').at(-1);
  assert.notEqual(next, f.asked(), 'a second turn ran');
  assert.deepEqual(
    (next.message.pictures?.given ?? []).map((/** @type {any} */ p) => p.name),
    ['chart.png'],
    'the next turn carries it',
  );
  const entry = (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'beta').at(-1);
  assert.equal(entry.pictures, 'received');
});

test('#2581 a picture with no size recorded is undecodable: named once with that why, and asked of its author', async () => {
  const f = await room({ 'chart.png': png(40, 30), 'b.png': png(30, 20) }, undefined, { author: 'gamma' });
  const it = f.item();
  arrange.setItem(f.rt, f.t.id, it.id, {
    files: it.files.map((/** @type {any} */ x) => (x.name === 'b.png' ? { ...x, width: undefined, height: undefined } : x)),
  });
  const text = await f.during('alpha', async (/** @type {any} */ c) => {
    const read = await f.mcp(c, f.sa, 'read_message', { id: 'viz' });
    c.text('Read.');
    return read.result.content[0].text;
  });
  assert.match(text, /Couldn’t be read as a picture: b\.png\. Ask its author for it in another format\./);
});

test('#2581 an SVG whose copy fails to write once is tried again too: the read gives its file to open', async () => {
  const fail = failNextCopy();
  /** @type {any} */
  const seen = {};
  /** @type {any} */
  let f;
  try {
    f = await room({ 'chart.png': png(40, 30), 'plan.svg': SVG }, undefined, {
      before: (adapter, { rt, sb }) =>
        adapter.queue('beta', async (/** @type {any} */ c) => {
          const { handleMcp } = await import('../server/mcp.mjs');
          const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_message', arguments: { id: 'viz' } } };
          seen.read = await handleMcp(rt, sb.id, call, new URL(c.mcpUrl).searchParams.get('turn'));
          c.text('Read.');
        }),
    });
  } finally {
    fail.restore();
  }
  assert.equal(fail.failed(), 1);
  const first = formatMessage(f.asked().message);
  assert.match(first, /Couldn’t be read just now: plan\.svg/);
  assert.match(seen.read.result.content[0].text, /- plan\.svg: \/.+\.svg/, 'the read gives the copy made since');
});

test('#2581 a copy that fails with no file system error code is logged as a fault, and still tried again; one with a code isn’t logged', async () => {
  const real = fs.promises.open;
  const logged = /** @type {any[]} */ ([]);
  const error = console.error;
  console.error = (...a) => logged.push(a);
  let mode = /** @type {'bug' | 'disk' | null} */ ('bug');
  // @ts-expect-error a stand-in that fails the next open of a temporary copy, once each way
  fs.promises.open = async (/** @type {any} */ path, /** @type {any[]} */ ...args) => {
    if (mode && String(path).endsWith('.tmp') && String(path).includes('.typed')) {
      const was = mode;
      mode = null;
      throw was === 'bug' ? new TypeError('a bug') : Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    }
    return real(path, ...args);
  };
  syncBuiltinESMExports();
  try {
    const f = await room({ 'chart.png': png(40, 30) });
    assert.match(formatMessage(f.asked().message), /Couldn’t be read just now: chart\.png/);
    assert.equal(logged.length, 1, 'the fault is logged');
    assert.match(String(logged[0][0]), /couldn’t make the typed copy of the review picture “chart\.png”/);
    assert.ok(logged[0][1] instanceof TypeError);
    mode = 'disk';
    const g = await room({ 'chart.png': png(40, 31) });
    assert.match(formatMessage(g.asked().message), /Couldn’t be read just now: chart\.png/);
    assert.equal(logged.length, 1, 'a full disk isn’t');
  } finally {
    console.error = error;
    fs.promises.open = real;
    syncBuiltinESMExports();
  }
});

test('#2581 a verdict in the turn whose only picture couldn’t be read records not-received (the quality review’s P1 1)', async () => {
  const fail = failNextCopy();
  /** @type {any} */
  let f;
  try {
    f = await room({ 'chart.png': png(40, 30) }, undefined, {
      before: (adapter, { rt, sb }) =>
        adapter.queue('beta', async (/** @type {any} */ c) => {
          const { handleMcp } = await import('../server/mcp.mjs');
          const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'review_block', arguments: { blockId: 'viz', verdict: 'approve' } } };
          const out = await handleMcp(rt, sb.id, call, new URL(c.mcpUrl).searchParams.get('turn'));
          assert.equal(out.result.isError, false, out.result.content[0].text);
          c.text('Approved.');
        }),
    });
  } finally {
    fail.restore();
  }
  assert.equal(fail.failed(), 1);
  const entry = (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'beta').at(-1);
  assert.equal(entry.verdict, 'approve', 'the verdict is kept');
  assert.equal(entry.pictures, 'not-received');
});
