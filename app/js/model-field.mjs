// Model and context-window fields for agent and persona sheets (#1304, #1977; designs/backends.md, “Run real agents”).
// This module fetches model suggestions from the backend’s harness (local or remote, server/model-lists.mjs), orders
// them by last-turn outcome (shared/model-ran.mjs), and pairs with Try it (model-try.mjs). A tier is st.model’s “high”,
// shown as “Newest Opus” (shared/tier-words.mjs). Anything else the person types, trimmed, is the model the harness is asked to run, in the adapter’s spelling (Kiro’s adapter writes claude-opus-5-5
// as claude-opus-5.5, shared/model-ids.mjs).

import { BACKENDS, codexDefault, effortNamedBy, modelDefault, modelName } from '/shared/agent-facts.mjs';
import { CODEX_CONTEXT_OPTIONS } from '/shared/codex-context.mjs';
import { byRan, ranDefault, ranWords } from '/shared/model-ran.mjs';
import { isTier } from '/shared/model-setting.mjs';
import { meantNow, readModel, shownModel, tierLine, tiersOffered } from '/shared/tier-words.mjs';
import { pageConfig, S } from './client.mjs';
import { ago, h, icon } from './dom.mjs';
import { triedHere, tryButton, tryHelpLine, tryWords } from './model-try.mjs';
import { ask } from './requests.mjs';

/** What a backend can do (server/adapters/adapter.mjs, capabilities), as /api/state serves it (#117). */
export const capsOf = (backend) => pageConfig().backends?.[backend] ?? {};
/** The models to suggest for a backend: the last its harness listed, else its preferred model (Kiro’s `auto`), else none. */
export const modelsFor = (backend) => capsOf(backend).models ?? (capsOf(backend).preferModel ? [capsOf(backend).preferModel.id] : []);

/** Where the suggestions come from: the backend here, or on the host the agent runs on (st.remote). */
const sourceOf = (st) => (st.remote ? `${st.backend}@${st.remote}` : st.backend);
/** Where a model would run, as the field’s words say it. */
const whereOf = (st) => (st.remote ? `on ${S().hosts?.[st.remote]?.name ?? 'the host'}` : 'here');
/** The models its harness last listed: the host’s for an agent that runs on one, else this computer’s. @param {any} st @returns {string[]} */
const listedFor = (st) => (st.remote ? (st.modelLists?.[sourceOf(st)]?.models ?? []) : modelsFor(st.backend));
/** The model in the field as its harness is asked for it: what a tier means now, or the one named. @param {any} st @returns {string} */
const meant = (st) => meantNow(st.backend, st.model, listedFor(st), st.effort);
/** How each model’s last turn ended there, as the last answer about it gave it: the list’s, or a try’s. */
const ranOf = (st) => st.ran?.[sourceOf(st)] ?? null;

/**
 * Asks the backend’s harness for its models, here or on the agent’s host, once per source while the sheet is open,
 * and paints when it answers. A model Postbox picked as the default (st.modelDefaulted) follows the list; one the
 * person typed or saved never changes. A backend only on a host has no harness here to ask until a host is picked.
 * @param {any} st @param {() => void} paint
 */
function askModels(st, paint) {
  const backend = st.backend;
  const hostId = st.remote ?? null;
  const source = sourceOf(st);
  st.modelLists ??= {};
  if (Object.hasOwn(st.modelLists, source) || (!hostId && !capsOf(backend).local)) return;
  st.modelLists[source] = null;
  // A POST that reads, made as the sheet opens: the control whose click opened it isn’t held for it (press-once.mjs).
  ask(`/api/backends/${encodeURIComponent(backend)}/models`, { hostId }).then(
    (r) => {
      const models = Array.isArray(r?.models) ? r.models : [];
      st.modelLists[source] = { models, fresh: r?.fresh === true, why: r?.why ?? null };
      if (r?.ran) (st.ran ??= {})[source] = r.ran;
      const caps = pageConfig().backends?.[backend];
      if (!hostId && caps && models.length) caps.models = models;
      pickModel(st);
      paint();
    },
    () => {
      st.modelLists[source] = { models: hostId ? [] : modelsFor(backend), fresh: false, why: null };
      paint();
    },
  );
}

