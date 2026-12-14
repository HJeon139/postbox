// An SVG that repeats itself past a limit is skipped (#2219, server/svg-copies.mjs; designs/review-media-cases.md, 3).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HEAD_BYTES, mediaInfo } from '../server/media-check.mjs';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const of = (/** @type {string} */ text) => {
  const buf = Buffer.from(text);
  return mediaInfo(buf.subarray(0, HEAD_BYTES), buf.length).type;
};
const taken = (/** @type {string} */ text, /** @type {string} */ why) => assert.equal(of(text), 'image/svg+xml', why);
const refused = (/** @type {string} */ text, /** @type {RegExp} */ message, /** @type {string} */ why) =>
  assert.throws(() => of(text), { code: 'unreadable', message }, why);
const REPEATS = /^It’s an SVG, but it repeats its parts too many times to draw in a page .+ Repeat them less, or save it as a PNG, then send it again\.$/;

const svg = (/** @type {string} */ inside) => `<svg ${NS} viewBox="0 0 9 9">${inside}</svg>`;
const times = (/** @type {number} */ n, /** @type {(i: number) => string} */ f) => Array.from({ length: n }, (_, i) => f(i)).join('');

/**
 * A part made of ten of another, and so on, each named by ref: 10 to the levels of the first in all.
 * @param {number} levels @param {(id: string, i: number) => string} ref @param {(id: string, inside: string) => string} [part]
 */
const nested = (levels, ref, part = (id, inside) => `<g id="${id}">${inside}</g>`) =>
  svg(
    part('p0', '<rect width="1" height="1"/>') +
      times(levels - 1, (i) =>
        part(
          `p${i + 1}`,
          times(10, (j) => ref(`p${i}`, j)),
        ),
      ) +
      times(10, (j) => ref(`p${levels - 1}`, j)),
  );
const using = (/** @type {string} */ id) => `<use href="#${id}"/>`;
const as = (/** @type {string} */ tag) => (/** @type {string} */ id, /** @type {string} */ inside) => `<${tag} id="${id}">${inside}</${tag}>`;

test('#2219 an SVG that repeats itself past the limit is refused, saying what to change, and one that repeats itself less is taken', () => {
  refused(nested(5, using), REPEATS, '100,000 copies');
  refused(nested(400, using), REPEATS, 'more than a number can hold');
  taken(nested(3, using), '1,000 copies');
});

test('#2219 each way one part can draw another is counted', () => {
  for (const [what, ref, part] of /** @type {[string, (id: string) => string, (id: string, inside: string) => string][]} */ ([
    ['use', using, as('g')],
    ['use of a symbol', using, as('symbol')],
    ['fill', (id) => `<path fill="url(#${id})"/>`, as('pattern')],
    ['stroke', (id) => `<path stroke="red url(#${id})"/>`, as('pattern')],
    ['mask', (id) => `<path mask="url(#${id})"/>`, as('mask')],
    ['clip-path', (id) => `<path clip-path="url(#${id})"/>`, as('clipPath')],
    ['filter', (id) => `<path filter="url(#${id})"/>`, (id, inside) => `<filter id="${id}"><feImage href="#i${id}"/></filter><g id="i${id}">${inside}</g>`],
    ['marker-start', (id) => `<path marker-start="url(#${id})"/>`, as('marker')],
    ['marker-mid', (id) => `<path marker-mid="url(#${id})"/>`, as('marker')],
    ['marker, in a style', (id) => `<line style="marker:url(#${id})"/>`, as('marker')],
    ['a pattern’s own template', (id) => `<pattern href="#${id}"/>`, as('pattern')],
    ['an image', (id) => `<image href="#${id}"/>`, as('g')],
  ])) {
    refused(nested(6, ref, part), REPEATS, what);
    taken(nested(2, ref, part), what);
  }
});

