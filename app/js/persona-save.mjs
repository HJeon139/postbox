// A persona’s form in Settings (app/js/sheets.mjs, openSettings): where its run fields start, what its Save sends, and
// what the answer does. Kept out of sheets.mjs, which is at its length ceiling.

import { codexDefault } from '/shared/agent-facts.mjs';
import { setupChoice } from '/shared/claude-setup.mjs';
import { api, pageConfig } from './client.mjs';
import { sending } from './sent-values.mjs';
import { saveRefused } from './sheets-place.mjs';
import { toast } from './ui.mjs';

/** A stored mode as the sheet shows and saves it: Run everything stays, and Ask me or Accept edits is Auto. */
const sheetMode = (/** @type {string | undefined} */ mode) => (mode === 'bypass' ? 'bypass' : 'auto');

/** The form’s run fields, as the persona has them. @param {any} p */
export const runOf = (p) => ({
  backend: p.backend ?? 'mock',
  // A Codex persona kept from before `auto` may name a Claude model, which Codex ignores: it reads as its default.
  model: p.backend === 'codex' && codexDefault(p.backend, p.model) ? 'auto' : p.model,
  remote: p.remote?.hostId ?? null,
  placeError: null,
  effort: p.effort ?? pageConfig().defaultEffort ?? 'medium',
  contextWindow: p.contextWindow ?? null,
  permissionMode: sheetMode(p.permissionMode),
  folder: p.folder ?? '',
  usesHostSetup: setupChoice(p),
  canPublish: p.canPublish === true,
  mcpOff: [...(p.mcpOff ?? [])],
  skillsOff: [...(p.skillsOff ?? [])],
});

/**
 * What the form sends: its words, its tools and its run fields.
 * @param {string} desc @param {string} ins @param {Set<string>} tools @param {any} run
 */
export const personaValues = (desc, ins, tools, run) => ({
  description: desc.replace(/\s*\n\s*/g, ' ').trim(),
  instructions: ins,
  tools: [...tools],
  backend: run.backend,
  remote: run.backend !== 'mock' && run.remote ? { hostId: run.remote } : null,
  ...(run.backend === 'mock'
    ? {}
    : {
        model: run.model,
        effort: run.effort,
        ...(run.backend === 'codex' ? { contextWindow: run.contextWindow ?? null } : {}),
        permissionMode: run.permissionMode,
        folder: run.folder,
        usesHostSetup: run.usesHostSetup,
        canPublish: run.canPublish,
        mcpOff: run.mcpOff,
        skillsOff: run.skillsOff,
      }),
});

/**
 * Saves the persona with the form’s values.
 * @param {any} p @param {Record<string, any>} values
 * @param {{ back: () => void, run: any, paintRun: () => void, runBox: HTMLElement }} form
 */
export const savePersona = (p, values, { back, run, paintRun, runBox }) =>
  sending(p.id, values, api(`/api/personas/${p.id}`, values, 'PATCH'))
    .then(() => {
      // One rule for every setting.
      toast({ title: `Saved ${p.handle}`, text: 'It runs with this from its next turn, in every conversation it’s in.' });
      back();
    })
    // Where it runs changed: the server’s refusal shows under Runs on (#120).
    .catch((e) => saveRefused(e, run, p, paintRun, runBox));
