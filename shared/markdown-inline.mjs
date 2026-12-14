// Inline Markdown: code spans, math, links, citations, bare links, emphasis, glossary terms and @mentions inside
// one line of text. Moved out of shared/markdown.mjs, which renders the blocks and calls inline for their text. All
// text is escaped, as there.

import { codeSpanAt, longestRunFrom } from './code-spans.mjs';
import { EVERY_AGENT } from './limits.mjs';
import { ESCAPED } from './markdown-blocks.mjs';
import { mathAt } from './math.mjs';
import { cleanSaid } from './text-parts.mjs';
import { isSafeUrl, LOCAL_HTTP, onPageOrigin } from './urls.mjs';

const LABEL_MAX = 1000;
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
/** HTML as text, its tags removed. One pass of this pattern leaves none; the loop says so where CodeQL can see it (#345). */
export function stripTags(html) {
  let text = String(html);
  for (let was = ''; was !== text; ) {
    was = text;
    // lint-allow tags: this is stripTags, repeated until no tag is left.
    text = text.replace(/<[^>]+>/g, '');
  }
  return text;
}

// ── Inline ──────────────────────────────────────────────────────────────────────────────

/**
 * One line of text as HTML. at, when the render marks source positions (#179), is where s starts in the source: the
 * 0-based line n and offset c. Each run of text, and each link, image, math or citation, is then wrapped in a span
 * naming the line (data-sl, 1-based) and the offsets in it (data-sc to data-se, 0-based, end exclusive) it came from.
 * @param {string} s @param {any} ctx @param {{ n: number, c: number }} [at]
 */
