// What Mermaid said about a diagram it couldn’t parse, as an agent reads it: every check that tells an agent of one
// words it so: a reply’s lint turn (server/diagram-check.mjs), a card’s refusal (block-diagrams.mjs) and a temporary
// agent’s result (child-diagrams.mjs).

import { cutText } from '../shared/text-parts.mjs';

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
 * Where a diagram fails and why, for an agent to fix it without asking: its line, quoted, and Mermaid’s message, with
 * the cause when the line has a “;”, which ends a statement in Mermaid, so what follows reads as a statement of its own.
 * @param {string} src @param {{ message: string, line?: number | null }} error
 */
export function brokenAt(src, error) {
  const n = Number.isInteger(error.line) && Number(error.line) > 0 ? Number(error.line) : 0;
  const text = n ? (src.split('\n')[n - 1] ?? '').trim() : '';
  const line = n ? `, line ${Math.min(n, 9999)}${text ? ` (“${cutText(text, 120)}”)` : ''}` : '';
  const semicolon = text.includes(';') ? ' A “;” ends a statement in Mermaid, so the rest of that line is read as a new one: write it without the “;”.' : '';
  return { line, said: `Mermaid said: “${mermaidSaid(error)}”.${semicolon}` };
}
