// #2975, part 1: a card’s diagrams are checked with Mermaid’s own parser when its agent shows or updates it
// (server/block-diagrams.mjs). One that can’t be drawn refuses the call, which names the field, the diagram, its line
// and Mermaid’s words, and the card isn’t shown, so no reviewer gets a broken one. The broken source is the one a
// design review was approved with: a “;” in a Note line ends the statement, so Mermaid stops at line 7.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useParser } from '../server/diagram-parse.mjs';
import { choice, review, settle, setup, turn } from './blocks-fixture.mjs';

const fence = (/** @type {string} */ src) => `\`\`\`mermaid\n${src}\n\`\`\``;
const NOTE = '  Note over S: waits (5 s); each retry doubles';
const BROKEN = [
  'sequenceDiagram',
  '  participant A as Agent',
  '  participant S as Server',
  '  A->>S: show_block',
  '  S-->>A: refused',
  '  A->>S: fixed',
  NOTE,
  '  S-->>A: shown',
].join('\n');
const FIXED = BROKEN.replace('; each', ', each');
const GOOD = 'flowchart TD\n  A[Plan] --> B[Build]';
const draft = (/** @type {string} */ diagram) => `# Design\n\n${fence(GOOD)}\n\nThe retry:\n\n${fence(diagram)}\n`;
const blocks = (/** @type {any} */ store, /** @type {string} */ id) => store.items(id).filter((/** @type {any} */ i) => i.kind === 'block');

/** What the refusal must say, so its author can fix it without asking: the field, the diagram, its line, and why. */
function assertNamesTheFault(/** @type {any} */ r, /** @type {string} */ field, /** @type {number} */ n) {
  assert.equal(r.ok, false, r.message);
  assert.match(r.message, new RegExp(`diagram ${n} in its ${field}`), r.message);
  assert.ok(r.message.includes(`line 7 (“${NOTE.trim()}”)`), r.message);
  assert.match(r.message, /Mermaid said: “Parse error on line 7:/, r.message);
  assert.match(r.message, /A “;” ends a statement in Mermaid/, r.message);
}

test('show_block with a review whose diagram Mermaid can’t parse is refused with the diagram and its line, and shows nothing', async () => {
  const { rt, store, t, adapter } = setup();
  const r = await turn(rt, adapter, t, (tools) => tools.show_block({ block: { ...review, content: draft(BROKEN) } }));
  assertNamesTheFault(r, 'content', 2);
  assert.match(r.message, /^Block issue-agents-rail wasn’t shown/);
  assert.match(r.message, /call show_block again/);
  assert.equal(blocks(store, t.id).length, 0, 'no card was shown');
});

test('the same review with the diagram fixed is shown', async () => {
  const { rt, store, t, adapter } = setup();
  const r = await turn(rt, adapter, t, (tools) => tools.show_block({ block: { ...review, content: draft(FIXED) } }));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.message, 'Shown block issue-agents-rail.');
  assert.equal(blocks(store, t.id).length, 1);
});

test('update_block with a revision whose diagram Mermaid can’t parse is refused, and the card stays as it was', async () => {
  const { rt, store, t, adapter } = setup();
  await turn(rt, adapter, t, (tools) => tools.show_block({ block: { ...review, content: draft(FIXED) } }));
  const r = await turn(rt, adapter, t, (tools) => tools.update_block({ block: { ...review, content: draft(BROKEN) } }));
  assertNamesTheFault(r, 'content', 2);
  assert.match(r.message, /^The update to block issue-agents-rail wasn’t made/);
  assert.match(r.message, /call update_block again/);
  const [it] = blocks(store, t.id);
  assert.equal(it.block.content, draft(FIXED), 'its content is the one shown');
  assert.equal(it.revision ?? 1, 1, 'no new revision');
});

