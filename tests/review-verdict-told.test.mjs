// A reviewer that gave a verdict without a review’s pictures hears so in review_block’s answer: which it lacked, and the
// read that gives them (designs/architecture/review-pictures.md, “The verdict’s flag”). Its author alone was told, so a
// reviewer could go on to say what a picture shows having had only its name. The verdict stands either way.

import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { picturesOf } from '../server/review-picture-files.mjs';
import { png } from './png.mjs';
import { hostCall, names, roomOf, turnsUpTo } from './review-pictures-asks-room.mjs';
import { imageParts, room, sized } from './review-pictures-room.mjs';

const textOf = (/** @type {any} */ out) => out.result.content[0].text;
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');
const TOLD = /You hadn’t received/;
/** The reads an answer suggests, as the arguments an agent would copy from it. @param {string} text @returns {any[]} */
const suggested = (text) => [...text.matchAll(/read_message \{ (.*?) \}/g)].map(([, args]) => JSON.parse(`{${args.replace(/(\w+): /g, '"$1": ')}}`));
/** Removes the review’s files, and beside them the typed copies turns made. @param {any} f */
const lose = (f) => rm(dirname(dirname(picturesOf(f.rt.assets, f.t.id, f.item())[0].from)), { recursive: true });

/**
 * gamma shows a review that requires beta; alpha, whom it doesn’t ask, so no turn of its carries the pictures, runs
 * `step` in one turn. @param {any} figures @param {(call: (name: string, args: any) => Promise<any>, f: any) => Promise<void>} step
 * @param {any} [capabilities]
 */
async function unasked(figures, step, capabilities) {
  const f = await room(figures, capabilities, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    await step((name, args) => f.mcp(c, f.sa, name, args), f);
    c.text('Done.');
  });
  return (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'alpha').at(-1);
}

test('a verdict given without the picture says so to its reviewer, and the read it names gives it, in the same turn', async () => {
  const entry = await unasked(undefined, async (call, f) => {
    const sent = await call('review_block', { blockId: 'viz', verdict: 'approve' });
    assert.equal(sent.result.isError, false, 'the verdict is taken');
    const read = `read_message { id: "${f.item().id}", version: 1, pictures: ["chart.png"] } gives it`;
    assert.match(textOf(sent), /^Sent your review of @gamma’s viz \(revision 1\)\./, 'after what its review did');
    assert.ok(textOf(sent).includes(`You hadn’t received chart.png, so your verdict is recorded as given without it. ${read}`), textOf(sent));
    assert.equal((f.item().reviews ?? []).at(-1).pictures, 'not-received');
    const got = await call('read_message', { id: f.item().id, pictures: ['chart.png'] });
    assert.equal(imageParts(got).length, 1);
    const again = await call('review_block', { blockId: 'viz', verdict: 'request_changes', comments: [{ line: 1, text: 'The bars are wrong.' }] });
    assert.equal(again.result.isError, false, 'and it can change its verdict');
    assert.doesNotMatch(textOf(again), TOLD);
  });
  assert.equal(entry.verdict, 'request_changes');
  assert.equal(entry.pictures, 'received');
});

test('it names only the pictures its reviewer lacked', async () => {
  // Each just over half of a turn’s bytes (REVIEW_PICTURES.bytes): a read gives one, and leaves the other.
  const big = 1.4 * 1024 * 1024;
  await unasked({ 'a.png': sized(big, 0x40), 'b.png': sized(big, 0xc0) }, async (call) => {
    assert.equal(imageParts(await call('read_message', { id: 'viz' })).length, 1);
    const sent = textOf(await call('review_block', { blockId: 'viz', verdict: 'approve' }));
    assert.match(sent, /You hadn’t received b\.png, so your verdict is recorded as given without it\./);
    assert.match(sent, /pictures: \["b\.png"\]/);
  });
});

test('it names each of several, and says them as several', async () => {
  await unasked({ 'a.png': png(40, 30), 'b.png': png(30, 20) }, async (call) => {
    const sent = textOf(await call('review_block', { blockId: 'viz', verdict: 'approve' }));
    assert.match(sent, /You hadn’t received a\.png, b\.png, so your verdict is recorded as given without them\./);
    assert.match(sent, /gives them, in its answer or with your next turn\. Look before you say what they show/);
  });
});

test('with the picture’s file gone, the answer says it couldn’t be read just now, and suggests no read', async () => {
  const entry = await unasked(undefined, async (call, f) => {
    await lose(f);
    const sent = textOf(await call('review_block', { blockId: 'viz', verdict: 'approve' }));
    assert.match(sent, /You hadn’t received chart\.png.* Postbox couldn’t read chart\.png just now\. Don’t say what it shows until you’ve seen it\.$/);
    assert.doesNotMatch(sent, /No read gives you/, 'its file may be readable again later');
    assert.deepEqual(suggested(sent), []);
  });
  assert.equal(entry.verdict, 'approve', 'the verdict is kept');
});

