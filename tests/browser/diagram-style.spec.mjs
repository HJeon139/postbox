// #2237: Mermaid diagrams draw in Postbox’s look, in both themes, wherever Mermaid draws: a reply’s, a review’s and the side
// panel’s diagrams (app/kit/diagram.js), and an agent app’s Mermaid (postbox.load('mermaid')), all from
// app/kit/mermaid-style.js. Mermaid’s own defaults gave notes a yellow fill and group titles a cool gray, colors
// Postbox has no token for, and Postbox’s `.label` heading style turned every node’s name into small spaced capitals.
// Each diagram type agents draw is checked: every fill, stroke and text color is one of the page’s tokens, nodes are
// Postbox’s cards (a panel fill, a firm edge, rounded corners), connectors are the quieter ink, text is Postbox’s font
// at 12 or 13 px in plain case, and no label runs past its box.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { SAMPLES } from './diagram-samples.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('diagram-style');
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

// Each reader runs in a diagram’s frame, so each holds the little it needs itself.

/**
 * The page’s tokens as computed colors, and every color the diagram paints with: its shapes’ fills and strokes, the
 * arrowheads its lines end in, its SVG text’s fill and its HTML labels’ color.
 * @param {Element} out
 */
function readPaint(out) {
  const svg = /** @type {SVGSVGElement} */ (out.querySelector('svg'));
  const css = getComputedStyle(document.documentElement);
  const probe = document.body.appendChild(document.createElement('i'));
  const rgb = (/** @type {string} */ value) => {
    probe.style.color = value;
    return getComputedStyle(probe).color;
  };
  const names = ['bg', 'panel', 'sunk', 'chip', 'line', 'line-strong', 'text', 'dim'];
  const tokens = Object.fromEntries(names.map((k) => [k, rgb(css.getPropertyValue(`--${k}`).trim())]));
  probe.remove();
  const unpainted = new Set(['none', 'rgba(0, 0, 0, 0)', 'transparent']);
  const shown = (/** @type {Element} */ el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const name = (/** @type {Element} */ el) => `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').trim().replace(/\s+/g, '.')}`;
  const shapes = [...svg.querySelectorAll('rect, path, polygon, circle, ellipse, line, polyline')];
  // The markers a shown line ends in, by the id its marker-start or marker-end names.
  const ends = new Set(shapes.filter(shown).flatMap((el) => ['marker-start', 'marker-end'].map((a) => /url\(#(.+)\)/.exec(el.getAttribute(a) ?? '')?.[1])));
  const paints = [];
  for (const el of shapes) {
    const marker = el.closest('marker');
    if (marker ? !ends.has(marker.id) : !shown(el)) continue;
    const s = getComputedStyle(el);
    if (!unpainted.has(s.fill)) paints.push(`${name(el)} fill ${s.fill}`);
    if (!unpainted.has(s.stroke) && Number.parseFloat(s.strokeWidth) > 0) paints.push(`${name(el)} stroke ${s.stroke}`);
  }
  for (const el of svg.querySelectorAll('text, foreignObject span, foreignObject p')) {
    if (!shown(el) || !el.textContent?.trim()) continue;
    const s = getComputedStyle(el);
    paints.push(`${name(el)} “${el.textContent.trim()}” text ${el.closest('foreignObject') ? s.color : s.fill}`);
  }
  return { tokens, paints };
}

/**
 * The diagram’s words with their type, the words that run past the shape they’re drawn in (each node’s, each sequence
 * actor’s and note’s, each entity’s), the page’s own font, and a node’s and a connector’s paint.
 * @param {Element} out
 */
function readShapes(out) {
  const svg = /** @type {SVGSVGElement} */ (out.querySelector('svg'));
  const words = (/** @type {Element} */ el) => el.textContent?.trim() ?? '';
  const shown = (/** @type {Element} */ el) => el.getBoundingClientRect().width > 0 && !!words(el);
  const type = [...svg.querySelectorAll('text, foreignObject span, foreignObject p')].filter(shown).map((el) => {
    const s = getComputedStyle(el);
    return { words: words(el), size: s.fontSize, font: s.fontFamily, transform: s.textTransform, title: !!el.closest('.cluster-label') };
  });
  const overflow = [];
  let checked = 0;
  // A label with no shape found around it counts as past its box: the check never passes by finding nothing.
  const inside = (/** @type {Element} */ inner, /** @type {Element | null} */ outer) => {
    checked++;
    const a = inner.getBoundingClientRect();
    const b = outer?.getBoundingClientRect();
    if (!b || a.left < b.left || a.right > b.right || a.top < b.top || a.bottom > b.bottom) overflow.push(words(inner));
  };
  for (const node of svg.querySelectorAll('g.node'))
    for (const label of [...node.querySelectorAll('.nodeLabel')].filter(shown))
      inside(label, node.querySelector(':scope > rect, :scope > polygon, :scope > path, :scope > g.label-container'));
  for (const box of svg.querySelectorAll('rect.actor, rect.note, rect.er.entityBox'))
    for (const label of [...(box.parentElement?.querySelectorAll(':scope > text') ?? [])].filter(shown)) inside(label, box);
  const node = svg.querySelector('.node rect.label-container, rect.actor, rect.er.entityBox');
  const edge = svg.querySelector('.flowchart-link, .transition, .messageLine0, .er.relationshipLine, .relation');
  return {
    type,
    overflow,
    checked,
    font: getComputedStyle(document.body).fontFamily,
    node: node && { fill: getComputedStyle(node).fill, stroke: getComputedStyle(node).stroke, rx: getComputedStyle(node).rx },
    edge: edge && getComputedStyle(edge).stroke,
  };
}

/** Reads one drawn diagram, its frame’s `#out`. @param {import('@playwright/test').Locator} out */
const readDiagram = async (out) => ({ ...(await out.evaluate(readPaint)), ...(await out.evaluate(readShapes)) });

/** Checks one diagram’s reading against Postbox’s look. */
function expectPostboxLook(kind, d) {
  const allowed = new Set(Object.values(d.tokens));
  const off = d.paints.filter((p) => !allowed.has(p.slice(p.lastIndexOf(' rgb') + 1)));
  expect.soft(d.paints.length && d.type.length, `${kind}: shapes and words were read`).toBeGreaterThan(0);
  expect.soft([...new Set(off)], `${kind}: every color is one of the page’s tokens`).toEqual([]);
  // A class diagram draws its classes as paths, which have no corners to round; the color check holds their paint.
  if (kind !== 'class')
    expect
      .soft(d.node, `${kind}: a node is a card, a panel fill with a firm, rounded edge`)
      .toEqual({ fill: d.tokens.panel, stroke: d.tokens['line-strong'], rx: '8px' });
  expect.soft(d.edge, `${kind}: a connector is drawn in the quieter ink`).toBe(d.tokens.dim);
  const plain = d.type.filter((t) => !t.title && t.transform !== 'none').map((t) => `${t.words}: ${t.transform}`);
  expect.soft(plain, `${kind}: names and labels are in plain case`).toEqual([]);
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

    test('an app’s Mermaid draws in Postbox’s look, on the app’s stage, and takes the other theme when it draws again', async ({ page }) => {
      const out = await showDiagramApp(page, `Where books come from, ${theme}`, '{ startOnLoad: false }');
      const first = await readDiagram(out);
      expectPostboxLook('the app’s flowchart', first);
      // The app draws again on the kit’s theme event, as an app that follows the theme does.
      const other = theme === 'dark' ? 'light' : 'dark';
      await page.emulateMedia({ colorScheme: other });
      await expect(out.locator('xpath=/ancestor::html'), 'the app hears the switch').toHaveAttribute('data-theme', other);
      await expect.poll(async () => (await readDiagram(out)).node?.fill, 'the diagram is drawn again, in other colors').not.toBe(first.node?.fill);
      expectPostboxLook('the app’s flowchart, drawn again', await readDiagram(out));
    });

    test('an app that names its own Mermaid theme keeps it, with its names in plain case', async ({ page }) => {
      const out = await showDiagramApp(page, `Its own theme, ${theme}`, "{ startOnLoad: false, theme: 'forest' }");
      const { type } = await readDiagram(out);
      expect(type.filter((t) => t.transform !== 'none').map((t) => t.words)).toEqual([]);
    });
  });

/**
 * Shows an app that draws the sample flowchart with Mermaid, initialized with `init`, and draws it again when the theme
 * changes. Returns its drawing’s box once all six nodes are drawn.
 * @param {import('@playwright/test').Page} page @param {string} title @param {string} init
 */
async function showDiagramApp(page, title, init) {
  const { rt } = app;
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title, personaIds: [arrange.persona(rt, 'researcher').id] });
  // It draws once its frame has a width: Mermaid measures its words, and measures nothing in a frame not yet laid out.
  const code = `<div id="out"></div><script>
const laidOut = () => new Promise((go) => { const look = () => (document.body.clientWidth > 0 ? go() : requestAnimationFrame(look)); look(); });
let n = 0;
Promise.all([postbox.load('mermaid'), postbox.ready]).then(async ([mermaid]) => {
  await laidOut();
  mermaid.initialize(${init});
  const draw = async () => {
    const { svg } = await mermaid.render('m' + ++n, ${JSON.stringify(SAMPLES.flowchart)});
    document.getElementById('out').innerHTML = svg;
  };
  postbox.on('theme', draw);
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