test('each other field a card draws as Markdown is checked: body, prompt, statement, fallback and a review comment', async () => {
  const { rt, store, t, adapter } = setup();
  const bad = `Before.\n\n${fence(BROKEN)}`;
  const cards = [
    ['body', { id: 'c1', type: 'card', version: 1, fallback: 'A card', body: bad }],
    ['prompt', { ...choice, id: 'c2', prompt: bad }],
    ['prompt', { id: 'c3', type: 'form', version: 1, fallback: 'A form', prompt: bad, fields: [{ id: 'f', label: 'Name', kind: 'text' }] }],
    ['statement', { id: 'c4', type: 'confirm', version: 1, fallback: 'A confirm', statement: bad, confirmLabel: 'Delete it' }],
    ['fallback', { ...choice, id: 'c5', fallback: bad }],
    ['comment in thread “t1”', { ...review, id: 'c6', threads: [{ id: 't1', line: 1, status: 'open', comments: [{ author: '@critic', text: bad }] }] }],
  ];
  for (const [field, block] of cards) {
    const r = await turn(rt, adapter, t, (tools) => tools.show_block({ block }));
    assertNamesTheFault(r, String(field), 1);
  }
  assert.equal(blocks(store, t.id).length, 0, 'none was shown');
});

test('the refusal says whoever reads it sees Mermaid’s error only where the page draws diagrams, and the source elsewhere', async () => {
  const { rt, t, adapter } = setup();
  const bad = fence(BROKEN);
  const drawn = [
    ['content', { ...review, id: 'd1', content: bad }],
    ['comment in thread “t1”', { ...review, id: 'd2', threads: [{ id: 't1', line: 1, status: 'open', comments: [{ author: '@critic', text: bad }] }] }],
  ];
  for (const [field, block] of drawn) {
    const r = await turn(rt, adapter, t, (tools) => tools.show_block({ block }));
    assert.ok(r.message.includes(`in its ${field}, line 7 (“${NOTE.trim()}”), so whoever reads it would see Mermaid’s error in its place.`), r.message);
  }
  const shownAsSource = [
    ['body', { id: 's1', type: 'card', version: 1, fallback: 'A card', body: bad }],
    ['fallback', { ...choice, id: 's2', fallback: bad }],
  ];
  for (const [field, block] of shownAsSource) {
    const r = await turn(rt, adapter, t, (tools) => tools.show_block({ block }));
    assert.ok(
      r.message.includes(
        `in its ${field}, line 7 (“${NOTE.trim()}”). That field shows a diagram’s source for now, so whoever reads it gets source that won’t draw.`,
      ),
      r.message,
    );
    assert.doesNotMatch(r.message, /Mermaid’s error in its place/, r.message);
  }
});

test('an outcome and a comment sent by update_block are checked too', async () => {
  const { rt, store, t, adapter } = setup();
  await turn(rt, adapter, t, (tools) => tools.show_block({ block: choice }));
  const [shown] = blocks(store, t.id);
  rt.act(t.id, shown.id, 'choose', { selected: ['issue'] });
  await settle(rt);
  const outcome = await turn(rt, adapter, t, (tools) => tools.update_block({ block: { id: choice.id, outcome: `Filed.\n\n${fence(BROKEN)}` } }));
  assertNamesTheFault(outcome, 'outcome', 1);
  assert.equal(store.item(t.id, shown.id).block.outcome, undefined, 'no outcome recorded');
  await turn(rt, adapter, t, (tools) => tools.show_block({ block: review }));
  const threads = [{ id: 't9', line: 1, status: 'open', comments: [{ text: fence(BROKEN) }] }];
  const comment = await turn(rt, adapter, t, (tools) => tools.update_block({ block: { id: review.id, threads } }));
  assertNamesTheFault(comment, 'comment in thread “t9”', 1);
  assert.equal(blocks(store, t.id).at(-1).threads?.length ?? 0, 0, 'no thread started');
});

test('with front matter, a directive or a comment above a diagram, the refusal quotes the line Mermaid means', async () => {
  const { rt, t, adapter } = setup();
  const cases = [
    ['---\ntitle: Flow\n---\nflowchart TD\nA --> B\nB -->', 6],
    ['%%{init: {"theme": "dark"}}%%\nflowchart TD\nA --> B\nB -->', 4],
    ['%% the plan\nflowchart TD\nA --> B\nB -->', 4],
  ];
  for (const [i, [src, n]] of cases.entries()) {
    const block = { id: `above-${i}`, type: 'card', version: 1, fallback: 'A card', body: fence(String(src)) };
    const r = await turn(rt, adapter, t, (tools) => tools.show_block({ block }));
    assert.equal(r.ok, false, r.message);
    assert.ok(r.message.includes(`diagram 1 in its body, line ${n} (“B -->”)`), r.message);
    assert.match(r.message, /Mermaid doesn’t count the front matter, directives or comments in its line numbers\./, r.message);
  }
});

