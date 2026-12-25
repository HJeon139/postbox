// Diagrams draw only once their frame is laid out: a diagram whose message redraws while skipped off screen renders
// cleanly with no error or agent report once scrolled into view.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { SAMPLES } from './diagram-samples.mjs';
import { failOnPageErrors, frames, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('diagram-out-of-view', { demo: false });
  app.store.emit('project', { id: 'pr_out', name: 'Out of view', folder: app.root });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

const KINDS = /** @type {const} */ (['flowchart', 'sequence', 'state', 'er', 'class']);

/** What a diagram’s frame shows: its error, whether its drawing has a size, and how many places in it aren’t a number. */
const drawing = () => {
  const svg = document.querySelector('#out svg');
  const box = svg?.getBoundingClientRect();
  return {
    error: document.querySelector('#out .err')?.textContent ?? null,
    sized: !!box && box.width > 100 && box.height > 100,
    misplaced: (svg?.outerHTML.match(/NaN|undefined/g) ?? []).length,
  };
};

/**
 * Runs in the page before Postbox does: Mermaid’s source, once loaded, is held until __mermaid.give(). drawAgain gives
 * it in the task that draws its message again, as a reply in the message’s thread can while the page loads: the kept
 * frame (keepDiagrams) is in a new node, which off screen has no layout until the next frame.
 */
function holdMermaid() {
  const given = Promise.withResolvers();
  const held = { here: false, give: () => given.resolve(undefined) };
  Object.defineProperty(window, '__mermaid', { value: held });
  const real = window.fetch;
  window.fetch = async (...args) => {
    const res = await real(...args);
    if (!String(args[0]).endsWith('/mermaid.min.js')) return res;
    const js = await res.text();
    held.here = true;
    await given.promise;
    return /** @type {any} */ ({ ok: true, text: async () => js });
  };
}

/** Patches the message through the client, as an event from the server does, and gives Mermaid to its frame, in one task. */
async function drawAgain({ threadId, id }) {
  const { client } = await import('/app/js/client.mjs');
  const { apply } = await import('/shared/state.mjs');
  const node = () => document.querySelector(`.transcript > [data-key="${CSS.escape(id)}"]`);
  const old = node();
  const data = { threadId, id, patch: { replies: 1, lastReplyAt: Date.now() } };
  apply(client.state, 'item.patch', data);
  client.emit({ type: 'item.patch', data });
  /** @type {any} */ (window).__mermaid.give();
  return node() !== old && !!node()?.querySelector('figure.diagram iframe');
}

for (const kind of KINDS)
  test(`${kind}: a diagram whose message is drawn again off screen draws once it’s shown`, async ({ page }) => {
    const { rt } = app;
    const p = rt.createPersona({ handle: `drawer-${kind}` });
    const t = rt.createThread({ projectId: 'pr_out', title: `Out of view, ${kind}`, personaIds: [p.id] });
    const se = arrange.agentIn(rt, t.id);
    const post = (/** @type {string} */ text) =>
      arrange.post(rt, t.id, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text, status: 'done' });
    const { id } = post(`Here it is:\n\n\`\`\`mermaid\n${SAMPLES[kind]}\n\`\`\``);

    /** @type {string[]} */
    const reports = [];
    page.on('request', (r) => {
      if (new URL(r.url()).pathname.endsWith(`/items/${id}/diagram`)) reports.push(r.postData() ?? '');
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(holdMermaid);
    await page.goto(`${app.origin}/#/t/${t.id}`);
    await synced(page, app);
    await page.waitForFunction(() => /** @type {any} */ (window).__mermaid.here);

    // Messages after it take it out of view, and then it’s drawn again.
    for (let i = 0; i < 12; i++) post('A line of the conversation.\n\n'.repeat(6));
    await synced(page, app);
    await frames(page);
    const message = page.locator(`.transcript[data-thread="${t.id}"] > [data-key="${id}"]`);
    const skipped = () => message.evaluate((m) => !m.firstElementChild?.checkVisibility(/** @type {any} */ ({ contentVisibilityAuto: true })));
    await expect.poll(skipped, 'the message is out of view').toBe(true);
    expect(await page.evaluate(drawAgain, { threadId: t.id, id }), 'the message is drawn again, with its diagram’s frame').toBe(true);
    await frames(page);

    await page.evaluate(async (key) => {
      const figure = document.querySelector(`.transcript > [data-key="${key}"] figure.diagram`);
      await (await import('/app/js/view-jump.mjs')).jumpTo(figure, 'center');
    }, id);
    const frame = message.locator('figure.diagram iframe');
    await expect(frame, 'shown, the diagram is drawn and sized').toHaveAttribute('data-sized', '1');
    const inside = await (await frame.elementHandle())?.contentFrame();
    expect.soft(await inside?.evaluate(drawing), 'it’s drawn whole').toEqual({ error: null, sized: true, misplaced: 0 });
    expect(reports, 'the agent hears nothing of it').toEqual([]);
  });