/**
 * The model Postbox picks while the person hasn’t (st.modelDefaulted). A tier stays, since its model is worked out as each
 * turn starts. Where a new agent’s default isn’t one (Kiro): the model that answered there last, since the harness’s
 * first may be one this sign-in can’t run (#1977); else its default among the list. Run on each paint, so
 * moving the agent to another host or backend and back picks for where it is now. Effort follows a model that changed.
 * @param {any} st
 */
function pickModel(st) {
  const list = st.modelLists?.[sourceOf(st)];
  if (!st.modelDefaulted || !list || isTier(st.model)) return;
  const was = st.model;
  const ran = ranOf(st);
  const ranHere = ranDefault(ran);
  if (ranHere && ran[st.model]?.ended !== 'answered') st.model = ranHere;
  else if (!ranHere && list.models.length && !list.models.includes(st.model)) st.model = modelDefault(st.backend, list.models);
  if (st.model !== was) st.effort = effortNamedBy(st.backend, st.model) ?? st.effort;
}

/**
 * What the field can say about where its suggestions came from, for the current backend and host: each message, and
 * the one it says now, or null when the harness listed them just now.
 * @returns {{ shown: string | null, all: string[], host?: string }}
 */
function listHelp(st) {
  const name = BACKENDS.find(([id]) => id === st.backend)?.[1] ?? st.backend;
  const list = st.modelLists?.[sourceOf(st)];
  /** One message for each answer: listed none, or listed some before. @param {string} why */
  const either = (why, some, none) => ({ some: `${why}${some}`, none: `${why}${none}` });
  /** @type {Record<string, { some: string, none: string }>} */
  let answers;
  let asking;
  const host = st.remote ? (S().hosts?.[st.remote]?.name ?? 'the host') : undefined;
  if (!st.remote) {
    asking = `Asking ${name} for its models…`;
    answers = {
      'not-listed': {
        some: `${name} didn’t list its models just now, so these are the ones it listed last. Any model you type goes to it as --model.`,
        none: `${name} didn’t list its models, so type the one you want: it goes to ${name} as --model.`,
      },
    };
  } else {
    asking = `Asking ${name} on ${host} for its models…`;
    const some = '. These are the ones it listed last, and any model you type goes to it as --model.';
    const none = `. Type the model you want: it goes to ${name} there as --model.`;
    answers = {
      unreachable: either(`Postbox couldn’t reach ${host} to list ${name}’s models`, some, none),
      outdated: either(`Postbox on ${host} is older than this one and can’t list models; install this version there under Settings, Hosts`, some, none),
      'no-cli': either(`${name} wasn’t found on ${host}, so it couldn’t list its models`, some, none),
      'not-listed': either(`${name} on ${host} didn’t list its models`, some, none),
    };
  }
  const all = [asking, ...Object.values(answers).flatMap((a) => [a.some, a.none])];
  if (list === undefined || list?.fresh) return { shown: null, all, host };
  if (list === null) return { shown: asking, all, host };
  const answer = (Object.hasOwn(answers, list.why ?? '') ? answers[list.why] : null) ?? answers['not-listed'];
  return { shown: list.models.length ? answer.some : answer.none, all, host };
}

/**
 * The help under the field, in one place whose height never changes with the answer (#1327): every message it could
 * show for this backend and host sits in the same grid cell, only the one it says now showing, so the cell is as tall
 * as the tallest and the answer coming in moves nothing below it, Save included. Choosing another backend or host may
 * resize it, with the person’s own click.
 * @param {{ shown: string | null, all: string[], host?: string }} help @param {string} idp
 */