test('a reviewer that had the pictures, as images or as files to open, or gave no verdict, hears nothing of it', async () => {
  const read = async (/** @type {any} */ call) => {
    await call('read_message', { id: 'viz' });
    assert.doesNotMatch(textOf(await call('review_block', { blockId: 'viz', verdict: 'approve' })), TOLD);
  };
  assert.equal((await unasked(undefined, read)).pictures, 'received');
  assert.equal((await unasked({ 'plan.svg': SVG }, read)).pictures, 'files-given');
  const comment = await unasked(undefined, async (call) => {
    assert.doesNotMatch(textOf(await call('review_block', { blockId: 'viz', comments: [{ line: 1, text: 'A thought.' }] })), TOLD);
  });
  assert.equal(comment.verdict, undefined);
});

test('the read it suggests gives the picture its verdict was on, though the author replaced it since', async () => {
  const first = png(40, 30);
  await unasked({ 'chart.png': first }, async (call, f) => {
    const sent = textOf(await call('review_block', { blockId: 'viz', verdict: 'approve' }));
    await writeFile(join(f.root, 'work', 'figs', 'chart.png'), png(30, 20));
    const edited = await f.edit('revision 2 ![c](figs/chart.png)', ['chart.png']);
    assert.equal(edited.result.isError, false, textOf(edited));
    assert.equal(f.item().revision, 2);
    const [read] = suggested(sent);
    const got = imageParts(await call('read_message', read));
    assert.equal(got.length, 1);
    assert.ok(Buffer.from(got[0].data, 'base64').equals(first), 'the picture of revision 1, not its replacement');
  });
});

/**
 * alpha approves the review on a host whose agent sees no picture in a tool’s answer, and does every read the answer
 * suggests: the answer, and what each turn that started since carried. @param {{ gone?: boolean, figures?: any }} o
 */
async function onHost({ gone = false, figures = undefined }) {
  const f = await roomOf(figures);
  const before = f.turnsOf('alpha').length;
  if (gone) await lose(f);
  const sent = await f.during('alpha', async (/** @type {any} */ c) => {
    const text = await hostCall(f, 'review_block', { blockId: 'viz', verdict: 'approve' });
    for (const args of suggested(text)) await hostCall(f, 'read_message', args);
    c.text('Done.');
    return text;
  });
  await turnsUpTo(f, before + 3);
  return {
    sent,
    turns: f
      .turnsOf('alpha')
      .slice(before + 1)
      .map(names),
    entry: (f.item().reviews ?? []).at(-1),
  };
}

test('on a host, following the answer starts one turn with the picture, and none when its file is gone', async () => {
  assert.deepEqual((await onHost({})).turns, [['chart.png']]);
  const { sent, turns, entry } = await onHost({ gone: true });
  assert.deepEqual(turns, [], 'no turn starts for a picture that can’t come');
  assert.match(sent, /You hadn’t received chart\.png/);
  assert.equal(entry.verdict, 'approve', 'the verdict is kept');
});

test('on a host, it suggests a read of the pictures that can come, and says why another can’t', async () => {
  const { sent, turns } = await onHost({ figures: { 'chart.png': png(40, 30), 'plan.svg': SVG } });
  assert.match(sent, /You hadn’t received chart\.png, plan\.svg/);
  assert.deepEqual(
    suggested(sent).map((r) => r.pictures),
    [['chart.png']],
  );
  assert.match(
    sent,
    /No read gives you plan\.svg\. Don’t say what it shows until you’ve seen it\. Not sent, as models take only PNG, JPEG, GIF and WebP: plan\.svg/,
  );
  assert.deepEqual(turns, [['chart.png']]);
});

test('an agent whose turn may open only files it was let read at its start gets no read of a picture that read can’t give', async () => {
  // Kiro’s and Antigravity’s capabilities here: each opens a file with its own tool, within what its turn was let read.
  for (const capabilities of [{}, { images: true }]) {
    const f = await room({ 'chart.png': png(40, 30), 'plan.svg': SVG }, capabilities, { author: 'gamma' });
    const before = f.turnsOf('alpha').length;
    const { sent, read } = await f.during('alpha', async (/** @type {any} */ c) => {
      const answer = textOf(await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', verdict: 'approve' }));
      const got = [];
      for (const args of suggested(answer)) got.push(...imageParts(await f.mcp(c, f.sa, 'read_message', args)));
      c.text('Done.');
      return { sent: answer, read: got };
    });
    await turnsUpTo(f, before + 2);
    assert.deepEqual(
      suggested(sent).map((r) => r.pictures),
      [['chart.png']],
      sent,
    );
    assert.match(sent, /No read gives you plan\.svg\. Don’t say what it shows until you’ve seen it\. Your turn may open only the files Postbox let it read/);
    // Kiro’s next turn, started for the other picture, can name this one’s file.
    assert.doesNotMatch(sent, /no route/);
    const later = f.turnsOf('alpha').slice(before + 1);
    assert.equal(read.length + later.length, 1, 'the read it suggests gives the other, in its answer or with one turn');
  }
});
