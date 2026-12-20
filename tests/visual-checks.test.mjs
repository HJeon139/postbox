// Show, don’t tell: a reply that draws a diagram in text, writes a flow as a chain of arrows, or describes in words how
// something looks without a picture of it goes back to its agent in its lint turn, and a code block or a Markdown
// review drawn in text is refused (designs/architecture/diagram-legibility.md, “Show, don’t tell”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatLint, lintMessage, lintWantsReply } from '../server/checks.mjs';
import { drawnInText, textDiagramRefusal, visualProblems } from '../server/visual-checks.mjs';
import { settle, setup, turn } from './blocks-fixture.mjs';

const codes = (text, opts) => visualProblems(text, opts).map((p) => p.code);

const BOXES = `The flow:

\`\`\`
┌────────┐     ┌────────┐
│ Client │ ──▶ │ Server │
└────────┘     └────────┘
\`\`\``;
const ASCII_BOXES = `\`\`\`text
+--------+      +-------+
| Agent  | ---> | Store |
+--------+      +-------+
\`\`\``;
const STACK = `\`\`\`
  [ request ]
       |
       v
  [ handler ]
       |
       v
  [ store ]
\`\`\``;
const LOOKS = [
  'The new header looks much calmer now.',
  'The Send button sits on the right, next to the composer, and is filled amber.',
  'Below it, the progress bar appears as a thin gray line at the bottom of the card.',
  'In dark mode the panel is rendered with a 1 px border instead of a shadow.',
].join(' ');

test('a diagram drawn in text is flagged, with Unicode boxes, ASCII boxes or a stack of arrows', () => {
  assert.deepEqual(codes(BOXES), ['text-diagram']);
  assert.deepEqual(codes(ASCII_BOXES), ['text-diagram']);
  assert.deepEqual(codes(STACK), ['text-diagram']);
  // Unfenced too: an agent that leaves the fence off still drew it in text.
  assert.deepEqual(codes(BOXES.replaceAll('```', '')), ['text-diagram']);
});

test('text that isn’t a drawing isn’t flagged: code, a file tree, a table, Mermaid, a lone arrow', () => {
  assert.deepEqual(codes('```js\nconst f = (a) => a + 1;\nif (x --> 0) y();\n```'), []);
  assert.deepEqual(codes('```\nserver/\n├── index.mjs\n└── checks.mjs\n```'), []);
  assert.deepEqual(codes('| A | B |\n| - | - |\n| 1 | 2 |'), []);
  assert.deepEqual(codes('```mermaid\nflowchart LR\n  A --> B --> C --> D\n```'), []);
  assert.deepEqual(codes('Latency goes from 120 ms → 40 ms after the cache.'), []);
  // psql’s output is evidence, not a drawing: ASCII boxes need an arrow or a second box to be a diagram.
  assert.deepEqual(codes('```\n+----+------+\n| id | name |\n+----+------+\n| 1  | a    |\n```'), []);
});

test('a flow written as a chain of arrows is flagged for the person, not in a hand-off to an agent', () => {
  const chain = 'Here’s the release path: push → CI → review → batch → main → release.';
  assert.deepEqual(codes(chain), ['arrow-chain']);
  assert.deepEqual(codes('It goes request -> queue -> worker -> store.'), ['arrow-chain']);
  assert.deepEqual(codes(chain, { toAgent: true }), []);
  // In code it’s code.
  assert.deepEqual(codes('Run `a -> b -> c -> d` in the REPL.'), []);
});

test('a description of how something looks, with no picture of it, is flagged', () => {
  assert.deepEqual(codes(LOOKS), ['described-not-shown']);
  // A picture in the same turn (an app, an image, a review with its screenshots, or an image in the Markdown) makes it a
  // description beside the picture instead.
  assert.deepEqual(codes(LOOKS, { pictured: true }), ['described-beside-picture']);
  assert.deepEqual(codes(`${LOOKS}\n\n![The header](https://example.com/header.png)`), ['described-beside-picture']);
  // Asked for words.
  assert.deepEqual(codes(LOOKS, { asked: 'Describe it in words, I can’t open images' }), []);
  // Two sentences about a look aren’t a description that needs a picture; prose about code isn’t a look.
  assert.deepEqual(codes(LOOKS.split('. ').slice(0, 2).join('. ')), []);
  assert.deepEqual(codes('The handler appears in the stack trace. It calls the store first. Then the queue drains. The test passes.'), []);
});

test('the lint turn asks for the picture, says how to show it, and needs no reply', () => {
  const text = formatLint(lintMessage(visualProblems(`${BOXES}\n\n${LOOKS}`)));
  assert.match(text, /Your reply told in words what a picture should show:/);
  assert.match(text, /drawn in text/);
  assert.match(text, /describes how something looks/);
  assert.match(text, /Show it now/);
  assert.match(text, /review block/);
  assert.match(text, /amend_message/);
  assert.match(text, /no reply is needed/i);
});