test('the “;” hint is a “may”, and isn’t given for a “;” that ends the line', async () => {
  const { rt, t, adapter } = setup();
  const note = await turn(rt, adapter, t, (tools) => tools.show_block({ block: { ...review, id: 'semi-1', content: fence(BROKEN) } }));
  assert.match(note.message, /so the rest of that line may be read as a new one: if it’s meant as text, write it without the “;”\./, note.message);
  const unclosed = 'flowchart TD\n  A --> B;\n  B --> C[Build;\n  C --> D';
  const end = await turn(rt, adapter, t, (tools) => tools.show_block({ block: { ...review, id: 'semi-2', content: fence(unclosed) } }));
  assert.ok(end.message.includes('line 3 (“B --> C[Build;”)'), end.message);
  assert.doesNotMatch(end.message, /A “;” ends a statement/, end.message);
});

test('an invalid block with a broken diagram gets the catalog’s refusal at once, and no word of the diagram', async () => {
  const { rt, t, adapter } = setup();
  const bad = { ...choice, options: [], fallback: fence(BROKEN) };
  /** @type {any} */
  let shown;
  await turn(rt, adapter, t, (tools) => {
    shown = tools.show_block({ block: bad });
  });
  assert.equal(typeof shown?.then, 'undefined', 'not parsed first');
  assert.equal(shown?.ok, false);
  assert.doesNotMatch(shown.message, /Mermaid/, shown.message);
  await turn(rt, adapter, t, (tools) => tools.show_block({ block: choice }));
  const updated = await turn(rt, adapter, t, (tools) => tools.update_block({ block: bad }));
  assert.equal(updated?.ok, false);
  assert.doesNotMatch(updated.message, /Mermaid/, updated.message);
  assert.match(updated.message, /invalid|options/i, updated.message);
});

test('a block with no diagram answers at once, as before', async () => {
  const { rt, t, adapter } = setup();
  let r;
  await turn(rt, adapter, t, (tools) => {
    r = tools.show_block({ block: choice });
  });
  assert.equal(typeof r?.then, 'undefined', 'not a promise');
  assert.equal(r?.ok, true);
});

// Last: these swap the parser for one that can’t start, or never answers.
test('a diagram whose parser couldn’t start doesn’t refuse the card, and the answer says it couldn’t check, not that it ran out of time', async () => {
  useParser({ url: new URL('./fixtures/diagram-parse/no-such-worker.mjs', import.meta.url), ms: 5000 });
  const { rt, store, t, adapter } = setup();
  const r = await turn(rt, adapter, t, (tools) => tools.show_block({ block: { ...review, content: fence(BROKEN) } }));
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /^Shown block issue-agents-rail\. Postbox couldn’t check diagram 1 in its content, so it’s shown unchecked/, r.message);
  assert.equal(blocks(store, t.id).length, 1);
});

test('a diagram the parser can’t check in time doesn’t refuse the card: it’s shown, and the answer says it went unchecked', async () => {
  useParser({ url: new URL('./fixtures/diagram-parse/hanging-worker.mjs', import.meta.url), ms: 200 });
  const { rt, store, t, adapter } = setup();
  const r = await turn(rt, adapter, t, (tools) => tools.show_block({ block: { ...review, content: fence('hang') } }));
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /^Shown block issue-agents-rail\. Postbox couldn’t check diagram 1 in its content in time, so it’s shown unchecked/);
  assert.equal(blocks(store, t.id).length, 1);
});

test('a card whose turn was stopped while its diagrams were parsed isn’t shown, as a queued call isn’t', async () => {
  useParser({ url: new URL('./fixtures/diagram-parse/hanging-worker.mjs', import.meta.url), ms: 200 });
  const { rt, store, t, adapter } = setup();
  /** @type {any} */
  let r;
  adapter.next.push(async (/** @type {any} */ c) => {
    const call = c.tools.show_block({ block: { ...review, content: fence('hang') } });
    rt.stop(/** @type {any} */ (Object.values(store.state.sessions)).find((s) => s.threadId === t.id).id, { silent: true, by: 'you' });
    r = await call;
  });
  rt.sendMessage(t.id, { text: 'draw it' });
  for (let i = 0; i < 100 && !r; i++) await settle(rt);
  assert.equal(r?.ok, false, r?.message);
  assert.match(r.message, /stopped/i);
  assert.equal(blocks(store, t.id).length, 0, 'no card was shown');
});
