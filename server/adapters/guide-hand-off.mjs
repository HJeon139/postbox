// lint-allow-file quotes: this is read by models, and straight quotes mark literal values in it.
// What an agent that can start a temporary one reads each turn about handing it work over a minute. turnFacts
// (guide.mjs) puts it in each turn’s message.

import { OUTPUT_DIR } from './git-exclude.mjs';

/** The harnesses whose agents can start a temporary one (children.mjs). */
const STARTS = new Set(['claude-code', 'codex', 'kiro-cli', 'antigravity-cli']);

/** @typedef {boolean | 'nohup' | 'terminal'} JobsWake  whether, and how, the end of an agent’s background work wakes it (agentGuide) */
/** @typedef {{ command: keyof typeof LONG_COMMAND, headroom?: string, picks?: boolean, places?: string }} HandOff */

/** How to wait for a pull request’s checks where a background command isn’t the way. */
const CHECKS =
  ' To wait for a pull request’s checks, call schedule_wake with checks instead: Postbox wakes you once, when they end, and the wait costs nothing. Postbox goes on watching it after that turn, and wakes you at a review or a label change, with no further call.';

/**
 * What it does with a long command, which holds its turn in the foreground: gives it to a temporary agent ('helper'), or
 * runs it in the background, where its end wakes it ('nohup', Antigravity here). '': Claude Code’s LONG_COMMANDS says it.
 */
const LONG_COMMAND = Object.freeze({
  '': '',
  helper: ` For a command, such as a full test run or a build, use here: true and model: "small", with the command and what to report as its task.${CHECKS}`,
  nohup: ` Run a command yourself, such as a full test run or a build: start it in the background from your folder: \`mkdir -p ${OUTPUT_DIR}; nohup sh -c '<command>; echo "exit $?"; sleep 5' > ${OUTPUT_DIR}/<name>.txt 2>&1 &\`. Its end wakes you once, so end your turn, saying what’s running, and read the file when you’re woken. Keep every part of it: without nohup and the file it’s stopped as your command returns, without the sleep nothing wakes you when it fails at once, and git leaves only that folder out of your commits.${CHECKS}`,
});

/** What an agent does with a long command, by how its background work wakes it and whether it has a shell. @param {JobsWake} jobsWake @param {boolean} shell */
export function longCommand(jobsWake, shell) {
  if (jobsWake === 'nohup') return 'nohup';
  return !jobsWake && shell ? 'helper' : '';
}

/**
 * What such an agent does with work over about a minute (#2413; designs/architecture/child-sessions.md, “Steering an agent
 * to a child, not a subagent”), in each turn’s message, since Antigravity’s rules file has no room for it.
 * command: what it does with a long command (LONG_COMMAND). A review counts only when it’s in the conversation (#2585).
 * headroom: each harness’s quota (../child-headroom.mjs, #2634). picks: whether Postbox picks a helper’s model
 * (../child-pick.mjs, #2697). places: each computer’s free places (#2650).
 * @param {HandOff} o
 */
const handOff = ({ command, headroom = '', picks = false, places = '' }) => `## Work over a minute

Messages to you wait while you work. So give any work that may take over a minute to a temporary agent with start_agent, one for each part: a search through many files, a review, a check with fresh eyes, a change that stands on its own. Use it wherever you’d use a subagent of your own: nobody can talk to a subagent, and one can hold your turn open, or be stopped as it ends. Then end your turn, saying what’s under way. Its result wakes you. Do short reads and edits yourself.${LONG_COMMAND[command]} Never report a result you haven’t read. Say work was reviewed only when the review is in this conversation: a review block’s verdict, or a temporary agent’s result. A subagent’s isn’t one.

${picks ? 'Leave out model, and Postbox picks each one’s harness, size and effort from its task. Name model only to decide yourself: ' : 'Size each one by its task, with model: '}"small" just to read, find, list or check; a strong one to write, edit docs, move comments, or judge what to keep or whether a claim is true.${
  headroom ? headroomLead(picks) + headroom : ''
}${places ? `\n\n${places}` : ''}`;

/** What precedes each harness’s headroom: where Postbox picks, it’s for naming a harness; where not, the agent chooses. @param {boolean} picks */
const headroomLead = (picks) =>
  picks
    ? ' To name a harness yourself, choose by headroom: the share of each one’s quota used on your computer, as it last reported it.\n'
    : ' A temporary agent runs on your harness unless you name another in harness. Choose by headroom: the share of each one’s quota used, as it last reported it.\n';

/**
 * Whether an agent can start a temporary one: its harness can, and it isn’t one itself, since a temporary agent is what
 * the work was given to. @param {any} persona
 */
export const startsAgents = (persona) => !persona.child && STARTS.has(persona.backend);

/** The section for an agent that can start a temporary one. @param {any} persona @param {HandOff} o */
export const handOffFor = (persona, o) => (startsAgents(persona) ? handOff(o) : '');
