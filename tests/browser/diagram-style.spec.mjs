// #2237: Mermaid diagrams draw in Postbox’s look, in both themes, wherever Mermaid draws: a reply’s, a review’s and the side
// panel’s diagrams (app/kit/diagram.js), and an agent app’s Mermaid (postbox.load('mermaid')), all from
// app/kit/mermaid-style.js. Mermaid’s own defaults gave notes a yellow fill and group titles a cool gray, colors
// Postbox has no token for, and Postbox’s `.label` heading style turned every node’s name into small spaced capitals.
// Each diagram type agents draw is checked: every fill, stroke and text color is one of the page’s tokens, nodes are
// Postbox’s cards (a panel fill, a firm edge, rounded corners), connectors are the quieter ink, text is Postbox’s font
// at 12 or 13 px in plain case, and no label runs past its box.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { readDiagram } from './diagram-read.mjs';
import { SAMPLES } from './diagram-samples.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('diagram-style');
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

/** The rules each diagram type has parts for, so a rule that finds nothing to check fails. */
const RULES = {
  flowchart: [
    'flowchart shapes keep their own corners',
    'groups have 10 px corners, a quiet edge and no fill of their own',
    'group headings are small spaced capitals in the quieter ink',
    'names are 13 px at medium weight',
    'flowchart and state lines are 1.5 px',
    'edge labels are the quieter ink',
    'a line stops short of its label',
    'edge labels sit on the diagram’s background',
    'a node’s name has room on each side',
  ],
  sequence: ['cards have 8 px corners', 'names are 13 px at medium weight', 'lifelines are dotted', 'actors are 44 px cards'],
  state: [
    'cards have 8 px corners',
    'groups have 10 px corners, a quiet edge and no fill of their own',
    'a composite state draws one edge and no fill',
    'flowchart and state lines are 1.5 px',
    'edge labels are the quieter ink',
    'edge labels sit on the diagram’s background',
    'a node’s name has room on each side',
  ],
  er: ['cards have 8 px corners', 'edge labels are the quieter ink', 'edge labels sit on the diagram’s background'],
  class: ['names are 13 px at medium weight', 'a class’s ends aren’t cut off', 'edge labels sit on the diagram’s background'],
};

/** Checks one diagram’s reading against Postbox’s look. */
function expectPostboxLook(kind, d) {
  const allowed = new Set(Object.values(d.tokens));
  expect.soft(d.paints.length, `${kind}: shapes’ paint was read`).toBeGreaterThan(0);
  expect.soft(d.words.length, `${kind}: words’ paint was read`).toBeGreaterThan(0);
  const off = [...d.paints, ...d.words].filter((p) => !allowed.has(p.slice(p.lastIndexOf(' rgb') + 1)));
  expect.soft([...new Set(off)], `${kind}: every color is one of the page’s tokens`).toEqual([]);
  if (kind === 'er') expect.soft(d.markerCircles, `${kind}: its “zero” circles were read`).toBeGreaterThan(0);
  for (const [name, r] of Object.entries(d.rules)) expect.soft(r.wrong, `${kind}: ${name}`).toEqual([]);
  for (const name of RULES[kind.replace(/^the app’s /, '').replace(/, drawn again$/, '')] ?? [])
    expect.soft(d.rules[name]?.checked, `${kind}: “${name}” found parts to check`).toBeGreaterThan(0);
  // A class diagram draws its classes as paths, which have no corners to round; the color check holds their paint.
  if (kind !== 'class')
    expect.soft(d.node, `${kind}: a node is a card, a panel fill with a firm edge`).toEqual({ fill: d.tokens.panel, stroke: d.tokens['line-strong'] });
  expect.soft(d.edge, `${kind}: a connector is drawn in the quieter ink`).toBe(d.tokens.dim);
  const plain = d.type.filter((t) => !t.title && t.transform !== 'none normal').map((t) => `${t.words}: ${t.transform}`);
  expect.soft(plain, `${kind}: names and labels are in plain case, unspaced`).toEqual([]);
  const sizes = d.type.filter((t) => !['12px', '13px'].includes(t.size)).map((t) => `${t.words}: ${t.size}`);
  expect.soft(sizes, `${kind}: text is set at 12 or 13 px`).toEqual([]);
  const fonts = d.type.filter((t) => t.font !== d.font).map((t) => `${t.words}: ${t.font}`);
  expect.soft(fonts, `${kind}: text is in Postbox’s font`).toEqual([]);
  expect.soft(d.checked, `${kind}: labels were measured against their boxes`).toBeGreaterThan(0);
  expect.soft(d.overflow, `${kind}: no label runs past its box`).toEqual([]);
}