function helpSlot(help, idp) {
  const words = (/** @type {string} */ text) => withHost(text, help.host);
  return h(
    'span.help.held-help',
    help.all.map((text) =>
      text === help.shown ? h('span', { id: `${idp}-m-help`, 'data-model-help': '' }, words(text)) : h('span', { 'aria-hidden': 'true' }, words(text)),
    ),
  );
}

/**
 * A message with its host’s name kept whole (#1497): a name like gpu-build-a100-03.lab.example.net moves to the next
 * line, rather than breaking at a hyphen, unless it’s longer than a line. @param {string} text @param {string} [host]
 */
function withHost(text, host) {
  if (!host || !text.includes(host)) return text;
  return text.split(host).flatMap((part, i) => (i ? [h('span.host-name', host), part] : [part]));
}

/**
 * What a suggestion says beside its name: how its last turn there ended and when, for one a turn has tried; else
 * Codex’s name for its own default; else nothing.
 * @param {any} st @param {string} m @param {Record<string, { ended: string, at: number }> | null} ran
 */
function markOf(st, m, ran) {
  if (ran?.[m]) return `${ran[m].ended} ${ago(ran[m].at)}`;
  return codexDefault(st.backend, m) ? modelName(st.backend, m) : null;
}

/**
 * What the line under the field says of the model in it: its try’s, else what its last turn there did, else nothing.
 * @param {any} st
 */
function modelLine(st) {
  const where = whereOf(st);
  const model = meant(st);
  const run = ranOf(st)?.[model];
  const tried = tryWords(st, { source: sourceOf(st), where, model, name: shownFor(st) });
  const ran = tried ?? ranWords(run, { where, when: run ? ago(run.at) : '', tried: triedHere(st, sourceOf(st), model) });
  return [tierLine(st.backend, st.model, listedFor(st), { effort: st.effort, where }), ran].filter(Boolean).join(' ');
}
/** The model in the field as it reads there. @param {any} st @returns {string} */
const shownFor = (st) => shownModel(st.backend, st.model, listedFor(st));

/**
 * The suggestions: the tiers, each with the model it means now, then the models. One a turn has tried says so beside its
 * name, so the groups are told apart by more than their place. What a tier is asked for by isn’t a second suggestion.
 * @param {any} st
 */
function options(st) {
  const listed = listedFor(st);
  const tiers = tiersOffered(st.backend, listed, st.effort);
  const asked = tiers.map(({ tier }) => meantNow(st.backend, tier, listed, st.effort));
  return [
    ...tiers.map(({ name, model }) => h('option', { value: name, label: model ? `${modelName(st.backend, model)} now` : null })),
    ...byRan(listed, ranOf(st))
      .filter((m) => listed.includes(m) || !asked.includes(m))
      .map((m) => h('option', { value: m, label: markOf(st, m, ranOf(st)) })),
  ];
}

/** The sheet’s state each field was last drawn from, by its ids’ prefix. @type {Map<string, any>} */
const shown = new Map();

/**
 * Writes what a try changed, in place: a repaint would take the caret from a field they are typing in, and the press’s
 * button from under the pointer. From the first press the line keeps room for a reason, so its answer moves nothing
 * below it. @param {any} st @param {string} idp
 */
function showTry(st, idp) {
  if (shown.get(idp) !== st) return; // another agent’s field is there now
  const line = document.getElementById(`${idp}-m-ran`);
  const button = document.getElementById(`${idp}-m-try`);
  if (!line || !button) return; // the sheet closed
  line.classList.add('tried');
  line.textContent = modelLine(st);
  button.setAttribute('aria-disabled', String(Boolean(st.trying)));
  button.setAttribute('aria-busy', String(Boolean(st.trying)));
  document.getElementById(`${idp}-models`)?.replaceChildren(...options(st));
}

/**
 * The field for st.model. idp prefixes element ids.
 * @param {any} st @param {() => void} paint @param {{ idp: string }} opts
 */
