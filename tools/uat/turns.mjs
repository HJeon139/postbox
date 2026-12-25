// How the runner waits on the agents’ turns between steps, and stops one when the tester asks it to.

import { js, sleep } from '../browser.mjs';
import { waitingOnYou } from './checks.mjs';
import { stallWatch } from './stall.mjs';

/** The longest the tester’s wait action waits: five minutes. */
export const WAIT_MAX_S = 300;
/**
 * The longest send_then_stop waits before Stop. The delay is the tester’s wait before it presses Stop, so it gets the
 * wait action’s bound: long enough for a turn to start a background job and check on it (p0 asks for 40 s), and short
 * enough that a mistaken number can’t hold the run while an agent spends unwatched.
 */
export const STOP_AFTER_MAX_S = WAIT_MAX_S;
/**
 * The longest a wait the tester chooses runs, unless its phase asks for a longer one in so many words (namedWait). The
 * tester waits while an agent works, and the next step waits on that agent’s turn anyway, so a longer wait only holds
 * the run: in the runs of 28 to 30 October it chose 20 and 30 s, and the one 60 s wait was its phase’s “a minute apart”.
 */
export const TESTER_WAIT_S = 30;
/**
 * How long a block that asks may sit while its agent still works before the wait hands it to the tester. In the
 * recorded runs of 24 October, the turns that showed one ended 2.5 to 4.3 s after it (12 blocks in 6 runs), most on a
 * closing line: handing those back at once would show the tester a reply still being written. A turn still at work
 * 10 s on is doing more, and the tester can answer meanwhile. Stop’s question hands back at once: the turn waits on it.
 */
export const BLOCK_GRACE_MS = 10_000;

/** What needs the person, by a key that names each once: Stop’s questions about background jobs, then waitingOnYou’s. */
const asking = (st, ids, sessions) => [
  ...sessions
    .filter((se) => se.stopAsk)
    .map((se) => ({
      key: `stop:${se.id}:${se.stopAsk.at}`,
      stop: true,
      what: `Postbox asks whether to stop @${se.handle}’s ${se.stopAsk.jobs > 1 ? 'background jobs' : 'background job'} too`,
    })),
  ...waitingOnYou(st, ids).map((w) => ({ key: w.itemId ?? w.what, stop: false, what: w.what })),
];

/**
 * Of the asks on screen, those to hand the tester now, while an agent works: Stop’s question at once, a block once it
 * has waited BLOCK_GRACE_MS. `told` holds what the tester has had or will have anyway: what was handed back, and what
 * was on screen while nobody worked; `since`, when this wait first saw each of the others. With `again`, the tester’s
 * last action was held or failed, so what it had and left unanswered is due at once (#1760). Each ask is due once in a
 * wait.
 * @param {{ key: string, stop: boolean }[]} asks  @param {{ told: Set<string>, since: Map<string, number>, working: boolean, again: boolean }} o
 */
function dueAsks(asks, { told, since, working, again }) {
  if (!working) {
    for (const x of asks) told.add(x.key);
    return [];
  }
  const now = Date.now();
  for (const x of asks) if (!told.has(x.key) && !since.has(x.key)) since.set(x.key, now);
  const due = asks
    .filter((x) => (told.has(x.key) ? again : x.stop || now - (since.get(x.key) ?? now) >= BLOCK_GRACE_MS))
    .map((x) => ({ ...x, again: told.has(x.key) }));
  if (due.length) for (const x of asks) told.add(x.key);
  return due;
}

/**
 * Waits until no agent under test is working. With `handBack`, it returns while an agent still works once something
 * needs the person that the tester hasn’t had (#289, dueAsks), such as Stop’s question about a background job, which
 * keeps the turn running until it’s answered (#126), or has had and left after a held or failed action (`again`,
 * #1760). A turn open for STALL_MS of the wait is said once, to the log and to `onStall` (tools/uat/stall.mjs). Once
 * `stopped`, an app being checked holds no wait: the run may have stopped the turn that would fix it (#1664).
 * @param {{ api: any, d: any, threadsUnderTest: any, facts: any, midTurnChecks: any, opt: any, told?: Set<string>, handBack?: boolean, again?: boolean, stopped?: () => boolean, log?: (line: string) => void, onStall?: (evidence: string) => void }} ctx
 */
