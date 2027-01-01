// The page loads itself again when the server runs another build than the page’s own (designs/architecture/page-version.md):
// a tab stays open for days, and old code can’t read what a new Postbox keeps. Only when nothing of the person’s would be
// lost (unsent.mjs), and once for each start of the server. It says nothing of it.

import { keepPlaces } from './page-place.mjs';
import { pendingRequests } from './requests.mjs';
import { unsent } from './unsent.mjs';

/** The build the page’s HTML came with, as the server stamps it (server/page-html.mjs). */
const OWN = document.documentElement.dataset.build ?? '';
/** A build as that stamp says it. @param {{ version?: string, commit?: string | null } | undefined} b */
const stampOf = (b) => `${b?.version ?? ''} ${b?.commit ?? ''}`.trim();

/** How long the person is still before a page they can see loads, and before one they can’t. */
const STILL = { visible: 30_000, hidden: 1_000 };
const LOOK_MS = 1_000;
/** The starts of the server this tab has loaded itself for, the newest last. */
const DONE_KEY = 'pb-loaded-for';
const DONE_MAX = 20;
/** How many times `/` is asked each LOOK_MS before it’s asked once in SLOW_MS: a sign-in that ran out can stay so for days. */
const QUICK_ASKS = 5;
const SLOW_MS = 60_000;

/** When the person last moved. Not yet, as the page starts: an update between its HTML and its first state loads it at once. */
let touched = 0;
const touch = () => (touched = Date.now());
for (const type of ['pointerdown', 'pointermove', 'keydown', 'input', 'wheel', 'touchmove', 'visibilitychange'])
  addEventListener(type, touch, { capture: true, passive: true });

/** The server’s build and start while they aren’t the page’s. @type {{ stamp: string, epoch: string } | null} */
let newer = null;
/** @type {ReturnType<typeof setInterval> | undefined} */
let looking;
/** How many times `/` was asked for this state, and when it’s asked again. */
let asks = 0;
let askAt = 0;

/** The starts this tab has loaded for. Throws where the browser keeps nothing. @returns {string[]} */
function done() {
  sessionStorage.setItem(DONE_KEY, sessionStorage.getItem(DONE_KEY) ?? '[]');
  return JSON.parse(sessionStorage.getItem(DONE_KEY) ?? '[]');
}

const held = () => Date.now() - touched < (document.hidden ? STILL.hidden : STILL.visible) || pendingRequests() || unsent();

/** Whether `/` answers as that build now: not while it starts, nor with a sign-in. @param {string} stamp */
async function answers(stamp) {
  if (Date.now() < askAt) return false;
  if (++asks >= QUICK_ASKS) askAt = Date.now() + SLOW_MS;
  const r = await fetch('/', { cache: 'no-store', redirect: 'error' }).catch(() => null);
  return Boolean(r?.ok) && (await /** @type {Response} */ (r).text()).includes(`data-build="${stamp}"`);
}

/** Loads the page if nothing holds it, and says whether it does. */
async function go() {
  const to = newer;
  if (!to || held()) return false;
  try {
    const starts = done();
    if (starts.includes(to.epoch)) return false;
    // The person may have begun something while it answered.
    if (!(await answers(to.stamp)) || newer !== to || held()) return false;
    keepPlaces();
    sessionStorage.setItem(DONE_KEY, JSON.stringify([...starts, to.epoch].slice(-DONE_MAX)));
  } catch {
    return false; // the browser keeps nothing for the page, so it could load without end
  }
  // A message the address names was gone to already, and would take the place’s place.
  history.replaceState(history.state, '', location.href.replace(/\?m=[^&]*(&in=room)?$/, ''));
  location.reload();
  return true;
}

/**
 * Looks at the build a state came from, before the page draws it: true when the page is loading itself instead. If it
 * can’t yet, it looks again each second. @param {{ version?: string, commit?: string | null } | undefined} build @param {string} epoch
 */
export async function loadsInstead(build, epoch) {
  const stamp = stampOf(build);
  clearInterval(looking);
  asks = askAt = 0;
  newer = OWN && stamp && stamp !== OWN ? { stamp, epoch } : null;
  if (!newer) return false;
  if (await go()) return true;
  let asking = false;
  looking = setInterval(async () => {
    if (asking) return;
    asking = true;
    if (await go()) clearInterval(looking);
    asking = false;
  }, LOOK_MS);
  return false;
}
