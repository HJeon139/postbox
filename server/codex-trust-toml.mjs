// Which folders a Codex config trusts, read from its TOML (#2592; designs/architecture/child-sessions.md, “On another
// computer”, rule 6). Moved out of child-codex-trust.mjs.
//
// It reads only forms it parses in full and refuses the rest, naming the line: every header and every key is a bare
// key or a quoted one with no backslash, so no escape can spell `projects` or `trust_level` past it. A check that
// looked for those words was fooled twice, by a quoted key and then by an escape in one.

/**
 * Each escape in a basic string, read in pairs from the left, so an escaped backslash is never taken as the start of
 * another. One TOML 1.0 doesn’t have, the last group, is refused: a newer TOML reads `\x74` or `\e` as a character,
 * which this would read as text.
 */
const ESCAPES = /\\(?:[btnfr"\\]|u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|([\s\S]|$))/g;

/** Whether a basic string’s text holds an escape TOML 1.0 doesn’t have. @param {string} raw */
const unreadEscape = (raw) => [...raw.matchAll(ESCAPES)].some((m) => m[1] !== undefined);

/** A TOML basic string’s escapes, as Codex writes paths, \u and \U ones included. @param {string} s */
const fromBasic = (s) =>
  s.replace(/\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|(["\\bfnrt]))/g, (_, u, U, c) =>
    u || U ? String.fromCodePoint(Number.parseInt(u || U, 16)) : ({ b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }[c] ?? c),
  );

/** One part of a key: bare, or quoted with no backslash. */
const KEY_PART = /[ \t]*(?:([A-Za-z0-9_-]+)|"([^"\\\n]*)"|'([^'\\\n]*)')[ \t]*/y;
/** What may end a line: spaces, a comment, the line’s end. */
const LINE_END = /[ \t\r]*(?:#[^\n]*)?(?:\n|$)/y;
/** Space, blank lines and comments between entries. */
const BETWEEN = /(?:[ \t\r\n]+|#[^\n]*)*/y;
/** A value that isn’t a string, an array or an inline table: a number, a boolean or a date, to the line’s end. */
const SCALAR = /[^\s#,\]}][^\n#,\]}]*/y;

/** The config, read from the start, with the line it has reached. */
class Reader {
  /** @param {string} text */
  constructor(text) {
    this.text = text;
    this.at = 0;
  }
  /** Matches a sticky pattern here, and moves past it. @param {RegExp} re */
  take(re) {
    re.lastIndex = this.at;
    const m = re.exec(this.text);
    if (m) this.at = re.lastIndex;
    return m;
  }
  /** The line the reader is on, counted from 1. */
  line() {
    return this.text.slice(0, this.at).split('\n').length;
  }
  /** Refuses the config at the line the reader is on. @param {number} [n] */
  refuse(n = this.line()) {
    return new Error(`line ${n} is in a form Postbox doesn’t read`);
  }
  /** A dotted key, as its parts. */
  key() {
    const parts = [];
    do {
      const m = this.take(KEY_PART);
      if (!m) throw this.refuse();
      parts.push(m[1] ?? m[2] ?? m[3]);
    } while (this.text[this.at] === '.' && ++this.at);
    return parts;
  }
  /** Past the closing quote of a string that opens here. @param {string} quote @param {boolean} escapes @param {boolean} lines */
  skipString(quote, escapes, lines) {
    const start = this.at;
    this.at += quote.length;
    while (this.at < this.text.length && !this.text.startsWith(quote, this.at)) {
      if (!lines && this.text[this.at] === '\n') throw this.refuse();
      this.at += escapes && this.text[this.at] === '\\' ? 2 : 1;
    }
    if (this.at >= this.text.length) throw this.refuse();
    this.at += quote.length;
    // A multi-line string may end with up to two more quotes that are its own.
    for (let more = 0; lines && more < 2 && this.text[this.at] === quote[0]; more++) this.at++;
    return this.text.slice(start + quote.length, this.at - quote.length);
  }
  /** A value: what kind it is, and a one-line string’s text. @returns {{ kind: 'string' | 'long' | 'list' | 'other', text?: string }} */
  value() {
    const t = this.text;
    if (t.startsWith('"""', this.at) || t.startsWith("'''", this.at)) {
      this.skipString(t.slice(this.at, this.at + 3), t[this.at] === '"', true);
      return { kind: 'long' };
    }
    if (t[this.at] === '"') {
      const raw = this.skipString('"', true, false);
      if (unreadEscape(raw)) throw this.refuse();
      return { kind: 'string', text: fromBasic(raw) };
    }
    if (t[this.at] === "'") return { kind: 'string', text: this.skipString("'", false, false) };
    if (t[this.at] === '[' || t[this.at] === '{') return this.list();
    if (!this.take(SCALAR)) throw this.refuse();
    return { kind: 'other' };
  }
  /** An array or an inline table, over as many lines as it takes. @returns {{ kind: 'list' }} */
  list() {
    const close = this.text[this.at++] === '[' ? ']' : '}';
    for (;;) {
      this.take(BETWEEN);
      if (this.at >= this.text.length) throw this.refuse();
      if (this.text[this.at] === close) {
        this.at++;
        return { kind: 'list' };
      }
      if (this.text[this.at] === ',') this.at++;
      else if (close === '}') {
        this.key();
        if (this.text[this.at++] !== '=') throw this.refuse();
        this.take(BETWEEN);
        this.value();
      } else this.value();
    }
  }
}

/**
 * The folders a Codex config trusts: each `projects.<folder>.trust_level` that is "trusted", however its table and its
 * keys split that path. Throws, naming the line, on anything it doesn’t read in full, and on a `projects` that isn’t
 * plain tables and strings, so a config Postbox can’t follow refuses rather than passes. @param {string} text
 * @returns {string[]}
 */
export function trustedIn(text) {
  const r = new Reader(text);
  /** @type {string[]} */
  const trusted = [];
  /** @type {string[]} */
  let table = [];
  for (r.take(BETWEEN); r.at < text.length; r.take(BETWEEN)) {
    const n = r.line();
    if (text[r.at] === '[') {
      const many = text[r.at + 1] === '[';
      r.at += many ? 2 : 1;
      table = r.key();
      if (!text.startsWith(many ? ']]' : ']', r.at)) throw r.refuse(n);
      r.at += many ? 2 : 1;
      if (many && table[0] === 'projects') throw r.refuse(n);
    } else {
      const path = [...table, ...r.key()];
      if (text[r.at++] !== '=') throw r.refuse(n);
      r.take(/[ \t]*/y);
      const v = r.value();
      if (path[0] === 'projects' && path.length < 3 && v.kind === 'list') throw r.refuse(n);
      if (path[0] === 'projects' && path.length === 3 && path[2] === 'trust_level') {
        if (v.kind !== 'string') throw r.refuse(n);
        if (v.text === 'trusted') trusted.push(path[1]);
      }
    }
    if (!r.take(LINE_END)) throw r.refuse(n);
  }
  return trusted;
}