export function inline(s, ctx, at) {
  let out = '',
    buf = '',
    i = 0,
    from = 0;
  // Code spans bind tighter than emphasis, so **`x`** is bold: each span waits in the text run as a
  // U+0000 and goes back in, in order, once the run's emphasis is applied.
  const codes = [],
    closes = delimiterCloses(s);
  /** @type {Int32Array | undefined} */
  let longest;
  const mark = (html, a, z) => (at && html ? `<span data-sl="${at.n + 1}" data-sc="${at.c + a}" data-se="${at.c + z}">${html}</span>` : html);
  const flush = () => {
    out += mark(
      textRun(buf, ctx).replace(/\0/g, () => codes.shift()),
      from,
      i,
    );
    buf = '';
  };
  // Something drawn from s[i] to s[end], after the text before it.
  const piece = (html, end) => {
    flush();
    out += mark(html, i, end);
    i = from = end;
  };
  while (i < s.length) {
    const c = s[i];
    const math = c === '$' || c === '\\' ? mathAt(s, i, closes) : null;
    if (math) {
      piece(`<span class="md-math"${math.display ? ' data-display="true"' : ''}>${escapeHtml(math.tex)}</span>`, math.end);
      continue;
    }
    if (c === '\\' && ESCAPED.test(s[i + 1] ?? '')) {
      buf += s[i + 1];
      i += 2;
      continue;
    }
    if (c === '`') {
      // The table of runs keeps a long line with many unclosed runs linear; built on the line’s first backtick.
      longest ??= longestRunFrom(s);
      const { code, end } = codeSpanAt(s, i, longest);
      if (code === null) buf += s.slice(i, end);
      else {
        codes.push(`<code>${escapeHtml(ctx.cell ? code.replace(/\\\|/g, '|') : code)}</code>`);
        buf += '\0';
      }
      i = end;
      continue;
    }

    const ref = c === '[' || (c === '!' && s[i + 1] === '[') ? bracket(s, i, ctx, closes) : null;
    if (ref) {
      piece(ref.html, ref.end);
      continue;
    }

    // Streaming text can stop right after “https://”, so the full match may not be there yet.
    const bare = !ctx.inLink && (c === 'h' || c === 'H') && (i === 0 || /[\s(]/.test(s[i - 1])) ? s.slice(i).match(/^https?:\/\/[^\s<>"]+/i) : null;
    if (bare) {
      const url = bare[0].replace(/[.,;:!?)\]'”’]+$/, '');
      if (isSafeUrl(url)) {
        piece(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`, i + url.length);
        continue;
      }
    }

    buf += c;
    i++;
  }
  flush();
  return out;
}

/** The matching close for balanced Markdown and LaTeX delimiters, found in one pass. */
function delimiterCloses(s) {
  const closes = new Map();
  const brackets = [];
  const parens = [];
  const latexRound = [];
  const latexSquare = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') {
      const next = s[i + 1];
      const pending = next === '(' || next === ')' ? latexRound : next === '[' || next === ']' ? latexSquare : null;
      if (pending && (next === '(' || next === '[')) pending.push(i);
      else if (pending) {
        for (const open of pending) closes.set(open, i);
        pending.length = 0;
      }
      i++;
      continue;
    }
    const stack = c === '[' || c === ']' ? brackets : c === '(' || c === ')' ? parens : null;
    if (!stack) continue;
    if (c === '[' || c === '(') stack.push(i);
    else {
      const open = stack.pop();
      if (open !== undefined) closes.set(open, i);
    }
  }
  return closes;
}

/**
 * What starts at s[i], a [ or an image’s !: a link, an image, or the marker of a source that exists. Anything else is
 * text, and gets null.
 * @param {string} s @param {number} i @param {any} ctx @param {Map<number, number>} closes
 * @returns {{ html: string, end: number } | null}  end is the index just after it
 */
function bracket(s, i, ctx, closes) {
  const image = s[i] === '!';
  const open = image ? i + 1 : i;
  // Brackets nest, so an image can be a link’s text. A label is looked for over the next LABEL_MAX characters only, so
  // a line of unclosed brackets isn’t scanned to its end from each one.
  const close = closes.get(open);
  if (close === undefined || close >= open + LABEL_MAX) return null;
  const label = s.slice(open + 1, close);
  // A link’s text holds no link, since an <a> can’t hold another.
  if (s[close + 1] === '(' && !(ctx.inLink && !image)) {
    const end = closes.get(close + 1);
    if (end === undefined) return null;
    const target = s.slice(close + 2, end).trim();
    return { html: image ? img(label, target, ctx) : link(label, target, ctx), end: end + 1 };
  }
  if (image || !/^\d{1,3}$/.test(label) || !ctx.citations || +label < 1 || +label > ctx.citations) return null;
  const n = +label;
  return { html: `<a class="cite" href="#${escapeHtml(ctx.citeId ?? 'src')}-${n}" data-cite="${n}" aria-label="Source ${n}">${n}</a>`, end: close + 1 };
}

/**
 * An image (#218): https, or plain http for Postbox’s own media on this computer, moved to the page’s origin as an
 * image block’s is (#180). The page’s Content-Security-Policy decides which origins load. A review block’s own
 * attached file (#780) resolves when the target equals one of its keys byte for byte, its name or its kept ref,
 * with no decoding or tidying: its URL is the item’s route, built by the page from the stored record, never from
 * the text. One the review was shown without (#2219) says why in its place, after the alt text: its name may hold a
 * space, so the whole address is looked up too. Any other address is said in its place, with the alt text.
 * @param {string} alt @param {string} target  the address, and any title after it
 * @param {{ pageOrigin?: string, files?: Record<string, any> }} ctx  files: as reviewFileKeys gives them
 */
function img(alt, target, ctx) {
  const src = target.split(/\s+/)[0];
  const files = ctx.files ?? {};
  const key = [target, src].find((k) => Object.hasOwn(files, k));
  const file = key === undefined ? skippedAt(target, files) : files[key];
  if (file && 'why' in file) return `<span class="md-img-failed">${alt ? `“${escapeHtml(alt)}”` : 'This file'} isn’t shown. ${escapeHtml(file.why)}</span>`;
  if (file?.video) return player(alt || file.name, file);
  if (file) {
    const moves = file.moves ? ` data-moves data-copy="${escapeHtml(file.copy)}"` : '';
    const svg = file.svg ? ' data-svg' : '';
    return `<img class="md-img" src="${escapeHtml(file.url)}" alt="${escapeHtml(alt)}" width="${Number(file.width) | 0}" height="${Number(file.height) | 0}"${moves}${svg} data-name="${escapeHtml(file.name)}" loading="lazy" referrerpolicy="no-referrer">`;
  }
  const local = LOCAL_HTTP.test(src);
  if (!isSafeUrl(src, { schemes: local ? ['http:'] : ['https:'] })) {
    const rule = ctx.files ? 'isn’t a full https address or a file attached to this block' : 'isn’t a full https address';
    return `<span class="md-img-failed">This image couldn’t load: its address ${rule}.${alt ? ` It shows: ${escapeHtml(alt)}` : ''}</span>`;
  }
  const at = local && ctx.pageOrigin ? onPageOrigin(src, ctx.pageOrigin) : src;
  return `<img class="md-img" src="${escapeHtml(at)}" alt="${escapeHtml(alt)}" loading="lazy" referrerpolicy="no-referrer">`;
}

/**
 * A review’s video (#2219), in a box of one size. Its address waits in data-src until the page starts it, so a block drawn
 * again loads nothing (app/js/md-video.mjs). @param {string} alt @param {{ url: string, name: string, copy: string }} file
 */
const player = (alt, { url, name, copy }) =>
  `${PLAYER} data-copy="${escapeHtml(copy)}"><video class="md-video" controls preload="metadata" playsinline aria-label="${escapeHtml(alt)}" data-src="${escapeHtml(url)}" data-name="${escapeHtml(name)}"></video></span>`;
const PLAYER = '<span class="md-player"';

/**
 * A file the review was shown without, by its address as its name is kept (cleanSaid): a macOS screenshot’s name has a
 * character that only looks like a space, written as it is or percent-encoded (#2219). Only for saying why: a file the
 * review has is named exactly. @param {string} target @param {Record<string, any>} files
 */
function skippedAt(target, files) {
  let address = target;
  try {
    address = decodeURI(target);
  } catch {
    // A % that encodes nothing: as it’s written.
  }
  const key = cleanSaid(address, Number.POSITIVE_INFINITY);
  return Object.hasOwn(files, key) && files[key].why ? files[key] : null;
}

function link(label, target, ctx) {
  // No glossary term inside a link’s text: it would be a term in a term, or in a link, each taking focus and a hover card.
  const text = inline(label, { ...ctx, citations: 0, inLink: true, glossaryRe: null });
  // A video goes before its link, not in it, where a press on Play would open the link too (#2219). Text can’t hold the tag: it’s escaped.
  if (text.includes(PLAYER)) return isSafeUrl(target) ? `${text}${anchor(target, escapeHtml(target))}` : text;
  const term = target.match(/^term:([A-Za-z0-9][A-Za-z0-9_.:-]{0,63})$/);
  if (term) return `<span class="term" tabindex="0" data-term="${escapeHtml(term[1])}">${text}</span>`;
  if (isSafeUrl(target)) return anchor(target, text);
  // An unsafe or relative link keeps its text and drops the address.
  return text;
}

/** @param {string} url @param {string} html */
const anchor = (url, html) => `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${html}</a>`;

/**
 * The runs of * in text that are code or math, as in 10**9 or 2*n, each replaced with `mark` repeated (#793): a run
 * between a digit and a word character, while no emphasis of its length is open. One that may close emphasis, as in
 * **Q3**2026, is left to close it, and one spaced on both sides, as in 5 * 3, opens none.
 * @param {string} s @param {string} mark
 */
export function keepMathStars(s, mark) {
  const open = new Map();
  return s.replace(/\*+/g, (run, at) => {
    const math = /\w/.test(s[at - 1] ?? '') && /\w/.test(s[at + run.length] ?? '') && /\d/.test(`${s[at - 1]}${s[at + run.length]}`);
    if (math && !open.get(run.length)) return mark.repeat(run.length);
    // Spaced, as in 5 * 3 or a ** b, a run can neither open nor close emphasis, so it changes nothing open.
    if (!/\S/.test(s[at - 1] ?? ' ') && !/\S/.test(s[at + run.length] ?? ' ')) return run;
    open.set(run.length, !open.get(run.length));
    return run;
  });
}

// Escapes, then applies emphasis, then glossary terms and @mentions to text outside the tags it made.
function textRun(raw, ctx) {
  if (!raw) return '';
  const s = keepMathStars(escapeHtml(raw), '&#42;')
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, '$1<strong>$2</strong>')
    .replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, '<em>$1</em>')
    .replace(/\*(?=[^\s*])([^*])\*/g, '<em>$1</em>')
    .replace(/(^|[^\w])_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
  if (!ctx.glossaryRe && !ctx.mentionRe) return s;
  return s
    .split(/(<[^>]+>)/)
    .map((part) => {
      if (part.startsWith('<')) return part;
      if (ctx.mentionRe) part = part.replace(ctx.mentionRe, (_m, pre, handle) => `${pre}<span class="mention">@${handle}</span>`);
      if (ctx.glossaryRe) {
        part = part
          .split(/(<[^>]+>)/)
          .map((p) =>
            p.startsWith('<')
              ? p
              : p.replace(ctx.glossaryRe.re, (m) => {
                  const key = ctx.glossaryRe.keyOf(m);
                  if (!key) return m;
                  return `<span class="term" tabindex="0" data-term="${escapeHtml(key)}">${m}</span>`;
                }),
          )
          .join('');
      }
      return part;
    })
    .join('');
}

export function mentionRegex(handles) {
  if (!handles?.length) return null;
  // With @all, which names the room’s agents (#2261).
  const hs = [...handles.filter((h) => /^[A-Za-z0-9_-]+$/.test(h)), EVERY_AGENT];
  // A handle may carry invisible format characters (Unicode Cf), as parseMentions reads one (#1840).
  const alts = hs.map((h) => `\\p{Cf}*${[...h].join('\\p{Cf}*')}`);
  // lint-allow regex: only handles of letters, digits, _ and - are kept, just above.
  return new RegExp(`(^|[^\\w@])@(${alts.join('|')})(?![\\w-])`, 'gu');
}
