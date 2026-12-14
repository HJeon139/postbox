// The sum of what an SVG’s references draw (#2219), over the elements svg-copies.mjs read. Each element, each id that’s
// named and each style rule is worked out once, so the work grows with the file and not with what it would draw. It
// keeps its own list of what it’s in the middle of, so no depth can overflow it.

import { refused } from './svg-xml.mjs';

/** @typedef {import('./svg-copies.mjs').Element} Element */
/** @typedef {import('./svg-copies.mjs').Draws} Draws */
/** @typedef {import('./svg-copies.mjs').Drawing} Drawing */
/** @typedef {import('./svg-copies.mjs').Named} Named */
/** What drawing one takes, and the elements and points in it, copies included. @typedef {{ units: number, elements: number, points: number }} Cost */
/** A node in the middle of being worked out: id is the part it’s in, if nothing between them is named too, or -1. @typedef {{ node: number, needs: number[], next: number, again: boolean, id: number }} Open */
/** What its references add to an element: units once, for each element inside, and for each point inside. @typedef {{ once: number, under: number, perPoint: number }} Adds */

/** What drawing through one takes, past what it holds: each is drawn on a layer of its own. */
const LAYERS = /** @type {Record<string, number>} */ ({ mask: 10, filter: 50, pattern: 5 });
/** The most a rule can name when it reaches a part it names: it’s worked out again for each element in that part. */
const NAMED_AGAIN = 4;

/** How often an ordinary filter’s steps run, such as a shadow’s, and what each run past that takes: many are drawn at once. */
const STEPS = 20;
const FORKED = 10;

/** No sum goes past this, so no product of two is infinite. @param {number} n */
const held = (n) => Math.min(n, 1e15);

const drawsItself = () => refused('one of its parts draws itself, through the parts it names. Take that reference out, then send it again.');

/**
 * The units an SVG draws, and of those, its copies: all that its references draw.
 * @param {Drawing} drawing @returns {{ units: number, copies: number }}
 */
export function countOf(drawing) {
  return new Count(drawing).total();
}

/** Each node is an element by its place, then each id that’s named, then each rule. */
class Count {
  /** @type {Map<string, number>} */
  #ids = new Map();
  /** @type {Map<string, number>} */
  #rules = new Map();
  /** Each id’s elements. @type {number[][]} */
  #named = [];
  /** @type {Draws[]} */
  #draws = [];
  #copies = 0;

  /** @param {Drawing} drawing */
  constructor(drawing) {
    this.drawing = drawing;
    this.elements = drawing.elements;
    for (const { href, draws } of this.elements) this.#name(href, draws);
    for (const draws of drawing.rules.values()) this.#name(null, draws);
    this.#named = Array.from(this.#ids, () => []);
    this.elements.forEach((element, at) => {
      for (const id of element.ids) this.#named[this.#ids.get(id) ?? -1]?.push(at);
    });
    for (const [key, draws] of drawing.rules) this.#rules.set(key, this.#draws.push(draws) - 1);
    this.firstId = this.elements.length;
    this.firstRule = this.firstId + this.#ids.size;
    const nodes = this.firstRule + this.#draws.length;
    /** 0 for one not reached, 1 for one in the middle, 2 for one that’s done. */
    this.state = new Uint8Array(nodes);
    /** @type {(Cost | Adds)[]} */
    this.costs = new Array(nodes);
  }

  /** @param {Named | null} href @param {Draws | null} draws */
  #name(href, draws) {
    for (const ids of [href, draws?.once, draws?.under, draws?.perPoint])
      for (const id of ids?.keys() ?? []) if (!this.#ids.has(id)) this.#ids.set(id, this.#ids.size);
  }

