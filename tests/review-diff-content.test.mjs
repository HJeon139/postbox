// A review’s content is the whole current text, never a diff of it (#2225): Postbox draws the diff from previous to
// content itself, so show_block and update_block refuse a unified diff given as content, and say what to send.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { hostShowRefusal, hostUpdateRefusal } from '../shared/block-updates.mjs';
import { LIMITS } from '../shared/limits.mjs';
import { diffLineOf, validateSent } from '../shared/review-content.mjs';
import * as arrange from './arrange.mjs';
import { assertLinear } from './growth.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** An adapter that runs one scripted step per turn and keeps what each tool call returned. */
class ScriptedAdapter {
  name = 'mock';
  next = [];
  results = [];
  async folderFor() {
    return null;
  }
  fork() {}
  async deliver(_session, _message, ctx) {
    const step = this.next.shift();
    if (step) this.results.push(await step(ctx));
  }
}

/** @researcher, who makes each call in a turn of its own. @param {[string, any][]} calls  [tool, args] pairs */
async function run(calls) {
  const store = new Store(null);
  const adapter = new ScriptedAdapter();
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(adapter),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const p = rt.createPersona({ handle: 'researcher' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
  arrange.agentIn(rt, t.id, 'researcher');
  for (const [tool, args] of calls) {
    adapter.next.push((c) => c.tools[tool](args));
    rt.sendMessage(t.id, { text: '@researcher go' });
    for (let i = 0; i < 100 && arrange.liveTurns(rt); i++) await sleep(5);
    await sleep(5);
  }
  const blocks = store.pending.items(t.id).filter((x) => x.kind === 'block');
  return { results: adapter.results, blocks };
}

const DIFF = ['--- a/plan.md', '+++ b/plan.md', '@@ -1,3 +1,4 @@', ' # Plan', '-We ship Monday.', '+We ship Tuesday.', '+', '+Then we test.'].join('\n');
const PLAN = ['# Plan', '', 'We ship Tuesday.', '', 'Then we test.'].join('\n');
const review = (fields) => ({ id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', ...fields });
const code = (content, fields = {}) => review({ format: 'code', content, ...fields });
const markdown = (content) => review({ format: 'markdown', content });

for (const format of ['code', 'markdown'])
  test(`show_block refuses a ${format} review whose content is a diff, and says to send the whole text`, async () => {
    const { results, blocks } = await run([['show_block', { block: review({ format, content: DIFF }) }]]);
    assert.equal(results[0].ok, false);
    assert.match(results[0].message, /^The block wasn’t shown: This review’s content is a diff \(“--- a\/plan\.md”\)/);
    assert.match(results[0].message, /whole current text/);
    assert.match(results[0].message, /previous/);
    assert.equal(blocks.length, 0, 'nothing is shown');
  });

test('update_block refuses a diff as a review’s new content, and the draft stays', async () => {
  const { results, blocks } = await run([
    ['show_block', { block: markdown(PLAN) }],
    ['update_block', { block: markdown(DIFF) }],
  ]);
  assert.equal(results[0].ok, true);
  assert.equal(results[1].ok, false);
  assert.match(results[1].message, /^The update was invalid and wasn’t applied: This review’s content is a diff/);
  assert.equal(blocks[0].block.content, PLAN);
});

test('a withdraw or an outcome echoing a review with a diff as content goes through, on Postbox and on a host', async () => {
  const withdraw = { ...markdown(DIFF), withdraw: 'The plan is stale.' };
  assert.equal(hostUpdateRefusal(withdraw), null);
  assert.equal(hostUpdateRefusal({ ...markdown(DIFF), outcome: 'Filed as #1' }), null);
  const { results, blocks } = await run([
    ['show_block', { block: markdown(PLAN) }],
    ['update_block', { block: withdraw }],
  ]);
  assert.deepEqual(
    results.map((r) => r.ok),
    [true, true],
  );
  assert.ok(blocks[0].closed, 'the review is withdrawn');
});

test('the whole text with the old one as previous is the way to show changes', async () => {
  const { results, blocks } = await run([
    ['show_block', { block: markdown('# Plan\n\nWe ship Monday.') }],
    ['update_block', { block: review({ format: 'markdown', content: PLAN, previous: '# Plan\n\nWe ship Monday.' }) }],
  ]);
  assert.deepEqual(
    results.map((r) => r.ok),
    [true, true],
  );
  assert.equal(blocks[0].block.content, PLAN);
});

test('a diff is known by how it starts: git’s or svn’s header, a ---/+++ pair, or a hunk header with or without counts', () => {
  const sha = '0123456789abcdef0123456789abcdef01234567';
  const starts = [
    'diff --git a/x b/x',
    `commit ${sha}`,
    `From ${sha} Mon Sep 17 00:00:00 2001`,
    'Index: x\n====',
    '--- a/x\n+++ b/x',
    '@@ -1 +1 @@',
    '@@ -1,2 +1,3 @@ function f() {',
  ];
  for (const start of starts)
    for (const content of [`${start}\n-a\n+b`, `\n\n${start}\r\n-a\r\n+b`]) {
      assert.ok(diffLineOf(code(content)), `code: ${JSON.stringify(content)}`);
      assert.ok(diffLineOf(markdown(content)), `markdown: ${JSON.stringify(content)}`);
    }
  // A Markdown document with a bare hunk anywhere outside a fence is a diff too.
  assert.equal(diffLineOf(markdown('# Changes\n\nHere they are:\n\n@@ -1 +1 @@\n-a\n+b')), '@@ -1 +1 @@');
  // “---” alone is a rule, and a “---” line without its “+++” line isn’t a diff.
  assert.equal(diffLineOf(markdown('---\ntitle: Plan\n---\n# Plan')), null);
  assert.equal(diffLineOf(code('--- a/x\nnot a new side')), null);
  // svn’s “Index:” needs its “====” line, and a commit line its whole hash.
  assert.equal(diffLineOf(markdown('Index: the terms, A to Z\n\nApple, 3')), null);
  assert.equal(diffLineOf(code('commit abc123 is the fix')), null);
});

test('a code review of a patch file itself still shows, by its language or its file name', () => {
  for (const fields of [{ language: 'diff' }, { language: 'Patch' }, { filename: 'fix.patch' }, { filename: 'x.DIFF' }, { filename: 'x.rej' }])
    assert.equal(validateSent(code(DIFF, fields)).ok, true, JSON.stringify(fields));
  // The exception is a code review’s: a Markdown review isn’t a patch file, whatever it says.
  assert.ok(diffLineOf(review({ format: 'markdown', content: DIFF, language: 'diff', filename: 'x.patch' })));
});

test('source with a diff in it, and Markdown that quotes one in a fence, still show', () => {
  // Postbox’s own test, whose fixtures hold hunk headers, as code.
  assert.equal(diffLineOf(code(readFileSync('tests/diff-added-lines.test.mjs', 'utf8'), { language: 'js' })), null);
  // A Markdown document reviewed as code, whose usage section shows a diff.
  assert.equal(diffLineOf(code('# Usage\n\n```diff\n@@ -1 +1 @@\n-a\n+b\n```\n', { language: 'markdown' })), null);
  assert.equal(diffLineOf(code(`const fixture = \`\n${DIFF}\n\`;`, { language: 'js' })), null);
  for (const [open, close] of [
    ['```diff', '```'],
    ['~~~', '~~~'],
    ['> ```', '> ```'],
    ['- ```', '  ```'],
  ])
    assert.equal(diffLineOf(markdown(`# The change\n\n${open}\n${DIFF}\n${close}\n\nApprove it?`)), null, open);
  // An unclosed fence runs to the end, as the page draws it.
  assert.equal(diffLineOf(markdown(`# The change\n\n\`\`\`\n${DIFF}`)), null);
});

test('a code review’s fences are its own text, so a hunk inside one isn’t read as Markdown’s', () => {
  assert.equal(diffLineOf(code(`\`\`\`\n${DIFF}\n\`\`\``)), null);
  assert.equal(diffLineOf(code(`\`\`\`\n\`\`\`\n${DIFF}`)), null);
});

test('a code review with no content is refused for that, not for a diff', () => {
  const v = validateSent(review({ format: 'code' }));
  assert.equal(v.ok, false);
  assert.deepEqual(v.ok ? [] : v.errors, ['A code review needs content.']);
});

test('a block that is invalid and holds a diff gets both reasons, and keeps the catalog’s fallback', () => {
  const v = validateSent({ ...code(DIFF), fallback: undefined });
  assert.equal(v.ok, false);
  if (v.ok) return;
  assert.equal(v.errors.length, 2);
  assert.match(v.errors[0], /fallback/);
  assert.match(v.errors[1], /^This review’s content is a diff/);
  assert.equal(v.fallback, 'This block couldn’t be shown, and it didn’t include a text version.');
  // A block valid but for its diff keeps its own fallback.
  const own = validateSent(code(DIFF));
  assert.equal(own.ok ? null : own.fallback, 'The plan');
});

test('the line a refusal quotes is cut at 80 characters', () => {
  const long = `@@ -1,2 +1,3 @@ ${'x'.repeat(100)}`;
  const v = validateSent(code(`${long}\n-a\n+b`));
  assert.ok(!v.ok && v.errors[0].includes(`(“${long.slice(0, 79)}…”)`), v.ok ? 'shown' : v.errors[0]);
});

test('an app review’s content is never shown, so it isn’t checked', () => {
  assert.equal(diffLineOf(review({ format: 'app', appId: 'a', content: DIFF })), null);
});

test('a remote host refuses a diff as a review’s content in the call, in Postbox’s words', () => {
  assert.match(String(hostShowRefusal(code(DIFF))), /^The block wasn’t shown: This review’s content is a diff/);
  assert.match(String(hostUpdateRefusal(markdown(DIFF))), /^The update was invalid and wasn’t applied: This review’s content is a diff/);
  assert.equal(hostShowRefusal(code(DIFF, { filename: 'fix.patch' })), null);
});

test('a long run of fence characters is checked in linear time', async () => {
  // A linear walk takes milliseconds; a backtracking pattern took seconds on these, at LIMITS.longText.
  for (const [what, of] of /** @type {[string, (n: number) => string][]} */ ([
    ['backticks', (n) => '`'.repeat(n)],
    ['tildes', (n) => '~'.repeat(n)],
    ['fence lines', (n) => '```\n'.repeat(n / 4)],
    ['backticks after a heading', (n) => `# x\n${'`'.repeat(n - 4)}`],
  ])) {
    const check = (/** @type {number} */ n) => {
      const block = markdown(of(n));
      return () => diffLineOf(block);
    };
    await assertLinear(`a run of ${what}`, check, LIMITS.longText / 10);
  }
});
