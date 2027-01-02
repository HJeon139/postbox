// A persona’s form in Settings (app/js/sheets.mjs, openSettings): where its run fields start, what its Save sends, and
// what the answer does. It starts from the persona as stored (form-start.mjs), so Save sends only what changed. Kept
// out of sheets.mjs, which is at its length ceiling.

import { codexDefault } from '/shared/agent-facts.mjs';
import { setupChoice } from '/shared/claude-setup.mjs';
import { tierOf } from '/shared/model-setting.mjs';
import { shownModel } from '/shared/tier-words.mjs';
import { api, pageConfig, S } from './client.mjs';
import { followStored, notSaved, openForm, otherPageLine, sameSet, saveChanges, toSend } from './form-start.mjs';
import { saveRefused } from './sheets-place.mjs';
import { toast } from './ui.mjs';

/** A stored mode as the sheet shows and saves it: Run everything stays, and Ask me or Accept edits is Auto. */
const sheetMode = (/** @type {string | undefined} */ mode) => (mode === 'bypass' ? 'bypass' : 'auto');

/** The form’s run fields, as the persona has them. @param {any} p */
export const runOf = (p) => ({
  backend: p.backend ?? 'mock',
  // A Codex persona kept from before `auto` may name a Claude model, which Codex ignores: it reads as its default.
  model: tierOf(p) ?? (p.backend === 'codex' && codexDefault(p.backend, p.model) ? 'auto' : p.model),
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

/** The persona as the form shows and sends it. @param {any} p */
const shownPersona = (p) => personaValues(p.description ?? '', p.instructions ?? '', new Set(p.tools ?? []), runOf(p));

/** The fields that mean something only with the backend they were picked for. */
const WITH_BACKEND = ['backend', 'remote', 'model', 'contextWindow'];

/** The persona’s form opened, from the persona as stored. Its lists compare as sets. @param {any} p */
export function openPersona(p) {
  const form = Object.assign(openForm(p.id, shownPersona(p)), { same: sameSet });
  // Another page changed the backend while the person changed one of these: half of each would be a setup neither page
  // showed, such as this page’s backend here instead of on its host. So the rest are theirs to decide too.
  form.along = (mine, stored) => {
    if (form.same(stored.backend, form.start.backend) || !WITH_BACKEND.some((k) => mine.includes(k))) return [];
    return WITH_BACKEND.filter((k) => !form.same(stored[k], form.start[k]));
  };
  return form;
}

/** What the line for the fields with none of their own calls each. @type {Record<string, string>} */
const LABELS = {
  tools: 'Tools',
  backend: 'Backend',
  remote: 'Runs on',
  model: 'Model',
  effort: 'Effort',
  contextWindow: 'Context window',
  permissionMode: 'Permissions',
  folder: 'Folder',
  usesHostSetup: 'Your Claude Code setup',
  canPublish: 'Can publish outside Postbox',
  mcpOff: 'MCP servers turned off',
  skillsOff: 'Skills turned off',
};

/** The id of each run field’s control, as backendFields draws it in this form (idp 'pe'). @type {Record<string, string>} */
const IDS = {
  backend: 'pe-b',
  remote: 'pe-where',
  model: 'pe-m',
  effort: 'pe-e',
  contextWindow: 'pe-cw',
  folder: 'pe-f',
  usesHostSetup: 'pe-setup',
  canPublish: 'pe-publish',
  mcpOff: 'pe-mcp-0',
  skillsOff: 'pe-skill-0',
};

/**
 * Where Use theirs puts focus for a field in the line for the rest: its control, the first of a list, or Backend when
 * the value taken leaves the field out of the form. @param {HTMLElement} runBox @param {string} k
 * @returns {HTMLElement | null}
 */
function runControl(runBox, k) {
  /** @type {HTMLElement | null | undefined} */
  let el;
  if (k === 'tools') el = runBox.parentElement?.querySelector('.chip[aria-pressed]');
  else if (k === 'permissionMode') el = runBox.querySelector('[role="radiogroup"] [aria-checked="true"]');
  else el = document.getElementById(IDS[k] ?? '');
  return el ?? document.getElementById(IDS.backend);
}

/** A value as the line says it. @param {string} k @param {any} v */
const shown = (k, v) => {
  if (k === 'remote') return v?.hostId ? (S().hosts?.[v.hostId]?.name ?? v.hostId) : 'this computer';
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  return v;
};

/**
 * The form’s fields, given to its form: their values, a way to set one, and the lines that say another page changed
 * one, under What it does and Instructions, and for the rest in one line ('*').
 * @param {import('./form-start.mjs').Form} form
 * @param {{ desc: HTMLTextAreaElement, ins: HTMLTextAreaElement, tools: Set<string>, run: any, paintRun: () => void, runBox: HTMLElement }} fields
 */
export function followPersona(form, { desc, ins, tools, run, paintRun, runBox }) {
  form.values = () => personaValues(desc.value, ins.value, tools, run);
  form.alive = () => desc.isConnected;
  form.set = (k, v) => {
    if (k === 'description') desc.value = v;
    else if (k === 'instructions') ins.value = v;
    else if (k === 'tools') {
      tools.clear();
      for (const t of v) tools.add(t);
      for (const b of runBox.parentElement?.querySelectorAll('.chip[aria-pressed]') ?? []) {
        b.classList.toggle('on', tools.has(b.textContent ?? ''));
        b.setAttribute('aria-pressed', String(tools.has(b.textContent ?? '')));
      }
    } else {
      run[k] = k === 'remote' ? (v?.hostId ?? null) : v;
      paintRun();
    }
  };
  const lines = { description: otherPageLine('description'), instructions: otherPageLine('instructions'), rest: otherPageLine('*') };
  form.stored = () => (S().personas[form.key] ? shownPersona(S().personas[form.key]) : null);
  /** @type {Record<string, HTMLElement>} */
  const own = { description: desc, instructions: ins };
  followStored(Object.values(lines), form, {
    show: (k, v) => (k === 'model' ? shownModel(run.backend, v) : shown(k, v)),
    label: (k) => LABELS[k] ?? k,
    control: (k) => own[k] ?? runControl(runBox, k),
  });
  return lines;
}

/**
 * Saves what changed. Its answer goes back to the list only while the form is on the page with nothing changed since;
 * a refusal shows in the form, or once it’s gone, in a toast naming the persona and any value it put back.
 * @param {import('./form-start.mjs').Form} form
 * @param {{ p: any, back: () => void, run: any, paintRun: () => void, runBox: HTMLElement }} opts
 */
export function savePersona(form, { p, back, run, paintRun, runBox }) {
  // A move sends no folder the person didn’t change: the server checks the stored one for where it goes.
  const patch = toSend(form);
  if (!Object.keys(patch).length) return void back();
  return saveChanges(form, patch, () => api(`/api/personas/${form.key}`, patch, 'PATCH'), shownPersona)
    .then(({ moved }) => {
      // One rule for every setting.
      toast({ title: `Saved ${p.handle}`, text: 'It runs with this from its next turn, in every conversation it’s in.' });
      if (!moved && form.alive()) back();
    })
    .catch((e) => {
      // Where it runs changed: the server’s refusal shows under Runs on (#120).
      if (form.alive()) return saveRefused(e, run, p, paintRun, runBox);
      // Kept the old setting rather than stop the agent’s work (narrow-confirm.mjs): nothing was saved, and nothing failed.
      if (e?.code === 'kept') return;
      const put = (e.reopened?.put ?? []).map((/** @type {[string, any]} */ [k, v]) => String(k === 'model' ? shownModel(run.backend, v) : shown(k, v)));
      toast({ title: `Couldn’t save ${p.handle}`, text: notSaved(e.message, put), level: 'blocking' });
    });
}
