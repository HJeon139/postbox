// A card’s picture is the card as the person sees it (designs/architecture/card-pictures.md): drawn by the real page with
// its diagrams, formulas and pictures on it, however far down they are, and cut into parts a model can read.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { messageParts } from '../../server/adapters/attached-pictures.mjs';
import { HarnessEvents } from '../../server/harness-events.mjs';
import { handleMcp } from '../../server/mcp.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox } from './postbox.mjs';
import { allowBrowser } from './view-browser.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('card-pictures');
  test.skip(!(await allowBrowser(app.rt)), 'Playwright’s headless shell isn’t installed');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const LINE = 'Each agent keeps its own place in the queue, and **nothing** waits on the person.\n\n';
const flow = (/** @type {string} */ color) => `\`\`\`mermaid\nflowchart TD\n  A[Ask] --> B[Work]\n  style B fill:${color}\n\`\`\`\n\n`;

/** Shows a block as an agent, and captures it as card-pictures.mjs does. @param {any} block @param {string} [saveAs] */
async function pictured(block, saveAs) {
  const { rt } = app;
  const t = rt.createThread({ projectId: Object.keys(rt.store.state.projects)[0], title: block.id, personaIds: [arrange.persona(rt, 'researcher').id] });
  const se = arrange.agentIn(rt, t.id);
  const r = rt.toolsFor(se.id).show_block({ block: { version: 1, fallback: 'A card.', ...block } });
  expect(r.ok, r.message).toBe(true);
  const out = await arrange.viewApp(rt, se.id, { appId: block.id }, { threadId: () => t.id, endSegment() {}, images: true });
  expect(out.ok, out.message).toBe(true);
  // For a person to look at: POSTBOX_CARD_SHOTS names a folder.
  if (process.env.POSTBOX_CARD_SHOTS)
    for (const [i, p] of out.images.entries()) await writeFile(join(process.env.POSTBOX_CARD_SHOTS, `${saveAs ?? block.id}-${i + 1}.png`), p.data, 'base64');
  return out;
}

/** A picture’s size, and how many of its pixels are of this color. @param {import('@playwright/test').Page} page @param {{ data: string }} image @param {number[]} rgb */
const pixels = (page, image, rgb) =>
  page.evaluate(
    async ({ data, rgb: [r, g, b] }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      if (!ctx) throw new Error('No canvas to read the picture with.');
      ctx.drawImage(bitmap, 0, 0);
      const d = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
      let count = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] === r && d[i + 1] === g && d[i + 2] === b) count += 1;
      return { width: bitmap.width, height: bitmap.height, count };
    },
    { data: image.data, rgb },
  );

test('a tall review comes in parts, with the diagram at its end drawn', async ({ page }) => {
  const content = `# The stop\n\n${flow('#00aa11')}${LINE.repeat(40)}${flow('#aa0011')}`;
  const out = await pictured({ id: 'tall', type: 'review', format: 'markdown', content });
  expect(out.images).toHaveLength(2);
  const [first, last] = [await pixels(page, out.images[0], [0, 0xaa, 0x11]), await pixels(page, out.images[1], [0xaa, 0, 0x11])];
  expect.soft(first.height).toBe(1500);
  expect.soft(first.width, 'the conversation’s width at 1000 px').toBe(704);
  expect.soft(first.count, 'the first diagram is drawn').toBeGreaterThan(500);
  expect.soft(last.count, 'so is the one far below the window').toBeGreaterThan(500);
  expect.soft(out.message).not.toMatch(/still being drawn|top [\d,]+ of/);
});

test('a review past the last part says how much of it the pictures show', async () => {
  const out = await pictured({ id: 'taller', type: 'review', format: 'markdown', content: `# Long\n\n${LINE.repeat(200)}` });
  expect.soft(out.images).toHaveLength(3);
  expect.soft(out.message).toMatch(/They show the top 4,500 of its [\d,]+ px\./);
});

test('a diagram below what the pictures show is never waited for, nor called unfinished', async () => {
  const out = await pictured({ id: 'deep', type: 'review', format: 'markdown', content: `# Deep\n\n${LINE.repeat(360)}${flow('#aa0011')}` });
  expect.soft(out.images).toHaveLength(3);
  // A page that waited for it would give up after its 5 seconds, and say this.
  expect.soft(out.message).not.toMatch(/still being drawn/);
});

test('a diagram that can’t be drawn, a formula, a table and a choice each come as the person sees them', async () => {
  const broken = '# Order\n\n```mermaid\nsequenceDiagram\n  A->>B: Stop\n  Note over B: stopped; then waits\n```\n\n$$\\frac{a}{b}$$\n';
  const cards = [
    { id: 'broken', type: 'review', format: 'markdown', content: broken },
    {
      id: 'table',
      type: 'table',
      title: 'Who',
      columns: [
        { id: 'n', label: 'Name' },
        { id: 'k', label: 'Kills', kind: 'number' },
      ],
      rows: [{ id: 'r1', cells: { n: 'Ada', k: 2 } }],
    },
    {
      id: 'choice',
      type: 'choice',
      prompt: 'Which one?',
      options: [
        { id: 'a', label: 'The first' },
        { id: 'b', label: 'The second' },
      ],
    },
  ];
  for (const card of cards) {
    const out = await pictured(card);
    expect.soft(out.images, card.id).toHaveLength(1);
    expect.soft(out.message, card.id).not.toContain('still being drawn');
  }
});

test('an agent that shows a review gets its picture from the call, and the agent it asks gets the same one', async () => {
  const { rt } = app;
  const mock = /** @type {any} */ (rt.adapters.get('mock'));
  const { deliver, capabilities } = mock;
  /** @type {{ author?: any, reviewer?: any[] }} */
  const got = {};
  const [author, reviewer] = ['researcher', 'critic'].map((h) => arrange.persona(rt, h));
  const t = rt.createThread({ projectId: Object.keys(rt.store.state.projects)[0], title: 'Both', personaIds: [author.id, reviewer.id] });
  const block = {
    id: 'order',
    type: 'review',
    version: 1,
    format: 'markdown',
    content: `# Order\n\n${flow('#00aa11')}`,
    fallback: 'The order.',
    required: ['critic'],
  };
  mock.capabilities = { ...capabilities, images: true, promptImages: 'parts' };
  mock.deliver = async (/** @type {any} */ se, /** @type {any} */ message, /** @type {any} */ ctx) => {
    if (se.personaId === author.id && !got.author) {
      const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'show_block', arguments: { block } } };
      got.author = await handleMcp(rt, se.id, call, new URL(ctx.mcpUrl).searchParams.get('turn'));
    } else if (se.personaId === reviewer.id) got.reviewer ??= messageParts(message);
    new HarnessEvents(ctx).event({ kind: 'text', text: 'Done.', block: 'reply' });
  };
  try {
    rt.sendMessage(t.id, { text: '@researcher show the order' });
    await expect.poll(() => got.reviewer, { timeout: 20_000 }).toBeTruthy();
    await expect.poll(() => got.author).toBeTruthy();
  } finally {
    Object.assign(mock, { deliver, capabilities });
  }
  const { content, isError } = got.author.result;
  expect(isError, content[0].text).toBe(false);
  const shown = content.find((/** @type {any} */ p) => p.type === 'image');
  const asked = got.reviewer?.find((p) => p.type === 'image');
  expect(shown?.data.length, 'the author’s answer holds a picture').toBeGreaterThan(1000);
  expect(asked?.source.data === shown.data, 'the reviewer has the same one').toBe(true);
});
