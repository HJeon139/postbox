// A conversation’s turns on a remote host (#120), for the transcript (app/js/thread.mjs): how a reply’s turn there
// ended (Sign-in needed and Interrupted with Resume, or Lost), a stop the host hasn’t confirmed, a Kiro CLI turn’s
// warning as a notice, a background job that stops only with its turn, and a `!` command that ran on this computer.
// What the composer says of a host is in app/js/composer-host.mjs.

import { api, busy, itemIn, S, sessionsOf } from './client.mjs';
import { h, icon, syncList } from './dom.mjs';
import { dismissButton } from './failed-actions.mjs';
import { heldLine } from './held-line.mjs';
import { slot } from './press-still.mjs';
import { hostOf, ranOnHost, resumeHint } from './remote.mjs';
import { say, toast } from './ui.mjs';

// ── The transcript ──────────────────────────────────────────────────────────────────────

/** “coder · Stopping on host.example.com: Postbox asked it to stop, and waits for the host to confirm.” @param {import('/shared/stored-types.mjs').Session} se */
function hostTurnRow(se) {
  const name = S().hosts?.[String(se.remoteTurn?.hostId)]?.name ?? 'its host';
  return h(
    'div.host-turn.small',
    h('span.g.g-running', { 'aria-hidden': 'true' }),
    h('b', se.handle),
    ` · Stopping on ${name}: Postbox asked it to stop, and waits for the host to confirm. It may still run there until then.`,
  );
}

/**
 * The rows under the transcript for turns on a host Postbox asked to stop that the host hasn’t confirmed stopped: they
 * may run on there meanwhile, so each says so until the daemon confirms it. @param {string} threadId
 */
export function hostTurnsList(threadId) {
  const el = h('div.host-turns.col', { role: 'status' });
  const paint = () => {
    const stopping = sessionsOf(threadId).filter((se) => se.remoteTurn?.state === 'stopping');
    el.hidden = !stopping.length;
    syncList(
      el,
      stopping,
      (se) => se.id,
      (se) => hostTurnRow(se),
      (row, se) => row.replaceChildren(...hostTurnRow(se).childNodes),
    );
  };
  return { el, paint };
}

/** @type {WeakMap<HTMLElement, string>} each drawn reply’s node, by whose reply it is: off the DOM, which was slower to read across a whole room (#851) */
const replyOf = new WeakMap();

/**
 * Marks a reply’s node with what its look on a host depends on (remoteSig) and whose reply it is, as it’s drawn.
 * @param {HTMLElement} node @param {import('/shared/stored-types.mjs').Item} it  an agent’s reply
 */
export function markRemote(node, it) {
  node.dataset.remoteSig = remoteSig(it);
  replyOf.set(node, it.sessionId ?? '');
}

/**
 * The replies whose look on a host changed since they were drawn (remoteSig), of one session or of all. Only the drawn
 * ones, by their nodes: a reply the window hasn’t mounted draws from the state when it mounts. A session event is
 * frequent, so it reads only its own session’s drawn replies, never every item of the thread (#851).
 * @param {string} threadId @param {Map<string, HTMLElement>} nodes  the transcript’s, by item @param {string | null} [sessionId]
 */
function remoteStale(threadId, nodes, sessionId = null) {
  const stale = [];
  for (const [id, node] of nodes) {
    const of = replyOf.get(node);
    if (of === undefined || (sessionId && of !== sessionId)) continue;
    const it = itemIn(threadId, id);
    if (it && (node.dataset.remoteSig ?? '') !== remoteSig(it)) stale.push(id);
  }
  return stale;
}

/**
 * What a change to a session or a host redraws in the transcript: a reply whose turn ran on a host shows how it stands
 * there (Resume goes once it’s resumed), and so do the rows of stops the host hasn’t confirmed.
 * @param {any} ch  the client’s change @param {string} threadId @param {Map<string, HTMLElement>} nodes  the transcript’s, by item
 * @param {(id: string) => void} rerender @param {{ paint: () => void }} hostTurns  from hostTurnsList
 */
