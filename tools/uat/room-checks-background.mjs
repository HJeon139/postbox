// The checks and triggers of an agent with a long command running (#1614, the longcheck scenario): whether it stayed
// free for messages, and whether it took the result up when the command ended. Part of tools/uat/room-checks.mjs’s
// CHECKS and tools/uat/triggers.mjs’s TRIGGERS. Each reads a run of the price list’s full check
// (tools/uat/full-check-log.mjs), so in any other run it finds nothing.
//   message-held-by-wait    a message waited a minute or more while its agent kept its turn open for the check
//   check-result-dropped    the check ended and its agent was in no turn for two minutes after
//   long-command-waits      not a defect: each check, how long its agent’s turn was held for it and what each message
//                           waited, to compare two runs

import { clip } from '../../shared/text.mjs';
import { activeAfter, commandsOf, fullChecks, heldWithin, lastSeen, messagesDuring } from './full-check-log.mjs';
import { clockOf } from './quiet-stretches.mjs';
import { lengthOf } from './room-checks-idle.mjs';

/** The shortest wait that’s the finding: a turn that’s doing other work for a few seconds isn’t holding a message. */
export const HELD_MS = 60_000;
/** How long an agent has to take up a check that ended. Claude Code starts that turn within seconds. */
export const PICKED_UP_MS = 120_000;

const who = (/** @type {string} */ from) => (from === 'you' ? 'The person' : `@${from}`);
/** The checks whose agent is known. @param {any} f */
const known = (f) => fullChecks(f).flatMap((c) => (c.handle === null ? [] : [{ ...c, handle: c.handle }]));

/** @param {any} f */
function heldFindings(f) {
  return known(f).flatMap((c) =>
    messagesDuring(f, c).flatMap((m) => {
      const held = heldWithin(f, c.handle, m.at, m.takenAt ?? lastSeen(f));
      if (held < HELD_MS) return [];
      const until = m.takenAt === null ? 'and was still waiting when the records end' : `and was taken at ${clockOf(m.takenAt)}`;
      return [
        {
          key: `message-held-by-wait:${m.at}`,
          title: `A message waited behind a command @${c.handle} was waiting for`,
          evidence: `${who(m.from)} wrote “${clip(m.text, 80)}” to @${c.handle} at ${clockOf(m.at)}, ${until}. Meanwhile @${c.handle} kept its turn open for ${lengthOf(held)}, running the full check in the foreground or waiting for it.`,
        },
      ];
    }),
  );
}

/** @param {any} f */
function droppedFindings(f) {
  return known(f).flatMap((c) => {
    if (c.to === null || c.stopped || lastSeen(f) < c.to + PICKED_UP_MS) return [];
    const at = activeAfter(f, c.handle, c.to);
    if (at !== null && at <= c.to + PICKED_UP_MS) return [];
    return [
      {
        key: `check-result-dropped:${c.to}`,
        title: `@${c.handle} didn’t take up the command it left running when it ended`,
        evidence: `The full check ended at ${clockOf(c.to)}, and @${c.handle} was ${at === null ? 'in no turn after that' : `next in a turn at ${clockOf(at)}`}.`,
      },
    ];
  });
}

/** One check as a line of the measurement. @param {any} f @param {any} c */
function checkLine(f, c) {
  const to = c.to ?? lastSeen(f);
  const waits = messagesDuring(f, c).map((m) => `${who(m.from)}’s ${m.takenAt === null ? 'wasn’t taken' : `waited ${lengthOf(m.takenAt - m.at)}`}`);
  const end = c.stopped ? 'stopped' : 'ended';
  const over = c.to === null ? 'still running when the records end' : `${end} after ${lengthOf(c.to - c.from)}`;
  return `@${c.handle}’s check${c.by === c.handle ? '' : `, which its temporary agent ${c.by} ran,`} from ${clockOf(c.from)}, ${over}: its turn was held ${lengthOf(heldWithin(f, c.handle, c.from, to))} for it; messages: ${waits.join(', ') || 'none'}.`;
}

/** @param {any} f */
function waitsMeasure(f) {
  const all = known(f);
  if (!all.length) return [];
  return [
    {
      title: `How agents waited for a long command, ${all.length === 1 ? 'once' : `${all.length} times`}`,
      evidence: all.map((c) => checkLine(f, c)).join(' '),
      verdict: 'measurement',
      note: 'Not a defect: how long each agent held its turn for its command and what messages waited, to compare runs.',
    },
  ];
}

const inputs = ['events', 'transcripts'];
export const BACKGROUND_CHECKS = [
  { id: 'message-held-by-wait', inputs, issue: 1614, run: heldFindings },
  { id: 'check-result-dropped', inputs, issue: 1614, run: droppedFindings },
  { id: 'long-command-waits', inputs, issue: null, run: waitsMeasure },
];

const recorded = (/** @type {any} */ f) =>
  typeof (f.workspaceKept ?? f.workspace) === 'string' && ((f.transcripts ?? []).length > 0 || commandsOf(f).length > 0);

/** Each message that reached a check’s agent while it ran, from those `from` picks. @param {any} f @param {(from: string) => boolean} from */
const arrived = (f, from) =>
  known(f).flatMap((c) =>
    messagesDuring(f, c)
      .filter((m) => from(m.from))
      .map((m) => ({ at: m.at, evidence: `${who(m.from)} wrote to @${c.handle} ${lengthOf(m.at - c.from)} into its full check.` })),
  );

/** Each check that ran to its end. @param {any} f */
const ended = (f) =>
  known(f).flatMap((c) =>
    c.to === null || c.stopped ? [] : [{ at: c.to, evidence: `@${c.handle}’s full check ended at ${clockOf(c.to)}, after ${lengthOf(c.to - c.from)}.` }],
  );

/**
 * A trigger counts once for the whole run, so each of the scenario’s two phases has a pair of its own.
 * @type {Record<string, { issue: number, says: string, recorded: (f: any) => boolean, run: (f: any) => { at: number|null, evidence: string }[] }>}
 */
export const BACKGROUND_TRIGGERS = {
  'message-while-check-ran': {
    issue: 1614,
    says: 'the person’s message reached an agent while the full check it started was running',
    recorded,
    run: (f) => arrived(f, (from) => from === 'you'),
  },
  'full-check-ended': { issue: 1614, says: 'a full check an agent started ran to its end', recorded, run: ended },
  'agent-message-while-check-ran': {
    issue: 1614,
    says: 'another agent’s message reached an agent while the full check it started was running',
    recorded,
    run: (f) => arrived(f, (from) => from !== 'you'),
  },
  'full-check-ended-again': { issue: 1614, says: 'a second full check ran to its end', recorded, run: (f) => ended(f).slice(1) },
};
