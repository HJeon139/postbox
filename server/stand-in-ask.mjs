// One ask of the stand-in, and what comes of it (designs/architecture/stand-in.md, “Which harness and model” and
// “Never against the person’s word”): on the waiting agent’s harness, where it runs, with the strongest model that
// harness lists now; its answer checked, the room checked again, and the decision carried out or dropped.

import { decisionIn } from '../shared/stand-in.mjs';
import { familyModel } from './child-small.mjs';
import { VENDOR, vendorOf } from './model-vendor.mjs';
import { carryOut } from './stand-in-act.mjs';
import { chainOf, examplesFor, promptOf, workOf } from './stand-in-prompt.mjs';
import { stoppedByPerson, wordOf } from './stand-in-waits.mjs';

/** How long an ask may take before it’s given up, and the wait stays the person’s. */
const ASK_MS = 5 * 60_000;

/**
 * Each vendor’s strongest families, best first, as a model’s id names them. The stand-in runs its harness’s own vendor’s
 * model (the owner, 23 December 2026: “Own family”; a harness tests its own model), never another a harness also lists,
 * as Antigravity lists Claude’s. No id is written here: the model is read from what the harness lists as it’s asked.
 */
const STRONG = /** @type {Record<string, string[][]>} */ ({
  Anthropic: [['fable'], ['opus'], ['sonnet']],
  OpenAI: [['astra'], ['terra'], ['gpt']],
  Google: [['ultra'], ['pro'], ['gemini']],
});

/**
 * The strongest model of its harness’s own vendor that the harness lists now, or null for the harness’s own default.
 * @param {any} rt @param {string} backend @param {any} persona  the waiting agent’s, for its host @returns {Promise<string | null>}
 */
export async function standInModel(rt, backend, persona) {
  const vendor = VENDOR[backend];
  if (!vendor) return null;
  const own = (/** @type {string} */ id) => vendorOf(id) === vendor;
  // A harness that names a model’s effort in its id, as Antigravity does, runs that model at it and refuses the effort
  // asked of some others it lists: on 23 December 2026 the pick gemini-pro-orchestrator refused --effort in 3 rooms of 3.
  // So where it lists models that name the effort asked, the pick is one of those.
  const named = await familyModel(rt, backend, persona, STRONG[vendor], EFFORT, (id) => own(id) && id.endsWith(`-${EFFORT}`)).catch(() => null);
  return named ?? familyModel(rt, backend, persona, STRONG[vendor], EFFORT, own).catch(() => null);
}

/** The effort the stand-in asks at: its decision needs thinking. */
const EFFORT = 'high';

/**
 * Asks the stand-in about one wait and carries out its decision. Resolves to what the record keeps of it.
 * @param {any} rt @param {any} conversation @param {import('./stand-in-waits.mjs').Wait} wait
 * @param {{ threadId: string, items: any[] }[]} lists @param {number} now  when the look began
 * @param {number} seen  when the person’s newest word was, as the look found it
 */
