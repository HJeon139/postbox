// What a backend reports about a running turn: the agent’s status as it works, its model, effort and MCP servers, and
// its quota’s usage. adapterContext (turn-context.mjs) spreads these into the turn’s callbacks.

import { MODEL_CHARS } from '../shared/agent-facts.mjs';
import { tierOf } from '../shared/model-setting.mjs';
import { glimpseOf } from '../shared/text.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { EFFORT_LEVELS } from './adapters/setup.mjs';
import { liveUpdate } from './live-buffer.mjs';
import { checkAccount } from './quota-accounts.mjs';
import { recordQuota, reportedAt } from './quota-usage.mjs';
import { subagentShown } from './subagent-shown.mjs';

/** A new positive integer context window reported by a harness, or null when missing or unchanged (#2118). */
function reportedContextWindow(r, session) {
  const n = r.contextWindow;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n !== session?.lastContextWindow ? n : null;
}

/**
 * The agent’s status as it works, and what the backend reported about the run: its model, effort and MCP servers, and
 * its quota’s usage (#442).
 * @param {any} rt @param {any} turn @param {() => boolean} live
 */
export function reportCallbacks(rt, turn, live) {
  return {
    status(patch) {
      if (!live()) return;
      const allowed = {};
      if (patch.state && ['think', 'gen', 'tool'].includes(patch.state)) allowed.state = patch.state;
      // Only a state can wait on background work (#189); any other change of state clears it (session-patch.mjs).
      if (allowed.state && patch.background === true) allowed.background = true;
      if (patch.ctx === null || typeof patch.ctx === 'number') allowed.ctx = patch.ctx === null ? null : Math.max(0, Math.min(100, Math.round(patch.ctx)));
      if (Array.isArray(patch.subagents)) allowed.subagents = patch.subagents.slice(0, 12).map(subagentShown);
      if (typeof patch.currentStep === 'string') allowed.currentStep = cutText(patch.currentStep, 200);
      // A line of what it’s thinking or writing right now; cleared when the turn ends.
      if (typeof patch.glimpse === 'string') allowed.glimpse = glimpseOf(patch.glimpse);
      liveUpdate(rt, turn, allowed);
    },
    /**
     * What the backend reported about the run, kept on the session, bounded:
     * - mcpServers, the MCP servers its init listed with their status ([{ name, status, source? }]), as
     *   se.mcpServers = { at, servers }, for the persona sheet’s list (GET /api/mcp-servers);
     * - model, the model that answered, as se.lastModel, and effort, the effort the turn was started with, as
     *   se.lastEffort (#60): the header shows them, marked when they differ from the persona’s setting.
     */
    /**
     * The backend’s quota usage, kept for the composer’s quota line (quota-usage.mjs), and which account it’s of, so a
     * place signed in to another’s account shares its bar (quota-accounts.mjs, #2484).
     */
    quota(report) {
      if (!live()) return;
      const se = rt.s.sessions[turn.sessionId];
      recordQuota(rt, se, report, reportedAt(report));
      void checkAccount(rt, rt.s.personas[se?.personaId]);
    },
    reported(r) {
      if (!live() || !r) return;
      /** @type {any} */
      const patch = {};
      if (typeof r.model === 'string' && r.model.trim()) {
        patch.lastModel = cutText(r.model.trim(), MODEL_CHARS);
        turn.ranModel = patch.lastModel; // model-runs.mjs reads it at the turn’s end
        // What a tier meant as the process started, to read the answer against: unknown for a host turn attached again.
        if (tierOf(rt.s.personas[rt.s.sessions[turn.sessionId]?.personaId])) patch.askedModel = turn.asked?.message?.attach ? null : turn.model;
      }
      if (EFFORT_LEVELS.includes(r.effort)) patch.lastEffort = r.effort;
      const cw = reportedContextWindow(r, rt.s.sessions[turn.sessionId]);
      if (cw) patch.lastContextWindow = cw;
      if (Object.keys(patch).length) rt.sessions.update(turn.sessionId, patch);
      if (Array.isArray(r.mcpServers))
        rt.sessions.update(turn.sessionId, {
          mcpServers: {
            at: Date.now(),
            servers: r.mcpServers
              .filter((x) => x && typeof x.name === 'string' && x.name)
              .slice(0, 100)
              .map((x) => ({
                name: cutText(x.name, 200),
                status: cutText(String(x.status ?? ''), 20),
                ...(typeof x.source === 'string' ? { source: cutText(x.source, 20) } : {}),
              })),
          },
        });
    },
  };
}
