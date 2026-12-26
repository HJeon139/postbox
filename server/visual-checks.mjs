// Show, don’t tell (designs/architecture/diagram-legibility.md, “Show, don’t tell”): the checks that send a reply back
// when it tells in words what a picture should show. Three patterns, each countable, so each is a check and not only a
// line in the guide: a diagram drawn in text, a flow written as a chain of arrows in a sentence, and a description of
// how something looks with no picture of it. The first is also refused outright in a code block or a Markdown review,
// where no reply follows to fix it.
//
// Why checks: the maintainer’s blind grades failed 12 of 13 mostly-text pictures (#206), and a format rule in a prompt
// alone is broken in about one prompt in four (IFEval, arXiv:2311.07911), while feedback from outside the model is what
// corrects it (CRITIC, arXiv:2305.11738, ICLR 2024). Words still win for one fact or a how-to (arXiv:2508.19227), so
// none of these flags plain steps, a lone arrow or two sentences about a look.

import { mapCodeSpans } from '../shared/code-spans.mjs';
import { isSafeUrl, LOCAL_HTTP } from '../shared/urls.mjs';

/** A fence’s info string that holds no code: a drawing may be in it. Anything else, such as js or mermaid, is code. */
const PLAIN = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'ascii', 'diagram', 'none']);
/** A box’s top-left corner, drawn with box-drawing characters. A file tree uses ├ and └ only, so it isn’t one. */
const BOX_CORNER = /[┌╔╭┏]/g;
/** A box’s top in ASCII, such as +-----+. A psql table has them too, so one needs an arrow beside it. */
const ASCII_TOP = /\+-{2,}\+/;
/** An arrow drawn between shapes: a symbol, or one typed as -> (or -->), <- or =>. Plain string checks, not a regex: one
 * that matches --> reads to CodeQL as a filter for HTML comments. */
const ARROW_SYMBOL = /[▶▷►▸→←↑↓▼▽◀◁◄▲△⟶⟵]/;
const drawnArrow = (/** @type {string} */ l) => ARROW_SYMBOL.test(l) || ['->', '<-', '=>'].some((a) => l.includes(a));
/** A line that is only a downward arrow, as in a stack of boxes joined by | and v. */
const DOWN = /^\s*[vV▼↓]\s*$/;
/** An arrow between words in a sentence, as its own word. */
const INLINE_ARROWS = new Set(['→', '⟶', '⇒', '->', '-->', '=>']);
/**
 * The most arrows joined in one run of a line, A → B → C → D. A clause break ends a run (a comma, a semicolon, a colon,
 * a parenthesis or a sentence’s period): a list of mappings, such as `"Straße"` → `"strasse"`, `"Łódź"` → `"lodz"`, or
 * 0.125 → 0.12 (rounded). 0.135 → 0.14, is input and output pairs, not a flow. Agents’ test reports hold many of them
 * (visual protocol 1’s rescan of 9,058 UAT replies, 19 December 2026).
 */
const chainIn = (/** @type {string} */ l) =>
  Math.max(0, ...l.split(/[,;:()]|\.(?=\s|$)/).map((run) => run.split(/\s+/).filter((w) => INLINE_ARROWS.has(w)).length));
/**
 * The kinds of visible quality a description of a look names. A sentence that names a color or a type or shape, and
 * another kind beside it (“the Save button is green, to the right of the box”), describes a look, whether or not it
 * says “looks”: in visual protocol 1’s baseline, agents wrote “is now a solid dark green strip… in bold white at the
 * left”. Words that mean something else in a technical reply are left out: “right” (correct), “line” (of code),
 * “background” (a job), “page”, “card”, “box” and “on top of”.
 */
const SEEN = {
  color: /\b(?:colou?r(?:ed|s)?|amber|gr[ae]y|white|black|red|green|blue|yellow|orange|purple|pink|brown|beige|off-white|transparent)\b|#[0-9a-f]{3,6}\b/i,
  shape: /\b(?:bold|italic|rounded|corners?|border|shadow|px|font|padding|outlined)\b/i,
  place:
    /\b(?:(?:on|to|at) the (?:left|right|top|bottom)|(?:top|bottom)-(?:left|right)|above the|below the|beneath|beside|next to|centered|left-aligned|right-aligned)\b/i,
  part: /\b(?:button|header|footer|top bar|sidebar|toolbar|icon|modal|strip|dark mode|light mode)\b/i,
};
/** A verb that says a look on its own, with one quality beside it. */
const LOOK = /\b(?:looks?|appears?|renders?|rendered|shows? up|sits?)\b/i;
/** Whether a sentence describes how something looks. @param {string} sentence */
function describesLook(sentence) {
  const [color, shape, place, part] = Object.values(SEEN).map((re) => re.test(sentence));
  const kinds = [color, shape, place, part].filter(Boolean).length;
  return ((color || shape) && kinds >= 2) || (kinds >= 1 && LOOK.test(sentence));
}
/** The person asked for words, not a picture. */
const WORDS_ASKED = /\b(?:in words|describe|text only|plain text|prose|no (?:images?|screenshots?|pictures?))\b/i;
/**
 * Whether the reply’s own Markdown shows a picture: an image whose address the page loads, https or Postbox’s own media
 * on this computer, as renderMarkdown decides it (shared/markdown-inline.mjs, img). Any other address shows “This image
 * couldn’t load” in its place, so it’s no picture: in visual protocol 1’s A3, a report held `![not shown](about:blank)`.
 * @param {string} text
 */