test('show_block refuses a code block or a Markdown review drawn in text, and takes real code', () => {
  assert.equal(drawnInText('┌──┐\n│a │──▶\n└──┘'), true);
  assert.equal(drawnInText('const a = b => c;'), false);
  assert.match(String(textDiagramRefusal({ type: 'code', code: '┌──┐  ┌──┐\n│a │─▶│b │\n└──┘  └──┘' })), /drawn in text.*show_app.*mermaid/s);
  assert.match(String(textDiagramRefusal({ type: 'review', format: 'markdown', content: `# Design\n\n${BOXES}` })), /drawn in text/);
  assert.equal(textDiagramRefusal({ type: 'code', language: 'js', code: 'const f = (a) => a;' }), null);
  assert.equal(textDiagramRefusal({ type: 'review', format: 'markdown', content: '# Design\n\n```mermaid\nflowchart LR\n  A --> B\n```' }), null);
  assert.equal(textDiagramRefusal({ type: 'choice', options: [] }), null);
});

// Through the runtime: what the agent’s turn hears, and what show_block answers.
const lintCodes = (adapter) => adapter.calls.filter((c) => c.message.kind === 'lint').flatMap((c) => c.message.problems.map((p) => p.code));

test('a turn that draws in text gets a lint turn asking for the picture; the lint turn’s own reply isn’t linted again', async () => {
  const { rt, t, adapter } = setup();
  adapter.next.push(async (c) => c.text(`Here’s the shape:\n\n${BOXES}`));
  adapter.next.push(async (c) => c.text(`Redrawn, still in text:\n\n${BOXES}`));
  rt.sendMessage(t.id, { text: 'how does it fit together?' });
  await settle(rt);
  assert.deepEqual(lintCodes(adapter), ['text-diagram']);
  assert.match(formatLint(adapter.calls.find((c) => c.message.kind === 'lint').message), /Show it now/);
});

test('a turn that shows a picture is told to cut the description beside it, and one with none to show it', async () => {
  const { rt, t, adapter } = setup();
  await turn(rt, adapter, t, (tools) =>
    tools.show_block({
      block: { id: 'look', type: 'app', version: 1, title: 'Header', intent: 'The calmer header', code: '<p>Header</p>', fallback: 'The header.' },
    }),
  );
  adapter.next.push(async (c) => {
    await c.tools.update_app({ id: 'look', code: '<p>Header, calmer</p>' });
    c.text(LOOKS);
  });
  rt.sendMessage(t.id, { text: 'what changed?' });
  await settle(rt);
  assert.deepEqual(lintCodes(adapter), ['described-beside-picture']);
  adapter.next.push(async (c) => c.text(LOOKS));
  rt.sendMessage(t.id, { text: 'and in dark mode?' });
  await settle(rt);
  assert.deepEqual(lintCodes(adapter), ['described-beside-picture', 'described-not-shown']);
});

test('show_block and update_block refuse a code block drawn in text', async () => {
  const { rt, t, adapter, store } = setup();
  const drawn = { id: 'flow', type: 'code', version: 1, code: '┌──┐  ┌──┐\n│a │─▶│b │\n└──┘  └──┘', fallback: 'a to b' };
  const shown = await turn(rt, adapter, t, (tools) => tools.show_block({ block: drawn }));
  assert.equal(shown.ok, false);
  assert.match(shown.message, /wasn’t shown: its code has a diagram drawn in text/);
  assert.equal(store.items(t.id).filter((i) => i.kind === 'block').length, 0);
  const code = { ...drawn, language: 'js', code: 'const a = 1;' };
  assert.equal((await turn(rt, adapter, t, (tools) => tools.show_block({ block: code }))).ok, true);
  const updated = await turn(rt, adapter, t, (tools) => tools.update_block({ block: { ...drawn, language: undefined } }));
  assert.match(updated.message, /wasn’t updated: its code has a diagram drawn in text/);
});

// Visual protocol 1’s baseline (19 December 2026): agents described a look with “is”, not “looks”, and the first rule,
// which needed a verb such as “looks”, missed every one. Its loose fix then flagged technical replies in a real room.
test('a description written with “is” is flagged; technical prose about correctness, lines and jobs isn’t', () => {
  const told = [
    'The top bar is now a solid dark green strip across the page, with the title in bold white at the left.',
    'The Save button is the same green with white text and rounded corners, to the right of the note box.',
    'The thin gray line under the old bar is gone.',
    'The rest of the page looks as before, with an off-white background.',
  ].join(' ');
  assert.deepEqual(codes(told), ['described-not-shown']);
  const technical = [
    'The order is right: the honest check status comes first, then the recipe.',
    'CI is green on the branch, and the fix at line 45 is on top of main.',
    'The background job wraps the call, and the page reloads when it ends.',
    'The card waits on the person, and the box is the sandbox’s.',
  ].join(' ');
  assert.deepEqual(codes(technical), []);
});

