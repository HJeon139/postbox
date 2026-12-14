// The Model field’s “Try it” (#1977): a press sends the model in the field one short turn, here or on the agent’s host
// (POST /api/backends/:id/try, server/model-try.mjs), and the field’s line says how it ended. Only a press runs one.
// How it ended is kept as a turn’s is, so the field orders and marks its suggestions by it; an end that says nothing
// of the model (the host is away, the quota, no answer in time) is said here and kept nowhere.

import { BACKENDS } from '/shared/agent-facts.mjs';
import { isModelId } from '/shared/model-ids.mjs';
import { h } from './dom.mjs';
import { ask } from './requests.mjs';

/** Where a model would run, as the field’s words say it: its source (model-field.mjs), and “here” or “on build-box”. @typedef {{ source: string, where: string }} Place */

const keyOf = (/** @type {string} */ source, /** @type {string} */ model) => JSON.stringify([source, model]);
const backendName = (/** @type {any} */ st) => BACKENDS.find(([id]) => id === st.backend)?.[1] ?? st.backend;

/**
 * What the line says of the model in the field because of a try: that it’s under way (st.trying), or why the last one
 * couldn’t tell (st.tried, by source and model); else null, and the line says what’s kept of the model’s last turn. @param {any} st @param {Place} place
 */
export function tryWords(st, { source, where }) {
  if (st.trying?.source === source && st.trying.model === st.model) return `Trying ${st.model} ${where}…`;
  return st.tried?.[keyOf(source, st.model)] ?? null;
}

/** Whether what’s kept of the model in the field is a try this sheet made. @param {any} st @param {string} source */
export const triedHere = (st, source) => Boolean(st.triedHere?.has(keyOf(source, st.model)));

/** What the button does and what it costs, beside it at all times. @param {any} st @param {string} where */
const tryHelp = (st, where) =>
  `Try it sends the model one short message ${where} and says whether it answered. It uses a little of ${st.remote ? `${backendName(st)}’s usage there` : `your ${backendName(st)} usage`}.`;

/**
 * The button. It stays in place and keeps focus while a try runs, dimmed, as a pressed control does (press-once.mjs).
 * @param {any} st @param {{ idp: string }} opts @param {Place} place
 * @param {() => void} changed  writes the field’s line, suggestions and button again in place
 */
export function tryButton(st, { idp }, place, changed) {
  return h(
    'button.btn',
    {
      type: 'button',
      id: `${idp}-m-try`,
      'aria-describedby': `${idp}-m-try-help`,
      'aria-disabled': String(Boolean(st.trying)),
      'aria-busy': String(Boolean(st.trying)),
      onclick: () => tryModel(st, place, changed),
    },
    'Try it',
  );
}

/** @param {any} st @param {{ idp: string }} opts @param {string} where */
export const tryHelpLine = (st, { idp }, where) => h('span.help', { id: `${idp}-m-try-help` }, tryHelp(st, where));

/** @param {any} st @param {Place} place @param {() => void} changed */
async function tryModel(st, { source, where }, changed) {
  if (st.trying) return;
  const { model, backend } = st;
  const key = keyOf(source, model);
  st.tried ??= {};
  // Trying a model is choosing it: Postbox no longer picks another in its place, whatever the try says.
  st.modelDefaulted = false;
  if (!isModelId(model)) {
    st.tried[key] = 'Type a model’s ID first.';
    return changed();
  }
  delete st.tried[key];
  st.trying = { source, model };
  changed();
  try {
    const r = await ask(`/api/backends/${encodeURIComponent(backend)}/try`, { hostId: st.remote ?? null, model });
    (st.ran ??= {})[source] = r.ran;
    if (r.ended !== 'unclear') (st.triedHere ??= new Set()).add(key);
    // A hosted Postbox leaves the harness’s words out (server/model-try.mjs).
    if (r.ended === 'unclear')
      st.tried[key] = `Postbox couldn’t tell whether this model runs ${where}. ${r.why ?? 'Its turn ended before the model answered.'}`;
  } catch (e) {
    st.tried[key] = /** @type {Error} */ (e).message;
  }
  st.trying = null;
  changed();
}
