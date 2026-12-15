// postbox.graph measures its labels once its frame is laid out (#888’s labels, app/kit/size.js). An app’s
// frame can hear from Postbox before Postbox’s page has laid it out: a graph drawn then measured every label at 0 px,
// and put them all on top of each other, for good.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('kit-graph-layout');
  arrange.withAdapter(app.rt, { name: 'mock', async deliver() {} });
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** An app that draws a dense graph, and then does what `then` says. */
const dense = (then = '') => `<main style="padding:12px"><div id="g"></div></main>
<script>
postbox.ready.then(async () => {
  const nodes = Array.from({ length: 40 }, (_, i) => ({ id: 'd' + i, label: '节点' + i, group: i % 2 ? 'a' : 'b' }));
  const edges = nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id }));
  window.drew = await postbox.graph(document.getElementById('g'), { label: 'Dense graph', width: 360, height: 260, nodes, edges });
  ${then}
});
</script>`;

test('a graph drawn before its frame is laid out places its labels apart once it is', async ({ page }) => {
  const { rt, store } = app;
  const thread = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title: 'Dense', personaIds: [arrange.persona(rt, 'researcher').id] });
  const shown = rt.toolsFor(arrange.agentIn(rt, thread.id).id).show_app({ id: 'dense', title: 'Dense', code: dense() });
  expect(shown.ok, shown.message).toBe(true);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  await expect.poll(() => rt.store.state.apps.dense.check.status, { timeout: 20_000 }).toBe('passed');
  // From the reload, no app has a layout until the spec gives it one, though each hears Postbox and starts drawing, as
  // a frame can when Postbox’s page is busy (18 of 384 reloads under load).
  await page.addInitScript(() => {
    if (window !== top) return;
    const style = document.createElement('style');
    style.id = 'no-layout';
    style.textContent = 'iframe.app-iframe { display: none !important; }';
    new MutationObserver((_seen, watching) => {
      if (!document.head) return;
      document.head.append(style);
      watching.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  await synced(page, app);
  const frame = page.frameLocator('iframe.app-iframe');
  await expect.poll(() => page.frames().filter((f) => f.url().includes('/sandbox/app/dense/')).length).toBe(1);
  const inside = /** @type {import('@playwright/test').Frame} */ (page.frames().find((f) => f.url().includes('/sandbox/app/dense/')));
  await expect.poll(() => inside.evaluate(() => [/** @type {any} */ (window).postbox?.graph !== undefined, innerWidth])).toEqual([true, 0]);
  // Not laid out by Postbox isn’t hidden by the app, which the graph doesn’t wait for.
  expect(await inside.evaluate(() => getComputedStyle(document.documentElement).display)).not.toBe('none');
  // Long enough for an app that heard Postbox to have drawn.
  await expect.poll(() => inside.evaluate(() => document.querySelector('[data-node]') !== null || performance.now() > 4000)).toBe(true);
  await page.evaluate(() => document.getElementById('no-layout')?.remove());
  await expect(frame.locator('[data-node-label]')).not.toHaveCount(0, { timeout: 15_000 });
  const overlaps = await frame.locator('[data-node-label]').evaluateAll((els) => {
    const boxes = els.map((el) => el.getBoundingClientRect());
    return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)).length;
  });
  expect(overlaps, 'no two labels overlap').toBe(0);
  expect(await frame.locator('html').evaluate(() => /** @type {any} */ (window).drew?.nodes.length), 'and the app got what postbox.graph answers').toBe(40);
});

test('an app that hides its whole page until its graph is drawn gets its graph, and shows itself', async ({ page }) => {
  const { rt, store } = app;
  const thread = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title: 'Hides', personaIds: [arrange.persona(rt, 'researcher').id] });
  const code = `<style>html { display: none }</style>${dense("document.documentElement.style.display = 'block';")}`;
  const shown = rt.toolsFor(arrange.agentIn(rt, thread.id).id).show_app({ id: 'hides', title: 'Hides', code });
  expect(shown.ok, shown.message).toBe(true);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  await expect(page.frameLocator('iframe.app-iframe').getByRole('img', { name: 'Dense graph' })).toBeVisible({ timeout: 15_000 });
});