for (const theme of /** @type {const} */ (['dark', 'light']))
  test.describe(`in the ${theme} theme`, () => {
    test.use({ colorScheme: theme });

    test('every diagram type in a reply draws in Postbox’s look', async ({ page }) => {
      const { rt } = app;
      const t = rt.createThread({
        projectId: Object.values(rt.store.state.projects)[0].id,
        title: `Diagrams, ${theme}`,
        personaIds: [arrange.persona(rt, 'researcher').id],
      });
      const se = arrange.agentIn(rt, t.id);
      const text = Object.values(SAMPLES)
        .map((src) => `\`\`\`mermaid\n${src}\n\`\`\``)
        .join('\n\n');
      arrange.post(rt, t.id, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text, status: 'done' });
      await page.goto(`${app.origin}/#/t/${t.id}`);
      await synced(page, app);
      const figures = page.locator(`.transcript[data-thread="${t.id}"] figure.diagram`);
      await expect(figures).toHaveCount(Object.keys(SAMPLES).length);
      for (const [i, kind] of Object.keys(SAMPLES).entries()) {
        await figures.nth(i).scrollIntoViewIfNeeded();
        await expect(figures.nth(i).locator('iframe'), `the ${kind} draws`).toHaveAttribute('data-sized', '1', { timeout: 20_000 });
        const out = figures.nth(i).frameLocator('iframe').locator('#out');
        await expect(out.locator('.err'), `Mermaid drew the ${kind}`).toHaveCount(0);
        expectPostboxLook(kind, await readDiagram(out));
      }
    });

    test('an app’s Mermaid, never set up, draws in Postbox’s look on the app’s stage, and takes the other theme when it draws again', async ({ page }) => {
      const out = await showDiagramApp(page, `Where books come from, ${theme}`, null);
      const first = await readDiagram(out);
      expectPostboxLook('the app’s flowchart', first);
      // The app draws again on the kit’s theme event, as an app that follows the theme does.
      const other = theme === 'dark' ? 'light' : 'dark';
      await page.emulateMedia({ colorScheme: other });
      await expect(out.locator('xpath=/ancestor::html'), 'the app hears the switch').toHaveAttribute('data-theme', other);
      await expect.poll(async () => (await readDiagram(out)).node?.fill, 'the diagram is drawn again, in other colors').not.toBe(first.node?.fill);
      expectPostboxLook('the app’s flowchart, drawn again', await readDiagram(out));
    });

    test('an app that names its own Mermaid theme and style keeps both, with its names in plain case', async ({ page }) => {
      const init = "{ theme: 'forest', themeCSS: '.node rect { stroke-width: 3px; }' }";
      const out = await showDiagramApp(page, `Its own theme, ${theme}`, init);
      const d = await readDiagram(out);
      expect
        .soft(
          d.type.filter((t) => t.transform !== 'none normal').map((t) => t.words),
          'names in plain case',
        )
        .toEqual([]);
      expect.soft(d.node?.fill, 'its own theme’s fill, not Postbox’s').not.toBe(d.tokens.panel);
      const width = await out.locator('svg .node rect.label-container').evaluateAll((els) => [...new Set(els.map((el) => getComputedStyle(el).strokeWidth))]);
      expect.soft(width, 'its own style').toEqual(['3px']);
    });
  });

// The diagram frame sets Mermaid’s securityLevel to strict (app/kit/diagram.js), and a diagram’s own init directive
// can’t change it. Mermaid cleans a node’s link at every level but loose, so the link’s address shows which drew it.
test('a diagram’s frame draws at Mermaid’s strict level, which its own settings can’t change', async ({ page }) => {
  const { rt } = app;
  const t = rt.createThread({
    projectId: Object.values(rt.store.state.projects)[0].id,
    title: 'Diagram settings',
    personaIds: [arrange.persona(rt, 'researcher').id],
  });
  const linked = 'flowchart LR\n  A[Shelf] --> B[Desk]\n  click A "javascript:void(0)"';
  const text = [linked, `%%{init: {"securityLevel": "loose"}}%%\n${linked}`].map((src) => `\`\`\`mermaid\n${src}\n\`\`\``).join('\n\n');
  const se = arrange.agentIn(rt, t.id);
  arrange.post(rt, t.id, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text, status: 'done' });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const figures = page.locator(`.transcript[data-thread="${t.id}"] figure.diagram`);
  await expect(figures).toHaveCount(2);
  for (const [i, which] of ['its frame’s settings', 'its own init directive'].entries()) {
    await figures.nth(i).scrollIntoViewIfNeeded();
    await expect(figures.nth(i).locator('iframe'), `the diagram with ${which} draws`).toHaveAttribute('data-sized', '1', { timeout: 20_000 });
    const link = figures.nth(i).frameLocator('iframe').locator('#out svg a');
    await expect(link, `the diagram with ${which} has its link`).toHaveCount(1);
    // Strict drops the link’s address or blanks it; loose keeps it as written.
    const href = await link.evaluate((a) => a.getAttribute('xlink:href') ?? a.getAttribute('href'));
    expect.soft([null, 'about:blank'], `the diagram with ${which} is drawn at the strict level, not with “${href}”`).toContain(href);
  }
});

/**
 * Shows an app that draws the sample flowchart with Mermaid, initialized with `init` (or never, when it’s null), and
 * draws it again when the theme changes. Returns its drawing’s box once all six nodes are drawn.
 * @param {import('@playwright/test').Page} page @param {string} title @param {string | null} init
 */
async function showDiagramApp(page, title, init) {
  const { rt } = app;
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title, personaIds: [arrange.persona(rt, 'researcher').id] });
  // It draws once its frame has a width: Mermaid measures its words, and measures nothing in a frame not yet laid out.
  const code = `<div id="out"></div><script>
const laidOut = () => new Promise((go) => { const look = () => (document.body.clientWidth > 0 ? go() : requestAnimationFrame(look)); look(); });
let n = 0;
let draw = null;
// Listening before Mermaid loads, as an app that sets up its theme first does.
postbox.on('theme', () => draw?.());
Promise.all([postbox.load('mermaid'), postbox.ready]).then(async ([mermaid]) => {
  await laidOut();
  ${init ? `mermaid.initialize(${init});` : ''}
  draw = async () => {
    const { svg } = await mermaid.render('m' + ++n, ${JSON.stringify(SAMPLES.flowchart)});
    document.getElementById('out').innerHTML = svg;
  };
  await draw();
});
</script>`;
  rt.toolsFor(arrange.agentIn(rt, t.id).id).show_app({ id: title.replace(/\W+/g, '-').toLowerCase(), title, code });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const out = page.frameLocator(`iframe.app-iframe[title="${title}"]`).locator('#out');
  await expect(out.locator('svg g.node'), 'the app drew its diagram').toHaveCount(6, { timeout: 20_000 });
  return out;
}
