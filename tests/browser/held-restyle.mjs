// How the room held below the newest message (#1150) is set, read and costed, for held-restyle-cost.spec.mjs and the
// performance budget (perf-budget.spec.mjs, #1166).

import { still } from './view-skipped-fixture.mjs';

/** The elements Chromium restyled while `run` ran, and until the page held still after. */
export async function restyledOver(page, run) {
  const browser = /** @type {import('@playwright/test').Browser} */ (page.context().browser());
  await browser.startTracing(page, { categories: ['devtools.timeline', 'blink'] });
  await run();
  await still(page);
  const trace = JSON.parse((await browser.stopTracing()).toString());
  let elements = 0;
  for (const e of trace.traceEvents ?? trace) {
    if (e.name === 'UpdateLayoutTree' && e.ph !== 'E') elements += e.args?.elementCount ?? 0;
  }
  return elements;
}

// In the page: hold 40 px below the newest message, as follow() does, and whether a hold is set. On main the hold
// was `--held`; from #1150 it’s the transcript’s own bottom margin.
export function holdRoom(on) {
  const t = /** @type {HTMLElement} */ (document.querySelector('#main.transcript'));
  const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
  // `--held` is only for the run that fails first, on the code before #1150; once that’s gone, it’s the margin.
  const prop = rules.some((rule) => rule.cssText.includes('var(--held')) ? '--held' : 'margin-bottom';
  if (on) t.style.setProperty(prop, '40px');
  else t.style.removeProperty(prop);
}
export const held = () => {
  const t = /** @type {HTMLElement} */ (document.querySelector('#main.transcript'));
  return !!(t.style.getPropertyValue('--held') || t.style.marginBottom);
};