test('#2219 a reference is read as a browser reads it, however it’s written', () => {
  const ref = (/** @type {string} */ text) => (/** @type {string} */ id) => text.replaceAll('ID', id);
  for (const written of [
    '<use href="#ID"/>',
    "<use href='#ID'></use>",
    '<use\n\thref\n=\n"#ID"/>',
    '<use xmlns:x="http://www.w3.org/1999/xlink" x:href="#ID"/>',
    `<s:use xmlns:s="http://www.w3.org/2000/svg" href="#ID"/>`,
    '<use a=">" href="#ID"/>',
    '<use href="&#35;ID"/>',
    '<use href="&#x23;ID"/>',
    '<use href=" &#9;#&#10;ID "/>',
    '<use href="#%70%30"/><use href="#ID"/>',
    '<path fill="url(#ID)"/>',
    `<path fill="url( '#ID' )"/>`,
    `<path fill="url(${' '.repeat(99)}&quot;#ID&quot;)"/>`,
    '<path fill="URL(#ID) red"/>',
    '<path fill="u\\72l(#ID)"/>',
    '<path fill="\\75 rl(\\23 ID)"/>',
    '<path style="a:b;fill:url(#ID)"/>',
    '<path style="a:&quot;;&quot;;fill/**/:/*;*/url(#ID)"/>',
    '<path style="mask: src(&quot;#ID&quot;)"/>',
    '<style>/*{*/.ID{fill:url(#ID)}</style><path class="a ID"/>',
    '<style><![CDATA[a>b, .x .ID:hover{fill:url(#ID)}]]></style><path class="ID"/>',
    '<style>@media all{@supports (a:b){path.ID{fill:url(#ID)}}}</style><path class="ID"/>',
    '<style>&#46;ID{fill:url(#ID)}</style><path class="ID"/>',
    '<style>&lt;!--.ID{fill:url(#ID)}--></style><path class="ID"/>',
    '<style>.x{a:"}\n;}.ID{fill:url(#ID)}</style><path class="ID"/>',
  ])
    refused(nested(6, ref(written), as('pattern')), REPEATS, written);
  // The id itself, in other words than its reference’s.
  const ids = (/** @type {string} */ id, /** @type {string} */ href) =>
    nested(
      6,
      (p) => `<use href="${href}${p}"/>`,
      (p, inside) => `<g id="${id}${p}">${inside}</g>`,
    );
  refused(ids('&#97;', '#a'), REPEATS, 'a character reference');
  refused(ids('é ', '#%C3%A9%20'), REPEATS, 'percent-escapes');
  refused(ids('a\t', '#a\t'), REPEATS, 'a tab, which XML reads as a space');
  refused(ids('%b', '#%%62'), REPEATS, 'an escape that isn’t whole');
  refused(ids('�', '#%FF'), REPEATS, 'an escape that isn’t UTF-8');
});

test('#2219 what’s inherited is counted for each element inside, and a rule for each element it can reach', () => {
  const hundred = '<pattern id="p"><g>' + times(100, () => '<rect/>') + '</g></pattern>';
  const paths = times(1000, () => '<path/>');
  refused(svg(`${hundred}<g fill="url(#p)">${paths}</g>`), REPEATS, 'fill on a group');
  taken(svg(`${hundred}<g clip-path="url(#p)">${paths}</g>`), 'clip-path is the group’s alone');
  refused(svg(`${hundred}<style>path{clip-path:inherit}</style><g clip-path="url(#p)">${paths}</g>`), REPEATS, 'unless a style says it’s inherited');
  for (const reaches of ['path', '*', ':not(.a)', '[d]', 'svg|path', 'g path', 'g>path', '.b,path', '#c path', ':is(.a,path)']) {
    refused(svg(`${hundred}<style>${reaches.replaceAll('>', '&gt;')}{stroke:url(#p)}</style><g>${paths}</g>`), REPEATS, reaches);
  }
  for (const reaches of ['.a', '#a', 'line', 'path.a', 'path .a:hover', '.a::before'])
    taken(svg(`${hundred}<style>${reaches}{stroke:url(#p)}</style><g>${paths}</g>`), reaches);
  refused(svg(`${hundred}<style>@keyframes k{to{fill:url(#p)}}</style>${paths}`), REPEATS, 'a keyframe');
  refused(svg(`<style>.a{clip-path:polygon(${times(900, (i) => `${i}px 0,`)}0 0)}</style>${times(900, () => '<path class="a"/>')}`), REPEATS, 'a long shape');
});

