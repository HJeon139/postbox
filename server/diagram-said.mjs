// What Mermaid said about a diagram it couldn’t parse, as an agent reads it: every check that tells an agent of one
// words it so: a reply’s lint turn (server/diagram-check.mjs), a card’s refusal (block-diagrams.mjs) and a temporary
// agent’s result (child-diagrams.mjs).

import { cutText } from '../shared/text-parts.mjs';
import { sourceLine } from './diagram-lines.mjs';

/**
 * Mermaid’s message, without its caret line: “Parse error on line 2: … Expecting 'SEMI', got 'ARROW'”.
 * @param {{ message: string }} error
 */
export const mermaidSaid = (error) =>
  cutText(
    error.message
      .split('\n')
      .filter((l) => l.trim() && !/^[-\s]*\^$/.test(l))
      .join(' '),
    400,
  );

/**
 * Which line of the source Mermaid’s error is on: its number from 1, or 0 when it gave none or no one line is it, and
 * what to add to Mermaid’s words when its own number differs, as it doesn’t count what it drops (diagram-lines.mjs).
 * @param {string} src @param {{ line?: number | null }} error
 */
export function lineIn(src, error) {
  const counted = Number.isInteger(error.line) && Number(error.line) > 0 ? Number(error.line) : 0;
  const n = counted ? (sourceLine(src, counted) ?? 0) : 0;
  const unsaid = ' Mermaid doesn’t count the front matter, directives or comments in its line numbers';
  if (!counted || n === counted) return { n, note: '' };
  return { n, note: n ? `${unsaid}.` : `${unsaid}, and Postbox couldn’t tell which line of the source its line ${counted} is.` };
}

/**
 * Where a diagram fails and why, for an agent to fix it without asking: its line, quoted, and Mermaid’s message, with
 * a likely cause when the line has a “;” with text after it, which ends a statement in Mermaid, so what follows may
 * read as a statement of its own.
 * @param {string} src @param {{ message: string, line?: number | null }} error
 */
export function brokenAt(src, error) {
  const { n, note } = lineIn(src, error);
  const text = n ? (src.split('\n')[n - 1] ?? '').trim() : '';
  const line = n ? `, line ${Math.min(n, 9999)}${text ? ` (“${cutText(text, 120)}”)` : ''}` : '';
  // Only with text after it: a “;” at the end of a line ends its statement as meant, so it’s no clue there.
  const semicolon = /;\s*\S/.test(text)
    ? ' A “;” ends a statement in Mermaid, so the rest of that line may be read as a new one: if it’s meant as text, write it without the “;”.'
    : '';
  return { line, said: `Mermaid said: “${mermaidSaid(error)}”.${note}${semicolon}` };
}
