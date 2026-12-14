// The CSS in an SVG, for the count of what it draws (svg-copies.mjs, #2219): each declaration, the addresses its value
// names, and which elements its rule can reach. It reads comments, strings, escapes and url( ) as CSS Syntax 3 says, so
// nothing is hidden by how it’s written. Where it can’t tell what a rule reaches, the rule reaches every element.

/**
 * A declaration. reach: the elements it can be on, as keys: “.class”, “#id”, a type, or “*” for any; null for the element
 * whose style attribute it’s in. plain: whether its rule is an ordinary one, so its name says what it does.
 * @typedef {{ name: string, addresses: string[], functions: string[], words: string[], length: number, numbers: number, reach: string[] | null, plain: boolean }} Declaration
 */
/** A piece of CSS, with its escapes read. @typedef {{ is: 'word' | 'function' | 'string' | 'url' | 'space' | 'mark', text: string, at: number }} Token */
/** @typedef {{ rules: boolean, plain: boolean, reach: string[] | null }} Block */

/** A comment, or a mark CSS skips as one; a string; a word, with ( when it opens a function; space; or any other character. */
const PIECE =
  /\/\*[\s\S]*?(?:\*\/|$)|<!--|-->|"(?:[^"\\\n\r\f]+|\\[\s\S])*"?|'(?:[^'\\\n\r\f]+|\\[\s\S])*'?|((?:[-\w\u0080-\uffff]+|\\[0-9a-fA-F]{1,6}(?:\r\n|[ \t\r\n\f])?|\\[^\n\r\f0-9a-fA-F])+)(\()?|[ \t\r\n\f]+|[\s\S]/y;
const QUOTED = /[ \t\r\n\f]*["']/y;
const URL_REST = /[ \t\r\n\f]*((?:\\[\s\S]|[^)\\])*)\)?/y;
const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|z/gi;
/** The at-rules whose rules are ordinary ones. */
const HOLDS_RULES = /^(?:media|supports|layer|container)$/i;
const CLOSES = /** @type {Record<string, string>} */ ({ '(': ')', '[': ']', '{': '}' });

/** How many numbers a path or a list holds, which is at least how many points it has. @param {string} text */
export const numbersIn = (text) => text.match(NUMBER)?.length ?? 0;

/** @param {string} text */
const unescaped = (text) =>
  text.includes('\\')
    ? text.replace(/\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\s\S]))/gi, (_, hex, char) => {
        if (!hex) return /[\n\r\f]/.test(char) ? '' : char;
        const code = Number.parseInt(hex, 16);
        return code && code <= 0x10ffff ? String.fromCodePoint(code) : '�';
      })
    : text;

/** Whether what url( opens is a string. @param {string} css @param {number} at */
function quotedAt(css, at) {
  QUOTED.lastIndex = at;
  return QUOTED.test(css);
}