export async function settle({
  api,
  d,
  threadsUnderTest,
  facts,
  midTurnChecks,
  opt,
  told = new Set(),
  handBack = false,
  again = false,
  stopped = () => false,
  log = () => {},
  onStall = () => {},
}) {
  const end = Date.now() + Number(opt['turn-timeout']) * 1000;
  let calm = 0;
  const since = new Map();
  const stall = stallWatch({ on: handBack, log, onStall });
  while (Date.now() < end) {
    await sleep(1500);
    const st = (await api('/api/state')).state;
    const ids = threadsUnderTest(st);
    const sessions = ids
      .flatMap((t) => st.threads[t]?.members ?? [])
      .map((id) => st.sessions[id])
      .filter(Boolean);
    // A session with a card open waits on the person, whatever its state says: a parallel call of the same turn puts it
    // back to `tool` while the card still waits, and the turn can’t end until the tester answers it (the gitpush run).
    const working = sessions.filter((se) => ['think', 'tool', 'gen'].includes(se.state) && !se.needs);
    const checking = Object.values(st.apps).some((a) => ids.includes(a.threadId) && ['pending', 'fixing'].includes(a.check?.status));
    // A turn in a topic thread shows there, and the page has the conversation open (app/js/thread.mjs, paintWorking).
    const thinking = working.filter((se) => se.state !== 'gen' && !se.sideTurn).map((se) => se.handle);
    if (thinking.length) facts.samples.push({ busy: thinking, rows: (await d.working()).length });
    const asks = asking(st, ids, sessions);
    const due = handBack ? dueAsks(asks, { told, since, working: working.length > 0, again }) : [];
    if (due.length) {
      log(
        `handed back${due.some((x) => x.again) ? ' again' : ''} while @${working.map((se) => se.handle).join(', @')} works: ${due.map((x) => x.what).join('; ')}`,
      );
      return null;
    }
    stall(working, asks);
    if (working.length) await midTurnChecks(st);
    calm = working.length || (checking && !stopped()) ? 0 : calm + 1;
    if (calm >= 2) return null;
  }
  // With no Stop on screen (an app still being checked, with no turn at work), the wait says so rather than failing the
  // run before its report (#1664).
  const unstopped = await d.stopAll().then(
    () => null,
    (/** @type {Error} */ e) => e.message,
  );
  if (unstopped) return `Something was still working after ${opt['turn-timeout']} s, and the run couldn’t press Stop: ${unstopped}`;
  return `An agent was still working after ${opt['turn-timeout']} s, so the run pressed Stop.`;
}

/**
 * The tester’s send_then_stop: sends a message, waits the seconds it gave (at most STOP_AFTER_MAX_S), running `onWait`
 * every 5 s meanwhile, presses Stop on the active reply, and reads Postbox’s question about background jobs if it asks
 * one, for the tester to answer with jobs. A reply that finished first is said, not an error. The interrupt goes on the
 * run’s record (probes.interrupts) and in its log.
 * @param {any} d  @param {{ text?: string, seconds?: number }} a
 * @param {{ step: number, probes: { interrupts: any[] }, log?: (line: string) => void, onWait?: () => Promise<void> }} run
 * @returns {Promise<string>}  what happened, for the tester
 */
