// What a live harness check found (tools/harness-checks.mjs), and how a run’s results read.

/**
 * @typedef {{ harness: string, check: string, verdict: 'works' | 'broken' | 'not tried' | 'can’t', why?: string, tries?: number, seconds?: number }} Result
 */

/**
 * Runs one check, again once if it fails: a model can miss a job once, and a function that’s broken fails both times. A
 * check whose failed tries show nothing of the function in the harness’s stream is “not tried”, never a pass or a defect.
 * @param {import('./checks.mjs').Check} check @param {any} room  @param {{ now?: () => number }} [o] @returns {Promise<Result>}
 */
export async function judge(check, room, { now = Date.now } = {}) {
  const at = { harness: room.harness, check: check.id };
  const cant = check.not?.[room.harness];
  if (cant) return { ...at, verdict: 'can’t', why: cant };
  const from = now();
  /** @type {string[]} */
  const why = [];
  let tried = !check.tried;
  for (let tries = 1; tries <= 2; tries++) {
    const since = now();
    try {
      await check.run(room);
      // Passing once after a failure is said with it: a function that works every other time isn’t one that works.
      return { ...at, verdict: 'works', tries, seconds: Math.round((now() - from) / 1000), ...(why.length ? { why: `once: ${why[0]}` } : {}) };
    } catch (e) {
      why.push(/** @type {Error} */ (e).message);
      tried ||= Boolean(check.tried?.test(room.stream(since)));
    } finally {
      await room.end(`${check.id}-${tries}`);
    }
  }
  return { ...at, verdict: tried ? 'broken' : 'not tried', why: [...new Set(why)].join('; then '), tries: 2, seconds: Math.round((now() - from) / 1000) };
}

const MARK = { works: '✔ works', broken: '✖ broken', 'not tried': '? not tried', 'can’t': '– can’t' };

/** The results as a Markdown table, a row for each check and a column for each harness, then why each isn’t a pass. @param {Result[]} results @param {Record<string, { name: string }>} harnesses @param {{ id: string, says: string }[]} checks */
export function table(results, harnesses, checks) {
  const on = Object.keys(harnesses).filter((h) => results.some((r) => r.harness === h));
  const at = (/** @type {string} */ h, /** @type {string} */ c) => results.find((r) => r.harness === h && r.check === c);
  const cell = (/** @type {Result | undefined} */ r) => (r ? `${MARK[r.verdict]}${r.verdict === 'works' && r.tries === 2 ? ', second try' : ''}` : '');
  const rows = checks
    .filter((c) => results.some((r) => r.check === c.id))
    .map((c) => `| \`${c.id}\` | ${c.says} | ${on.map((h) => cell(at(h, c.id))).join(' | ')} |`);
  const notes = results.filter((r) => r.why).map((r) => `- **${harnesses[r.harness].name}, \`${r.check}\`, ${r.verdict}:** ${r.why}`);
  return [
    `| Check | What it shows | ${on.map((h) => harnesses[h].name).join(' | ')} |`,
    `|---|---|${on.map(() => '---|').join('')}`,
    ...rows,
    '',
    ...notes,
  ].join('\n');
}

/** The exit code: 1 for anything broken, 2 when nothing is but a check showed nothing, else 0. @param {Result[]} results */
export function exitOf(results) {
  if (results.some((r) => r.verdict === 'broken')) return 1;
  return results.length && results.every((r) => r.verdict !== 'not tried') ? 0 : 2;
}