/** @param {string} css @returns {Generator<Token>} */
function* tokens(css) {
  for (let at = 0; at < css.length; ) {
    PIECE.lastIndex = at;
    const found = /** @type {RegExpExecArray} */ (PIECE.exec(css));
    const [whole, word, opens] = found;
    const started = at;
    at = PIECE.lastIndex;
    if (whole.startsWith('/*') || whole === '<!--' || whole === '-->') continue;
    if (word === undefined) {
      if (/^["']/.test(whole)) yield { is: 'string', text: unescaped(whole.slice(1).replace(/["']$/, '')), at: started };
      else yield { is: /^[ \t\r\n\f]/.test(whole) ? 'space' : 'mark', text: whole, at: started };
    } else if (opens && /^url$/i.test(unescaped(word)) && !quotedAt(css, at)) {
      URL_REST.lastIndex = at;
      const rest = /** @type {RegExpExecArray} */ (URL_REST.exec(css));
      at = URL_REST.lastIndex;
      yield { is: 'url', text: unescaped(rest[1]), at: started };
    } else yield { is: opens ? 'function' : 'word', text: unescaped(word), at: started };
  }
}

/**
 * Each declaration in a style element’s text, or, inline, in a style attribute’s.
 * @param {string} text @param {boolean} inline @returns {Generator<Declaration>}
 */
export function* declarations(text, inline) {
  /** @type {Block[]} */
  const blocks = [inline ? { rules: false, plain: true, reach: null } : { rules: true, plain: true, reach: ['*'] }];
  /** The brackets open in a value or a selector. @type {string[]} */
  const open = [];
  /** @type {Token[]} */
  let piece = [];
  for (const token of tokens(text)) {
    const mark = token.is === 'mark' ? token.text : '';
    if (open.length) {
      if (mark === open.at(-1)) open.pop();
      else if (token.is === 'function') open.push(')');
      else if (CLOSES[mark]) open.push(CLOSES[mark]);
      piece.push(token);
    } else if (mark === '{') {
      blocks.push(blockOf(piece, /** @type {Block} */ (blocks.at(-1))));
      piece = [];
    } else if (mark === ';' || mark === '}') {
      yield* declared(piece, /** @type {Block} */ (blocks.at(-1)), token.at);
      piece = [];
      if (mark === '}' && blocks.length > 1) blocks.pop();
    } else {
      if (token.is === 'function') open.push(')');
      else if (CLOSES[mark]) open.push(CLOSES[mark]);
      piece.push(token);
    }
  }
  yield* declared(piece, /** @type {Block} */ (blocks.at(-1)), text.length);
}

/** What a { } holds, by what comes before it. @param {Token[]} before @param {Block} outer @returns {Block} */
function blockOf(before, outer) {
  const start = before.findIndex((t) => t.is !== 'space');
  const at = before[start]?.text === '@';
  if (outer.rules && at && HOLDS_RULES.test(before[start + 1]?.text ?? '')) return { rules: true, plain: true, reach: ['*'] };
  if (outer.rules && !at) return { rules: false, plain: true, reach: reachOf(before) };
  return { rules: false, plain: false, reach: ['*'] };
}

/** The declaration in a piece, if it has something in it. @param {Token[]} piece @param {Block} block @param {number} end @returns {Generator<Declaration>} */
function* declared(piece, block, end) {
  const said = piece.filter((t) => t.is !== 'space');
  if (!said.length) return;
  const named = said[0].is === 'word' && said[1]?.text === ':';
  const value = named ? said.slice(2) : said;
  const only = (/** @type {Token['is'][]} */ ...kinds) => value.filter((t) => kinds.includes(t.is)).map((t) => t.text);
  yield {
    name: named ? said[0].text.toLowerCase() : '',
    addresses: only('url', 'string'),
    functions: only('function').map((f) => f.toLowerCase()),
    words: only('word').map((w) => w.toLowerCase()),
    length: end - said[0].at,
    numbers: value.reduce((n, t) => n + (t.is === 'string' || t.is === 'word' ? numbersIn(t.text) : 0), 0),
    reach: block.reach,
    plain: block.plain && named,
  };
}

/** The elements each selector in a list can reach, by a class, id or type the last part of it must have. @param {Token[]} list */
function reachOf(list) {
  /** @type {string[]} */
  const reach = [];
  let last = /** @type {{ key: string, rank: number }} */ ({ key: '*', rank: 0 });
  let [depth, parted, before] = [0, false, ''];
  const is = (/** @type {string} */ key, /** @type {number} */ rank) => {
    if (rank > last.rank) last = { key, rank };
  };
  for (const { is: kind, text } of list) {
    if (depth) {
      if (kind === 'function' || text === '(' || text === '[') depth++;
      else if (kind === 'mark' && /[)\]]/.test(text)) depth--;
      continue;
    }
    if (kind === 'mark' && text === ',') {
      reach.push(last.key);
      last = { key: '*', rank: 0 };
      [parted, before] = [false, ''];
      continue;
    }
    if (kind === 'space' || (kind === 'mark' && /[>+~]/.test(text))) {
      parted = true;
      continue;
    }
    if (parted) last = { key: '*', rank: 0 };
    if (parted) before = '';
    parted = false;
    // A type with a prefix could be any element of that name, or of any: it reaches all.
    if (text === '|') last = { key: '*', rank: 9 };
    else if (kind === 'function' || text === '[') depth++;
    else if (kind === 'word') {
      if (before === '.') is(`.${text}`, 3);
      else if (before === '#') is(`#${text}`, 2);
      else if (before === '') is(text, 1);
    }
    before = text;
  }
  return [...reach, last.key];
}
