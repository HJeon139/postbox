// The low-cost model an agent asks for as `small` (designs/architecture/child-sessions.md, “Who it is, and what it may
// do”), read from the models its harness lists as the child starts, never a fixed id: models come and go, and a fixed one
// would start children on a model that’s gone (the owner, 17 December 2026: “these are just point in time. Note that the
// versions can go out of date. So you must not hard code these model ids”). The families are the owner’s words (16
// December 2026: “for simple jobs, it should prefer low cost models like haiku, luna, or hydrogen”).

/** The low-cost families, as a model’s id names them. */
const FAMILIES = ['haiku', 'luna', 'hydrogen'];

/** @param {string} id */
const numbers = (id) => (id.match(/\d+/g) ?? []).map(Number);

/**
 * Newest first, by the numbers in the id read in order (claude-haiku-5-5 before claude-haiku-4-5-20251001); of two alike,
 * one that names the effort it’s for, then the shorter. @param {string} effort  low, or high @returns {(a: string, b: string) => number}
 */
const newestFirst = (effort) => (a, b) => {
  const [x, y] = [numbers(a), numbers(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? -1) !== (y[i] ?? -1)) return (y[i] ?? -1) - (x[i] ?? -1);
  const named = (/** @type {string} */ id) => Number(id.endsWith(`-${effort}`));
  return named(b) - named(a) || a.length - b.length;
};

/**
 * The newest model a harness lists now of the first of `families` it lists any of, or null when it lists none, or can’t
 * list: the low-cost one here, and the advisor’s strongest (child-advisor.mjs).
 * @param {any} rt @param {string} backend @param {any} persona  the agent’s, for the host it runs on
 * @param {string[][]} families  best first, each the names a model’s id may have for it @param {string} effort  what it runs at, which an id may name
 * @param {(id: string) => boolean} [keep]  the listed models it may pick
 * @returns {Promise<string | null>}
 */
export async function familyModel(rt, backend, persona, families, effort, keep = () => true) {
  const listed = await rt.adapters.models?.list?.(backend, persona.remote?.hostId ?? null).catch(() => null);
  const models = /** @type {string[]} */ (Array.isArray(listed?.models) ? listed.models : []).filter(keep);
  for (const family of families) {
    const fit = models.filter((m) => family.some((name) => m.toLowerCase().includes(name)));
    if (fit.length) return fit.sort(newestFirst(effort))[0];
  }
  return null;
}

/**
 * The newest model of a low-cost family that the harness lists now, or null when it lists none, or can’t list. Any of
 * them, as the owner named them together. @param {any} rt @param {string} backend @param {any} parent  its persona
 * @returns {Promise<string | null>}
 */
export const smallModel = (rt, backend, parent) => familyModel(rt, backend, parent, [FAMILIES], 'low');
