// What an agent runs with, in words: its backend, the model that answered its last turn and the effort (#60).
// The sidebar’s agent rows (#105), the overview’s cards and the conversation and session menus all say it the same way,
// so this is plain data and text, with no DOM. A session runs with its persona’s model and effort from its next turn,
// as the server does (server/runtime.mjs, personaFor; server/adapters/setup.mjs, modelOf and effortOf).
import { formatContextWindow } from './codex-context.mjs';
import { versionOf } from './model-family.mjs';
import { isTier, settingOf, tierOf } from './model-setting.mjs';
import { familyIn, newAgentModel, ownModel, tierName } from './model-tiers.mjs';
import { olderThan } from './versions.mjs';

export const BACKEND_NAMES = {
  'claude-code': 'Claude Code',
  'kiro-cli': 'Kiro CLI',
  'antigravity-cli': 'Antigravity CLI',
  codex: 'Codex',
  mock: 'Mock agent',
};
export const BACKENDS = [
  ['claude-code', 'Claude Code', 'Runs the claude CLI you’re signed in to.'],
  ['kiro-cli', 'Kiro CLI', 'Runs the kiro-cli you’re signed in to. It can’t ask you: what would need asking is refused.'],
  [
    'antigravity-cli',
    'Antigravity CLI',
    'Runs the agy CLI you’re signed in to, with Gemini models. With agy 1.4.7 or newer, it asks you with a card; before that, what would need asking is refused.',
  ],
  ['codex', 'Codex', 'Runs the Codex app-server with your local Codex sign-in and configuration.'],
  ['mock', 'Mock agent', 'Scripted replies for trying Postbox out.'],
];
export const EFFORT_NAMES = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
export const PERMISSIONS = [
  ['auto', 'Auto', 'A safety check approves routine actions; it asks you only when it can’t decide.'],
  ['ask', 'Ask me', 'It asks before running commands or changing files.'],
  ['acceptEdits', 'Accept edits', 'It edits files in its folders freely, and asks before running commands.'],
  ['bypass', 'Run everything', 'It never asks. Use it only in a folder you can lose.'],
];
const BACKEND_MODES = /** @type {Record<string, Record<string, string>>} */ ({
  'kiro-cli': {
    auto: 'Kiro has no Auto of its own, so Auto runs what the tools you give it allow, with nothing judging the calls: with Shell, any command; with Web, any search or fetch; any MCP tool that doesn’t publish; and edits in its folders, but not in their .kiro or .git. Anything else is refused, since it can’t ask you.',
    ask: 'It reads in its folders and runs a few read-only commands, such as git status, and refuses the rest: it can’t ask you.',
    acceptEdits: 'It edits files in its folders freely, and refuses commands that would need asking.',
  },
  'antigravity-cli': {
    auto: 'Antigravity’s Auto: agy’s own Auto mode decides each call. Commands run in its sandbox, and it reviews one that would leave it; what it would ask you about is refused, since it can’t ask you from Postbox. Your Tools ticks don’t bind it here: agy decides. Postbox only refuses edits to its own plugin and hook and to agy’s settings. Where your account doesn’t offer agy’s Auto, agy runs its default mode, which refuses what it would ask about.',
    ask: 'It reads in its folders, and asks with a card before edits, commands, reads outside its folders, and web fetches.',
    acceptEdits: 'It reads and edits files in its folders freely, and asks with a card before commands, edits outside its folders, and web fetches.',
  },
  codex: {
    auto: 'Codex’s Auto: Codex’s own reviewer approves or denies what its sandbox stops, including writes through MCP tools and gh, instead of asking you. Its workspace-write sandbox still applies, with network access on if the agent may fetch the web, and off if it may not: this isn’t Run everything.',
    ask: 'Codex uses a read-only sandbox. It requests approval before a command can go beyond it.',
    acceptEdits: 'Codex uses a workspace-write sandbox with network access off; requests outside it need approval.',
    bypass: 'Codex runs with full filesystem and network access and no approval prompts.',
  },
});
/** The effort an Antigravity model id names (gemini-3.8-flash-high runs at high), or null (server/adapters/antigravity-cli.mjs). */
export const effortNamedBy = (backend, model) => (backend === 'antigravity-cli' ? (/-(low|medium|high)$/.exec(String(model ?? ''))?.[1] ?? null) : null);
/** What a permission mode means on a backend: its own words where it reads the modes differently. */
export const modeHelp = (backend, [id, , help]) => BACKEND_MODES[backend]?.[id] ?? help;
export const MCP_STATUS = {
  connected: 'Connected',
  failed: 'Couldn’t connect',
  'needs-auth': 'Needs sign-in',
  pending: 'Starting',
  disabled: 'Turned off in your Claude Code settings',
  'not-started': 'Not started yet',
};
export const MCP_SCOPE = {
  user: 'your settings',
  project: 'this project',
  local: 'your settings for this folder',
  plugin: 'plugin',
  'claude.ai': 'claude.ai connector',
};
const EFFORT_WORDS = { low: 'low', medium: 'medium', high: 'high', xhigh: 'extra high', max: 'max' };
const effortWord = (e) => (Object.hasOwn(EFFORT_WORDS, e) ? EFFORT_WORDS[e] : String(e));