// #2519 lets a lint turn that asks for no reply end after any Postbox tool on Claude Code. These problems are fixed with
// tools (a picture, amend_message), so their lint turn asks for no reply, alone or beside a block-form one.
test('a lint turn for a picture asks for no reply, so Claude Code may end it after the tools', () => {
  assert.equal(lintWantsReply(lintMessage(visualProblems(`${BOXES}\n\n${LOOKS}`))), false);
  assert.equal(lintWantsReply(lintMessage(visualProblems('It goes request -> queue -> worker -> store.'))), false);
  // A problem that does want a corrected reply still asks for one beside them.
  const raw = { code: 'raw-html', message: 'Raw HTML shows as text.', scope: { kind: 'reply' } };
  assert.equal(lintWantsReply(lintMessage([...visualProblems(BOXES), raw])), true);
});

// Agents’ test reports list input and output pairs with arrows; only arrows joined into one run are a flow.
test('a list of mappings with arrows isn’t a flow; arrows joined in one run are', () => {
  assert.deepEqual(codes('Transliteration: `"Straße"` → `"strasse"`, `"Ørsted"` → `"orsted"`, `"Łódź"` → `"lodz"`.'), []);
  assert.deepEqual(codes('Sample outputs: “Hello World” → `hello-world`; “Route 66” → `route-66`; “!!!” → `untitled`.'), []);
  assert.deepEqual(codes('Rule cases: 0.125 → 0.12 (rounded down). 0.135 → 0.14. And 17229.4355 → 17229.44 too.'), []);
  assert.deepEqual(codes('The release goes push → CI → review → main, and then it ships.'), ['arrow-chain']);
});

// Visual protocol 1’s A3: a report held `![not shown](about:blank)`, which the page shows as an image that couldn’t load.
test('only a Markdown image the page loads counts as a picture', () => {
  assert.deepEqual(codes(`${LOOKS}\n\n![not shown](about:blank)`), ['described-not-shown']);
  assert.deepEqual(codes(`${LOOKS}\n\n![The header](notes.png)`), ['described-not-shown']);
  assert.deepEqual(codes(`${LOOKS}\n\n![The header](https://example.com/header.png)`), ['described-beside-picture']);
  assert.deepEqual(codes(`${LOOKS}\n\n![The header](http://127.0.0.1:4173/media/header.png)`), ['described-beside-picture']);
});

// Visual protocol 1’s A3 (19 December 2026): agents showed the screenshot, then described it again beside it in 3 to 5
// sentences; and they handed screenshots to each other by file path, so the person never saw them.
test('a look described again beside the picture that shows it is flagged, unless the person asked for words', () => {
  assert.deepEqual(codes(LOOKS, { pictured: true }), ['described-beside-picture']);
  assert.deepEqual(codes(`${LOOKS}\n\n![The header](https://example.com/header.png)`), ['described-beside-picture']);
  assert.deepEqual(codes(LOOKS, { pictured: true, asked: 'Describe it in words too' }), []);
  // One or two sentences on what to look at are what a picture wants.
  assert.deepEqual(codes(LOOKS.split('. ').slice(0, 2).join('. '), { pictured: true }), []);
});

test('a screenshot named by its file but not shown is flagged, in a hand-off to an agent too', () => {
  const handoff = '@critic please check the notes list.\n\n- **Screenshots:** `/tmp/tmp.PJ0a/wide.png` and `narrow.png`.';
  assert.deepEqual(codes(handoff, { toAgent: true }), ['named-not-shown']);
  assert.deepEqual(codes('Screenshots at 900 and 500 px wide are /tmp/shot/w900.png and w500.png.'), ['named-not-shown']);
  // Shown in the turn, it’s a picture.
  assert.deepEqual(codes(handoff, { toAgent: true, pictured: true }), []);
  // A picture file named with no word for looking at one is a file, such as an icon added to the code.
  assert.deepEqual(codes('I added `public/logo.png` and linked it from the header template.'), []);
  // The word alone, with no file named, is left alone: “the screenshot tool failed” names nothing to show.
  assert.deepEqual(codes('The screenshot tool failed, so I checked the CSS by reading it.'), []);
});

test('the lint turn says to show a named screenshot, and to cut a description beside a picture', () => {
  const named = formatLint(lintMessage(visualProblems('Screenshot: `/tmp/a/wide.png`.')));
  assert.match(named, /names a screenshot \(`wide\.png`\) without showing it/);
  assert.match(named, /review block’s files/);
  assert.match(named, /required/);
  assert.match(named, /inside your working folder/);
  const beside = formatLint(lintMessage(visualProblems(LOOKS, { pictured: true })));
  assert.match(beside, /describes it again in 4 sentences/);
  assert.match(beside, /amend_message/);
  assert.doesNotMatch(beside, /Show it now/);
  assert.equal(lintWantsReply(lintMessage(visualProblems(LOOKS, { pictured: true }))), false);
});