test('#2219 a marker is counted at each point of its path, and a filter’s step each time another takes it', () => {
  const marker = `<marker id="m">${times(20, () => '<rect/>')}</marker>`;
  const path = `<path d="M0 0${times(2000, () => 'h1v.1.1')}" `;
  refused(svg(`${marker}${path} marker-mid="url(#m)"/>`), REPEATS, 'at each point');
  taken(svg(`${marker}${path} marker-end="url(#m)"/>`), 'at its end');
  const steps = (/** @type {number} */ n, /** @type {(i: number) => string} */ step) =>
    svg(`<filter id="f"><feOffset result="r0"/>${times(n, step)}</filter><rect filter="url(#f)"/>`);
  refused(
    steps(20, (i) => `<feBlend in="r${i}" in2="r${i}" result="r${i + 1}"/>`),
    REPEATS,
    'taken twice, twenty times over',
  );
  refused(
    steps(20, () => '<feMerge><feMergeNode/><feMergeNode/></feMerge>'),
    REPEATS,
    'the step before, unnamed',
  );
  taken(
    steps(20, (i) => `<feOffset in="r${i}" result="r${i + 1}"/>`),
    'taken once',
  );
});

test('#2219 an SVG in another’s address is counted with it, and held to the same checks', () => {
  const inside = (/** @type {string} */ text, how = 'base64') =>
    svg(`<image href="data:image/svg+xml${how === 'base64' ? `;base64,${Buffer.from(text).toString('base64')}` : `,${encodeURIComponent(text)}`}"/>`);
  refused(inside(nested(5, using)), REPEATS, 'base64');
  refused(inside(nested(5, using), 'percent'), REPEATS, 'percent-escapes');
  refused(inside(inside(nested(5, using))), REPEATS, 'two deep');
  refused(svg(`<style>.a{background:url("data:image/svg+xml;base64,${Buffer.from(nested(5, using)).toString('base64')}")}</style>`), REPEATS, 'in a style');
  taken(inside(svg('<rect/>')), 'one that repeats nothing');
  refused(inside(`<!DOCTYPE svg [<!ENTITY a "b">]>${svg('')}`), /DOCTYPE defines entities/, 'its DOCTYPE');
  refused(inside('hello'), /can’t read an SVG inside it/, 'no SVG');
  refused(inside(inside(inside(inside(svg(''))))), /more than 3 deep/, 'four deep');
  taken(
    svg('<image href="data:image/png;base64,iVBORw0KGgo="/><style>@font-face{font-family:a;src:url(data:font/woff2;base64,d09GMg)}</style>'),
    'a picture and a font',
  );
});

test('#2219 what can’t be counted is refused, saying why', () => {
  for (const [inside, message] of /** @type {[string, RegExp][]} */ ([
    ['<g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g>', /one of its parts draws itself/],
    ['<g id="a"><use href="#a"/></g><use href="#a"/>', /./],
    ['<path style="--a:url(#b)"/>', /a style variable of its/],
    ['<style>a{--a:var(--b);--b:var(--c);--c:red}</style>', /name each other more than two deep/],
    ['<style>@function --a(){result:red} a{fill:--a()}</style>', /a function of their own/],
    ['<g id="&eacute;"/>', /&name; that XML doesn’t define/],
    ['<g id="a" id="b"/>', /isn’t well formed/],
    ['<feBlend><set attributeName="in" to="a"/></feBlend>', /its animation changes which/],
    ['<use href="#a"><set attributeName="href" to="#b"/></use>', /its animation changes which/],
    ['<path><animate attributeName="fill" values="red;url(#b)"/></path>', /its animation changes which/],
    ['<style>@import "data:text/css,a";</style>', /loads styles from an address/],
    ['<style>p{-webkit-box-reflect:below}</style>', /box-reflect/],
    ['<g>', /isn’t well formed/],
    ['<g></a>', /isn’t well formed/],
    ['<g a=b/>', /isn’t well formed/],
    ['<!-- ', /isn’t well formed/],
  ])) {
    if (message.source === '.') taken(svg(inside), inside);
    else refused(svg(inside), message, inside);
  }
  const sheet = (/** @type {string} */ href) => `<?xml-stylesheet type="text/css" href="${href}"?>${svg('')}`;
  refused(sheet('data:text/css,a'), /loads styles from an address/, 'a style sheet in its address');
  refused(sheet('data:text/css,a').replace('type', '\u2028type'), /loads styles from an address/, 'with a line separator in it');
  refused(`${svg('')}<?xml-stylesheet href="data:text/css,a"?>`, /loads styles from an address/, 'after the svg element');
  refused(svg('<style>@import "data:application/x-unknown-content-type,a";</style>'), /loads styles from an address/, 'of no known type');
  taken(sheet('a.css'), 'one in another file, which isn’t loaded');
});

