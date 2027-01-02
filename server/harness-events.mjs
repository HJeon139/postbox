// The harness-event contract (designs/architecture/adapters.md, “The harness-event contract” and “The event kinds”): how
// an adapter tells Postbox what its harness did in a turn, and where Postbox builds what it shows and keeps from those
// events. An adapter also calls the turn context itself for what no event carries, such as a status line, a step, a
// job it found left over or kept, or an error to show (turn-context.mjs builds the context; adapter.mjs lists most of
// its calls).

import { UNNAMED } from '../shared/subagent-words.mjs';
import { tailText } from '../shared/text-parts.mjs';
import { HarnessText } from './harness-text.mjs';
import { byOf, firstSentence, HarnessTools, moveSubagent, SUBAGENT_TOOLS } from './harness-tools.mjs';
import { describeTool } from './tool-labels.mjs';

// How Postbox answers a call the person declined on a permission card: that’s their answer, not a refusal to show again.
const DECLINED = /^The person didn’t allow/;

/** The kinds of event the contract has, each the method that takes it. */
export const KINDS = Object.freeze([
  'text',
  'text_end',
  'thinking',
  'thinking_end',
  'tool_call',
  'tool_result',
  'tool_output',
  'tool_end',
  'refused',
  'refusal_reworded',
  'task',
  'context',
  'quota',
  'progress',
  'status',
  'message_end',
  'compaction',
  'turn_end',
]);

/** The translator for one turn. Pure apart from the ctx calls, so recorded streams can test it. */
export class HarnessEvents {
  /**
   * @param {any} ctx  the turn context (server/adapters/adapter.mjs)
   * @param {{ now?: () => number, wrote?: boolean }} [opts]  wrote: the reply already has text, from a run before this one
   */
  constructor(ctx, { now = Date.now, wrote = false } = {}) {
    this.ctx = ctx;
    /** @type {any} */
    this.st = {
      tools: new Map(), // call id → { name, label, input, who, parent, started, quiet, done, job, async, summary }
      subagents: new Map(), // the call that started it → its entry on the ring (harness-tools.mjs)
      subNames: new Map(), // the call that started a subagent → its name, kept after it finishes
      tasks: new Map(), // a subagent’s own id → the call that started it
      denied: new Set(),
      jobs: new Map(), // background job id → its call’s id, while it runs
      used: new Set(), // call ids the work ledger has, or never will (work: false)
      state: null,
    };
    this.status = this.status.bind(this);
    this.tools = new HarnessTools(ctx, this.st, this.status, now);
    this.words = new HarnessText(ctx, this.status, now);
    this.words.wrote = wrote;
    this.event = this.event.bind(this);
  }

  /** One event of the contract; a kind it doesn’t have is ignored. @param {{ kind: string } & Record<string, any>} e */
  event(e) {
    if (e && KINDS.includes(e.kind)) /** @type {any} */ (this)[`on_${e.kind}`](e);
  }

  /** The ring’s state and step; a state it’s already in isn’t sent again. @param {any} patch */
  status(patch) {
    if (patch.state && patch.state === this.st.state && Object.keys(patch).length === 1) return;
    if (patch.state) this.st.state = patch.state;
    this.ctx.status(patch);
  }

  /** The subagent behind a call or a subagent id, by name; null for the agent’s own. @param {{ agentId?: string|null, toolUseId?: string|null }} ids */
  who({ agentId = null, toolUseId = null }) {
    return (agentId && this.st.subNames.get(this.st.tasks.get(agentId))) || (toolUseId && this.st.tools.get(toolUseId)?.who) || null;
  }

  /** The subagent an event is from: by the call that started it, or by its name alone. @param {string|undefined} parent @param {string} [who] */
  by(parent, who) {
    if (parent) return { who: this.st.subNames.get(parent) ?? 'subagent', parent };
    return who ? { who } : null;
  }

  /** A subagent’s entry moves, and the ring hears it. @param {string|undefined} parent @param {any} change */
  moveSub(parent, change) {
    const sub = parent ? this.st.subagents.get(parent) : null;
    if (!sub) return null;
    moveSubagent(sub, change);
    this.tools.pushSubagents();
    return sub;
  }

  /** @param {any} e */
  on_text_end(e) {
    this.words.ended(e.block);
  }

