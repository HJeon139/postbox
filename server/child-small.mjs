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
 * one that names low effort, then the shorter. @param {string} a @param {string} b
 */
function newestFirst(a, b) {
  const [x, y] = [numbers(a), numbers(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? -1) !== (y[i] ?? -1)) return (y[i] ?? -1) - (x[i] ?? -1);
  const low = Number(/-low$/.test(b)) - Number(/-low$/.test(a));
  return low || a.length - b.length;
}

/**
 * The newest model of a low-cost family that the harness lists now, or null when it lists none, or can’t list.
 * @param {any} rt @param {string} backend @param {any} parent  its persona, for the host it runs on
 * @returns {Promise<string | null>}
 */
export async function smallModel(rt, backend, parent) {
  const listed = await rt.adapters.models?.list(backend, parent.remote?.hostId ?? null).catch(() => null);
  const models = /** @type {string[]} */ (Array.isArray(listed?.models) ? listed.models : []);
  const fit = models.filter((m) => FAMILIES.some((f) => m.toLowerCase().includes(f)));
  return fit.sort(newestFirst)[0] ?? null;
}