export async function ask(rt, conversation, wait, lists, now, seen) {
  // The item as the look found it, kept apart: a patch changes the stored item in place, wait.item with it.
  const was = { answered: wait.item.answered, revision: wait.item.revision ?? 1 };
  const persona = rt.personas.forSession(wait.se, (/** @type {string} */ id) => rt.store.pending.persona(id)) ?? {};
  const backend = persona.backend ?? wait.se.backend;
  const tries = rt.adapters.models?.tries;
  // Published reads, as what goes into a prompt reads (tests/store-held-guard.test.mjs).
  const own = lists.map((l) => l.threadId);
  const items = rt.store.items(wait.threadId);
  const running = (/** @type {string} */ turnId) => rt.running.all().some((/** @type {any} */ t) => t.id === turnId);
  const work = workOf(items, wait.item, running);
  const prompt = promptOf(wait, examplesFor(rt, conversation, own), chainOf(items, wait.item, running), now - wait.since, work);
  const on = { harness: backend, saw: prompt };
  if (!tries) return { ...on, at: now, outcome: 'failed', why: 'Postbox can’t ask a model here.' };
  const model = await standInModel(rt, backend, persona);
  const { text, why } = await tries.ask(backend, persona.remote?.hostId ?? null, model, { prompt, effort: EFFORT }, AbortSignal.timeout(ASK_MS));
  const asked = { ...on, model: model ?? 'its harness’s own', answer: text ?? null };
  const at = Date.now();
  if (!text?.trim()) return { ...asked, at, outcome: 'failed', why: why ?? 'The model said nothing.' };
  const got = decisionIn(text, wait.kind);
  if (!got.ok) return { ...asked, at, outcome: 'refused', why: got.why };
  const d = got.decision;
  const decided = { ...asked, decision: d.decision, why: d.why, evidence: d.evidence, intent: d.intent };
  // The model’s judgment of what the person said comes before any action, and a judgment it didn’t give, or gave unclear,
  // holds the wait as a hold does: the stand-in never decides on a failed judgment (the owner, 23 December 2026).
  if (!d.intent) return { ...decided, at, outcome: 'held', why: 'Its judgment of what the person said was missing or unclear.' };
  if (d.intent.judgment === 'holds') return { ...decided, at, outcome: 'held', why: d.intent.why, said: d.intent.quote };
  const gone = goneSince(rt, conversation, wait, seen, was);
  if (gone) return { ...decided, at, outcome: 'dropped', dropped: gone };
  try {
    const done = await carryOut(rt, wait, d, { now, gone: () => goneSince(rt, conversation, wait, seen, was) });
    if ('dropped' in done) return { ...decided, at, outcome: 'dropped', dropped: done.dropped };
    const { outcome, woke, waiting, dismissed } = done;
    const some = (/** @type {any[] | undefined} */ list) => Boolean(list?.length);
    return { ...decided, at, outcome, ...(some(woke) ? { woke } : {}), ...(some(waiting) ? { waiting } : {}), ...(some(dismissed) ? { dismissed } : {}) };
  } catch (/** @type {any} */ e) {
    return { ...decided, at, outcome: 'refused', why: `Postbox couldn’t carry it out: ${e?.message ?? e}` };
  }
}

/**
 * Why a decision no longer applies, checked just before it’s carried out: the person spoke or acted in the room since the
 * look found their newest word, turned the stand-in off, or the wait went. @param {any} rt @param {any} conversation @param {any} wait
 * @param {number} seen  the person’s newest word as the look found it
 * @param {{ answered: any, revision: number }} was  the item as the look found it
 */
function goneSince(rt, conversation, wait, seen, was) {
  const c = rt.store.pending.thread(conversation.id);
  if (c?.standIn !== true) return 'the person turned the stand-in off';
  const family = Object.values(rt.store.pending.threads()).filter((/** @type {any} */ t) => t.id === c.id || t.parentId === c.id);
  const word = wordOf(family.map((/** @type {any} */ t) => ({ items: rt.store.pending.items(t.id) })));
  if (word.at > seen) return 'the person came back';
  const now = rt.store.pending.item(wait.threadId, wait.item.id);
  const se = rt.store.pending.session(wait.se.id);
  if (!now || now.answered !== was.answered || (now.revision ?? 1) !== was.revision) return 'what it waited on changed';
  if (['card', 'review', 'question', 'failed'].includes(wait.kind) && se?.needs?.itemId !== wait.item.id) return 'the agent no longer waits on it';
  if (stoppedByPerson(se)) return 'the person stopped the agent';
  // A scheduled wake’s line is dated when it wakes, ahead of now, so it isn’t the room moving on (idleWait).
  const newest = rt.store.pending.items(wait.threadId).findLast((/** @type {any} */ it) => it?.variant !== 'schedule');
  if (['stop', 'end'].includes(wait.kind) && (newest?.at ?? 0) > wait.since) return 'the room moved on';
  return null;
}