export function modelField(st, paint, { idp }) {
  askModels(st, paint);
  pickModel(st);
  const help = listHelp(st);
  const real = capsOf(st.backend).local || st.remote;
  const where = whereOf(st);
  shown.set(idp, st);
  return h(
    'div.field',
    h('label.label', { for: `${idp}-m` }, 'Model'),
    h(
      'div.input-action',
      h('input.input.mono', {
        id: `${idp}-m`,
        value: shownFor(st),
        list: `${idp}-models`,
        // How many lists this sheet has asked for and not yet heard: 0 once every answer is in, whatever it held.
        'data-models-asking': Object.values(st.modelLists ?? {}).filter((l) => l === null).length,
        spellcheck: 'false',
        'aria-describedby': [help.shown ? `${idp}-m-help` : null, real ? `${idp}-m-ran` : null].filter(Boolean).join(' ') || null,
        oninput: (e) => {
          st.model = readModel(st.backend, e.target.value);
          st.modelDefaulted = false;
          // Written in place: a repaint would take the caret from the field they are typing in.
          const line = document.getElementById(`${idp}-m-ran`);
          if (line) line.textContent = modelLine(st);
        },
        // A model that names its effort runs at it, so Effort follows (the Gemini room UAT: Medium beside
        // gemini-3.8-flash-high read as a contradiction).
        onchange: () => {
          const named = effortNamedBy(st.backend, st.model);
          if (named && named !== st.effort) {
            st.effort = named;
            paint();
          }
        },
      }),
      real
        ? tryButton(
            st,
            { idp },
            () => ({ source: sourceOf(st), where, model: meant(st), name: shownFor(st) }),
            () => showTry(st, idp),
          )
        : null,
    ),
    h('datalist', { id: `${idp}-models` }, options(st)),
    real ? tryHelpLine(st, { idp }, where) : null,
    // Its line kept whether the model in the field has a record or not, so typing moves nothing below it.
    real ? h(`span.help.ran-line${st.tried ? '.tried' : ''}`, { id: `${idp}-m-ran`, 'data-model-ran': '', role: 'status' }, modelLine(st)) : null,
    real ? helpSlot(help, idp) : null,
    // Codex picks its own model for `auto`: it isn’t one of Claude’s.
    st.backend === 'codex' ? h('span.help', 'auto is Codex’s default: the model your Codex configuration picks.') : null,
  );
}

/**
 * Codex’s optional context-window setting (#2118): unset preserves Codex’s default and user configuration; Extended
 * (1.05M) is offered for every Codex model, `auto` included (owner decision, 10 Dec 2026).
 * @param {any} st @param {() => void} paint @param {{ idp: string }} opts
 */
export function contextWindowField(st, paint, { idp }) {
  const current = st.contextWindow ? String(st.contextWindow) : '';
  /** @type {(readonly [string, string])[]} */
  const options = [...CODEX_CONTEXT_OPTIONS];
  if (current && !options.some(([v]) => v === current)) options.push([current, `${Number(current).toLocaleString('en-US')} tokens`]);
  return h(
    'div.field',
    h('label.label', { for: `${idp}-cw` }, 'Context window'),
    h(
      'div.select-wrap',
      h(
        'select.select',
        {
          id: `${idp}-cw`,
          'aria-describedby': `${idp}-cw-help`,
          onchange: (e) => {
            st.contextWindow = e.target.value ? Number(e.target.value) : null;
            paint();
          },
        },
        options.map(([val, label]) => h('option', { value: val, selected: current === val }, label)),
      ),
      icon('down'),
    ),
    h(
      'span.help',
      { id: `${idp}-cw-help` },
      'Codex’s default keeps your Codex configuration unchanged. Extended (1.05M) is documented only for some models; Codex reports a smaller working window (828,400 in our live check on gpt-6-sol), and the room shows the window Codex actually reports.',
    ),
  );
}
