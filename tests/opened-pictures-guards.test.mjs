// What keeps an opened picture off a reply (server/opened-pictures.mjs): one the agent didn’t make or wasn’t told would
// be shown, one that may be out of date, and one that comes too late.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { makes, opens, replyOf, turnOf } from './opened-pictures-room.mjs';
import { png } from './png.mjs';
import { room } from './review-pictures-room.mjs';
import { tempDir } from './temp-dirs.mjs';

test('a picture that is new on disk but that nothing the agent ran or wrote made stays off its reply', async () => {
  const { names } = await replyOf(async (f, ctx, file) => {
    ctx.toolUse({ id: 'wt', name: 'Bash', input: { command: 'git worktree add ../wt' } });
    await opens(f, ctx, file('icon.png', png(66, 40)), png(66, 40), { kept: false });
    // One named only once it was there, then one whose name is only part of a name.
    const logo = file('logo.png', png(67, 40), 5000);
    makes(ctx, 'logo.png');
    await opens(f, ctx, logo, png(67, 40), { kept: false });
    makes(ctx, 'big-dot.png');
    await opens(f, ctx, file('dot.png', png(58, 40)), png(58, 40), { kept: false });
    ctx.text('The bug is in parse().');
  });
  assert.deepEqual(names, []);
});

test('a picture written after a screenshot command or script is the agent’s, though neither names it, and one from before isn’t', async () => {
  const loop = { name: 'Bash', input: { command: 'for w in 390 1000; do chrome --screenshot=$D/w$w.png page.html; done' } };
  const script = { name: 'Write', input: { file_path: '/tmp/shot.mjs', content: 'await page.screenshot({ path: out });' } };
  for (const call of [loop, script]) {
    const { names } = await replyOf(async (f, ctx, file) => {
      const logo = file('logo.png', png(88, 40), 5000);
      ctx.toolUse({ id: 'shot', ...call });
      await opens(f, ctx, logo, png(88, 40), { kept: false });
      await opens(f, ctx, file('w390.png', png(89, 40)), png(89, 40));
      ctx.text('Done.');
    });
    assert.deepEqual(names, ['w390.png'], call.name);
  }
});

test('an agent that wasn’t told its pictures are shown has none on its reply', async () => {
  const { names } = await replyOf(
    async (f, ctx, file) => {
      makes(ctx, 'page.png');
      await opens(f, ctx, file('page.png', png(68, 40)), png(68, 40), { kept: false });
      ctx.text('Done.');
    },
    { told: false },
  );
  assert.deepEqual(names, []);
});

test('an agent stays told for its harness’s session, until a compaction or another session', async () => {
  const f = await room();
  const dir = tempDir('pb-opened-');
  let n = 90;
  const look = (/** @type {(ctx: any) => void} */ first, /** @type {boolean} */ kept) =>
    f.during('alpha', async (/** @type {any} */ ctx) => {
      first(ctx);
      const [name, bytes] = [`p${++n}.png`, png(n, 40)];
      makes(ctx, name);
      writeFileSync(join(dir, name), bytes);
      await opens(f, ctx, join(dir, name), bytes, { kept });
      ctx.text('Done.');
      return Boolean(ctx.browser);
    });
  await look((ctx) => {
    ctx.saveState({ claudeSessionId: 'one' });
    ctx.picturesTold();
  }, true);
  assert.equal(await look(() => {}, true), false, 'told once: the line isn’t due again');
  await look((ctx) => ctx.compaction({ kept: 1, total: 2, summary: 's' }), false);
  await look((ctx) => ctx.picturesTold(), true);
  await look((ctx) => ctx.saveState({ claudeSessionId: 'two' }), false);
});

test('a look sent in one message with an edit after it is from before the edit, so it’s dropped', async () => {
  const { names } = await replyOf(async (_f, ctx, file) => {
    makes(ctx, 'page.png');
    const path = file('page.png', png(83, 40));
    ctx.toolUse({ id: 'read', name: 'Read', input: { file_path: path } });
    ctx.toolUse({ id: 'edit', name: 'Edit', input: { file_path: 'page.css' } });
    ctx.toolResult({ id: 'read', pictures: [png(83, 40).toString('base64')] });
    await setTimeout(60);
    ctx.text('Done.');
  });
  assert.deepEqual(names, []);
});

