// Reads a drawn Mermaid diagram for diagram-style.spec.mjs: its paint, its words and their boxes, and each of Postbox’s
// rules for its parts (#2237). Each reader runs in the diagram’s frame, so each holds the little it needs itself.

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
  // A straight line has no width or no height: either one is enough to be drawn.
  const shown = (/** @type {Element} */ el) => el.getBoundingClientRect().width > 0 || el.getBoundingClientRect().height > 0;
  const name = (/** @type {Element} */ el) => `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').trim().replace(/\s+/g, '.')}`;
  const shapes = [...svg.querySelectorAll('rect, path, polygon, circle, ellipse, line, polyline')];
  // The markers a shown line ends in, by the id its marker-start or marker-end names.
  const ends = new Set(shapes.filter(shown).flatMap((el) => ['marker-start', 'marker-end'].map((a) => /url\(#(.+)\)/.exec(el.getAttribute(a) ?? '')?.[1])));
  const paints = [];
  const words = [];
  let markerCircles = 0;
  for (const el of shapes) {
    const marker = el.closest('marker');
    if (marker ? !ends.has(marker.id) : !shown(el)) continue;
    if (marker && el.tagName === 'circle') markerCircles++;
    const s = getComputedStyle(el);
    if (!unpainted.has(s.fill)) paints.push(`${name(el)} fill ${s.fill}`);
    if (!unpainted.has(s.stroke) && Number.parseFloat(s.strokeWidth) > 0) paints.push(`${name(el)} stroke ${s.stroke}`);
  }
  for (const el of svg.querySelectorAll('text, foreignObject span, foreignObject p')) {
    if (!shown(el) || !el.textContent?.trim()) continue;
    const s = getComputedStyle(el);
    words.push(`${name(el)} “${el.textContent.trim()}” text ${el.closest('foreignObject') ? s.color : s.fill}`);
  }
  return { tokens, paints, words, markerCircles };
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
    return {
      words: words(el),
      size: s.fontSize,
      font: s.fontFamily,
      transform: `${s.textTransform} ${s.letterSpacing}`,
      title: !!el.closest('.cluster-label'),
    };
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
    node: node && { fill: getComputedStyle(node).fill, stroke: getComputedStyle(node).stroke },
    edge: edge && getComputedStyle(edge).stroke,
  };
}

/**
 * Postbox’s rules for a diagram’s shapes, read: how many parts each found to check, and the parts that break it.
 * @param {Element} out @param {{ bg: string, line: string }} tokens the page’s, as computed colors
 */
function readShapeRules(out, { bg, line }) {
  const svg = /** @type {SVGSVGElement} */ (out.querySelector('svg'));
  const css = (/** @type {Element} */ el) => getComputedStyle(el);
  const all = (/** @type {string} */ sel) =>
    [...svg.querySelectorAll(sel)].filter((el) => el.getBoundingClientRect().width > 0 || el.getBoundingClientRect().height > 0);
  /** @type {Record<string, { checked: number, wrong: string[] }>} */
  const rules = {};
  const rule = (/** @type {string} */ name, /** @type {Element[]} */ els, /** @type {(el: Element) => string | null} */ problem) => {
    rules[name] = { checked: els.length, wrong: els.map(problem).filter((p) => p !== null) };
  };
  const was = (/** @type {string} */ what, /** @type {string} */ got, /** @type {string} */ want) => (got === want ? null : `${what}: ${got}`);
  const words = (/** @type {Element} */ el) => el.textContent?.trim() ?? '';
  // A rectangle “[ ]” has no rx of its own, a rounded one “( )” Mermaid’s 5, a stadium “([ ])” half its height.
  const corners = { null: '4px', 5: '14px' };
  rule('flowchart shapes keep their own corners', all('.node.default rect.label-container'), (el) => {
    const own = el.getAttribute('rx');
    return was(`rx ${own}`, css(el).rx, corners[String(own)] ?? `${own}px`);
  });
  rule('cards have 8 px corners', all('rect.actor, rect.note, rect.er.entityBox, .statediagram-state rect.label-container'), (el) =>
    was(el.getAttribute('class') ?? '', css(el).rx, '8px'),
  );
  rule('groups have 10 px corners, a quiet edge and no fill of their own', all('.cluster rect, .statediagram-cluster rect.outer'), (el) =>
    was('group', `${css(el).rx} ${css(el).stroke} ${css(el).fill}`, `10px ${line} ${bg}`),
  );
  rule('a composite state draws one edge and no fill', all('.statediagram-cluster rect.inner'), (el) =>
    was('inner', `${css(el).stroke} ${css(el).fill}`, 'none none'),
  );
  // Each layer Mermaid can paint behind an edge label: the box, the label’s wrapper and its words.
  const behind = (/** @type {Element} */ el) => (el.tagName === 'rect' ? css(el).fill : css(el).backgroundColor);
  rule(
    'edge labels sit on the diagram’s background',
    all('.edgeLabel .labelBkg, span.edgeLabel, .edgeLabel p, .edgeLabel rect, .er.relationshipLabelBox'),
    (el) =>
      ['rgba(0, 0, 0, 0)', 'none', bg].includes(behind(el))
        ? null
        : `${el.getAttribute('class') ?? el.tagName} “${words(el.closest('.edgeLabel') ?? el)}”: ${behind(el)}`,
  );
  rule('actors are 44 px cards', all('rect.actor'), (el) => was('actor', el.getAttribute('height') ?? '', '44'));
  // Mermaid sizes a class’s ends a pixel short of their words, so a box that clips them cuts their descenders off.
  rule('a class’s ends aren’t cut off', all('.edgeTerminals foreignObject'), (el) => {
    const label = el.querySelector('.edgeLabel');
    const past = label && label.getBoundingClientRect().bottom > el.getBoundingClientRect().bottom;
    return past && css(el).overflow !== 'visible' ? `“${words(label)}” is cut off` : null;
  });
  rule('a node’s name has room on each side', all('.node'), (el) => {
    const box = el.querySelector(':scope > rect.label-container')?.getBoundingClientRect();
    const label = el.querySelector('.nodeLabel')?.getBoundingClientRect();
    if (!box || !label) return null;
    return Math.round(Math.min(label.left - box.left, box.right - label.right)) < 8 ? `${words(el)} has under 8 px` : null;
  });
  return rules;
}

/**
 * Postbox’s rules for a diagram’s words and lines, read as readShapeRules reads its shapes.
 * @param {Element} out @param {{ bg: string, dim: string }} tokens the page’s, as computed colors
 */
function readTypeRules(out, { dim }) {
  const svg = /** @type {SVGSVGElement} */ (out.querySelector('svg'));
  const css = (/** @type {Element} */ el) => getComputedStyle(el);
  const all = (/** @type {string} */ sel) =>
    [...svg.querySelectorAll(sel)].filter((el) => el.getBoundingClientRect().width > 0 || el.getBoundingClientRect().height > 0);
  /** @type {Record<string, { checked: number, wrong: string[] }>} */
  const rules = {};
  const rule = (/** @type {string} */ name, /** @type {Element[]} */ els, /** @type {(el: Element) => string | null} */ problem) => {
    rules[name] = { checked: els.length, wrong: els.map(problem).filter((p) => p !== null) };
  };
  const was = (/** @type {string} */ what, /** @type {string} */ got, /** @type {string} */ want) => (got === want ? null : `${what}: ${got}`);
  const words = (/** @type {Element} */ el) => el.textContent?.trim() ?? '';
  rule('group headings are small spaced capitals in the quieter ink', all('.cluster-label span'), (el) =>
    was(
      words(el),
      `${css(el).textTransform} ${css(el).letterSpacing} ${css(el).fontWeight} ${css(el).fontSize} ${css(el).color}`,
      `uppercase 0.72px 600 12px ${dim}`,
    ),
  );
  rule(
    'names are 13 px at medium weight',
    all('.node .nodeLabel, text.actor tspan').filter((el) => !el.closest('.cluster-label') && words(el)),
    (el) => was(words(el), `${css(el).fontSize} ${css(el).fontWeight}`, '13px 500'),
  );
  rule('flowchart and state lines are 1.5 px', all('.flowchart-link, .transition:not(.note-edge)'), (el) => was('line', css(el).strokeWidth, '1.5px'));
  rule(
    'edge labels are the quieter ink',
    all('.edgeLabel p, .er.relationshipLabel').filter((el) => words(el)),
    (el) => was(words(el), el.tagName === 'text' ? css(el).fill : css(el).color, dim),
  );
  rule(
    'a line stops short of its label',
    all('.edgeLabel p').filter((el) => words(el)),
    (el) => was(words(el), css(el).paddingLeft, '4px'),
  );
  rule('lifelines are dotted', all('.actor-line'), (el) => was('lifeline', css(el).strokeDasharray, '2px, 4px'));
  return rules;
}

/** Reads one drawn diagram, its frame’s `#out`. @param {import('@playwright/test').Locator} out */
export const readDiagram = async (out) => {
  const paint = await out.evaluate(readPaint);
  return {
    ...paint,
    ...(await out.evaluate(readShapes)),
    rules: { ...(await out.evaluate(readShapeRules, paint.tokens)), ...(await out.evaluate(readTypeRules, paint.tokens)) },
  };
};
