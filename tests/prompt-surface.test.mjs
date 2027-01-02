import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BOILERPLATES } from '../server/seed.mjs';
import { render } from '../tools/prompt-surface.mjs';

/** Every file under a folder, relative to it, with its text. */
function filesOf(dir, at = '') {
  return readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesOf(dir, join(at, e.name)) : [[join(at, e.name), readFileSync(join(dir, at, e.name), 'utf8')]],
  );
}

test('the prompt surface renders the same files twice, so a diff of two renders is only what changed', () => {
  const [a, b] = [mkdtempSync(join(tmpdir(), 'pb-surface-')), mkdtempSync(join(tmpdir(), 'pb-surface-'))];
  try {
    render(a);
    render(b);
    assert.deepEqual(filesOf(a), filesOf(b));
  } finally {
    rmSync(a, { recursive: true, force: true });
    rmSync(b, { recursive: true, force: true });
  }
});

test('it renders what agents read: the guide, the tools, each boilerplate’s instructions, and the repo’s AGENTS.md', () => {
  const out = mkdtempSync(join(tmpdir(), 'pb-surface-'));
  try {
    render(out);
    const files = new Map(filesOf(out));
    assert.match(files.get('scan/guide.md') ?? '', /^You are @agent, an agent in Postbox/);
    assert.match(files.get('scan/queued-messages.md') ?? '', /2 messages arrived[\s\S]*@reviewer[\s\S]*the person/);
    assert.match(files.get('scan/mcp-tools.md') ?? '', /## show_block\n\nShow a catalog block/);
    for (const b of BOILERPLATES) {
      const handle = b.name.toLowerCase().replace(/[^a-z0-9-]/g, '');
      if (b.instructions) assert.ok(files.get(`scan/personas/boilerplate-${handle}.md`)?.includes(b.instructions.trim()), b.name);
      assert.ok(files.has(`agents/boilerplate-${handle}.md`), b.name);
    }
    assert.ok(files.has('scan/repo/AGENTS.md'));
    // The limits the guide interpolates are filled in, not left as code.
    assert.doesNotMatch(files.get('scan/mcp-tools.md') ?? '', /\$\{/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('it renders turn facts for a shell agent in a repository, with and without headroom, so the scan sees the review and headroom text', () => {
  const out = mkdtempSync(join(tmpdir(), 'pb-surface-'));
  try {
    render(out);
    const files = new Map(filesOf(out));
    const own = files.get('scan/turn-facts-repo.md') ?? '';
    const cross = files.get('scan/turn-facts-repo-headroom.md') ?? '';
    assert.match(own, /^## Before you hand a change over as finished/m);
    assert.match(own, /: a teammate here, or a fresh one from start_agent\./);
    assert.doesNotMatch(own, /Choose by headroom:/);
    assert.match(cross, /^## Before you hand a change over as finished/m);
    assert.match(cross, /if none of the others can run one now, leave harness out and say so/);
    assert.match(cross, /Choose by headroom: the share of each one’s quota used, as it last reported it\./);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('#2987 it renders turn facts in a room that keeps files, so the scan sees the line that names them', () => {
  const out = mkdtempSync(join(tmpdir(), 'pb-surface-'));
  try {
    render(out);
    const facts = new Map(filesOf(out)).get('scan/turn-facts.md') ?? '';
    assert.match(facts, /^This conversation keeps 3 files, its assets: `brief\.md` \(as_sample02\), .*list_assets lists them all\.$/m);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('it refuses a folder that isn’t empty, rather than mix two renders', () => {
  const out = mkdtempSync(join(tmpdir(), 'pb-surface-'));
  try {
    render(out);
    assert.throws(() => render(out), /isn’t empty/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
