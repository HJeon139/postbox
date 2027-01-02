// Who an update touches (#2964; designs/architecture/live-update.md, “The click”): the agents whose turns end first, each
// by its ring, and the jobs on this computer that stop. The server says which, and it’s asked again as the room changes.

import { api, client, S } from './client.mjs';
import { fill, h, icon } from './dom.mjs';
import { ringFor } from './ring.mjs';

/** How many agents, and how many jobs, are named. The rest are counted. */
const FACES = 3;
const JOBS = 2;
/** The shortest time between two asks: a room at work changes many times a second. */
const ASK_MS = 500;

/** @typedef {{ agents: string[], jobs: { sessionId: string | null, label: string }[] }} Touches */

/** A row: what it means, then who. @param {Node} mark @param {string} says @param {Node} who */
const row = (mark, says, who) => h('div.up-row', h('div.up-says', mark, h('span', says)), who);

/** The agents, each by its ring and name. @param {string[]} ids */
function faces(ids) {
  const ses = ids.map((id) => S().sessions[id]).filter(Boolean);
  const more = ses.length - FACES;
  const named = more > 0 ? ses.slice(0, FACES) : ses;
  return h(
    'ul.up-faces',
    named.map((se) => h('li', { title: se.handle }, ringFor(se), h('span', se.handle))),
    more > 0
      ? h(
          'li.up-more',
          {
            title: ses
              .slice(FACES)
              .map((se) => se.handle)
              .join(', '),
          },
          `+${more}`,
        )
      : null,
  );
}

/** The jobs, each with whose it is. @param {Touches['jobs']} jobs */
function jobList(jobs) {
  const more = jobs.length - JOBS;
  const line = (/** @type {Touches['jobs'][number]} */ job) => {
    const se = job.sessionId ? S().sessions[job.sessionId] : null;
    const text = se ? `${se.handle} · ${job.label}` : job.label;
    return h('li', { title: text }, se ? ringFor(se) : null, h('span', text));
  };
  return h('ul.up-jobs', jobs.slice(0, JOBS).map(line), more > 0 ? h('li.up-more', `+${more}`) : null);
}

/**
 * Who it touches, kept current until destroy(). While it finishes, only those left.
 * @returns {{ el: HTMLElement, left: (under: boolean) => void, destroy: () => void }}
 */
export function updateTouches() {
  const el = h('div.up-touches');
  /** @type {Touches} */
  let touches = { agents: [], jobs: [] };
  let under = false;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let asking;
  let again = false;
  let over = false;
  const paint = () => {
    const { agents, jobs } = touches;
    fill(
      el,
      agents.length ? row(icon('clock', 'i-sm'), under ? 'Finishing' : 'Finish first · 30 min max', faces(agents)) : null,
      jobs.length && !under ? row(h('span.up-square', { 'aria-hidden': 'true' }), jobs.length === 1 ? 'Job stops' : 'Jobs stop', jobList(jobs)) : null,
    );
  };
  const ask = async () => {
    if (asking) {
      again = true;
      return;
    }
    asking = setTimeout(() => {
      asking = undefined;
      if (again && !over) void ask();
      again = false;
    }, ASK_MS);
    try {
      touches = await api('/api/update', undefined, 'GET');
      if (!over) paint();
    } catch {
      // Postbox is restarting, or the update is over: what was last said stays until the card goes.
    }
  };
  void ask();
  const off = client.on((ch) => {
    if (ch.type === 'session' || ch.type === 'store' || ch.type === 'load') void ask();
  });
  return {
    el,
    left(now) {
      if (now === under) return;
      under = now;
      paint();
    },
    destroy() {
      over = true;
      clearTimeout(asking);
      off();
    },
  };
}