  /** @param {any} e */
  on_text(e) {
    if (!e.parent) return this.words.write(e.text, e.block, e.open === true);
    this.moveSub(e.parent, { state: 'gen', ...(e.text?.trim() ? { said: e.text } : {}) });
    this.words.narrate(e.text, this.by(e.parent));
  }

  /** @param {any} e */
  on_thinking(e) {
    if (!e.parent) return this.words.think(e.text, e.block, e.whole);
    this.moveSub(e.parent, { state: 'think', ...(e.text ? { doing: firstSentence(e.text, 120), thinking: true } : {}) });
    if (e.whole && e.text) this.words.thoughtStep(e.text, this.by(e.parent));
  }

  /** @param {any} e */
  on_thinking_end(e) {
    this.words.thought(e.block);
  }

  /** @param {any} e */
  on_tool_call(e) {
    if (!e.parent && !e.who && !this.st.tools.has(e.id)) this.words.calls += 1;
    if (e.work === false) this.st.used.add(e.id);
    this.tools.start(e.id, e.name, e.input ?? {}, this.by(e.parent, e.who), e.label, typeof e.patch === 'string' ? e.patch : undefined);
    // The call as its harness named it, kept for the check on a prompt from Postbox’s own hook (#907).
    if (e.raw && this.st.tools.has(e.id)) this.st.tools.get(e.id).raw ??= e.raw;
    if (e.input) this.tools.input(e.id, e.input, e.final === true);
    this.moveSub(e.parent, { state: 'tool', doing: describeTool(e.name, e.input) });
  }

  /** What a call returned: it ends, or goes on as a job or a subagent, and the ledger hears it. @param {any} e */
  on_tool_result(e) {
    const t = this.st.tools.get(e.id);
    // A refusal its harness reports after the call had ended: the step says so now, and nothing else changes.
    if (t?.done && e.refused) return this.refusedAfter(e.id, t, String(e.refused));
    const bg = e.background;
    const job = !e.isError && bg?.job && t && !t.done && !SUBAGENT_TOOLS.has(t.name) && (bg.named || t.input?.run_in_background === true);
    if (job) this.tools.startJob(e.id, { job: String(bg.job), outputFile: bg.outputFile ?? null });
    else if (!e.isError && bg?.agent && this.st.subagents.has(e.id)) this.tools.startAsyncAgent(e.id);
    else if (e.refused) {
      // Its harness refused it with no card to answer: the step says why.
      this.st.denied.add(e.id);
      this.tools.end(e.id, true, '', { reason: String(e.refused), ms: e.ms });
    } else this.tools.end(e.id, e.isError === true, e.isError ? (e.text ?? '') : '', { ms: e.ms, output: e.text });
    this.ctx.toolResult?.({
      id: e.id,
      isError: e.isError === true,
      text: e.text ?? '',
      result: e.result ?? null,
      vcsCwd: e.vcsCwd ?? null,
      ...(e.pictures?.length ? { pictures: e.pictures } : {}),
    });
    if (!e.parent) this.status({ state: 'think', currentStep: 'Thinking' });
  }

  /** A refusal its harness worded again, once it knew more: the denied step says so now. @param {any} e */
  on_refusal_reworded(e) {
    const t = this.st.tools.get(e.id);
    if (t?.done && this.st.denied.has(e.id)) this.ctx.activity(this.tools.stepOf(e.id, t, 'denied', { detail: String(e.detail) }));
  }

  /** @param {string} id @param {any} t @param {string} reason */
  refusedAfter(id, t, reason) {
    if (this.st.denied.has(id)) return;
    this.st.denied.add(id);
    this.ctx.activity(this.tools.stepOf(id, t, 'denied', { detail: reason }));
  }

  /** A running call’s latest output: its step shows the end of it. @param {any} e */
  on_tool_output(e) {
    const t = this.st.tools.get(e.id);
    if (!t || t.done || t.quiet || !e.text) return;
    t.output = tailText(`${t.output ?? ''}${e.text}`, 500); // never starting inside a character (#1938)
    this.ctx.activity({ id: e.id, label: t.label, state: 'running', detail: t.output, ...byOf(t) });
  }

