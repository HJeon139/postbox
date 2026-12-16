import { mapCodeSpans } from './code-spans.mjs';
import { closesFence, FENCE } from './markdown-blocks.mjs';

/**
 * Finds the <details> that starts lines[i] and its matching </details>, counting nested ones and skipping
 * fences. Returns null when it isn't exactly that shape, so the caller shows it as text.
 * @param {string[]} lines
 * @param {number} i
 * @returns {{ summary: string | null, body: string[], after: string, end: number } | null}
 */
export function details(lines, i) {
  let first = lines[i].trimStart().slice('<details>'.length);
  /** @type {string | null} */
  let summary = null;
  // The summary may follow on the same line or start the next one.
  let from = i;
  if (!first.trim() && lines[i + 1]?.trimStart().startsWith('<summary')) {
    from = i + 1;
    first = lines[i + 1];
  }
  if (first.trimStart().startsWith('<summary')) {
    // A summary with attributes (or a stray "<summaryx") leaves the whole block as text.
    if (!first.trimStart().startsWith('<summary>')) return null;
    const rest = first.trimStart().slice('<summary>'.length);
    const close = rest.indexOf('</summary>');
    if (close < 0) return null;
    summary = rest.slice(0, close);
    first = rest.slice(close + '</summary>'.length);
  }
  const body = [first];
  let depth = 1;
  /** @type {string | null} */
  let fence = null;
  for (let j = from; j < lines.length; j++) {
    const line = j === from ? first : lines[j];
    if (j > from) body.push(line);
    if (fence) {
      if (closesFence(fence, line)) fence = null;
      continue;
    }
    const opens = line.match(FENCE);
    if (opens && j > from) {
      fence = opens[1];
      continue;
    }
    // A tag inside a code span of any backtick run is text, so it neither opens nor closes (#1601).
    const masked = mapCodeSpans(line, (_code, span) => ' '.repeat(span.length));
    for (const tag of masked.matchAll(/<(\/?)details>/g)) {
      depth += tag[1] ? -1 : 1;
      if (depth === 0) {
        body[body.length - 1] = line.slice(0, tag.index);
        return { summary, body, after: line.slice((tag.index ?? 0) + tag[0].length), end: j };
      }
    }
  }
  return null;
}