function showsImage(text) {
  for (const m of String(text).matchAll(/!\[[^\]]*\]\(\s*([^)\s]+)/g)) {
    const src = m[1];
    if (isSafeUrl(src, { schemes: LOCAL_HTTP.test(src) ? ['http:'] : ['https:'] })) return true;
  }
  return false;
}

/** The codes these checks give, so the lint turn groups them (formatLint, server/checks.mjs). */
export const PICTURE_CODES = new Set(['text-diagram', 'arrow-chain', 'described-not-shown', 'described-beside-picture', 'named-not-shown']);

/**
 * The reply split into its fences and the prose between them. @param {string} text
 * @returns {{ lang: string|null, body: string }[]}  lang null for prose
 */
function segments(text) {
  const out = [];
  const re = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[^\n]*\n([\s\S]*?)(?:^ {0,3}\1[ \t]*$|$(?![\s\S]))/gm;
  let last = 0;
  for (const m of String(text ?? '').matchAll(re)) {
    out.push({ lang: null, body: text.slice(last, m.index) });
    out.push({ lang: m[2].toLowerCase(), body: m[3] });
    last = (m.index ?? 0) + m[0].length;
  }
  out.push({ lang: null, body: String(text ?? '').slice(last) });
  return out;
}

/**
 * Whether some lines are a diagram drawn in text: two boxes, a box with an arrow, an ASCII box with an arrow, or boxes
 * stacked with downward arrows. @param {string} body
 */
export function drawnInText(body) {
  const lines = String(body ?? '').split('\n');
  const boxes = (body.match(BOX_CORNER) ?? []).length;
  const arrows = lines.filter(drawnArrow).length;
  const downs = lines.filter((l) => DOWN.test(l)).length;
  const ascii = lines.some((l) => ASCII_TOP.test(l));
  return boxes >= 2 || (boxes >= 1 && arrows >= 1) || (ascii && arrows >= 1) || downs >= 2;
}

/** Whether Markdown holds a diagram drawn in text, in its prose or a fence that isn’t code. @param {string} text */
const hasTextDiagram = (text) => segments(text).some((s) => (s.lang === null || PLAIN.has(s.lang)) && drawnInText(s.body));

/** The reply’s prose, without fences or code spans. @param {string} text */
const proseOf = (text) =>
  segments(text)
    .filter((s) => s.lang === null)
    .map((s) => mapCodeSpans(s.body, () => ' '))
    .join('\n');

/**
 * What the reply told in words that a picture should show.
 * @param {string} text  the reply, as Markdown
 * @param {{ pictured?: boolean, asked?: string, toAgent?: boolean }} [opts]  pictured: the turn showed an app, an image
 *   or a review with pictures; asked: what the person last wrote; toAgent: the reply is addressed to another agent
 * @returns {import('./checks.mjs').Problem[]}
 */
export function visualProblems(text, { pictured = false, asked = '', toAgent = false } = {}) {
  const reply = { kind: 'reply' };
  /** @type {import('./checks.mjs').Problem[]} */
  const out = [];
  if (hasTextDiagram(text))
    out.push({
      code: 'text-diagram',
      message: 'It has a diagram drawn in text (box-drawing or ASCII art). It reads as a wall of characters and breaks on a narrow screen.',
      scope: reply,
    });
  const prose = proseOf(text);
  // A flow in a hand-off to another agent is that agent’s to read, as the reply-form checks leave its questions (#1695).
  const chain = toAgent ? undefined : prose.split('\n').find((l) => !/^\s*\|/.test(l) && chainIn(l) >= 3);
  if (chain)
    out.push({
      code: 'arrow-chain',
      message: `It writes a flow as a chain of arrows in a sentence (“${chain.trim().slice(0, 80)}”).`,
      scope: reply,
    });
  if (WORDS_ASKED.test(asked)) return out;
  return [...out, ...lookProblems(text, prose, pictured || showsImage(text))];
}

/** A picture file’s name, such as /tmp/shot/w900.png, and a word for looking at one, beside it in the same reply. */
const PICTURE_FILE = /[\w./~-]*[\w-]\.(?:png|jpe?g|gif|webp|avif)\b/i;
const SEEING = /\b(?:screen ?shots?|captures?|pictures?|images?)\b/i;

