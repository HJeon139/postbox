// The newest model of a family, read from the models a harness lists, never a fixed id: models come and go.

/** A release date in an id, as in claude-haiku-4-5-20251001. */
const DATE = 1e6;

/**
 * The version an id names, leaving out a context suffix ([1m]), a provider’s revision (-v1:0) and a release date.
 * @param {string} id
 */
const version = (id) =>
  (
    id
      .replace(/\[.*\]$/, '')
      .replace(/-v\d+(?::\d+)?$/, '')
      .match(/\d+/g) ?? []
  )
    .map(Number)
    .filter((n) => n < DATE);

/** The efforts an id may end with, lowest first. */
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/**
 * How well an id fits an effort: one that names it; then one that names none, which takes any; then the highest named
 * below it, so max gets the highest listed; then the lowest above it. @param {string} id @param {string} effort
 */
function effortFit(id, effort) {
  const named = EFFORTS.findIndex((e) => id.endsWith(`-${e}`));
  const asked = EFFORTS.indexOf(effort);
  if (named === asked) return 2 * EFFORTS.length;
  if (named === -1) return EFFORTS.length;
  return named < asked ? named : -named;
}

/**
 * Newest first, by the version read in order (claude-haiku-5-5 before claude-haiku-4-5-20251001); of two alike, the one
 * that fits the effort best, then the shorter. @param {string} effort @returns {(a: string, b: string) => number}
 */
const newestFirst = (effort) => (a, b) => {
  const [x, y] = [version(a), version(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? -1) !== (y[i] ?? -1)) return (y[i] ?? -1) - (x[i] ?? -1);
  return effortFit(b, effort) - effortFit(a, effort) || a.length - b.length;
};

/** Whether two ids are one release of a family under two names, as with an effort or a date. @param {string} a @param {string} b @param {string[]} family */
const sameRelease = (a, b, family) => of(family)(a) && of(family)(b) && String(version(a)) === String(version(b));

/** Whether an id names a family. @param {string[]} family @returns {(id: string) => boolean} */
const of = (family) => (id) => family.some((name) => id.toLowerCase().includes(name));

/**
 * The next newest after `first` of the same families (newestOf), leaving out its own release under another name.
 * @param {string[]} models @param {string[][]} families @param {string} effort @param {string} first @param {(id: string) => boolean} [keep]
 */
export const nextAfter = (models, families, effort, first, keep = () => true) =>
  newestOf(models, families, effort, (id) => keep(id) && !families.some((family) => sameRelease(id, first, family)));

/**
 * The newest model a harness lists of the first of `families` it lists any of, or null when it lists none, or can’t
 * list: a tier’s (model-tiers.mjs), and the advisor’s strongest (child-advisor.mjs). It reads the last list, which each turn
 * keeps current (model-refresh.mjs), and waits only for a harness that has never listed.
 * @param {any} rt @param {string} backend @param {any} persona  the agent’s, for the host it runs on
 * @param {string[][]} families  best first, each the names a model’s id may have for it @param {string} effort  what it runs at, which an id may name
 * @param {(id: string) => boolean} [keep]  the listed models it may pick
 * @returns {Promise<string | null>}
 */
export async function familyModel(rt, backend, persona, families, effort, keep) {
  const listed = await rt.adapters.models?.list?.(backend, persona.remote?.hostId ?? null, { wait: false }).catch(() => null);
  return newestOf(Array.isArray(listed?.models) ? listed.models : [], families, effort, keep);
}

/**
 * The newest of the models listed, of the first of `families` they hold any of, or null (familyModel).
 * @param {string[]} models @param {string[][]} families @param {string} effort @param {(id: string) => boolean} [keep] @returns {string | null}
 */
export function newestOf(models, families, effort, keep = () => true) {
  const may = models.filter(keep);
  for (const family of families) {
    const fit = may.filter(of(family));
    if (fit.length) return fit.sort(newestFirst(effort))[0];
  }
  return null;
}