  /** A call that went on in the background ended, maybe long after its result (#129). @param {any} e */
  on_tool_end(e) {
    if (e.job && this.st.jobs.has(e.job)) this.tools.endJob(e.job, e.status, e.summary);
    else if (e.id && this.st.subagents.has(e.id)) this.tools.endAgent(e.id, e.status, e.summary);
    if (e.id) this.ctx.taskEnded?.({ toolUseId: e.id, status: String(e.status ?? ''), summary: e.summary ?? '', outputFile: e.outputFile ?? null });
  }

  /**
   * The harness refused a call without asking: reported as it happens, and again in its result, so each is passed on
   * once. A call the person declined on a card is their answer, not a refusal. @param {any} e
   */
  on_refused(e) {
    if (!e.id || this.st.denied.has(e.id)) return;
    const t = this.st.tools.get(e.id);
    if (e.fromResult && DECLINED.test(t?.error ?? '')) return;
    this.st.denied.add(e.id);
    const input = e.input ?? t?.input ?? {};
    const who = e.agentId ? (this.st.subNames.get(this.st.tasks.get(e.agentId)) ?? UNNAMED) : (t?.who ?? null);
    const reason = firstSentence(e.reason ?? t?.error ?? '');
    this.ctx.denied?.({ toolUseId: e.id, tool: e.tool, input, label: describeTool(e.tool, input), reason, reasonType: e.reasonType ?? null, who });
    if (t?.done && !t.quiet) this.ctx.activity(this.tools.stepOf(e.id, t, 'denied'));
  }

  /** @param {any} e */
  on_task(e) {
    this.st.tasks.set(e.task, e.id);
  }

  /** @param {any} e */
  on_context(e) {
    if (e.parent) this.moveSub(e.parent, { tokens: e.tokens, window: e.window });
    else if (e.percent !== this.st.ctx) {
      this.st.ctx = e.percent;
      this.status({ ctx: e.percent });
    }
  }

  /** The backend’s quota usage (#442): { status, windows: [{ name, used, resetsAt }] }, kept for the composer. @param {any} e */
  on_quota(e) {
    this.ctx.quota?.({ status: e.status, windows: e.windows });
  }

  /** @param {any} e */
  on_progress(e) {
    if (!e.parent) return this.words.glimpse(e.text);
    const sub = this.moveSub(e.parent, { doing: e.text });
    if (sub) this.words.glimpse(`${sub.name}: ${e.text}`);
  }

  /** @param {any} e */
  on_status(e) {
    this.status({ ...(e.state ? { state: e.state } : {}), ...(e.step ? { currentStep: e.step } : {}) });
  }

  /** A message that called no tool, while subagents work on in the background: it waits on them (#189). @param {any} e */
  on_message_end(e) {
    if (!e.calledTools) this.tools.waiting([], this.tools.asyncAgents());
  }

  /** @param {any} e */
  on_compaction(e) {
    // A total of 0 is a count the harness didn’t give (claude-stream.mjs): no compaction to show. None at all is a
    // harness that never counts (Codex, #425): the compaction shows without counts.
    if (e.total !== 0) {
      this.ctx.compaction({ kept: e.kept, total: e.total, summary: e.summary });
      // The compaction sets the ring from its counts, so the next reading is sent whatever the last one was (#2582).
      this.st.ctx = undefined;
    }
    this.words.compacted();
  }

  /** Whether a background command, Monitor, or subagent is still running (#2098). */
  get hasBackground() {
    return this.st.jobs.size > 0 || this.tools.asyncAgents().length > 0;
  }

  /** The turn ended: a reply no event carried, the calls still open, and what runs on after it. @param {any} e */
  on_turn_end(e) {
    this.words.fromResult(e);
    const agents = this.tools.asyncAgents();
    const running = new Set([...this.st.jobs.values(), ...agents]);
    // A background subagent’s own calls run on with it, at any depth.
    const under = (/** @type {any} */ t, n = 0) => !!t?.parent && n < 20 && (running.has(t.parent) || under(this.st.tools.get(t.parent), n + 1));
    for (const [id, t] of this.st.tools) if (!running.has(id) && !under(t)) this.tools.end(id, e.isError === true);
    this.tools.waiting([...this.st.jobs.keys()], agents);
    this.words.flush();
  }
}
