// How much an SVG draws beyond its own elements (#2219, designs/architecture/review-media.md, “Built so far”), so one that
// repeats itself past a limit is skipped. This adds up what each reference draws, with what that draws in turn, in units
// of about one small element. Where it can’t tell, it counts high.

import { countOf } from './svg-count.mjs';
import { declarations, numbersIn } from './svg-css.mjs';
import { readXml, refused, STYLES_ELSEWHERE } from './svg-xml.mjs';

/** The units of copies any SVG can draw; a longer file can draw more, by its length, as its own elements take as long. */
const LIMIT = { units: 20_000, perKiB: 150, most: 60_000 };
/** The most SVGs inside each other, each in a data: address. */
const DEEPEST = 3;
/** Properties that aren’t inherited, so one draws what it names once, for its own element. The others count for each element inside, too. */
const ONCE = /^(?:-webkit-)?(?:clip-path|mask|filter|backdrop-filter|background)/;
const PER_POINT = /^marker(?:-mid)?$/;
const ANIMATION = /^(?:set|animate(?:Color|Motion|Transform)?)$/;
/** Attributes whose value is never CSS. */
const NOT_CSS = /^(?:d|points|id|class|transform|values|keyTimes|keySplines|title|alt|aria-.*|data-.*)$/;
/** CSS that can name something, or that says so in a way to be read with care. Other CSS draws nothing more. */
const NAMES = /url\(|\\|["']\s*(?:#|data:)|--|reflect|inherit|path\(/i;
/** A declaration longer than this takes time for each element it reaches. */
const LONG = 400;

/**
 * What a style, or a rule, makes its element draw: the ids it names once, for each element inside, and for each point
 * inside, each with how many times; and units of its own, once and for each element inside.
 * @typedef {{ once: Named, under: Named, perPoint: Named, units: number, unitsUnder: number }} Draws
 */
/**
 * An element: own is its units, points its path’s, and keys the rules that can reach it. placed is whether it places its
 * text a character at a time. inputs and result are a filter step’s, where undefined is the step before it.
 * @typedef {{ name: string, parent: number, children: number[], ids: string[], own: number, points: number, placed: boolean, keys: string[],
 *   href: Named, draws: Draws | null, inputs: (string | undefined)[], result: string | undefined }} Element
 */

/** Ids, with how many times each is named. @typedef {Map<string, number>} Named */

/** @returns {Draws} */
const nothing = () => ({ once: new Map(), under: new Map(), perPoint: new Map(), units: 0, unitsUnder: 0 });

/** Adds the ids an address can name. @param {Named} to @param {string} address */
const nameIn = (to, address) => {
  for (const id of idsIn(address)) to.set(id, (to.get(id) ?? 0) + 1);
};

/**
 * The units an SVG draws in all, its copies included. Refuses one whose copies are past the limit, or can’t be counted.
 * @param {string} text  the whole file @param {number} from  where its first element starts
 * @param {(bytes: Buffer, depth: number) => number} inner  the same for an SVG in a data: address @param {number} [depth]
 */
export function drawnUnits(text, from, inner, depth = 0) {
  if (depth > DEEPEST) throw refused(`it has SVGs inside each other more than ${DEEPEST} deep. Draw them in one file, then send it again.`);
  const drawing = new Drawing((address) => unitsAt(address, (bytes) => inner(bytes, depth + 1)));
  readXml(text, from, drawing);
  drawing.endVariables();
  const { units, copies } = countOf(drawing);
  const limit = Math.min(LIMIT.most, Math.max(LIMIT.units, (text.length / 1024) * LIMIT.perKiB));
  if (copies > limit)
    throw refused(
      'it repeats its parts too many times to draw in a page (with use, or a pattern, marker, mask, clip-path or filter). Repeat them less, or save it as a PNG, then send it again.',
    );
  return units;
}

/** How often what a style names is drawn. In a rule that isn’t an ordinary one, its name may not say. @param {string} property @param {boolean} plain */
function kindOf(property, plain) {
  if (ONCE.test(property)) return 'once';
  return plain && !PER_POINT.test(property) ? 'under' : 'perPoint';
}

/** Adds what a long style takes. In a filter it’s steps, and where a shape is cut out it’s points: both take far longer. @param {Draws} draws @param {string} property @param {number} length */
function addLong(draws, property, length) {
  const past = Math.max(0, length - LONG);
  if (property.endsWith('filter')) draws.units += past * 5;
  else if (ONCE.test(property)) draws.units += past / 4;
  else draws.unitsUnder += past / 40;
}

/** An address as a browser reads it: no tab or line’s end, and no space or control character around it. @param {string} address */
function cleaned(address) {
  let [from, to] = [0, address.length];
  while (from < to && address[from] <= ' ') from++;
  while (to > from && address[to - 1] <= ' ') to--;
  return address.slice(from, to).replace(/[\t\r\n]+/g, '');
}

/** The units of an SVG in a data: address, or 0 for another address. @param {string} address @param {(bytes: Buffer) => number} inner */
function unitsAt(address, inner) {
  const [, type, rest] = /^data:([^,]*),([\s\S]*)$/i.exec(address) ?? [];
  if (type === undefined) return 0;
  if (!/^\s*(?:$|;|(?:image|font|audio|video)\/|application\/(?:[\w.-]*font|vnd\.ms-opentype|octet-stream))/i.test(type)) throw STYLES_ELSEWHERE();
  if (!/^\s*image\/svg/i.test(type)) return 0;
  const charset = /charset\s*=\s*["']?([^\s;"']+)/i.exec(type)?.[1] ?? 'utf-8';
  if (!/^(?:utf-?8|us-ascii)$/i.test(charset)) throw refused('an SVG inside it isn’t UTF-8. Save that one as UTF-8, then send it again.');
  const bytes = percentDecoded(rest.split('#')[0]);
  return inner(/;\s*base64\s*$/i.test(type) ? Buffer.from(bytes.toString('latin1'), 'base64') : bytes);
}

/** Percent-escapes read as a browser reads them, with what isn’t one left as it is. @param {string} text */
function percentDecoded(text) {
  const bytes = Buffer.from(text);
  let to = 0;
  for (let at = 0; at < bytes.length; at++, to++) {
    const hex = bytes[at] === 0x25 && /^[0-9a-f]{2}$/i.exec(bytes.toString('latin1', at + 1, at + 3))?.[0];
    bytes[to] = hex ? Number.parseInt(hex, 16) : bytes[at];
    if (hex) at += 2;
  }
  return bytes.subarray(0, to);
}

/** The ids an address can name, by its part after #, as each browser could read it. @param {string} address */
function idsIn(address) {
  const ids = new Set();
  for (const a of [address, cleaned(address)]) {
    const id = a.slice(a.indexOf('#') + 1);
    if (a.includes('#') && id) ids.add(id).add(percentDecoded(id).toString());
  }
  return ids;
}

/** The elements of an SVG, with what each one names, taken as they’re read. */
export class Drawing {
  /** @type {Element[]} */
  elements = [];
  /** What each rule draws, by the elements it can reach. @type {Map<string, Draws>} */
  rules = new Map();
  /** Whether what isn’t inherited is inherited here, since a style says so. */
  allInherited = false;
  /** The points a style gives a path: any element could take it. */
  stylePoints = 0;
  /** @type {number[]} */
  #within = [];
  #styles = '';
  /** Each style variable’s length, and the others it names. @type {Map<string, { length: number, names: string[] }>} */
  #variables = new Map();
  /** What to add to a style that names variables, once every one is read. @type {{ draws: Draws, property: string, length: number, names: string[] }[]} */
  #naming = [];

  /** @param {(address: string) => number} unitsOf */
  constructor(unitsOf) {
    this.unitsOf = unitsOf;
  }

  /** @param {string} name @param {[string, string][]} attributes @param {number} length */
  open(name, attributes, length) {
    const parent = this.#within.at(-1) ?? -1;
    /** @type {Element} */
    const element = {
      name,
      parent,
      children: [],
      ids: [],
      own: 1,
      points: 2,
      placed: false,
      keys: ['*', name],
      href: new Map(),
      draws: null,
      inputs: [],
      result: undefined,
    };
    const index = this.elements.push(element) - 1;
    this.elements[parent]?.children.push(index);
    this.#within.push(index);
    // A picture in its address is drawn from one copy, so it’s no part of what a copy costs.
    let said = length;
    for (const [full, value] of attributes) {
      if (/^\s*data:/i.test(value)) said -= value.length;
      this.#attribute(element, full.slice(full.indexOf(':') + 1), value);
    }
    element.placed ||= name === 'textPath' || (/^(?:tspan|a)$/.test(name) && this.elements[parent]?.placed === true);
    // A path that crosses itself takes as long as its points by its points. Few glyphs or marks have over 200 numbers.
    element.own = name === 'stop' ? 0.1 : 1 + said / 500 + element.points ** 2 / 3200;
    this.#step(element, new Map(attributes));
  }

  close() {
    const element = this.elements[this.#within.pop() ?? -1];
    if (element?.name !== 'style') return;
    // Each style element is read alone: what one leaves open doesn’t reach into the next.
    const styles = this.#styles;
    this.#styles = '';
    for (const d of declarations(styles, false)) this.#declared(d, null);
  }

  /** @param {string} text */
  text(text) {
    const element = this.elements[this.#within.at(-1) ?? -1];
    if (element?.name === 'style') this.#styles += text;
    // Text placed a character at a time takes far longer than a run of it.
    else if (element) element.own += element.placed ? text.length : text.replace(/^[ \t\r\n]+/, '').length / 40;
  }

  /** A style takes as long as it is with its variables written out. One of them can name others, but no further. */
  endVariables() {
    const lengthOf = (/** @type {string} */ name, deep = false) => {
      const { length, names } = this.#variables.get(name) ?? { length: 0, names: [] };
      if (deep && names.some((n) => this.#variables.has(n)))
        throw refused('its style variables name each other more than two deep. Write them out where they’re used, then send it again.');
      return names.reduce((/** @type {number} */ n, other) => n + (deep ? 0 : lengthOf(other, true)), length);
    };
    const lengths = new Map();
    for (const name of this.#variables.keys()) lengths.set(name, lengthOf(name));
    for (const { draws, property, length, names } of this.#naming)
      addLong(
        draws,
        property,
        names.reduce((n, name) => n + (lengths.get(name) ?? 0), length),
      );
  }

  /** @param {Element} element @param {string} name @param {string} value */
  #attribute(element, name, value) {
    if (name === 'id') element.ids.push(value);
    if (name === 'class') for (const c of value.split(/[ \t\r\n\f]+/)) if (c) element.keys.push(`.${c}`);
    if (name === 'd' || name === 'points' || (ANIMATION.test(element.name) && /^(?:values|to|from|by)$/.test(name))) element.points += numbersIn(value);
    if (/^text|^tspan$/.test(element.name) && (/^(?:rotate|textLength)$/.test(name) || (/^d?[xy]$/.test(name) && /\S[\s,]+\S/.test(value))))
      element.placed = true;
    if (ANIMATION.test(element.name)) this.#animated(name, value);
    else if (name === 'href' || name === 'src' || /^data:/i.test(cleaned(value.slice(0, 64)))) this.#named(element, value);
    else if (name === 'srcset' && /data:/i.test(value)) throw refused('it has pictures in a srcset. Give each in its src, then send it again.');
    else if (name === 'style') {
      if (value.length > LONG || NAMES.test(value)) for (const d of declarations(value, true)) this.#declared(d, element);
    } else if (!NOT_CSS.test(name) && ((value.length > LONG && /^(?:stroke|font|clip|mask|filter)/.test(name)) || NAMES.test(value)))
      for (const d of declarations(`${name}:${value}`, true)) this.#declared(d, element);
  }

  /** A filter’s step names the ones it takes; one that names none takes the one before it. @param {Element} element @param {Map<string, string>} attributes */
  #step(element, attributes) {
    if (!/^fe[A-Z]/.test(element.name)) return;
    element.result = attributes.get('result');
    const taker = element.name === 'feMergeNode' ? this.elements[element.parent] : element;
    taker?.inputs.push(attributes.get('in'));
    if (/^fe(?:Blend|Composite|DisplacementMap)$/.test(element.name)) element.inputs.push(attributes.get('in2'));
  }

  /** What an address draws in its element. @param {Element} element @param {string} value */
  #named(element, value) {
    if (element.name === 'a') return;
    const address = cleaned(value);
    if (/^data:/i.test(address)) {
      element.draws ??= nothing();
      element.draws.units += this.unitsOf(address);
    } else nameIn(element.href, value);
  }

  /** An animation that changes what’s drawn is refused: it could name anything, at any time. @param {string} name @param {string} value */
  #animated(name, value) {
    const changes = name === 'attributeName' && /(?:^|:)(?:href|class|style|marker.*|in2?|result|rotate|textLength)$|clip-path|mask|filter/.test(value.trim());
    if (changes || (/^(?:values|to|from|by)$/.test(name) && /url|\\|var\(|inherit/i.test(value)))
      throw refused('its animation changes which of its parts are drawn. Animate something else, or save it as a GIF, then send it again.');
  }

  /** @param {import('./svg-css.mjs').Declaration} said @param {Element | null} element  null for a rule’s */
  #declared({ name, addresses, functions, words, length, numbers, reach, plain }, element) {
    const named = addresses.filter((a) => a.includes('#') || /^data:/i.test(cleaned(a)));
    const names = functions.includes('var') ? words.filter((w) => w.startsWith('--')) : [];
    if (name.startsWith('--')) {
      if (named.length || functions.some((f) => /^(?:url|src|path)$/.test(f)))
        throw refused('a style variable of its names one of its parts, or a path. Write it where it’s used, then send it again.');
      const variable = this.#variables.get(name) ?? { length: 0, names: [] };
      variable.length = Math.max(variable.length, length);
      for (const other of names) variable.names.push(other);
      this.#variables.set(name, variable);
      return;
    }
    if (functions.some((f) => f.startsWith('--'))) throw refused('its styles have a function of their own. Write out what it gives, then send it again.');
    if (name.endsWith('box-reflect')) throw refused('it uses box-reflect, which draws it again and again. Take that out, then send it again.');
    if ((ONCE.test(name) || name === 'all') && words.includes('inherit')) this.allInherited = true;
    const path = functions.includes('path') ? numbers : 0;
    const said = addresses.reduce((n, a) => n - (/^\s*data:/i.test(a) ? a.length : 0), length);
    if (!named.length && !path && !names.length && said <= LONG) return;
    if (element && !reach) element.points += path;
    else this.stylePoints += path;
    for (const draws of element && !reach ? [(element.draws ??= nothing())] : this.#rulesFor(reach ?? ['*'])) {
      if (names.length) this.#naming.push({ draws, property: name, length: said, names });
      else addLong(draws, name, said);
      const kind = kindOf(name, plain);
      for (const address of named)
        if (/^data:/i.test(cleaned(address))) draws[kind === 'once' ? 'units' : 'unitsUnder'] += this.unitsOf(cleaned(address));
        else nameIn(draws[kind], address);
    }
  }

  /** @param {string[]} reach */
  #rulesFor(reach) {
    return [...new Set(reach)].map((key) => {
      const draws = this.rules.get(key) ?? nothing();
      this.rules.set(key, draws);
      return draws;
    });
  }
}
