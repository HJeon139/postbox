// How the last turn with each model ended, for each backend here and on each host (#1977; designs/backends.md, “Which of
// them ran”). A record is a fact about one past turn, never a promise about the next, read from a turn’s structured end,
// never from the words of its error.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { sameModel } from '../shared/agent-facts.mjs';
import { isModelId, MAX_MODELS } from '../shared/model-ids.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { modelOf } from './adapters/setup.mjs';
import { failureClass } from './harness-failure.mjs';

/** The most of a harness’s own words kept with a model its turn failed on. */
export const WHY_MAX = 300;
/** How often, at most, an answer after an answer is written: only its time is new, and the file is written whole. */
const AGAIN_MS = 60_000;
/** How long a model that keeps failing is passed over before it’s tried again (passesOver). */
const PASS_OVER_MS = 24 * 60 * 60_000;

/**
 * How a model’s last turn ended: it answered, or it failed before its first step, with what the harness said.
 * again: the turn before it failed on that model too.
 * @typedef {{ ended: 'answered' | 'failed', at: number, why?: string, again?: boolean }} ModelRun
 */

/** What a backend’s records are kept under, here or on a host. @param {string} backend @param {string | null} hostId */
const placeKey = (backend, hostId) => (hostId ? `${backend}@${hostId}` : backend);

/** The agent’s own steps: not a subagent’s, a thought or narration (server/turn-held.mjs counts them the same). */
const ownSteps = (/** @type {any} */ turn) => (turn.steps ?? []).filter((/** @type {any} */ s) => !s.who && s.kind !== 'thought' && s.kind !== 'said').length;

/**
 * Whether an error is the network’s, the quota’s or a provider’s passing failure, each of which Postbox already names
 * and acts on (server/harness-failure.mjs), or the host’s (Sign-in needed, Interrupted: `err.remote`,
 * server/remote/turns-end.mjs), or one its adapter marked (notItsModel, server/adapters/try-run.mjs), such as a sign-in
 * that ran out: none says anything of the model that ran. @param {any} err
 */
export const saysNothingOfItsModel = (err) => Boolean(err?.remote || err?.notItsModel || failureClass(err));

/**
 * Whether Claude Code answered on another model than it was asked for, as it can when its provider refuses one: that
 * says nothing of the one asked for. The other harnesses name what answers in ways of their own. @param {string} key @param {any} turn
 */
const answeredOnAnother = (key, turn) => key.startsWith('claude-code') && Boolean(turn.ranModel && turn.model) && !sameModel(turn.ranModel, turn.model);

/**
 * Whether a failed turn says something about its model: it failed before the agent took a step or said a word, and not
 * for a reason that says nothing of it.
 * @param {any} turn @param {{ lost?: boolean, resends?: boolean }} how
 */
const failedAtItsModel = (turn, { lost, resends }) =>
  !lost && !resends && !saysNothingOfItsModel(turn.endErr) && ownSteps(turn) === 0 && !String(turn.said ?? '').trim();

export class ModelRuns {
  /**
   * @param {{ file: string, now?: () => number, hostIds?: () => string[], reasons?: boolean }} opts  file: where the
   *   records are kept; hostIds: the hosts Postbox has, so a deleted one’s records are forgotten; reasons: whether
   *   an answer carries a failure’s words. False on a hosted Postbox: the answer reaches everyone signed in, not
   *   only a room’s members, and a provider’s error can name the account’s resources
   */
  constructor({ file, now = Date.now, hostIds, reasons = true }) {
    this.file = file;
    this.now = now;
    this.hostIds = hostIds;
    this.reasons = reasons;
    /** Whether Postbox has closed, after which nothing is kept, as the lists do (#1530). */
    this.closed = false;
    /** @type {Record<string, Record<string, ModelRun>> | null} what the file holds, read once and then kept here */
    this.kept = null;
    /** When the file was last written, and whether what’s kept here is newer than it. */
    this.wroteAt = Number.NEGATIVE_INFINITY;
    this.newer = false;
  }

  /** Postbox is closing: the times not yet written go in now, and nothing is kept after. */
  close() {
    if (this.newer && !this.closed) this.#keep(this.#kept());
    this.closed = true;
  }

  /**
   * Listens for the end of each turn. A turn that ended with a reply says its model answered; one that failed before
   * its first step says so, with the harness’s words. The mock runs no model.
   * @param {any} rt
   */
  listen(rt) {
    const where = (/** @type {any} */ turn, /** @type {any} */ se) => {
      const persona = rt.s.personas?.[se.personaId];
      if (!persona || persona.backend === 'mock') return null;
      const hostId = turn.remote?.hostId ?? persona.remote?.hostId ?? null;
      return { key: placeKey(persona.backend, hostId), model: turn.model || modelOf(persona) };
    };
    rt.bus.on('turn.ended', ({ turn, se }) => {
      const ran = where(turn, se);
      if (ran && !answeredOnAnother(ran.key, turn)) this.record(ran.key, ran.model, 'answered');
    });
    rt.bus.on('turn.failed', ({ turn, se, lost, resends }) => {
      const ran = where(turn, se);
      if (!ran || !failedAtItsModel(turn, { lost, resends })) return;
      const again = this.#last(ran.key, ran.model)?.ended === 'failed';
      this.record(ran.key, ran.model, 'failed', turn.endErr?.userMessage ?? turn.endErr?.message, again);
    });
  }

