// What the runner saw on the page, by kind, for the checks and triggers to read (tools/uat/room-checks.mjs,
// tools/uat/triggers.mjs). A run saved before a kind was recorded has none of it, so what reads that kind can’t tell.
// Some kinds are added only once there is something to sample: diagrams, once the conversation has one (#701,
// tools/uat/diagram-probe.mjs); views, once the page has a transcript (#531, tools/uat/view-probe.mjs); skipped, once
// it shows a conversation (#712a, tools/uat/skip-probe.mjs); and layout, once the runner takes a whole-window
// screenshot (#681, tools/uat/layout-probe.mjs).

export const newProbes = () => ({
  // What an app’s Expand and an attached screenshot did (#45, #48).
  fullScreen: [],
  attachments: [],
  // The revision of a block the runner read just before answering it (#123).
  answers: [],
  // The page’s notices that Postbox refused an answer as stale (#123).
  stale: [],
  // How the runner answered Stop’s question about background jobs (#126).
  interrupts: [],
  // What the Agents section, the right pane and full screen showed (#105, #146), with panes and drafts below.
  panels: [],
  // What the person saved in Settings › Profile, and what the tab then said agents are told (#558).
  profiles: [],
  // Each change the members action made to the open conversation’s agents, and the Members list after (#1735).
  members: [],
  panes: [],
  drafts: [],
  // Where going to what an agent needs landed (#285, tools/uat/driver-needs.mjs).
  jumps: [],
  conversation: [],
  // Every input that can move the person’s view, by step (#531): the tester’s scroll, the runner’s clicks, which scroll
  // what they click into view, and a shot that didn’t leave the view as it was (cause: 'runner',
  // tools/uat/driver-shots.mjs, keepView).
  inputs: [],
  // What the runner aimed a click at and found moved before it clicked, from and to (#1320,
  // tools/uat/driver-pointer.mjs): not an input, since nothing the run did moved it.
  targetMoved: [],
  // The key-to-frame measurements --measure-key-frame made of the run’s room (#508, tools/uat/key-frame-run.mjs), and
  // whether it was on, so a run without it can’t say it didn’t measure (tools/uat/triggers-measure.mjs).
  keyFrame: [],
  keyFrameOn: false,
});

/**
 * Records an input into probes.inputs, stamped with the step it’s in and when; a shot that moved the person’s view is
 * logged too. A click target that moved (kind 'target-moved') goes to probes.targetMoved instead, and is logged.
 * @param {{ inputs: any[], targetMoved?: any[] }} probes  @param {() => number} stepNow  @param {(line: string) => void} log
 */
export const recordInput = (probes, stepNow, log) => (/** @type {any} */ entry) => {
  if (entry.kind === 'target-moved') {
    /** @type {any} */ ((probes.targetMoved ??= [])).push({ step: stepNow(), at: Date.now(), ...entry });
    log(`${entry.what} moved between the runner aiming and clicking: ${JSON.stringify(entry.from)} → ${JSON.stringify(entry.to)}`);
    return;
  }
  probes.inputs.push({ step: stepNow(), at: Date.now(), ...entry });
  if (entry.cause === 'runner') log(`the runner moved the ${entry.where} view: ${JSON.stringify(entry.before)} → ${JSON.stringify(entry.after)}`);
};
