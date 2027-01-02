// What Mermaid said about a diagram it couldn’t parse, as an agent reads it: every check that tells an agent of one
// words it so (server/diagram-check.mjs).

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