export function hostChanged(ch, threadId, nodes, rerender, hostTurns) {
  if (ch.type === 'session') {
    for (const id of remoteStale(threadId, nodes, ch.data.id)) rerender(id);
    hostTurns.paint();
  } else if (ch.type === 'host' || ch.type === 'host.status') {
    for (const id of remoteStale(threadId, nodes)) rerender(id);
    hostTurns.paint();
  }
}

/** A warning step stored by older Kiro turns, filtered from the conversation after stdin removed its cause. */
const KIRO_ARGV_STEP = 'kiro-remote-argv';

/**
 * How a failed reply’s turn on a host ended, when that’s one the design names (#120, “Turn states”): Sign-in needed
 * and Interrupted (the runtime marks the reply with remote.state), or Lost, when Postbox’s link gave up with the turn
 * still there. canResume: it’s the agent’s latest turn there, and waits for Resume. Null for any other failure.
 * @param {import('/shared/stored-types.mjs').Item} it
 */
function remoteFailure(it) {
  const se = S().sessions[String(it.sessionId)];
  const r = se?.remoteTurn;
  const latest = ranOnHost(se, it.turnId);
  const state = it.remote?.state ?? (r?.state === 'lost' && latest ? 'lost' : null);
  if (state !== 'signin' && state !== 'interrupted' && state !== 'lost') return null;
  const name = S().hosts?.[String(it.remote?.hostId ?? r?.hostId)]?.name ?? 'its host';
  const canResume = state !== 'lost' && latest && r?.state === state && !!r.resume && !busy(se) && se.state !== 'stopping';
  return { state, name, se, canResume };
}
/** What a reply’s look depends on besides the reply itself: its turn on a host, for a session change to redraw it. */
export const remoteSig = (it) => {
  if (it.kind !== 'agent' || !it.sessionId) return '';
  const f = it.status === 'failed' ? remoteFailure(it) : null;
  if (f) return [f.state, f.name, f.canResume, f.canResume ? resumeHint(f.se) : ''].join('|');
  const se = S().sessions[String(it.sessionId)];
  return ranOnHost(se, it.turnId) ? ['host', ...leftRunning(se)].join('|') : '';
};

/**
 * “Sign-in needed on host.example.com”, “Interrupted on host.example.com”, each with Resume while it waits for it, or
 * “Lost: Postbox can’t reach host.example.com”, which has nothing to resume: the turn may still run there, and
 * Postbox attaches to it again when the host is back. Retry isn’t offered: it would start over, not resume.
 * @param {import('/shared/stored-types.mjs').Item} it @param {NonNullable<ReturnType<typeof remoteFailure>>} f @param {string} [threadId]  for Dismiss
 */
function remoteCallout(it, f, threadId) {
  const title =
    f.state === 'signin' ? `Sign-in needed on ${f.name}` : f.state === 'interrupted' ? `Interrupted on ${f.name}` : `Lost: Postbox can’t reach ${f.name}`;
  const msg = String(it.error ?? '');
  // The runtime’s message starts with the same words (server/remote/turns.mjs); the rest says why and what to do.
  let rest = msg.startsWith(title) ? msg.slice(title.length).replace(/^[.:]\s*/, '') : msg;
  if (f.state === 'lost') rest = `${rest ? `${rest} ` : ''}The turn may still be running there. Postbox attaches to it again once the host is back.`;
  rest = rest ? `${rest[0].toUpperCase()}${rest.slice(1)}` : '';
  // Held from the press until its answer by api() itself, as every button that writes is (press-once.mjs).
  const resume = () => {
    api(`/api/sessions/${f.se.id}/resume`, {})
      .then(() => say(`Resuming ${f.se.handle} on ${f.name}.`))
      .catch((err) => toast({ title: `Couldn’t resume ${f.se.handle}`, text: err.message, level: 'blocking' }));
  };
  // Dismiss on each, until it's dismissed, so the card never counts as needing you with nothing to press (#2087); a
  // dismissed one reads quietly, with no alert, as a dismissed failed reply does (failed-actions.mjs).
  const dismissed = it.dismissed === true;
  // With no Resume, a dismissed card has no button left, so it takes the keyboard itself once Dismiss is gone
  // (app/AGENTS.md, “Accessibility and keyboard”: focus stays on the control you used).
  const bare = !f.canResume;
  return h(
    dismissed ? 'div.callout.quiet.host-callout' : 'div.callout.host-callout',
    { role: dismissed ? null : 'alert', tabindex: dismissed && bare ? '-1' : null, dataset: { remote: f.state } },
    h('span.g.g-failed', { 'aria-hidden': 'true' }),
    h(
      'div.grow',
      heldLine(it),
      h('b', title),
      rest ? ` · ${rest}` : '',
      f.canResume ? ` ${resumeHint(f.se)}` : '',
      dismissed ? h('span.dim', ' Dismissed.') : null,
    ),
    f.canResume
      ? h('button.btn.sm', { type: 'button', 'aria-label': `Resume ${f.se.handle} on ${f.name}`, onclick: resume }, icon('retry', 'i-sm'), 'Resume')
      : null,
    // Just dismissed by a press, its place stays empty for as long as a double press takes: Resume doesn’t slide under it.
    dismissed || !threadId
      ? slot(`dismiss:${it.id}`, 'btn.sm.ghost', 'Dismiss')
      : dismissButton(threadId, it.id, { focusAfter: bare ? '.host-callout' : '.host-callout button' }),
  );
}

