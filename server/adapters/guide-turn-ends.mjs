// lint-allow-file quotes: this is read by models, and straight quotes mark literal values in it.
// What a Codex agent’s system prompt says of its turn’s end (guide.mjs). Work left for later is work nobody does: an
// agent ended turns with “results will follow”, and nothing woke it when they did. Only Codex agents are told: the habit
// was Codex’s.

import { OUTPUT_DIR } from './git-exclude.mjs';

const CHECKS =
  'To wait for a pull request’s checks, call schedule_wake with checks: you’re woken once, when they end. Once they’ve passed, call it again to wait for the pull request’s review: a review or a label change wakes you.';

/** Where the turn’s end stops what it left running: on a host, and for a temporary agent. */
const STOPS = `Postbox wakes you again only for a message, a mention or a wake you scheduled, never because a command you started finished, and what you left running may stop with your turn. So wait for a check to finish before you report it, or give a long one to a temporary agent, and don’t end with “results will follow”. ${CHECKS} If you must wait for anything else to end, give the wait to a temporary agent.`;

/**
 * Where a command left in one of Codex’s background terminals runs on, and its end wakes the agent (codex-live.mjs). One
 * started with `&` or nohup is lost: Codex stops what a command leaves behind as the command returns.
 */
const RUNS_ON = `Postbox wakes you again for a message, a mention, a wake you scheduled, or the end of a command you left running. Messages to you wait while you work, so don’t hold your turn open for a command that may take over a minute, such as a full test run or a build. Start it plainly from your folder, with a short yield time: \`mkdir -p ${OUTPUT_DIR}; <command> > ${OUTPUT_DIR}/<name>.txt 2>&1\`. Never use & or nohup, which lose it, or another folder, which git doesn’t leave out of your commits. When the call returns with it still running, end your turn, saying what’s running: it runs on, and its end wakes you once, with its exit code. Then read the file, and report what it shows. Don’t poll it, and don’t report a result you haven’t read. ${CHECKS}`;

/** @param {boolean} runsOn  whether a command the turn leaves running goes on, and wakes its agent */
export const turnEnds = (runsOn) => `## When your turn ends

Your turn ends when you reply. ${runsOn ? RUNS_ON : STOPS} Otherwise call schedule_wake only to come back at a time, with a note to yourself, not to look again and again whether something has ended.`;
