// A temporary agent’s last words, checked for diagrams Mermaid can’t parse as it leaves (#2975). Closing deletes its
// session before the lint turn of its last reply goes, so it can’t be told; its starter, whose result quotes the reply,
// is told instead, in that result. Its close waits for them all at most the parser’s limit for one diagram, since the
// turn-end check of the same reply may hold the parser meanwhile.

import { mermaidBlocks } from '../shared/mermaid-blocks.mjs';
import { parseDiagram, parseLimit } from './diagram-parse.mjs';
import { brokenAt } from './diagram-said.mjs';

/**
 * The parser’s answer, or null when it gives none in `ms`. @param {ReturnType<typeof parseDiagram>} answer @param {number} ms
 * @returns {ReturnType<typeof parseDiagram>}
 */
function within(answer, ms) {
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const late = new Promise((done) => {
    timer = setTimeout(() => done(null), ms);
    timer.unref();
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

/**
 * What its starter’s result adds about the diagrams in what it said last: each one Mermaid can’t parse, where and why,
 * and those the parser gave no answer for, in time or at all, or nothing. Nothing new is parsed once Postbox is closing.
 * @param {any} rt @param {string} said
 */
export async function brokenDiagrams(rt, said) {
  const until = Date.now() + parseLimit();
  const seen = new Set();
  /** @type {string[]} */
  const each = [];
  /** @type {number[]} */
  const unchecked = [];
  let lost = false;
  for (const d of mermaidBlocks(said)) {
    if (rt.closing || seen.has(d.src)) continue;
    seen.add(d.src);
    const left = until - Date.now();
    const answer = left > 0 ? await within(parseDiagram(d.src), left) : null;
    if (!answer || answer.lost) unchecked.push(d.index + 1);
    lost ||= Boolean(answer?.lost);
    if (!answer?.error) continue;
    const { line, said: why } = brokenAt(d.src, answer.error);
    each.push(`${each.length ? 'Also diagram' : 'diagram'} ${d.index + 1}${line}. ${why}`);
  }
  return `${brokenText(each)}${uncheckedText(unchecked, lost ? '' : ' in time')}`;
}

/** @param {string[]} each */
function brokenText(each) {
  if (!each.length) return '';
  const one = each.length === 1;
  return `\n\nIts last reply has ${one ? 'a diagram' : `${each.length} diagrams`} Mermaid can’t draw, so the person sees Mermaid’s error in its place, and it left before it could be told: ${each.join(' ')} If the ${one ? 'diagram matters' : 'diagrams matter'}, post a fixed copy where it’s read.`;
}

/**
 * @param {number[]} unchecked  the diagrams’ numbers, from 1 @param {string} inTime  “ in time” when the parser ran out
 *   of it for them all, or '' when its worker died for one, so it couldn’t check at all
 */
function uncheckedText(unchecked, inTime) {
  if (!unchecked.length) return '';
  const one = unchecked.length === 1;
  const which = one ? `diagram ${unchecked[0]}` : `diagrams ${unchecked.slice(0, -1).join(', ')} and ${unchecked.at(-1)}`;
  return `\n\nPostbox couldn’t check ${which} of its last reply${inTime}, so ${one ? 'it' : 'they'} may not draw. If ${one ? 'it matters' : 'they matter'}, read ${one ? 'its' : 'their'} source, and post a fixed copy where it’s read if Mermaid can’t draw ${one ? 'it' : 'one'}.`;
}