export async function sendThenStop(d, a, { step, probes, log = () => {}, onWait = async () => {} }) {
  const n = Number(a.seconds ?? 2);
  const asked = Number.isFinite(n) ? Math.round(n) : 2;
  const seconds = Math.max(1, Math.min(STOP_AFTER_MAX_S, asked));
  const clamped = seconds !== asked ? ` (you asked for ${asked} s; the run waits 1 to ${STOP_AFTER_MAX_S} s)` : '';
  await d.send(a.text ?? '');
  for (let left = seconds * 1000; left > 0; left -= 5000) {
    await sleep(Math.min(5000, left));
    if (left > 5000) await onWait();
  }
  const stopped = await d.stopAll().then(
    () => true,
    (e) => (/No Stop control/.test(e.message) ? false : Promise.reject(e)),
  );
  let ask = null;
  for (let i = 0; stopped && i < 20 && !(ask = await d.jobsAsk()); i++) await sleep(250);
  probes.interrupts.push({ step, at: Date.now(), do: 'stop', after: seconds, stopped, asked: ask ?? null, answered: null });
  const said = !stopped
    ? `No reply was working after ${seconds} s${clamped}, so nothing was stopped: it had finished.`
    : `Pressed Stop on the active reply after ${seconds} s${clamped}. ${ask ? `Postbox asks: “${ask}” Answer it with jobs.` : 'Postbox didn’t ask about background jobs.'}`;
  log(`send_then_stop: ${said}`);
  return said;
}

