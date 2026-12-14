// #780: a review block shows images from the agent’s folder, attached to the block’s revision (designs note
// as_BkHPLMds v3, §1 and §4). renderMarkdown takes files, keyed by each file’s name and kept ref, and an image target
// resolves only when it equals a key byte for byte. Every other relative target is refused, with the rule named.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderMarkdown } from '../shared/markdown.mjs';
import { reviewFileKeys } from '../shared/review-files.mjs';

const pageOrigin = 'http://127.0.0.1:4999';
const fig = { url: '/api/threads/th_1/items/it_1/files/today.png?sha=ab12', width: 640, height: 480 };
const files = { 'figs/today.png': fig, 'today.png': fig };

test('#780 an attached file’s ref renders as the route’s same-origin path, with its width and height', () => {
  const html = renderMarkdown('![Today](figs/today.png)', { pageOrigin, files });
  assert.match(html, /<img class="md-img" src="\/api\/threads\/th_1\/items\/it_1\/files\/today\.png\?sha=ab12"/);
  assert.match(html, /width="640" height="480"/);
  assert.match(html, /alt="Today"/);
});

test('#780 the file’s name matches as well as its ref', () => {
  assert.match(renderMarkdown('![x](today.png)', { pageOrigin, files }), /src="\/api\/threads\/th_1\//);
});

test('#780 without files, a relative image is refused as on main', () => {
  assert.match(renderMarkdown('![x](figs/today.png)', { pageOrigin }), /isn’t a full https address/);
});

for (const target of ['../x.png', '/etc/x.png', 'figs/other.png', './figs/today.png', 'figs/today%2Epng', 'FIGS/today.png', 'figs/today.png.bak', 'figs/today'])
  test(`#780 “${target}” is refused: only an exact key resolves, with no decoding or tidying`, () => {
    const html = renderMarkdown(`![x](${target})`, { pageOrigin, files });
    assert.doesNotMatch(html, /<img/);
    assert.match(html, /isn’t a full https address or a file attached to this block/);
  });

test('#780 an https image still renders, and a key never shadows a full address', () => {
  assert.match(renderMarkdown('![x](https://example.com/a.png)', { pageOrigin, files }), /src="https:\/\/example\.com\/a\.png"/);
});

test('#780 a target named like an object’s own property never resolves through its prototype', () => {
  for (const target of ['constructor', '__proto__', 'toString', 'hasOwnProperty'])
    assert.doesNotMatch(renderMarkdown(`![x](${target})`, { pageOrigin, files }), /<img/, target);
});

test('#780 the URL and the size come only from the attached record, escaped', () => {
  const evil = { 'a.png': { url: '/x"onerror="alert(1)', width: '9" onload="x', height: 2 } };
  const html = renderMarkdown('![x](a.png)', { pageOrigin, files: evil });
  assert.doesNotMatch(html, /"onerror=|onload=/);
  assert.match(html, /width="0" height="2"/);
});

test('#780 the page keys each file by name and ref, as the route’s same-origin path', () => {
  const item = { id: 'it 1', files: [{ name: 'today.png', ref: 'figs/today.png', sha256: 'ab12', width: 4, height: 3 }] };
  const keys = reviewFileKeys('th/1', item);
  const want = {
    url: '/api/threads/th%2F1/items/it%201/files/today.png?sha=ab12',
    width: 4,
    height: 3,
    video: false,
    svg: false,
    copy: 'ab12',
    name: 'today.png',
    moves: false,
  };
  assert.deepEqual({ ...keys }, { 'figs/today.png': want, 'today.png': want });
  assert.equal(reviewFileKeys('th_1', { id: 'it_1' }), undefined, 'none: the message stays as on main');
});

test('#780 a name wins over another file’s ref, and a file named __proto__ is an ordinary key', () => {
  const f = (name, ref, sha256) => ({ name, ref, sha256, width: 1, height: 1 });
  const keys = reviewFileKeys('th_1', { id: 'it_1', files: [f('x.png', 'b.png', 'aa'), f('b.png', 'c/b.png', 'bb'), f('__proto__', null, 'cc')] });
  assert.match(keys['b.png'].url, /files\/b\.png\?sha=bb$/);
  assert.ok(Object.hasOwn(keys, '__proto__'));
  assert.match(renderMarkdown('![x](__proto__)', { pageOrigin, files: keys }), /sha=cc/);
});

// #825 review: the alt text is agent content on the line where it becomes Postbox’s HTML, so every branch escapes it.
// Each hostile alt must come out as text: no raw quote, angle bracket or ampersand survives into the tag.
const hostileAlts = [
  ['a quote that ends the attribute', 'x" onerror="alert(1)', 'x&quot; onerror=&quot;alert(1)'],
  ['a tag', '<script>alert(1)</script>', '&lt;script&gt;alert(1)&lt;/script&gt;'],
  ['an entity', 'a &amp; b &#34;', 'a &amp;amp; b &amp;#34;'],
  ['a single quote', "x' onload='y", 'x&#39; onload=&#39;y'],
  ['non-ASCII and a long run', `“图” ${'é'.repeat(500)}`, `“图” ${'é'.repeat(500)}`],
];

for (const [what, alt, escaped] of hostileAlts) {
  test(`#825 an attached file’s alt with ${what} comes out escaped`, () => {
    const html = renderMarkdown(`![${alt}](a.png)`, { pageOrigin, files: { 'a.png': fig } });
    assert.ok(html.includes(`alt="${escaped}" width="640"`), html.slice(0, 300));
    assert.doesNotMatch(html, /onerror="|onload='|<script/);
  });

  test(`#825 a refused relative image’s alt with ${what} comes out escaped`, () => {
    const html = renderMarkdown(`![${alt}](b.png)`, { pageOrigin, files: { 'a.png': fig } });
    assert.ok(html.includes(`It shows: ${escaped}</span>`), html.slice(0, 300));
    assert.doesNotMatch(html, /<img|onerror="|onload='|<script/);
  });
}

test('#825 a hostile alt past the label limit stays text, escaped, with no image', () => {
  const html = renderMarkdown(`![${'x'.repeat(1200)}" onerror="alert(1)<b>](a.png)`, { pageOrigin, files: { 'a.png': fig } });
  assert.doesNotMatch(html, /<img|onerror="|<b>/);
  assert.match(html, /&quot; onerror=&quot;alert\(1\)&lt;b&gt;/);
});

// #2219: a file the review couldn’t take says why at its place, after its alt text.
const skippedKeys = (...skipped) => reviewFileKeys('th_1', { id: 'it_1', files: [], skipped });

test('#2219 a skipped file’s place shows its alt text, then why, by its name or the path the draft names it by', () => {
  const keys = skippedKeys({ name: 'clip.zip', ref: 'figs/clip.zip', why: 'It’s a ZIP. Send a picture.' });
  for (const target of ['clip.zip', 'figs/clip.zip', 'clip.zip "A title"'])
    assert.equal(
      renderMarkdown(`![The run](${target})`, { pageOrigin, files: keys }),
      '<p><span class="md-img-failed">“The run” isn’t shown. It’s a ZIP. Send a picture.</span></p>',
      target,
    );
  assert.match(renderMarkdown('![](clip.zip)', { pageOrigin, files: keys }), /">This file isn’t shown\. It’s a ZIP/);
});

test('#2219 a name with a space is found as Markdown can write it: as it is, in angle brackets, or with %20', () => {
  const keys = skippedKeys({ name: 'my clip.gif', ref: 'figs/my clip.gif', why: 'Rename it.' });
  for (const target of ['my clip.gif', '<my clip.gif>', 'my%20clip.gif', 'figs/my clip.gif', '<figs/my clip.gif>', 'figs/my%20clip.gif'])
    assert.match(renderMarkdown(`![The run](${target})`, { pageOrigin, files: keys }), /“The run” isn’t shown\. Rename it\./, target);
});

test('#2219 a name or a reason that holds HTML shows as text', () => {
  const name = '<img onerror=alert(1)>.png';
  const html = renderMarkdown(`![<b>x</b>](${name})`, { pageOrigin, files: skippedKeys({ name, ref: null, why: '<script>alert(1)</script>' }) });
  assert.equal(html, '<p><span class="md-img-failed">“&lt;b&gt;x&lt;/b&gt;” isn’t shown. &lt;script&gt;alert(1)&lt;/script&gt;</span></p>');
});

test('#2219 a file the review took wins over a skipped one of its name, and one with no name is no key', () => {
  const file = { name: 'a.png', ref: 'figs/a.png', sha256: 'aa', width: 1, height: 1 };
  const skipped = [
    { name: 'a.png', ref: 'other/a.png', why: 'Same name.' },
    { name: '', ref: null, why: 'No path.' },
  ];
  const keys = reviewFileKeys('th_1', { id: 'it_1', files: [file], skipped });
  assert.match(renderMarkdown('![x](a.png)', { pageOrigin, files: keys }), /<img/);
  assert.match(renderMarkdown('![x](other/a.png)', { pageOrigin, files: keys }), /isn’t shown\. Same name/);
  assert.ok(!Object.hasOwn(keys, ''));
});

// ── Videos, and pictures that move (#2219) ───────────────────────────────────────────

const clip = { name: 'clip.mp4', ref: 'out/clip.mp4', copy: 'c0c0', sha256: 'ab12', size: 9, type: 'video/mp4' };
const drawn = (draft, ...taken) => renderMarkdown(draft, { pageOrigin, files: reviewFileKeys('th_1', { id: 'it_1', files: taken }) });

test('#2219 a video is named as a picture is, and its address waits for the page: nothing loads as it’s drawn', () => {
  const html = drawn('![The run](out/clip.mp4)', clip);
  assert.match(html, /<span class="md-player" data-copy="c0c0"><video class="md-video" controls preload="metadata" playsinline aria-label="The run"/);
  assert.match(html, /data-src="\/api\/threads\/th_1\/items\/it_1\/files\/clip\.mp4\?copy=c0c0" data-name="clip\.mp4"><\/video>/);
  assert.doesNotMatch(html, / src=| autoplay/);
  assert.match(drawn('![](clip.mp4)', clip), /aria-label="clip\.mp4"/, 'with no alt text, it’s named by its file');
});

test('#2219 a video’s alt text and address come out escaped', () => {
  const html = drawn('![x" onerror="alert(1) <b>](clip.mp4)', clip);
  assert.match(html, /aria-label="x&quot; onerror=&quot;alert\(1\) &lt;b&gt;"/);
});

test('#2219 a video in a link goes before it, and the link reads as its address; a picture stays in its link', () => {
  const html = drawn('[![Run](clip.mp4)](https://example.com/a?b&c)', clip);
  assert.match(html, /<\/video><\/span><a href="https:\/\/example\.com\/a\?b&amp;c"[^>]*>https:\/\/example\.com\/a\?b&amp;c<\/a>/);
  assert.doesNotMatch(html, /<a [^>]*><span/);
  assert.doesNotMatch(drawn('[![Run](clip.mp4)](javascript:alert)', clip), /<a /);
  const shot = { name: 'a.png', ref: null, copy: 'd0', sha256: 'cd', type: 'image/png', width: 1, height: 1, moves: false };
  assert.match(drawn('[![Run](a.png)](https://example.com)', shot), /<a [^>]*><img/);
  // The tag in a draft’s own words is text.
  assert.match(renderMarkdown('[<span class="md-player"](https://example.com)', { pageOrigin }), /<a href/);
});

test('#2219 a picture that moves is marked for the page, and so is a GIF from before Postbox looked; one that doesn’t isn’t', () => {
  const gif = (over) => ({ name: 'a.gif', ref: null, copy: 'e0', sha256: 'ef', type: 'image/gif', width: 1, height: 1, ...over });
  assert.match(drawn('![x](a.gif)', gif({ moves: true })), /data-moves data-copy="e0" data-name="a\.gif"/);
  assert.match(drawn('![x](a.gif)', gif({ copy: undefined })), /data-moves data-copy="ef"/);
  assert.doesNotMatch(drawn('![x](a.gif)', gif({ moves: false })), /data-moves/);
  assert.doesNotMatch(drawn('![x](a.gif)', gif({ type: 'image/png' })), /data-moves/);
});

test('#2219 a skipped file’s place says why when its name has a character that reads as a space, as it is or encoded', () => {
  const name = 'Screenshot 2026-12-12 at 8.04.11\u202fPM.png';
  const keys = skippedKeys({ name: name.replace('\u202f', ' '), ref: null, why: 'Its name can’t be used.' });
  for (const address of [name, `<${name}>`, encodeURI(name), `<figs/../${name}>`.replace('figs/../', '')])
    assert.match(renderMarkdown(`![Before](${address})`, { pageOrigin, files: keys }), /“Before” isn’t shown\. Its name can’t be used\./, address);
});