  total() {
    // Each part that’s named comes before what holds it, which is before it in the file, so a loop is only ever met from inside.
    const parts = this.#named.map((elements, id) => ({ node: this.firstId + id, at: elements.at(-1) ?? -1 })).sort((a, b) => b.at - a.at);
    for (const { node } of parts) if (this.state[node] === 0) this.#work(node);
    if (this.elements.length) this.#work(0);
    return { units: /** @type {Cost} */ (this.costs[0])?.units ?? 0, copies: this.#copies };
  }

  /** Works out a node, and before it, each one it needs. @param {number} start */
  #work(start) {
    /** @type {Open[]} */
    const open = [this.#opened(start, null)];
    while (open.length) {
      const top = /** @type {Open} */ (open.at(-1));
      if (top.next < top.needs.length) {
        const node = top.needs[top.next++];
        if (this.state[node] === 1) this.#through(top, node);
        else if (this.state[node] === 0) open.push(this.#opened(node, top));
      } else {
        open.pop();
        this.costs[top.node] = this.#cost(top.node);
        this.state[top.node] = top.again ? 0 : 2;
      }
    }
  }

  /** @param {number} node @param {Open | null} from @returns {Open} */
  #opened(node, from) {
    this.state[node] = 1;
    const isId = node >= this.firstId && node < this.firstRule;
    const isKnown = node < this.firstId && this.elements[node].ids.some((id) => this.#ids.has(id));
    // The part’s own element is the one right inside its id.
    const inside = isKnown && from?.node !== from?.id ? -1 : (from?.id ?? -1);
    return { node, needs: this.#needs(node), next: 0, again: false, id: isId ? node : inside };
  }

  /**
   * A rule can reach the part it names, such as a marker’s own path: a browser leaves that one out, and so does this.
   * The rule was worked out without it, so it’s worked out again outside that part. Any other loop is refused, since
   * what it draws depends on where it’s entered.
   * @param {Open} top @param {number} node
   */
  #through(top, node) {
    const isRule = top.node >= this.firstRule;
    if (node !== top.id || (isRule && top.needs.length > NAMED_AGAIN)) throw drawsItself();
    top.again = isRule;
  }

  /** The nodes a node’s cost is made of. @param {number} node @returns {number[]} */
  #needs(node) {
    if (node >= this.firstRule) return this.#idsOf(this.#draws[node - this.firstRule]);
    if (node >= this.firstId) return this.#named[node - this.firstId];
    const { children, href, draws } = this.elements[node];
    return [...children, ...this.#nodesOf(href), ...(draws ? this.#idsOf(draws) : []), ...this.#rulesOf(node)];
  }

  /** @param {Named} ids */
  #nodesOf(ids) {
    return Array.from(ids.keys(), (id) => this.firstId + /** @type {number} */ (this.#ids.get(id)));
  }

  /** @param {Draws} draws */
  #idsOf({ once, under, perPoint }) {
    return [once, under, perPoint].flatMap((ids) => this.#nodesOf(ids));
  }

  /** @param {number} element */
  #rulesOf(element) {
    const { keys, ids } = this.elements[element];
    const rules = [];
    for (const key of new Set([...keys, ...ids.map((id) => `#${id}`)])) {
      const rule = this.#rules.get(key);
      if (rule !== undefined) rules.push(this.firstRule + rule);
    }
    return rules;
  }

  /** @param {number} node */
  #cost(node) {
    if (node >= this.firstRule) return this.#adds(this.#draws[node - this.firstRule]);
    if (node >= this.firstId) return this.#costliest(this.#named[node - this.firstId]);
    return this.#elementCost(node);
  }

  /** An id’s cost is its element’s, and the costliest one’s where more have it. @param {number[]} elements @returns {Cost} */
  #costliest(elements) {
    const cost = { units: 0, elements: 0, points: 0 };
    for (const at of elements) {
      const one = /** @type {Cost | undefined} */ (this.costs[at]);
      if (!one) continue;
      const { name, children } = this.elements[at];
      const layer = LAYERS[name] ?? (name === 'clipPath' && children.length !== 1 ? 10 : 0);
      cost.units = Math.max(cost.units, one.units + layer);
      cost.elements = Math.max(cost.elements, one.elements);
      cost.points = Math.max(cost.points, one.points);
    }
    return cost;
  }

  /** What drawing what an id names takes, or none for one that’s drawing itself. @param {string} id */
  #costOf(id) {
    return /** @type {Cost | undefined} */ (this.costs[this.firstId + /** @type {number} */ (this.#ids.get(id))]);
  }

  /** @param {Draws} draws @returns {Adds} */
  #adds(draws) {
    const unitsOf = (/** @type {string} */ id) => this.#costOf(id)?.units ?? 0;
    const sum = (/** @type {Named} */ ids) => held(Array.from(ids).reduce((n, [id, times]) => n + unitsOf(id) * times, 0));
    const adds = { once: sum(draws.once) + draws.units, under: sum(draws.under) + draws.unitsUnder, perPoint: sum(draws.perPoint) };
    return this.drawing.allInherited ? { once: 0, under: adds.under + adds.once, perPoint: adds.perPoint } : adds;
  }

  /** @param {number} node @returns {Cost} */
  #elementCost(node) {
    const { name, children, own, points, href, draws } = this.elements[node];
    const cost = { units: 0, elements: 1, points: points + this.drawing.stylePoints };
    for (const child of children) this.#add(cost, /** @type {Cost} */ (this.costs[child]));
    const copied = { units: 0, elements: 0, points: 0 };
    for (const [id, times] of href) for (let n = 0; n < times; n++) this.#add(copied, this.#costOf(id));
    this.#add(cost, { ...copied, units: 0 });
    const adds = this.#rulesOf(node).map((rule) => /** @type {Adds} */ (this.costs[rule]));
    if (draws) adds.push(this.#adds(draws));
    for (const { once, under, perPoint } of adds) copied.units += once + under * cost.elements + perPoint * cost.points;
    this.#copies += copied.units;
    if (name === 'filter') cost.units = this.#filterUnits(node);
    return { units: held(cost.units + own + copied.units), elements: held(cost.elements), points: held(cost.points) };
  }

  /** @param {Cost} to @param {Cost | undefined} cost  none for one that’s drawing itself */
  #add(to, cost) {
    to.units += cost?.units ?? 0;
    to.elements += cost?.elements ?? 0;
    to.points += cost?.points ?? 0;
  }

  /** A filter’s steps each run the steps they take, so one that’s taken twice runs twice, and so do the ones before it. @param {number} node */
  #filterUnits(node) {
    const runs = new Map();
    let [last, most, costliest] = [0, 0, 0];
    for (const child of this.elements[node].children) {
      const { inputs, result } = this.elements[child];
      const ran = (/** @type {string | undefined} */ input) => (input === undefined ? last : (runs.get(input) ?? (SOURCE.test(input) ? 0 : last)));
      last = held(inputs.reduce((n, input) => n + ran(input), 1));
      if (result !== undefined) runs.set(result, last);
      most = Math.max(most, last);
      costliest = Math.max(costliest, /** @type {Cost} */ (this.costs[child]).units);
    }
    return (most + FORKED * Math.max(0, most - STEPS)) * costliest;
  }
}

/** What a filter’s step can take that isn’t another step. */
const SOURCE = /^(?:Source(?:Graphic|Alpha)|Background(?:Image|Alpha)|FillPaint|StrokePaint)$/;