test('#2219 a rule can reach the part it names, which a browser draws without it', () => {
  const arrow = '<style>path{marker-end:url(#arrow)}</style><marker id="arrow"><path d="M0 0h1v1z"/></marker>';
  taken(svg(times(500, () => '<path d="M0 0h9"/>') + `<defs>${arrow}</defs>`), 'one that comes after them');
  taken(svg(arrow + times(500, () => '<path d="M0 0h9"/>')), 'an arrow on each line');
  refused(svg(arrow.replace('</marker>', `${times(99, () => '<path/>')}</marker>`) + times(500, () => '<path d="M0 0h9"/>')), REPEATS, 'and counted on each');
});

test('#2219 an id that’s named twice is drawn twice, in one element, one value or one rule', () => {
  const marker = (/** @type {string} */ ends) =>
    svg(times(18, (i) => `<marker id="m${i + 1}"><path ${ends.replaceAll('ID', `m${i}`)}/></marker>`) + '<path marker-end="url(#m18)"/>');
  refused(marker('marker-start="url(#ID)" marker-end="url(#ID)"'), REPEATS, 'two to the eighteenth');
  taken(marker('marker-end="url(#ID)"'), 'once each');
  const list = (/** @type {number} */ n) => svg(`<filter id="f"><feOffset/></filter><rect style="filter:${'url(#f) '.repeat(n)}"/>`);
  refused(list(900), REPEATS, 'a list of one filter');
  taken(list(9), 'a short one');
});

test('#2219 styles are read as a browser reads them: each element alone, in any case, and with only CSS’s own spaces', () => {
  const marker = `<marker id="m">${times(100, () => '<rect/>')}</marker>`;
  const paths = times(1000, () => '<path class="a\u00a0b" d="M0 0h9"/>');
  const rule = '.a\u00a0b{marker-end:url(#m)}';
  for (const styles of [
    rule,
    `/*</style><style>${rule}`,
    `a{b:"</style><style>${rule}`,
    `a{b:(</style><style>${rule}`,
    rule.replace('a', '\\61\u00a0').replace('\u00a0\u00a0', '\u00a0'),
  ])
    refused(svg(`${marker}<style>${styles}</style>${paths}`), REPEATS, styles);
  const mask = `<mask id="k">${times(99, () => '<rect/>')}</mask>`;
  refused(svg(`${mask}<g mask="url(#k)">${times(300, () => '<rect mask="INHERIT"/>')}</g>`), REPEATS, 'INHERIT');
  refused(svg(`<text id="t" rotate="1">${'\u00a0'.repeat(400)}</text>${times(100, () => using('t'))}`), REPEATS, 'non-breaking spaces, each placed');
});

test('#2219 a style with variables takes as long as it is with them written out', () => {
  const filter = (/** @type {number} */ n) => svg(`<rect style="--a:${'blur(1px) '.repeat(n)};filter:${'var(--a) '.repeat(n)}"/>`);
  refused(filter(60), REPEATS, '3,600 steps');
  taken(filter(4), '16 steps');
  taken(
    svg('<style>svg{--line:red;--_line:var(--line, color-mix(in srgb, var(--fg) 50%, var(--bg)))} path{stroke:var(--_line)}</style><path/>'),
    'a theme’s colors',
  );
});

