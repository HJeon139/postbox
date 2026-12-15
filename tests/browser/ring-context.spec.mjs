// What a subagent’s ring says of its context (#189, #2301), from a recorded stream (tests/fixtures/claude-code/subagent-tree.jsonl):
// - its tokens, on its own ring and in its agent’s, and never a percentage, since no harness says every model’s window;
// - “context unknown”, not “0%”, until its first usage comes, with no arc, which would read as an amount, though its dot
//   still moves, as the person decided on 24 October 2026.
// With a scripted Claude Code agent that replays the stream and holds partway, in a conversation of its own.

import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { createStreamMapper } from '../../server/adapters/claude-stream.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
const lines = readFileSync(new URL('../fixtures/claude-code/subagent-tree.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));
// Held once the Reader has started its own subagent, as agents.spec.mjs does.
const NESTED = 'toolu_014cQVtisPCNL6gRibMij5jM';
const pause = lines.findIndex((e) => e.type === 'user' && e.message?.content?.some?.((b) => b.tool_use_id === NESTED)) + 1;
let go = () => {};
let held = false;

test.beforeAll(async () => {
  app = await startPostbox('ring-context');
  const { rt, store } = app;
  arrange.withAdapter(rt, {
    name: 'claude-code',
    async folderFor() {
      return app.root;
    },
    async deliver(_session, _message, ctx) {
      const m = createStreamMapper(ctx);
      for (const e of lines.slice(0, pause)) m.push(e);
      held = true;
      await new Promise((r) => {
        go = () => r(undefined);
      });
      for (const e of lines.slice(pause)) m.push(e);
    },
  });
  store.emit('project', { id: 'pr_ring', name: 'Rings', folder: app.root });
});
test.afterAll(async () => {
  go();
  await app?.stop();
});
failOnPageErrors(test);
test.use({ colorScheme: 'light' });

test('#189 #2301 a subagent’s ring says its tokens, or that its context is unknown, and its activity still shows', async ({ page }) => {
  const { rt } = app;
  const p = rt.createPersona({ handle: 'counter', backend: 'claude-code', permissionMode: 'auto' });
  const t = rt.createThread({ projectId: 'pr_ring', title: 'Count the words', personaIds: [p.id] });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  rt.sendMessage(t.id, { text: 'Count the words, with a subagent.' });
  await expect.poll(() => held, { message: 'the replay to reach its pause' }).toBe(true);
  await synced(page, app);
  const se = arrange.agentIn(rt, t.id);
  // The Reader has sent usage, and the one it started hasn’t yet. The agent’s own ring lists both, collapsed as the
  // Agents section starts (#477).
  const own = page.locator(`.rail pb-ring[data-session="${se.id}"] svg`).first();
  await expect(own).toHaveAttribute('aria-label', /subagents: .*, 35k tokens of context; .*, context unknown/);
  // Each subagent’s own ring says the same, once their rows are open.
  await page.getByRole('button', { name: 'Show counter’s 2 subagents' }).click();
  const rings = page.locator('.rail .agent-row .agent-sub.subagent pb-ring');
  await expect(rings).toHaveCount(2);
  // The ring’s labeled SVG; what moves is an overlay of its own beside it, hidden from assistive tech (#463).
  const label = (/** @type {number} */ i) => rings.nth(i).locator('svg[role="img"]');
  await expect(label(0)).toHaveAttribute('aria-label', /, 35k tokens of context/);
  await expect(label(1)).toHaveAttribute('aria-label', /context unknown/);
  for (const i of [0, 1]) await expect(label(i)).not.toHaveAttribute('aria-label', /%/);
  // One whose context is unknown draws no arc, which would read as an amount, but its dot still moves.
  const marks = await rings.evaluateAll((els) =>
    els
      .filter((el) => !el.getAttribute('ctx'))
      .map((el) => ({
        state: el.getAttribute('state'),
        dash: Number.parseFloat(el.querySelectorAll('.arc')[el.querySelectorAll('.arc').length - 1]?.getAttribute('stroke-dasharray') ?? '0'),
        dot: !!el.querySelectorAll('svg circle.dot').length,
      })),
  );
  const active = marks.filter((x) => x.state === 'think' || x.state === 'gen');
  expect(active.length, 'the replay holds a subagent thinking or generating').toBeGreaterThan(0);
  for (const a of active) {
    expect(a.dash, `a ${a.state} subagent draws no arc`).toBe(0);
    expect(a.dot, `a ${a.state} subagent’s dot moves`).toBe(true);
  }
  go();
});
