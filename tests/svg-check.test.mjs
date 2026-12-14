// What a review takes as an SVG, by how its text starts (#2219, server/svg-check.mjs; designs/review-media-cases.md, 3).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HEAD_BYTES, mediaInfo, pictureInfo } from '../server/media-check.mjs';
import { REVIEW_SKIPPED } from '../shared/limits.mjs';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const of = (/** @type {string | Buffer} */ text) => {
  const buf = Buffer.from(/** @type {any} */ (text));
  return mediaInfo(buf.subarray(0, HEAD_BYTES), buf.length);
};
const sized = (/** @type {string} */ attributes) => {
  const { width, height } = of(`<svg ${NS} ${attributes}/>`);
  return [width, height];
};
const svg = `<svg ${NS} width="4" height="3"/>`;
const SVG = { type: 'image/svg+xml', width: 4, height: 3, moves: false };

test('#2219 an SVG is known by its first element, whatever comes before it: nothing, a BOM, an XML line, a comment, a plain DOCTYPE', () => {
  const plain = '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">';
  for (const before of [
    '',
    '﻿',
    '\n  ',
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<!-- made by <svg> & a tool -->',
    plain,
    `<?xml version="1.0"?><!--a--><?xml-stylesheet href="a.css"?>${plain}\n<!--b-->`,
  ])
    assert.deepEqual(of(before + svg), SVG, before);
  assert.deepEqual(of('<s:svg xmlns:s="http://www.w3.org/2000/svg" width="4" height="3"/>'), SVG, 'with a prefix');
  assert.deepEqual(pictureInfo(Buffer.from(svg), svg.length), SVG, 'from a host too');
});

test('#2219 another text file is no SVG: HTML that holds one, other XML, and text', () => {
  const neither = { code: 'not-media', message: /^It isn’t a PNG, JPEG, GIF, WebP, AVIF or SVG picture, or an MP4/ };
  for (const text of [
    `<!doctype html><html><body>${svg}</body></html>`,
    `<!DOCTYPE html [<!ENTITY a "b">]><html>${svg}</html>`,
    `<html>${svg}`,
    '<svgs/>',
    '<',
    '<!--',
    '<?xml',
    '<!DOCTYPE svg',
    `words ${svg}`,
    '# A heading',
  ])
    assert.throws(() => of(text), neither, text);
  assert.throws(() => of(Buffer.from(`﻿${svg}`, 'utf16le')), neither, 'UTF-16');
});

/** What an SVG a browser couldn’t or shouldn’t draw is refused with, whole in what its place shows. */
const refusal = (/** @type {RegExp} */ message) => (/** @type {any} */ e) => {
  assert.equal(e.code, 'unreadable');
  assert.match(e.message, message);
  assert.ok(e.message.length <= REVIEW_SKIPPED.why, `${e.message.length} characters`);
  return true;
};

test('#2219 an SVG whose DOCTYPE defines entities is refused, saying so, however it’s written', () => {
  for (const doctype of [
    '<!DOCTYPE svg [<!ENTITY a "b">]>',
    '<!DOCTYPE svg PUBLIC "a>[" \'b\' [ <!ENTITY % x SYSTEM "y"> %x; ]>',
    '<!DOCTYPE svg[]>',
    '<!DOCTYPE s:svg [',
    `<!--> ${svg} --><!DOCTYPE svg [<!ENTITY a "b">]>`,
    `<!---> ${svg} --><!DOCTYPE svg [<!ENTITY a "b">]>`,
    `<?> ${svg} ?><!DOCTYPE svg [<!ENTITY a "b">]>`,
  ])
    assert.throws(
      () => of(doctype + svg),
      refusal(/its DOCTYPE defines entities, or other things of its own\. Write out each &name; it defines, take out the part of it in \[ \]/),
      doctype,
    );
});

test('#2219 an SVG with no namespace, which browsers don’t draw, or that isn’t UTF-8, is refused, saying what to change', () => {
  for (const root of ['<svg width="4"/>', '<svg xmlns="http://www.w3.org/1999/xhtml"/>', `<s:svg ${NS}/>`, `<svg data-a='${NS}'/>`])
    assert.throws(() => of(root), refusal(/Add xmlns="http:\/\/www\.w3\.org\/2000\/svg" to its svg element/), root);
  assert.throws(() => of(Buffer.from(`<svg ${NS}><text>\xe9</text></svg>`, 'latin1')), refusal(/its text isn’t UTF-8/));
});

test('#2219 an XML line can name UTF-8 or an encoding that reads its ASCII alike; one that could read it as other text is refused', () => {
  const named = (/** @type {string} */ rest) => of(`<?xml version="1.0"${rest}?>${svg}`);
  for (const rest of [
    '',
    ' encoding="UTF-8"',
    " encoding = 'utf-8' standalone='no' ",
    ' encoding="ISO-8859-1"',
    ' encoding="windows-1252"',
    ' standalone="yes"',
  ])
    assert.deepEqual(named(rest), SVG, rest);
  for (const rest of [
    ' encoding="ISO-2022-JP"',
    ' encoding="UTF-16"',
    ' encoding="gb18030"',
    ' encoding="utf-8" encoding="ISO-2022-JP"',
    ' encoding=utf-8',
    ' encoding="iso-2022-jp" x="encoding=\'utf-8\'"',
  ])
    assert.throws(() => named(rest), refusal(/its text isn’t UTF-8/), rest);
});

