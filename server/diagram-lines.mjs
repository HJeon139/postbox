// Which line of a diagram’s source a line Mermaid names is (#2975). Mermaid numbers the lines of the text it parses,
// after it drops the front matter, “%%{…}%%” directives, “%%” comment lines and the blank lines they leave at the start
// (preprocessDiagram in app/kit/vendor/mermaid/mermaid.min.js), so its line 3 can be line 6 of the source. These are
// its own patterns, applied in its order, with each character’s source line carried along.

const FRONT_MATTER = /^-{3}\s*[\n\r](.*?)[\n\r]-{3}\s*[\n\r]+/gs;
const DIRECTIVE = /%{2}{\s*(?:(\w+)\s*:|(\w+))\s*(?:(\w+)|((?:(?!}%{2}).|\r?\n)*))?\s*(?:}%{2})?/gi;
const COMMENT = /^\s*%%(?!{)[^\n]+\n?/gm;
const LEADING_SPACE = /^\s+/g;
// Mermaid’s comment pattern rescans a run of blank lines from each line in it, so mapping a long source with comments
// grows with the square of its lines: past this many, no line is named, rather than hold the server.
const LONGEST = 10000;

/** @typedef {{ text: string, from: number[] }} Traced  text, and the source line (from 0) of each of its characters */

/** The text with each match of a global pattern taken out, as String.replace with '' does. @param {Traced} t @param {RegExp} re */
function cut({ text, from }, re) {
  let kept = '';
  /** @type {number[]} */
  const keptFrom = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    kept += text.slice(at, m.index);
    for (let i = at; i < m.index; i++) keptFrom.push(from[i]);
    at = m.index + m[0].length;
  }
  for (let i = at; i < text.length; i++) keptFrom.push(from[i]);
  return { text: kept + text.slice(at), from: keptFrom };
}

/**
 * The line of `src`, from 1, that Mermaid’s line `line` is, or null when no one line of the source is: past its end,
 * or made of several, as a directive that runs over lines and shares one with a statement can make it.
 * @param {string} src  as it went to the parser @param {number} line  Mermaid’s, from 1
 */
export function sourceLine(src, line) {
  // A lone “\r” is a line end to Mermaid but not to the source’s lines as Postbox reads them.
  if (/\r(?!\n)/.test(src)) return null;
  const marked = src.includes('%%');
  if (marked && src.split('\n').length > LONGEST) return null;
  const from = [];
  let n = 0;
  for (let i = 0; i < src.length; i++) {
    from.push(n);
    if (src[i] === '\n') n++;
  }
  /** @type {Traced} */
  let t = cut({ text: src, from }, /\r(?=\n)/g);
  // Without a “%%”, the directive and comment patterns match nothing, so they needn’t scan it.
  for (const re of marked ? [FRONT_MATTER, DIRECTIVE, COMMENT, LEADING_SPACE] : [FRONT_MATTER, LEADING_SPACE]) t = cut(t, re);
  // The characters of Mermaid’s line, its end included, so an empty line has one.
  let start = 0;
  for (let k = 1; k < line; k++) {
    start = t.text.indexOf('\n', start) + 1;
    if (start === 0) return null;
  }
  const end = t.text.indexOf('\n', start);
  const lines = new Set(t.from.slice(start, end < 0 ? t.text.length : end + 1));
  return lines.size === 1 ? [...lines][0] + 1 : null;
}