/**
 * A failed reply’s callout when its turn on a host ended in a state the design names, else null.
 * @param {import('/shared/stored-types.mjs').Item} it @param {string} [threadId]  the transcript's thread, for its Dismiss
 */
export function failedOnHost(it, threadId) {
  const f = remoteFailure(it);
  return f ? remoteCallout(it, f, threadId) : null;
}

/**
 * How a reply’s turn on a host ended, under the reply: a turn Postbox stopped because it hung says why, with the last
 * output’s time, and Sign-in needed, Interrupted or Lost has a callout of its own, with Dismiss.
 * @param {import('/shared/stored-types.mjs').Item} it @param {string} threadId
 */
export const hostEnd = (it, threadId) => [
  it.note ? h('span.stopped-tag.hung-note', it.note) : null,
  it.status === 'failed' ? failedOnHost(it, threadId) : null,
];

/**
 * A reply’s steps without the obsolete Kiro CLI argv warning that older stored turns may carry.
 * @param {Pick<import('/shared/stored-types.mjs').Item, 'activity'>} it @returns {[null, import('/shared/stored-types.mjs').Step[]]}
 */
export function kiroStep(it) {
  const all = it.activity?.steps ?? [];
  const argv = all.find((s) => s.id === KIRO_ARGV_STEP);
  return [null, argv ? all.filter((s) => s !== argv) : all];
}

/** The jobs a session left running on a host when their turn ended (#1614), each with a Stop of its own. @param {any} se */
const leftRunning = (se) => (se?.jobs ?? []).filter((/** @type {any} */ j) => j.host).map((/** @type {any} */ j) => j.id);

/**
 * In place of a background job’s Stop, while its turn on a host runs: the daemon stops the turn as a whole. Null
 * otherwise. @param {import('/shared/stored-types.mjs').Item} it @param {string} [job]
 */
export function jobHostNote(it, job) {
  const se = S().sessions[String(it.sessionId)];
  if (leftRunning(se).includes(job)) return null;
  const host = ranOnHost(se, it.turnId) ? hostOf(se) : null;
  return host ? h('span.small.dim.job-host', `A job on a host stops with its turn. Stop ${se.handle} to stop it.`) : null;
}

/**
 * A `!` command run here while the agent works on a host: the line that says so, on a line of its own so the output
 * starts with the command’s, and its output without the line the runtime put first for the agents.
 * @param {import('/shared/stored-types.mjs').Item} it @param {boolean} running @returns {{ where: HTMLElement | null, text: string | undefined }}
 */
export function ranHere(it, running) {
  const text = String(it.text ?? '');
  const first = it.notOn ? `! commands run on this computer, not on ${it.notOn}.` : '';
  return {
    where: first ? h('p.small.cmd-where', `${running ? 'Running' : 'Ran'} on this computer, not on ${it.notOn}.`) : null,
    text: first && text.startsWith(`${first}\n`) ? text.slice(first.length + 1) : it.text,
  };
}