/** Numbers a phase spells out, as in “in two minutes”. */
const WORDS = ['a', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const NUM = `(\\d+|an?|${WORDS.slice(1).join('|')})`;
const UNIT = '(seconds?|minutes?)';
const units = (n, unit) => {
  const w = n.toLowerCase();
  return (w === 'an' ? 1 : WORDS.includes(w) ? Math.max(1, WORDS.indexOf(w)) : Number(n)) * (/^min/i.test(unit) ? 60 : 1);
};
// “a wait of 180 seconds”, “wait 70 seconds”, “wait more than a minute”; “a minute apart”; “in two minutes”.
const NAMED = [
  new RegExp(`\\bwait(?: of| for)?(?: more than)? ${NUM} ${UNIT}\\b`, 'gi'),
  new RegExp(`\\b${NUM} ${UNIT} apart\\b`, 'gi'),
  new RegExp(`\\bin ${NUM} ${UNIT}\\b`, 'gi'),
];

/**
 * The longest wait a phase’s text asks for in so many words, in seconds, or 0: “a wait of 180 seconds”, “wait 70
 * seconds”, “wait more than a minute”, “twice, a minute apart”, or something due “in two minutes”, such as a scheduled
 * wake (delivery.md’s phase 6), which only a wait can let come due. Numbers up to ten may be words.
 * @param {string} text
 */
export function namedWait(text) {
  const asked = NAMED.flatMap((re) => [...String(text ?? '').matchAll(re)]);
  return Math.min(WAIT_MAX_S, Math.max(0, ...asked.map((m) => units(m[1], m[2]))));
}

/** Whether a job’s end wakes its agent. One the person kept, or stopped after Postbox kept it, wakes nobody (server/job-records.mjs). */
const wakesAtEnd = (/** @type {any} */ j) => j.state === 'running' && (!j.kept || (Boolean(j.left || j.host) && !j.stopping));

/**
 * The background jobs whose end wakes their agent (#2760): one under its CLI, one its own command left running, and one
 * its turn left on a host. @param {any} st @param {string[]} ids @returns {string[]}
 */
export function runningJobs(st, ids) {
  const sessions = [...new Set(ids.flatMap((t) => st.threads[t]?.members ?? []))].map((id) => st.sessions[id]).filter(Boolean);
  return sessions.flatMap((se) => (se.jobs ?? []).filter(wakesAtEnd).map((j) => `@${se.handle}’s “${j.label}”`));
}

/** Whether no agent under test is at a turn and no app of theirs is being checked: what settle waits for. */
export function settledNow(st, ids) {
  const busy = ids.flatMap((t) => st.threads[t]?.members ?? []).some((id) => ['think', 'tool', 'gen'].includes(st.sessions[id]?.state));
  return !busy && !Object.values(st.apps ?? {}).some((a) => ids.includes(a.threadId) && ['pending', 'fixing'].includes(a.check?.status));
}

/**
 * The tester’s wait action. In a phase that asks for a wait in so many words (namedWait), it runs the seconds asked, up
 * to the longest the phase names: those waits hold the room on purpose, such as a card left open. Otherwise it runs at
 * most TESTER_WAIT_S, and ends once the agents under test have settled for two reads 1.5 s apart, as settle does. With
 * only such a job running (runningJobs), it runs the seconds asked, up to WAIT_MAX_S, ending once the job has.
 * @param {{ seconds?: number }} a  @param {{ named: number, api: (path: string) => Promise<any>, threadsUnderTest: (st: any) => string[] }} o
 * @returns {Promise<string>}  what happened, for the tester, when it wasn’t the wait asked for
 */
export async function testerWait(a, { named, api, threadsUnderTest }) {
  const n = Math.round(Number(a.seconds ?? 30));
  const asked = Number.isFinite(n) && n > 0 ? n : 30;
  const read = async () => (await api('/api/state')).state;
  const settled = (/** @type {any} */ st) => settledNow(st, threadsUnderTest(st));
  const jobsIn = (/** @type {any} */ st) => runningJobs(st, threadsUnderTest(st)).length > 0;
  const first = await read();
  const most = settled(first) && jobsIn(first) ? WAIT_MAX_S : Math.min(WAIT_MAX_S, Math.max(TESTER_WAIT_S, named));
  const seconds = Math.min(asked, most);
  const capped = seconds < asked ? ` You asked for ${asked} s; the run waits at most ${most} s unless the phase asks for longer.` : '';
  const start = Date.now();
  const end = start + seconds * 1000;
  for (let calm = 0; Date.now() < end; ) {
    await sleep(Math.min(1500, end - Date.now()));
    if (named || Date.now() >= end) continue;
    const st = await read();
    calm = settled(st) && !jobsIn(st) ? calm + 1 : 0;
    if (calm >= 2) return `Waited ${Math.round((Date.now() - start) / 1000)} s of ${seconds}: no agent was working, so the wait ended early.${capped}`;
  }
  return capped ? `Waited ${seconds} s.${capped}` : '';
}

/**
 * Stops a session’s turn, and its background jobs, through the page’s own request, as its Stop does: the run budget
 * names the turn to stop, which the composer’s Stop can’t (it stops the agent that spoke last), nor one in a thread
 * that isn’t open.
 * @param {any} page  from tools/browser.mjs launch()
 */
export const stopThroughPage = (page) => (/** @type {string} */ id) =>
  page.evaluate(
    `fetch(${js(`/api/sessions/${encodeURIComponent(id)}/stop`)}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jobs: 'stop' }) }).then((r) => r.ok)`,
  );

/**
 * With a run budget (tools/uat/budget.mjs), every 1.5 s until it’s ended, whatever the run is doing (the tester’s
 * step, a wait, an interrupt): reads which agents are at a turn, and stops each turn the budget says to. Returns the
 * function that ends it. Without a budget, it does nothing.
 * @param {{ budget: any, api: (path: string) => Promise<any>, threadsUnderTest: (st: any) => string[], stop: (id: string) => Promise<unknown>, log?: (line: string) => void, every?: number }} o
 */
export function watchBudget({ budget, api, threadsUnderTest, stop, log = () => {}, every = 1500 }) {
  if (!budget.on) return () => {};
  let ended = false;
  let failed = false;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const poll = async () => {
    try {
      const st = (await api('/api/state')).state;
      const working = threadsUnderTest(st)
        .flatMap((t) => st.threads[t]?.members ?? [])
        .map((id) => st.sessions[id])
        .filter((se) => se && ['think', 'tool', 'gen'].includes(se.state));
      for (const id of budget.duringTurns(working.map((se) => ({ id: se.id, handle: se.handle })))) {
        log(`budget: stopping @${st.sessions[id]?.handle ?? id}’s turn`);
        await stop(id);
      }
    } catch (e) {
      if (!failed) log(`The run’s budget couldn’t check the agents’ turns, and will keep trying: ${e.message}`);
      failed = true;
    }
    if (!ended) timer = setTimeout(poll, every);
  };
  timer = setTimeout(poll, every);
  return () => {
    ended = true;
    clearTimeout(timer);
  };
}