/**
 * What a reply says of a look: described with no picture, described again beside the one shown, or a screenshot named by
 * its file and never shown, which in visual protocol 1 agents handed to each other by path, so the person never saw it.
 * @param {string} text  @param {string} prose  without fences or code spans  @param {boolean} pictured
 * @returns {import('./checks.mjs').Problem[]}
 */
function lookProblems(text, prose, pictured) {
  const reply = { kind: 'reply' };
  const looks = prose.split(/(?<=[.!?])\s+|\n+/).filter(describesLook).length;
  if (looks >= 3 && pictured)
    return [{ code: 'described-beside-picture', message: `It shows a picture, then describes it again in ${looks} sentences.`, scope: reply }];
  if (looks >= 3)
    return [{ code: 'described-not-shown', message: `It describes how something looks in ${looks} sentences, with no picture of it.`, scope: reply }];
  const words = segments(text)
    .filter((seg) => seg.lang === null)
    .map((seg) => seg.body)
    .join('\n');
  const file = pictured || !SEEING.test(words) ? null : words.match(PICTURE_FILE)?.[0];
  if (!file) return [];
  const name = file.split('/').at(-1);
  return [{ code: 'named-not-shown', message: `It names a screenshot (\`${name}\`) without showing it, so the person never sees it.`, scope: reply }];
}

/**
 * The lint turn’s part for these problems: what was found, then what to do. @param {import('./checks.mjs').Problem[]} problems
 * @returns {{ parts: string[], todo: string[] }}
 */
export function pictureLint(problems) {
  const found = problems.filter((p) => p.scope.kind === 'reply' && PICTURE_CODES.has(p.code));
  if (!found.length) return { parts: [], todo: [] };
  const todo = [];
  if (found.some((p) => p.code !== 'described-beside-picture'))
    todo.push(
      'Show it now. A structure, flow or comparison: draw it in an app with show_app, where shapes and positions carry the idea, or a ```mermaid sketch for a quick one. How something looks: a screenshot in a review block’s files, or the app itself. A screenshot you named: save it inside your working folder (Postbox skips files outside your folders, such as /tmp), put it in a review block’s files, and for a hand-off to another agent, set required to its handle, so the person sees it too. Then cut the words the picture replaces from your reply with amend_message, leaving one sentence on what to look at.',
    );
  if (found.some((p) => p.code === 'described-beside-picture'))
    todo.push('Your picture already shows the look: cut its description from your reply with amend_message, leaving one sentence on what to look at.');
  return { parts: [`Your reply told in words what a picture should show:\n${found.map((p) => `- ${p.message}`).join('\n')}`], todo };
}

/**
 * A review this turn showed whose pictures Postbox skipped, each with why (server/review-skips.mjs). The show_block answer
 * says so at once, but in visual protocol 2’s B1, agents that kept screenshots in /tmp went on as if they were shown, in
 * 3 of 5 hand-offs, and the reviewer approved a review with no picture in it. @param {any[]} blocks  the turn’s block items
 * @returns {import('./checks.mjs').Problem[]}
 */
export function skippedPictureProblems(blocks) {
  return blocks
    .filter((it) => it.block?.type === 'review' && it.skipped?.length > 0)
    .map((it) => {
      const n = it.skipped.length;
      const lines = it.skipped.map((/** @type {{ name?: string, why: string }} */ f) => `“${f.name ?? 'a file'}”: ${f.why}`).join(' ');
      return {
        code: 'pictures-skipped',
        message: `${n} of its pictures weren’t shown, so the person and its reviewers see none of ${n === 1 ? 'it' : 'them'}. ${lines} Then send update_block with ${n === 1 ? 'it' : 'them'} in files.`,
        scope: { kind: 'block', id: it.block.id, title: it.block.title },
      };
    });
}

/**
 * Why show_block refuses a block, or null: a code block, or a Markdown review, that holds a diagram drawn in text. It has
 * no reply after it to send back, and a drawing in a code block is what the reply check would flag. @param {any} block
 */
export function textDiagramRefusal(block) {
  const instead = 'Draw it instead: in an app with show_app, where shapes and positions carry the idea, or as a ```mermaid diagram';
  if (block?.type === 'code' && typeof block.code === 'string' && PLAIN.has(String(block.language ?? '').toLowerCase())) {
    if (!drawnInText(block.code)) return null;
    return `The block wasn’t shown: its code has a diagram drawn in text (box-drawing or ASCII art). ${instead} in your reply. Keep code blocks for code.`;
  }
  if (block?.type === 'review' && block.format === 'markdown' && typeof block.content === 'string') {
    if (!hasTextDiagram(block.content)) return null;
    return `The block wasn’t shown: its draft has a diagram drawn in text (box-drawing or ASCII art). ${instead} in the draft.`;
  }
  return null;
}
