// A temporary agent’s last words, checked for diagrams Mermaid can’t parse as it leaves (#2975). Closing deletes its
// session before the lint turn of its last reply goes, so it can’t be told; its starter, whose result quotes the reply,
// is told instead, in that result.

import { mermaidBlocks } from '../shared/mermaid-blocks.mjs';
import { syntaxError } from './diagram-parse.mjs';
import { brokenAt } from './diagram-said.mjs';

/**
 * What its starter’s result adds about the diagrams in what it said last: each one Mermaid can’t parse, where and why,
 * or nothing. Nothing new is parsed once Postbox is closing. @param {any} rt @param {string} said
 */
export async function brokenDiagrams(rt, said) {
  const seen = new Set();
  /** @type {string[]} */
  const each = [];
  for (const d of mermaidBlocks(said)) {
    if (rt.closing || seen.has(d.src)) continue;
    seen.add(d.src);
    const error = await syntaxError(d.src);
    if (!error) continue;
    const { line, said: why } = brokenAt(d.src, error);
    each.push(`${each.length ? 'Also diagram' : 'diagram'} ${d.index + 1}${line}. ${why}`);
  }
  if (!each.length) return '';
  const one = each.length === 1;
  return `\n\nIts last reply has ${one ? 'a diagram' : `${each.length} diagrams`} Mermaid can’t draw, so the person sees Mermaid’s error in its place, and it left before it could be told: ${each.join(' ')} If the ${one ? 'diagram matters' : 'diagrams matter'}, post a fixed copy where it’s read.`;
}
