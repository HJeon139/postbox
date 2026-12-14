// An SVG’s XML as a browser reads it, for the count of what it draws (svg-copies.mjs, #2219): tags, text and CDATA, in
// order, in one pass. What isn’t well formed is refused, not guessed at: a browser can read on where a guess stops.

/** @typedef {{ open: (name: string, attributes: [string, string][], length: number) => void, close: () => void, text: (text: string) => void }} Takes */

const COMMENT_OR_OTHER = /<!--|<!\[CDATA\[|<\?|<!|<\//y;
const NAME = /[^\s<>/=&'"!?]+/y;
const ATTRIBUTE = /[ \t\r\n]+([^\s<>/=&'"]+)[ \t\r\n]*=[ \t\r\n]*(?:"([^"<]*)"|'([^'<]*)')/y;
const END = /[ \t\r\n]*(\/?)>/y;
const ENTITIES = /** @type {Record<string, string>} */ ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" });

/** @param {string} why */
export const refused = (why) => Object.assign(new Error(`It’s an SVG, but ${why}`), { code: 'unreadable' });

const malformed = () => refused('its XML isn’t well formed, so a browser can’t draw all of it. Save it again from what made it, then send it.');

/**
 * Refuses a style sheet that’s in its own address, or in this file. One in another file isn’t loaded.
 * @param {string} instruction
 */
export function checkSheet(instruction) {
  if (/data:|[#&]|xsl/i.test(instruction.replace(/[\t\r\n]+/g, ''))) throw STYLES_ELSEWHERE();
}

export const STYLES_ELSEWHERE = () => refused('it loads styles from an address. Put them in its style element, then send it again.');

/** A name without its prefix: a file can give a namespace any prefix. @param {string} name */
export const localName = (name) => name.slice(name.indexOf(':') + 1);

/** Text with its character references read. @param {string} text */
const decoded = (text) =>
  text.includes('&')
    ? text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([^;&<\s]+));/gi, (whole, hex, dec, name) => {
        if (name && !Object.hasOwn(ENTITIES, name)) throw refused('it has an &name; that XML doesn’t define. Write the character itself, then send it again.');
        if (name) return ENTITIES[name];
        const code = hex ? Number.parseInt(hex, 16) : Number(dec);
        return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      })
    : text;

/** Reads a whole file, from its first element on. @param {string} text @param {number} from @param {Takes} takes */
export function readXml(text, from, takes) {
  /** @type {string[]} */
  const within = [];
  let at = from;
  while (at < text.length) {
    const next = text.indexOf('<', at);
    if (next < 0) break;
    if (next > at) takes.text(decoded(text.slice(at, next)));
    COMMENT_OR_OTHER.lastIndex = next;
    const other = COMMENT_OR_OTHER.exec(text)?.[0];
    if (!other) at = readTag(text, next, within, takes);
    else if (other === '</') at = readEnd(text, next, within, takes);
    else at = readOther(text, next, other, takes);
  }
  if (within.length) throw malformed();
}

/** Reads a start tag, and answers where it ends. @param {string} text @param {number} at @param {string[]} within @param {Takes} takes */
function readTag(text, at, within, takes) {
  NAME.lastIndex = at + 1;
  const name = NAME.exec(text)?.[0];
  if (!name) throw malformed();
  /** @type {[string, string][]} */
  const attributes = [];
  let end = at + 1 + name.length;
  for (;;) {
    ATTRIBUTE.lastIndex = end;
    const found = ATTRIBUTE.exec(text);
    if (!found) break;
    end = ATTRIBUTE.lastIndex;
    // XML reads a tab or a line’s end in a value as a space, unless it’s written as a reference.
    attributes.push([found[1], decoded((found[2] ?? found[3]).replace(/\r\n|[\t\r\n]/g, ' '))]);
  }
  END.lastIndex = end;
  const closed = END.exec(text);
  if (!closed || new Set(attributes.map(([name]) => name)).size < attributes.length) throw malformed();
  // Kept here, since taking an element can read another file, in its address, with the same patterns.
  end = END.lastIndex;
  takes.open(localName(name), attributes, end - at);
  if (closed[1]) takes.close();
  else within.push(name);
  return end;
}

/** Reads an end tag, which must be its start tag’s. @param {string} text @param {number} at @param {string[]} within @param {Takes} takes */
function readEnd(text, at, within, takes) {
  const end = text.indexOf('>', at);
  if (end < 0 || text.slice(at + 2, end).trimEnd() !== within.pop()) throw malformed();
  takes.close();
  return end + 1;
}

/** Reads past a comment, CDATA or an instruction. @param {string} text @param {number} at @param {string} what @param {Takes} takes */
function readOther(text, at, what, takes) {
  const ends = { '<!--': '-->', '<![CDATA[': ']]>', '<?': '?>' }[what];
  const from = at + what.length;
  const to = ends ? text.indexOf(ends, from) : -1;
  if (!ends || to < 0) throw malformed();
  if (what === '<![CDATA[') takes.text(text.slice(from, to));
  if (text.startsWith('xml-stylesheet', from)) checkSheet(text.slice(from, to));
  return to + ends.length;
}