/** The room’s next store of bytes waits for `until`. @param {any} f @param {Promise<unknown>} until */
function slowStore(f, until) {
  const put = f.rt.blobs.put.bind(f.rt.blobs);
  f.rt.blobs.put = async (/** @type {Buffer} */ bytes, /** @type {any} */ o) => {
    f.rt.blobs.put = put;
    await until;
    return put(bytes, o);
  };
}

test('of two looks at one file, the later call’s picture is shown, whichever is stored last', async () => {
  const [v1, v2] = [png(84, 40), png(85, 40)];
  const { f, reply } = await replyOf(async (f, ctx, file) => {
    /** @type {() => void} */ let go = () => {};
    slowStore(
      f,
      new Promise((ok) => {
        go = () => ok(null);
      }),
    );
    makes(ctx, 'page.png');
    await opens(f, ctx, file('page.png', v1), v1, { kept: false });
    await opens(f, ctx, file('page.png', v2), v2);
    go();
    await setTimeout(60);
    ctx.text('Done.');
  });
  assert.deepEqual(await f.rt.blobs.get(f.rt.s.files[reply.attachments[0].fileId].sha256), v2);
});

test('a picture from before a command, stored after the next look’s, doesn’t join it, and the rest keep the order they were opened in', async () => {
  const { names } = await replyOf(async (f, ctx, file) => {
    /** @type {() => void} */ let go = () => {};
    const until = new Promise((ok) => {
      go = () => ok(null);
    });
    makes(ctx, 'old.png');
    slowStore(f, until);
    await opens(f, ctx, file('old.png', png(55, 40)), png(55, 40), { kept: false });
    makes(ctx, 'first.png', 'second.png');
    slowStore(f, setTimeout(150));
    await opens(f, ctx, file('first.png', png(56, 40)), png(56, 40), { kept: false });
    await opens(f, ctx, file('second.png', png(57, 40)), png(57, 40));
    await setTimeout(150); // until the first is stored
    go();
    await setTimeout(60);
    ctx.text('Done.');
  });
  assert.deepEqual(names, ['first.png', 'second.png']);
});

test('a picture still being stored as an edit comes, or as the turn ends, is dropped with its bytes', async () => {
  for (const how of ['edit', 'end']) {
    /** @type {() => void} */ let go = () => {};
    const until = new Promise((ok) => {
      go = () => ok(null);
    });
    const { f, names } = await replyOf(async (f, ctx, file) => {
      slowStore(f, until);
      makes(ctx, 'page.png');
      await opens(f, ctx, file('page.png', png(86, 40)), png(86, 40), { kept: false });
      ctx.text('Done.');
      if (how === 'end') return;
      ctx.toolUse({ id: 'edit', name: 'Edit', input: { file_path: 'page.css' } });
      go();
      await setTimeout(60);
    });
    const settled = new Promise((ok) => {
      const settle = f.rt.blobs.settle.bind(f.rt.blobs);
      f.rt.blobs.settle = (/** @type {any[]} */ list, /** @type {boolean} */ keep) => {
        ok([list.length, keep]);
        return settle(list, keep);
      };
    });
    go();
    if (how === 'end') assert.deepEqual(await Promise.race([settled, setTimeout(2000, 'kept')]), [1, false], 'its bytes are let go');
    assert.deepEqual(names, [], how);
  }
});

test('a picture a block of the turn shows isn’t on the reply too', async () => {
  const chart = png(40, 30);
  const { names } = await replyOf(async (f, ctx, file) => {
    makes(ctx, 'chart.png');
    await opens(f, ctx, file('chart.png', chart), chart);
    const r = await f.mcp(ctx, f.sa, 'show_block', { block: f.block(undefined, ['chart.png'], 'rev2') });
    assert.equal(r.result.isError, false, r.result.content[0].text);
    ctx.text('Please review.');
  });
  assert.deepEqual(names, []);
});

test('a turn on a host, or one that summarizes, keeps no picture', async () => {
  for (const field of ['remote', 'summarizeTo']) {
    const { names } = await replyOf(async (f, ctx, file) => {
      makes(ctx, 'page.png');
      const turn = turnOf(f);
      const was = turn[field];
      turn[field] = { hostId: 'h1' };
      await opens(f, ctx, file('page.png', png(87, 40)), png(87, 40), { kept: false });
      turn[field] = was;
      ctx.text('Done.');
    });
    assert.deepEqual(names, [], field);
  }
});