const BEDROCK_PREFIX = /^(?:[a-z0-9-]+\.)?anthropic\./;
/** Strips a trailing context suffix (`[1m]`), and for Bedrock IDs an `<region>.anthropic.` or `anthropic.` prefix and `-v1:0` version. */
export const bareModel = (id) => {
  const s = String(id ?? '')
    .trim()
    .toLowerCase()
    .replace(/\[[^\]]*\]$/, '');
  return BEDROCK_PREFIX.test(s) ? s.replace(BEDROCK_PREFIX, '').replace(/-v\d+:\d+$/, '') : s;
};

/** A short name where it’s unambiguous: “claude-opus-5-5” is “Opus 5.5”. Anything else stays as it is. */
export function shortModel(id) {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(bareModel(id));
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}` : String(id ?? '');
}

/**
 * The most of a reported model a session keeps (se.lastModel). One this long, or one shorter, where the cut kept a
 * character whole, may have been cut, so isn’t a name to run (server/child-harness.mjs, sameRoute).
 */
export const MODEL_CHARS = 100;

/**
 * Whether a Codex agent is set to Codex’s own default: `auto` (server/adapters/setup.mjs, AUTO_MODEL), or a Claude
 * model kept from before Codex offered `auto`, which Codex ignores the same way (server/adapters/codex.mjs, modelArg).
 * @param {string} backend @param {unknown} id
 */
export const codexDefault = (backend, id) => backend === 'codex' && (!id || id === 'auto' || String(id).startsWith('claude-'));

/** A model’s name for a backend: Codex’s default reads as that, not as `auto` or a Claude model it doesn’t run, and no model as the harness’s. */
export function modelName(backend, id) {
  return !id || codexDefault(backend, id) ? `${BACKEND_NAMES[backend] ?? backend}’s default` : shortModel(id);
}

/**
 * Whether the model that answered is the one set. The setting can be what the CLI takes: an id with a context
 * suffix (“claude-opus-5-5[1m]”), a Bedrock inference-profile prefix (“global.anthropic.claude-opus-5-5[1m]”),
 * or a family alias (“opus”), while the stream reports the bare id, so only a different model counts as different.
 */
export function sameModel(answered, set) {
  const a = bareModel(answered);
  const s = bareModel(set);
  if (a === s) return true;
  // A family alias is whichever model of that family Claude Code picks.
  return /^[a-z]+$/.test(s) && a.startsWith(`claude-${s}-`);
}

/**
 * @typedef {{ backend: string, mock: true } | { backend: string, mock: false, model: string, setModel: string, answered: boolean,
 *   modelDiffers: boolean, tier?: import('./model-setting.mjs').Tier, tierName?: string, effort: string, setEffort: string, effortDiffers: boolean, contextWindow: number | null,
 *   nextModel: boolean, nextEffort: boolean }} Facts
 *   tier, tierName: for an agent set to one, and how it reads, “Newest Opus” (model-tiers.mjs)
 *   nextModel, nextEffort: a changed model or effort waits for the process still running its work to exit (#1975, 2b;
 *   #2119), and the one that answered is the one that process started with
 */

/**
 * What a session runs with. Its backend is its persona’s, which a change reaches from the next turn; the model
 * is the one that answered the last turn (se.lastModel), else the one it’s set to; the effort is the one the last
 * turn started with (se.lastEffort), else the one it’s set to. Each says when it differs from the setting.
 * @param {any} se a session
 * @param {any} persona its persona, if it still exists
 * @param {{ defaultEffort?: string }} config
 * @returns {Facts}
 */
export function runsWith(se, persona, config) {
  const backend = String(persona?.backend ?? se?.backend ?? 'mock');
  if (backend === 'mock') return { backend, mock: true };
  const named = persona?.model;
  const setNow = String(named && named !== 'mock' ? named : ownModel(backend));
  const setEffort = String(persona?.effort ?? config.defaultEffort ?? '');
  const last = typeof se?.lastModel === 'string' && se.lastModel ? se.lastModel : null;
  const lastEffort = typeof se?.lastEffort === 'string' && se.lastEffort ? se.lastEffort : null;
  const lastContextWindow = typeof se?.lastContextWindow === 'number' && se.lastContextWindow > 0 ? se.lastContextWindow : null;
  const ran = se?.liveProcess && typeof se.liveProcess === 'object' ? se.liveProcess : null;
  // A tier’s answer is read against the model it meant as that process started (se.askedModel), since it moves; but one
  // set while another setting’s process runs on is a change, as any other model is.
  const tier = tierOf(persona);
  const asked = tier && !(ran && settingOf(ran) !== tier) ? se?.askedModel : setNow;
  const setModel = String(asked ?? setNow);
  const modelChanged = !!last && asked != null && !codexDefault(backend, setModel) && !sameModel(last, setModel);
  const effortChanged = !!lastEffort && lastEffort !== setEffort;
  // Its process still runs its work past its turn, with the model and effort it started with (se.liveProcess,
  // live-process.mjs): a setting changed since waits for that process to exit, as designed (designs/508/
  // 1975-live-process.md), so it isn’t “not the model you set” (#2119). Only that: a turn that answered with another
  // model than the process started with is still the alarm.
  const nextModel = !!ran && modelChanged && sameModel(/** @type {string} */ (last), ran.model);
  const nextEffort = !!ran && effortChanged && ran.effort !== setEffort && lastEffort === ran.effort;
  return {
    backend,
    mock: false,
    model: last ?? setModel,
    setModel,
    ...(tier ? { tier, tierName: tierName(backend, tier, modelChanged ? setNow : (last ?? setNow)) } : {}),
    answered: !!last,
    // Codex’s default is whichever model Codex picks, so the one that answered never differs from it.
    modelDiffers: modelChanged && !nextModel,
    effort: lastEffort ?? setEffort,
    setEffort,
    effortDiffers: effortChanged && !nextEffort,
    contextWindow: lastContextWindow,
    nextModel,
    nextEffort,
  };
}

/** What the agent is set to, short: “Opus 5.5”, or its tier, “Newest Opus”. @param {any} f */
const chipSet = (f) => f.tierName ?? modelName(f.backend, f.setModel);
/** The same with the full id, for the menus. @param {any} f */
const setText = (f) => f.tierName ?? f.setModel;

/** A tier and the version that answered last, “Newest Opus (5.6)”; one of another family by its name. @param {any} f */
function chipTier(f) {
  if (!f.answered) return f.tierName;
  const version = familyIn(f.backend, f.tier, f.model) ? versionOf(bareModel(f.model)) : modelName(f.backend, f.model);
  return version ? `${f.tierName} (${version})` : f.tierName;
}

/** For an agent’s row in the sidebar, where room is short: “Opus 5.5”, “Newest Opus (5.6)”, or “Sonnet 5.5, not Opus 5.5” when it differs. */
export function chipModel(f) {
  if (f.mock) return '';
  if (f.nextModel) return `${modelName(f.backend, f.model)}, ${chipSet(f)} next`;
  if (f.modelDiffers) return `${modelName(f.backend, f.model)}, not ${chipSet(f)}`;
  return f.tier ? chipTier(f) : modelName(f.backend, f.model);
}
/** Beside an agent’s name in its row: what it’s set to, and for a tier the version that answered; or “mock”. @param {any} f */
export function chipBeside(f) {
  if (f.mock) return 'mock';
  return f.modelDiffers || f.nextModel ? chipSet(f) : chipModel(f);
}
/** For the row: “medium effort”, or “high effort, set to medium” when the setting changed since. */
export function chipEffort(f) {
  if (f.mock) return '';
  if (f.nextEffort) return `${effortWord(f.effort)} effort, ${effortWord(f.setEffort)} next`;
  return f.effortDiffers ? `${effortWord(f.effort)} effort, set to ${effortWord(f.setEffort)}` : `${effortWord(f.effort)} effort`;
}

/**
 * Whether what an agent’s turns reported (the model, its effort and its context window) is about other settings than
 * these: a change of backend, model or context window. Not of effort alone, so a turn’s reported effort still reads
 * against the one set (#1315). The one rule for a change saved with no process running (Sessions.forgetReported) and
 * for one a process’s exit applies (live-stop.mjs, endLiveProcess; found in review of #2175).
 * @param {{ backend?: string, model?: string, contextWindow?: number | null }} was @param {typeof was} next
 */
export function reportedStale(was, next) {
  return was.backend !== next.backend || settingOf(was) !== settingOf(next) || (was.contextWindow ?? null) !== (next.contextWindow ?? null);
}

/** What waits for the running process to exit, worded by what changed: the model, the effort, or both. @param {any} f */
function nextClause(f) {
  if (f.nextModel && f.nextEffort)
    return ` · new model and effort from the next process, after its running work: ${setText(f)}, ${effortWord(f.setEffort)} effort`;
  if (f.nextModel) return ` · new model from the next process, after its running work: ${setText(f)}`;
  if (f.nextEffort) return ` · ${effortWord(f.setEffort)} effort from the next process, after its running work`;
  return '';
}

/** The model as set, with what answered last. @param {any} f */
function ranText(f) {
  if (f.tier && !f.nextModel) return f.answered ? `${f.tierName} (${f.model})` : f.tierName;
  return !f.model || codexDefault(f.backend, f.model) ? modelName(f.backend, f.model) : f.model;
}

/**
 * Everything at once, with full model ids, for the overview card and the menus:
 * “Claude Code · claude-sonnet-5-5 · not the model you set: claude-opus-5-5 · medium effort”.
 */
export function factsText(f) {
  const backend = Object.hasOwn(BACKEND_NAMES, f.backend) ? BACKEND_NAMES[f.backend] : f.backend;
  if (f.mock) return `${backend} · scripted replies, not a model`;
  const model = f.modelDiffers ? `${f.model} · not the model you set: ${setText(f)}` : ranText(f);
  const effort = f.effortDiffers ? `${effortWord(f.effort)} effort on the last turn, set to ${effortWord(f.setEffort)}` : `${effortWord(f.effort)} effort`;
  const ctx = formatContextWindow(f.contextWindow);
  const next = nextClause(f);
  return `${backend} · ${model} · ${effort}${ctx ? ` · ${ctx}` : ''}${next}`;
}

/** The oldest Claude Code with `autoMemoryDirectory`, a memory folder per agent (#208; Claude Code’s CHANGELOG, 2.1.74). */
export const MEMORY_CLAUDE_MIN = '2.1.74';

/**
 * The overview’s line when Postbox looked for Claude Code and didn’t find it (#12), or found one too old to keep a
 * memory per agent (#208), or null: what agents run on until it’s installed, or what to update. It doesn’t show under --demo or POSTBOX_BACKENDS=mock, where Postbox doesn’t look.
 * @param {{ realBackends?: boolean, versions?: { claudeCode?: string|null }, adapters?: string[] }} config
 */
export function installNote({ realBackends, versions, adapters = [] }) {
  if (realBackends && versions?.claudeCode && olderThan(versions.claudeCode, MEMORY_CLAUDE_MIN))
    return `Claude Code ${versions.claudeCode.split(' ')[0]} keeps one memory for every agent in a project. Update it to ${MEMORY_CLAUDE_MIN} or later (claude update), so each agent keeps its own.`;
  if (!realBackends || versions?.claudeCode) return null;
  return adapters.some((a) => a !== 'mock')
    ? 'Claude Code isn’t installed here, so agents run on the other backends here or the mock until it is.'
    : 'Claude Code isn’t installed here, so agents run on the mock until it is: scripted replies, not a model.';
}

/** Why a boilerplate can’t be picked on this computer, or null when its backend is available.
 * @param {{ backend?: string } | null} b @param {{ adapters?: string[] } | null} [config]
 */
export function boilerplateUnavailable(b, config = {}) {
  if (!b?.backend || (config?.adapters ?? []).includes(b.backend)) return null;
  return `${BACKEND_NAMES[b.backend] ?? b.backend} not on this computer`;
}

/**
 * The models a backend offers: the last its harness listed (server/model-lists.mjs), or null before it has listed any.
 * Its preferred model (capabilities.preferModel, Kiro’s `auto`) stands in for its list until then.
 */
const offeredBy = (id, config) => {
  const caps = config?.backends?.[id];
  return caps?.models ?? (caps?.preferModel ? [caps.preferModel.id] : null);
};

/**
 * The model a new agent of a backend starts on, for the New agent sheet and the server’s persona with no model
 * (server/personas.mjs), so they agree (#390): a tier, or Kiro’s `auto` (model-tiers.mjs, newAgentModel).
 * @param {string} id @param {string[] | null} [listed]  what its harness lists where the agent runs (#1304)
 */
export const modelDefault = (id, listed = null) => newAgentModel(id, listed);

/**
 * Switches a sheet’s backend. A model Postbox picked becomes the new backend’s own; one the person chose is kept unless
 * the new backend doesn’t offer it, and a tier always is, since every backend has one.
 * @param {any} st @param {string} id @param {any} [config]
 */
export function selectBackend(st, id, config = {}) {
  const prev = st.backend;
  st.bpFromBackend = false;
  st.backend = id;
  if (id !== 'codex') st.contextWindow = null;
  const offered = offeredBy(id, config);
  // A backend that hasn’t listed its models yet keeps the model, unless it came from the previous backend’s list.
  const prevOffered = prev && prev !== id ? offeredBy(prev, config) : null;
  const unlisted = Array.isArray(offered) ? !offered.includes(st.model) : Boolean(Array.isArray(prevOffered) && prevOffered.includes(st.model));
  const replaced = st.modelDefaulted || !st.model || st.model === 'mock' || (unlisted && !isTier(st.model));
  if (id !== 'mock' && replaced) {
    st.model = modelDefault(id, config?.backends?.[id]?.models);
    st.modelDefaulted = true;
    st.effort = effortNamedBy(id, st.model) ?? config?.defaultEffort ?? 'medium';
  } else {
    st.effort = effortNamedBy(id, st.model) ?? st.effort;
  }
}

/**
 * Applies a boilerplate to the new-agent sheet’s state. A boilerplate that names a backend (such as Gemini on
 * the Antigravity CLI) selects that backend when it’s available on this computer, and starts on its own tier or model,
 * listed or not (#1305), or with none, as Postbox’s own have, on what a new agent of that backend does. Picking a
 * generic boilerplate after a backend-bound one restores the default backend, model and effort.
 * @param {any} st @param {any} b @param {any} [config]
 */
export function applyBoilerplate(st, b, config = {}) {
  if (boilerplateUnavailable(b, config)) return false;
  const prevFromBp = st.bpFromBackend === true;
  st.bp = b.id;
  st.instructions = b.instructions ?? '';
  st.description = b.description ?? '';
  st.tools = new Set(b.tools ?? []);
  const adapters = config?.adapters ?? [];
  if (b.backend && adapters.includes(b.backend)) {
    st.bpFromBackend = true;
    st.backend = b.backend;
    const own = settingOf(b);
    st.model = own || modelDefault(b.backend, config?.backends?.[b.backend]?.models);
    st.modelDefaulted = !own;
    st.effort = effortNamedBy(st.backend, st.model) ?? b.effort ?? config?.defaultEffort ?? 'medium';
  } else if (prevFromBp) {
    const def = BACKENDS.map(([id]) => id).find((id) => adapters.includes(id)) ?? 'mock';
    st.modelDefaulted = true;
    selectBackend(st, def, config);
  }
  return true;
}