  /**
   * Keeps how a model’s turn ended, and when, since the person reads how old it is and Postbox picks the model that
   * answered last. An answer after an answer changes only its time, so a room that runs all day writes that at most
   * once every AGAIN_MS, and as Postbox closes; anything else is written at once.
   * @param {string} key  a backend’s name, or `backend@hostId` @param {string} model
   * @param {'answered' | 'failed'} ended @param {unknown} [why]  the harness’s own words for a failure
   * @param {boolean} [failedAgain]  its second failed turn in a row, or a later one
   */
  record(key, model, ended, why, failedAgain = false) {
    if (this.closed || !isModelId(model)) return;
    const kept = this.#kept();
    const of = { ...(Object.hasOwn(kept, key) ? kept[key] : {}) };
    const at = this.now();
    const again = ended === 'answered' && of[model]?.ended === 'answered';
    of[model] = { ended, at, ...(ended === 'failed' && why ? { why: cutText(String(why), WHY_MAX) } : {}), ...(failedAgain ? { again: true } : {}) };
    // The newest MAX_MODELS: a model nobody has run in a long while is a suggestion like any other again.
    const newest = Object.entries(of)
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, MAX_MODELS);
    const next = { ...kept, [key]: Object.fromEntries(newest) };
    if (again && at - this.wroteAt < AGAIN_MS) {
      this.kept = next;
      this.newer = true;
      return;
    }
    this.wroteAt = at;
    this.#keep(next);
  }

  /**
   * Whether a tier runs `next` in place of its newest model, `first`, whose last two turns failed: to try it, and for a
   * day once it has answered. If it failed too, the cause is probably not the model, so the newest runs again
   * (designs/architecture/model-tiers.md, “When there’s no such model”).
   * @param {string} backend @param {string | null} hostId @param {string} first @param {string} next
   */
  passesOver(backend, hostId, first, next) {
    const key = placeKey(backend, hostId);
    const failed = this.#last(key, first);
    if (!failed?.again || this.now() - failed.at >= PASS_OVER_MS) return false;
    const other = this.#last(key, next);
    return !other || other.ended === 'answered' || other.at < failed.at;
  }

  /** What the harness offers has changed there, so the models it passed over are tried again. @param {string} backend @param {string | null} hostId */
  tryAgain(backend, hostId) {
    const key = placeKey(backend, hostId);
    const kept = this.#kept();
    const of = Object.entries(Object.hasOwn(kept, key) ? kept[key] : {});
    if (this.closed || !of.some(([, run]) => run.again)) return;
    this.#keep({ ...kept, [key]: Object.fromEntries(of.map(([model, { again, ...run }]) => [model, run])) });
  }

  /** How a model’s last turn ended there. @param {string} key @param {string} model @returns {ModelRun | undefined} */
  #last(key, model) {
    const of = this.#kept()[key];
    return of && Object.hasOwn(of, model) ? of[model] : undefined;
  }

  /**
   * What is kept for a backend here, or on a host. @param {string} backend @param {string | null} [hostId]
   * @returns {Record<string, ModelRun>}
   */
  of(backend, hostId = null) {
    const kept = this.#kept();
    const key = placeKey(backend, hostId);
    const of = Object.hasOwn(kept, key) ? kept[key] : {};
    if (this.reasons) return of;
    return Object.fromEntries(Object.entries(of).map(([model, { ended, at }]) => [model, { ended, at }]));
  }

  /** Keeping it is for the next sheet and the next start: a write that fails is logged, and the turn goes on. */
  #keep(/** @type {Record<string, Record<string, ModelRun>>} */ kept) {
    try {
      // A deleted host’s records go: no agent runs there again.
      const hosts = this.hostIds?.();
      if (hosts) for (const k of Object.keys(kept)) if (k.includes('@') && !hosts.includes(k.slice(k.indexOf('@') + 1))) delete kept[k];
      this.kept = kept;
      this.newer = false;
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(kept)}\n`);
      renameSync(tmp, this.file);
    } catch (e) {
      console.error(
        `Postbox couldn’t keep how a model’s turn ended in ${this.file}: ${e instanceof Error ? e.message : e}. The Model field shows what it had.`,
      );
    }
  }

  /** Read from the file once, then from here: a turn’s end reads nothing from disk. @returns {Record<string, Record<string, ModelRun>>} */
  #kept() {
    if (this.kept) return this.kept;
    try {
      const kept = JSON.parse(readFileSync(this.file, 'utf8'));
      this.kept = kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {};
    } catch {
      this.kept = {}; // None kept yet, or a file that isn’t ours to read: every model is one nobody has tried.
    }
    return /** @type {Record<string, Record<string, ModelRun>>} */ (this.kept);
  }
}