test('#2219 an SVG is read whole, up to 5 MiB, and a longer one is refused, saying so', () => {
  const [start, end] = [`<svg ${NS}><text>`, '</text></svg>'];
  const whole = start + 'a'.repeat(HEAD_BYTES - start.length - end.length) + end;
  assert.equal(of(whole).type, 'image/svg+xml');
  assert.throws(() => of(`${whole} `), refusal(/longer than the 5 MiB Postbox reads\. Make it simpler, or save it as a PNG/));
  assert.throws(() => of(Buffer.from(`${start}é`).subarray(0, -1)), refusal(/isn’t UTF-8/), 'a character cut at its end');
});

test('#2219 an SVG’s size is its own in px, or one side and its viewBox’s shape, or its viewBox’s at 300 px or more, and else a browser’s 300 × 150', () => {
  assert.deepEqual(sized('width="400" height="300"'), [400, 300]);
  assert.deepEqual(sized(`width='3in' height="72pt" viewBox="0 0 1 1"`), [288, 96]);
  assert.deepEqual(sized('width="10cm" height="50MM"'), [378, 189]);
  assert.deepEqual(sized('width="200" viewBox="0 0 800 400"'), [200, 100]);
  assert.deepEqual(sized('height="1e2px" viewBox="0,0,800,400"'), [200, 100]);
  assert.deepEqual(sized('viewBox="-5 -5 800 450"'), [800, 450]);
  assert.deepEqual(sized('width="100%" height="100%" viewBox="0 0 800 450"'), [800, 450]);
  assert.deepEqual(sized('viewBox="0 0 1 .5"'), [300, 150], 'one whose units are large is still seen');
  for (const none of [
    '',
    'width="100%"',
    'width="0" height="-4"',
    'width="1.2.3"',
    'viewBox="0 0 0 0"',
    'viewBox="0 0 4"',
    'viewBox="0 0 a b"',
    'viewBox="0 0 1e300 1e300"',
  ])
    assert.deepEqual(sized(none), [300, 150], none);
  assert.deepEqual(sized('width="200"'), [200, 150]);
  assert.deepEqual(sized('height="40" width="100%"'), [300, 40]);
  assert.deepEqual(sized('width="40000" height="20000"'), [8192, 4096], 'drawn no larger than any picture, in its shape');
  assert.deepEqual(sized('width="1e12" height="1"'), [8192, 1]);
});

test('#2219 an SVG that moves says so: by its own elements, or its styles', () => {
  const moves = (/** @type {string} */ inside) => of(`<svg ${NS}>${inside}</svg>`).moves;
  for (const inside of [
    '<rect><animate attributeName="x"/></rect>',
    '<animateTransform/>',
    '<s:animateMotion xmlns:s="http://www.w3.org/2000/svg" dur="1s"/>',
    '<set\nto="b"/>',
    '<style>@keyframes a{}</style>',
    '<style>@-webkit-keyframes a{}</style>',
    '<image href="data:image/gif;base64,R0"/>',
  ])
    assert.equal(moves(inside), true, inside);
  for (const inside of ['', '<rect/>', '<settings/>', '<style>.animate { color: red }</style>', '<text>a set of them</text>'])
    assert.equal(moves(inside), false, inside);
});

test('#2219 an SVG made to be slow to read is read or refused in under a second', () => {
  const n = HEAD_BYTES - 200;
  for (const slow of [
    `<!DOCTYPE svg ${'"a" '.repeat(n / 4)}`,
    `<!DOCTYPE svg "${"'".repeat(n)}`,
    `<!DOCTYPE svg ${'x'.repeat(n)}`,
    `<?xml ${'encoding '.repeat(n / 9)}?>${svg}`,
    `<?xml ${'encoding'.padEnd(n)}?>${svg}`,
    `<!--${'<!--'.repeat(n / 4)}`,
    ' '.repeat(n),
    `<svg${' '.repeat(n)}`,
    `<svg ${'a'.repeat(n)}`,
    `<svg ${'a="" '.repeat(n / 5)}>`,
    `<svg ${NS} width="${'1'.repeat(n)}"/>`,
    `<svg ${NS}>${'<a'.repeat(n / 2)}`,
    `<${'a'.repeat(n)}`,
    '<?a?>'.repeat(n / 5),
  ]) {
    const from = performance.now();
    try {
      of(slow);
    } catch (e) {
      assert.ok(['not-media', 'unreadable'].includes(/** @type {any} */ (e).code), String(e).slice(0, 200));
    }
    assert.ok(performance.now() - from < 1000, `${slow.slice(0, 30)} took ${Math.round(performance.now() - from)} ms`);
  }
});
