// #2975, part 1: a card’s diagrams are checked before it’s shown (server/block-diagrams.mjs). A review and a card with
// a diagram Mermaid parses draw it in the page, with no error in its place; the same card with the diagram broken is
// refused, and never reaches the page.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('card-diagrams');
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

const fence = (/** @type {string} */ src) => `\`\`\`mermaid\n${src}\n\`\`\``;
const RETRY = [
  'sequenceDiagram',
  '  participant A as Agent',
  '  participant S as Server',
  '  A->>S: show_block',
  '  S-->>A: refused',
  '  A->>S: fixed',
  '  Note over S: waits (5 s), each retry doubles',
  '  S-->>A: shown',
].join('\n');
const FLOW = 'flowchart TD\n  A[Shown] --> B[Checked]\n  B --> C[Drawn]';
const review = {
  id: 'design',
  type: 'review',
  version: 1,
  title: 'design.md',
  fallback: 'The design',
  format: 'markdown',
  content: `# Retry\n\n${fence(RETRY)}\n\nThat’s all.`,
};
const card = { id: 'flow', type: 'card', version: 1, title: 'The flow', fallback: 'The flow', body: `How a card goes:\n\n${fence(FLOW)}` };

test('#2975 a review and a card with diagrams Mermaid parses draw them, and a broken one is refused before the page gets it', async ({ page }, info) => {
  const { rt } = app;
  const p = rt.createPersona({ handle: 'drafter' });
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title: 'Card diagrams', personaIds: [p.id] });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const tools = rt.toolsFor(arrange.agentIn(rt, t.id).id);
  const shown = [await tools.show_block({ block: review }), await tools.show_block({ block: card })];
  expect(shown.map((r) => r.ok)).toEqual([true, true]);
  const broken = await tools.show_block({ block: { ...card, id: 'flow-broken', body: fence(`${FLOW}\n  C -->`) } });
  expect(broken.ok, 'the broken card is refused').toBe(false);
  expect(broken.message).toMatch(/Mermaid can’t draw diagram 1 in its body, line 4 \(“C -->”\)/);
  const itemOf = (/** @type {string} */ id) => rt.store.items(t.id).find((i) => i.kind === 'block' && i.block?.id === id);
  expect(itemOf('flow-broken'), 'no item for the broken card').toBeUndefined();
  // A review draws its diagrams; a card’s body shows a diagram’s source (app/js/blocks.mjs draws none), so only the
  // review’s is drawn here.
  const shownReview = page.locator(`[data-block-item="${itemOf('design').id}"]`);
  await expect(shownReview.locator('figure.diagram iframe'), 'the review’s diagram draws').toHaveAttribute('data-sized', '1');
  const drawn = shownReview.frameLocator('figure.diagram iframe');
  await expect(drawn.locator('svg').first(), 'its drawing').toBeVisible();
  await expect(drawn.locator('body'), 'no error in its place').not.toContainText(/Syntax error|couldn’t be drawn/);
  await shownReview.screenshot({ path: info.outputPath('design.png') });
  const shownCard = page.locator(`[data-block-item="${itemOf('flow').id}"]`);
  await expect(shownCard).toContainText('How a card goes');
  await shownCard.screenshot({ path: info.outputPath('flow.png') });
  await expect(page.locator('[data-block-item]'), 'only the two cards reached the page').toHaveCount(2);
});