test('#2219 a picture that’s inherited, or a page’s background, is counted too', () => {
  const picture = `data:image/svg+xml;base64,${Buffer.from(nested(3, using)).toString('base64')}`;
  refused(svg(`<ul style="list-style-image:url(${picture})">${times(99, () => '<li/>')}</ul>`), REPEATS, 'on each item');
  refused(svg(times(40, () => `<body background="${picture}"/>`)), REPEATS, 'a background');
});

test('#2219 ordinary charts and diagrams are taken', () => {
  // Each as its tool wrote it.
  for (const name of ['mermaid-state', 'matplotlib']) taken(readFileSync(new URL(`./fixtures/svg/${name}.svg.txt`, import.meta.url), 'utf8'), name);
  const glyph = (/** @type {number} */ i) => `<path id="g${i}" d="M ${times(17, (j) => `${j}.5 ${i} Q 1 2 3 4 `)} z"/>`;
  taken(
    svg(`<defs>${times(60, glyph)}</defs>${times(5000, (i) => `<use xlink:href="#g${i % 60}" x="${i}.25" y="100.75"/>`)}`),
    'a page of text drawn as glyphs',
  );
  taken(
    svg(
      `<defs><path id="m" d="M 0 3 C 0.79 3 1.55 2.68 2.12 2.12 C 2.68 1.55 3 0.79 3 0 z" style="stroke: #1f77b4"/></defs><g clip-path="url(#c)">${times(10_000, (i) => `<use xlink:href="#m" x="${i}.2" y="9.5" style="fill: #1f77b4; stroke: #1f77b4"/>`)}</g><clipPath id="c"><rect/></clipPath>`,
    ),
    'a scatter of 10,000 marks',
  );
  taken(
    svg(`<clipPath id="c"><rect/></clipPath>${times(10_000, (i) => `<path d="M ${i} 0 h 1 v 1 h -1 z" clip-path="url(#c)" style="fill: #440154"/>`)}`),
    'a heat map of 10,000 cells, each clipped',
  );
  taken(
    svg(`<style>.s0{fill:url(#g)}</style><linearGradient id="g"><stop/><stop/></linearGradient>${times(5000, () => '<path class="s0"/>')}`),
    'a gradient in a style',
  );
});

test('#2219 an SVG made to be slow to count is counted or refused in seconds', () => {
  const MIB = 1024 * 1024;
  const fill = (/** @type {string} */ piece, head = '', tail = '') =>
    `<svg ${NS}>${head}${piece.repeat((MIB - 200 - head.length - tail.length) / piece.length)}${tail}</svg>`;
  const deep = Math.floor((MIB - 200) / 7);
  for (const slow of [
    fill('<a/>'),
    fill('<use href="#a"/>'),
    fill('<g id="a"/>', '<use href="#a"/>'),
    fill('<path/>', '<style>path{marker-end:url(#a)}</style><marker id="a">', '</marker>'),
    fill('a,', '<style>', '</style>'),
    fill('(', '<style>', '</style>'),
    fill(`url(${' '.repeat(2000)}x`, '<style>', '</style>'),
    fill(' ', '<use href="#a', 'b"/>'),
    svg(`<style>p{marker-end:url(#a)}</style><marker id="a">${'<p>'.repeat(deep - 20)}${'</p>'.repeat(deep - 20)}</marker>`),
    `<!--${'<?xml-stylesheet'.repeat(MIB / 16 - 20)}-->${svg('')}`,
    svg('<g>'.repeat(deep) + '</g>'.repeat(deep)),
    `<svg ${NS}><text x="1 2">${'<tspan>a'.repeat(deep / 3)}${'</tspan>'.repeat(deep / 3)}</text></svg>`,
  ]) {
    const from = performance.now();
    try {
      of(slow);
    } catch (e) {
      assert.equal(/** @type {any} */ (e).code, 'unreadable', String(e));
    }
    assert.ok(performance.now() - from < 5000, slow.slice(0, 80));
  }
});
