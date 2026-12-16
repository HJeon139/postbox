// A turn’s activity list under its reply: the summary line and the tree of steps, with what each subagent did nested
// under the step that started it (#73).

import { h, plural } from './dom.mjs';
import { scrollStop } from './scroll-stop.mjs';

/**
 * The steps there is something to draw of. A stored step can hold no label: only the fields of a patch that reached
 * the store before the step did, which a crash left that way (#2091). It has nothing to show, and one of them stopped
 * the whole page from loading. @param {import('../../shared/stored-types.mjs').Step[]} steps
 */
const drawable = (steps) => steps.filter(hasLabel);

/** @param {import('../../shared/stored-types.mjs').Step} step @returns {step is import('../../shared/stored-types.mjs').Step & {label: string}} */
const hasLabel = (step) => typeof step.label === 'string';

/** @param {import('../../shared/stored-types.mjs').Step[]} every */
export function activityLabel(every) {
  const all = drawable(every);
  const steps = all.filter((s) => s.kind !== 'thought' && s.kind !== 'said');
  const thoughts = all.filter((s) => s.kind === 'thought').length;
  const refused = steps.filter((s) => s.state === 'denied').length;
  const reads = steps.filter((s) => /^(read|grep|arxiv\.fetch)/.test(s.label)).length;
  const verb = steps.some((s) => s.label.startsWith('grep')) ? 'Searched' : 'Read';
  const used = !steps.length
    ? null
    : reads === steps.length
      ? `${verb} ${plural(steps.length, steps.some((s) => s.label.startsWith('arxiv')) ? 'paper' : 'file')}`
      : `Used ${plural(steps.length, 'tool')}`;
  return [used, thoughts ? plural(thoughts, 'thought') : null, refused ? `${refused} refused` : null].filter(Boolean).join(' · ');
}

/**
 * The activity list as a tree (#73): what a subagent did, said and thought nests under the step that started it, at
 * any depth, so a refused or failed step points at the subagent that took it.
 * @param {import('../../shared/stored-types.mjs').Step[]} every
 */
export function stepTree(every) {
  const steps = drawable(every);
  const ids = new Set(steps.map((s) => s.id));
  /** @type {Map<string | undefined, import('../../shared/stored-types.mjs').Step[]>} */
  const kids = new Map();
  for (const s of steps) if (s.parent && s.parent !== s.id && ids.has(s.parent)) kids.set(s.parent, [...(kids.get(s.parent) ?? []), s]);
  const seen = new Set();
  const row = (/** @type {import('../../shared/stored-types.mjs').Step} */ s) => {
    seen.add(s);
    const li = stepRow(s);
    const under = (kids.get(s.id) ?? []).filter((x) => !seen.has(x));
    if (under.length) li.append(h('ul.steps', under.map(row)));
    return li;
  };
  const top = steps.filter((s) => !s.parent || s.parent === s.id || !ids.has(s.parent)).map(row);
  // Any a bad parent left out (a loop) is listed at the top, rather than gone.
  for (const s of steps) if (!seen.has(s)) top.push(row(s));
  return h('ul.steps', top);
}

// One step in an agent’s activity list: a tool call (the agent’s or a subagent’s), a thought, or a subagent’s
// narration, which open to their whole text. A failed step says why; a refused one says why too when its backend does
// (the Kiro and Antigravity CLIs refuse headless, with no card: #152), and otherwise points to its card. A subagent’s
// step says what it returned once it has (#73).
/** Whether a step’s label already says its input’s first value, as “Ran npm test” says “command: npm test”. */
const saidBy = (/** @type {string} */ label, /** @type {string} */ input) => {
  const first = /^[^:]+: (.*?)(?: · |$)/.exec(input)?.[1]?.trim();
  return first !== undefined && first.length > 0 && label.includes(first.slice(0, 60));
};

/** Whether a step’s output already says its note, whitespace and a cut’s ellipsis aside. */
const inOutput = (/** @type {string|undefined} */ output, /** @type {string} */ note) => {
  const flat = (/** @type {string} */ t) => t.replace(/…$/, '').replace(/\s+/g, ' ').trim();
  return Boolean(output) && flat(String(output)).includes(flat(note));
};

const GLYPH = { running: 'running', failed: 'failed', denied: 'failed', done: 'done', stopped: 'stalled' };
/** An edit’s counts, “+12 −3” in green and red, as Work shows them. @param {import('../../shared/stored-types.mjs').Step} s */
export const stepCounts = (s) =>
  typeof s.added === 'number' ? h('span.work-n', h('span.add', `+${s.added}`), ' ', h('span.del', `−${s.deleted ?? 0}`)) : null;

/** @param {import('../../shared/stored-types.mjs').Step} s */
export function stepRow(s) {
  const label = s.label ?? '';
  const dur = h('span.dur', s.ms ? `${(s.ms / 1000).toFixed(1)} s` : '');
  // A subagent’s thought or narration is labeled with its name: it’s its own, never the agent’s (#73).
  const who = s.who ? h('span.step-who', `${s.who}:`) : null;
  if (s.kind === 'thought' || s.kind === 'said')
    return h(
      `li.${s.kind}`,
      // Narration is read as “name: what it said”, so its glyph isn’t read too.
      s.kind === 'said' ? h('span.g.g-said', { 'aria-hidden': 'true' }) : h('span.g.g-thought', { role: 'img', 'aria-label': 'thought' }),
      s.detail && s.detail !== label
        ? h('details.step-text', { dataset: { stepId: s.id } }, h('summary', who ? [who, ' '] : null, label), h('p', s.detail))
        : h('span.step-text', who ? [who, ' '] : null, h('span', label)),
      dur,
    );
  const note =
    s.state === 'denied'
      ? s.detail || 'Refused: its refusal card says why.'
      : s.state === 'failed'
        ? s.detail
        : s.state === 'stopped'
          ? `Stopped${s.detail ? `: ${s.detail}` : ''}`
          : s.job && s.state === 'running'
            ? s.detail || 'Running in the background'
            : s.kind === 'agent'
              ? s.detail || null
              : null;
  return h(
    'li',
    { class: s.state === 'denied' ? 'denied' : '' },
    h(`span.g.g-${GLYPH[s.state ?? ''] ?? 'done'}`, { role: 'img', 'aria-label': s.state === 'denied' ? 'refused' : s.state }),
    h(
      'span.step-text',
      s.who ? h('span.step-who', `${s.who} ·`) : null,
      h('span.mono', label),
      stepCounts(s) ? [' ', stepCounts(s)] : null,
      note && !inOutput(s.output, note) ? h('span.step-note', note) : null,
      // What the call was given and the end of what it returned, as its harness reported them (server/harness-tools.mjs),
      // each only where the step doesn’t already say it (its label names the command; its output carries why it failed).
      s.input && !saidBy(label, s.input) ? h('span.step-input.mono', s.input) : null,
      // A tab stop only while it scrolls (#1964).
      s.output ? scrollStop(h('span.step-output.mono', { 'aria-label': `Output of ${label}` }, s.output)) : null,
    ),
    dur,
  );
}
