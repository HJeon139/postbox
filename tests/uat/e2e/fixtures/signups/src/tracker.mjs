// Counts visits by browser. Version 2.0 tells browsers apart by itself.

const BROWSERS = [
  ['Edge', /Edg\//],
  ['Chrome', /Chrome\//],
  ['Firefox', /Firefox\//],
  ['Safari', /Safari\/\d+ Version/],
];

/** A visit’s browser, or null for one it can’t tell, which isn’t counted. @param {string} agent */
export function browserOf(agent) {
  return BROWSERS.find(([, pattern]) => pattern.test(agent))?.[0] ?? null;
}

/** How many visits each browser made. @param {string[]} agents @returns {Record<string, number>} */
export function countVisits(agents) {
  const counts = {};
  for (const agent of agents) {
    const browser = browserOf(agent);
    if (browser) counts[browser] = (counts[browser] ?? 0) + 1;
  }
  return counts;
}
