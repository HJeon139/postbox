// The Personas service (designs/architecture/services.md, “Personas”, which holds its invariants and its signal, and
// “Bus”, which lists that signal’s listeners) creates, changes, finds and removes personas: the checks a persona’s
// setup must pass (#57, #59, #60), where it runs (#120), its folder for that place, and the model it gets when it names
// none. update() writes the persona whole, one version on.

import { modelDefault } from '../shared/agent-facts.mjs';
import { LEAN, setupChoice } from '../shared/claude-setup.mjs';
import { isTier, tierOf } from '../shared/model-setting.mjs';
import { carryOverWorkspaces, idLocalFolderName } from './adapters/folder.mjs';
import { changedGuideRevision } from './adapters/persona-guide.mjs';
import { DEFAULT_EFFORT, POSTBOX_SERVER } from './adapters/setup.mjs';
import { placedFolder } from './folder-path.mjs';
import { httpError } from './helpers.mjs';
import { modelNow } from './model-tiers.mjs';
import { checkedMode, runsAs } from './permission-modes.mjs';
import { checkContextWindow, checkEffort, checkModel, checkSetup, handleOf } from './persona-checks.mjs';
import { settleSavedModels } from './saved-models.mjs';
import { setupFor } from './setup-context.mjs';
import { newId } from './store.mjs';

/** Server names, trimmed and without repeats. Postbox’s own server can’t be turned off, so it’s dropped. */
const serverNames = (list) => [...new Set(list.map((n) => n.trim()))].filter((n) => n !== POSTBOX_SERVER);
const skillNames = (list) => [...new Set(list.map((n) => n.trim()))];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

/** Validates or clears a persona’s Codex contextWindow across a patch (#2118). */
function patchContextWindow(p, patch) {
  const backend = patch.backend ?? p.backend;
  if (patch.contextWindow !== undefined) return { ...patch, contextWindow: checkContextWindow(patch.contextWindow, { backend }) };
  if (p.contextWindow && patch.backend !== undefined && backend !== 'codex') return { ...patch, contextWindow: null };
  return patch;
}

/**
 * The model a persona of this backend gets when it names none: the mock’s, else the one the New agent sheet would
 * start it on (shared/agent-facts.mjs, modelDefault, #390).
 * @param {import('./remote/placement.mjs').Placement} placement @param {string} backend
 */
function defaultModelFor(placement, backend) {
  if (backend === 'mock') return 'mock';
  return modelDefault(backend, placement.registeredAdapter({ backend })?.capabilities?.models);
}

export class Personas {
  /**
   * @param {{ store: import('./store.mjs').Store, bus: import('./bus.mjs').Bus, placement: import('./remote/placement.mjs').Placement,
   *           adapters: import('./adapters/adapter.mjs').AdapterRegistry, hosted?: boolean }} deps  hosted: whether
   *   Postbox runs on a server for a team (designs/architecture/hosted.md)
   */
  constructor({ store, bus, placement, adapters, hosted = false }) {
    /** On a server for a team: an agent placed on the server is given no folder there (folder-path.mjs). */
    this.hosted = hosted;
    this.store = store;
    this.bus = bus;
    this.placement = placement;
    this.adapters = adapters;
    // Pin each live pre-upgrade persona’s default local workspace folder once by id (#2066).
    carryOverWorkspaces(store, hosted);
    settleSavedModels(store, (saved, model) => this.#stored(saved, model));
  }

  // ── Finding ────────────────────────────────────────────────────────────────────────

  /** A persona, or undefined. @param {string} id */
  get(id) {
    return this.store.state.personas[id];
  }

  /**
   * The persona a session runs with: the persona as it is now. One rule for every setting: a turn takes the persona
   * when it starts (adapterContext, server/turn-context.mjs), so every change applies from the agent’s next turn, in
   * every conversation it’s in, and never to a turn already running. @param {{ personaId: string }} se
   * @param {(id: string) => any} [read]  how the persona is read: published, or as written for a write it decides (#1292)
   */
  forSession(se, read = (id) => this.get(id)) {
    const p = read(se.personaId);
    return (
      p && {
        ...p,
        ...this.#resolved(p, se),
        permissionMode: runsAs(p.permissionMode),
        // Whether it loads your Claude Code setup and may publish outside Postbox are permissions too (#57), and
        // so are the MCP servers it turned off (#59) and its tools, which real backends deny when unticked (#5).
        usesHostSetup: setupChoice(p),
        canPublish: p.canPublish === true,
        mcpOff: p.mcpOff ?? [],
        skillsOff: p.skillsOff ?? [],
        tools: p.tools ?? [],
      }
    );
  }

  /**
   * For an agent set to a tier, the model it means now and the tier as `setting`. A process that runs on past its turn
   * keeps the model it started with while the setting is the same, so a tier that moved holds no message back from it.
   * @param {any} p @param {any} se
   */
  #resolved(p, se) {
    const tier = tierOf(p);
    if (!tier || p.backend === 'mock') return {};
    const live = se.liveProcess;
    const model = live?.setting === tier && live.backend === p.backend ? live.model : modelNow(this.adapters, p, tier);
    return { model, setting: tier };
  }

  /**
   * How a model is stored: a tier with the model it means now, which an older Postbox runs; or one someone named, which
   * says so, so nothing later takes it for one Postbox filled in.
   * @param {any} persona  its backend, host and effort @param {string} model
   */
  #stored(persona, model) {
    if (persona.backend === 'mock') return { model: isTier(model) ? 'mock' : model };
    if (!isTier(model)) return { model, modelTier: { tier: 'named' } };
    const filled = modelNow(this.adapters, persona, model);
    return { model: filled, modelTier: { tier: model, filled } };
  }

  /**
   * A change’s model as it’s stored. A tier is worked out again on another harness or computer, and naming a model ends
   * it, for good even if it’s the one the tier meant. @param {any} p @param {Record<string, any>} patch
   */
  #modelPatch(p, { modelTier: _sent, ...patch }) {
    const model = patch.model ?? (patch.backend !== undefined || patch.remote !== undefined ? tierOf(p) : undefined);
    return model === undefined ? patch : { ...patch, ...this.#stored({ ...p, ...patch }, model) };
  }

  /** The persona with that handle, ignoring case, among those not retired. @param {unknown} handle */
  byHandle(handle) {
    return Object.values(this.store.state.personas).find((p) => p.handle?.toLowerCase() === String(handle).toLowerCase() && !p.retired);
  }

  /** The handles of the personas not retired. One stored with no handle has none to name, as on the page (#2094). */
  handles() {
    return Object.values(this.store.state.personas)
      .filter((p) => !p.retired && typeof p.handle === 'string')
      .map((p) => p.handle);
  }

  // ── Writing ────────────────────────────────────────────────────────────────────────

  /**
   * A new persona, at version 1. child: a temporary agent’s record of whose it is (children.mjs), apart from the spec so
   * that only Postbox sets it: it decides whose reviews the agent updates as their author (#2417), and a spec can come
   * from the page. @param {any} spec @param {any} [child]
   */
  create(
    {
      handle,
      description = '',
      instructions = '',
      backend = 'mock',
      model = defaultModelFor(this.placement, backend),
      effort = DEFAULT_EFFORT,
      contextWindow = null,
      permissionMode = 'auto',
      usesHostSetup = LEAN,
      canPublish = false,
      mcpOff = [],
      skillsOff = [],
      folder = '',
      tools = [],
      examples = [],
      createdBy = null,
      remote = null,
      allowRequested = undefined,
    },
    child = null,
  ) {
    handle = handleOf(handle);
    if (this.byHandle(handle)) throw httpError(409, `@${handle} already exists. Pick another name.`);
    if (!this.adapters.names().includes(backend)) throw httpError(422, this.placement.notHere(backend));
    permissionMode = checkedMode(permissionMode);
    checkEffort(effort);
    checkModel(model);
    contextWindow = checkContextWindow(contextWindow, { backend });
    checkSetup({ usesHostSetup, canPublish, mcpOff, skillsOff });
    const placed = this.placement.placement(remote, backend);
    if (!placed && !this.placement.runsHere(backend)) throw httpError(422, this.placement.notHere(backend));
    const id = newId('pe');
    const p = {
      id,
      handle,
      description,
      instructions,
      ...this.#stored({ backend, effort, remote: placed }, String(model || defaultModelFor(this.placement, backend))),
      effort,
      contextWindow,
      backend,
      permissionMode,
      usesHostSetup,
      canPublish,
      mcpOff: serverNames(mcpOff),
      skillsOff: skillNames(skillsOff),
      folder: placedFolder(folder, placed, this.hosted),
      workspace: idLocalFolderName({ id, handle }),
      tools: [...new Set(tools)],
      examples,
      createdBy,
      remote: placed,
      createdAt: Date.now(),
      version: 1,
      retired: false,
      ...(allowRequested === undefined ? {} : { allowRequested }),
      // A child agent’s own (children.mjs): whose it is, how deep, and where its task and its files are.
      ...(child ? { child } : {}),
    };
    this.store.emit('persona', p);
    return p;
  }

  /**
   * A change as it would be stored, checked and normalized, without making it: what update() writes, and what a save
   * that narrows a running process compares first (narrow-save.mjs), so an invalid one fails before anything is asked.
   * @param {string} id @param {Record<string, any>} patch @returns {Record<string, any>}
   */
  checked(id, patch) {
    // Pending: an agent made behind a held commit can be changed, and a change held there isn’t written over.
    const p = this.store.pending.persona(id);
    if (!p) throw httpError(404, 'That agent doesn’t exist.');
    if (patch.permissionMode !== undefined) patch = { ...patch, permissionMode: checkedMode(patch.permissionMode) };
    if (patch.effort !== undefined) checkEffort(patch.effort);
    if (patch.model !== undefined) checkModel(patch.model);
    checkSetup(patch);
    if (patch.mcpOff !== undefined) patch = { ...patch, mcpOff: serverNames(patch.mcpOff) };
    if (patch.skillsOff !== undefined) patch = { ...patch, skillsOff: skillNames(patch.skillsOff) };
    if (patch.backend !== undefined && !this.adapters.names().includes(patch.backend)) throw httpError(422, this.placement.notHere(patch.backend));
    // Where it runs (#120), and whether its backend runs here when that’s here.
    patch = this.placement.placedPatch(id, p, patch);
    // Its folder is checked for where it runs once the change is made (#990). A move checks the folder it already has
    // when none is sent, as when its sheet sent it (#2794): one kept for a host is a path here once it comes back. The
    // mock’s sheet has no folder, so a move to it is checked only hosted, where every move is. Off the mock to a real
    // backend, the folder the mock kept unchecked is checked too, or each turn here would be refused (storedFolder).
    const moved = patch.remote !== undefined && (this.hosted || (patch.backend ?? p.backend) !== 'mock');
    const offMock = p.backend === 'mock' && patch.backend !== undefined && patch.backend !== 'mock';
    if (patch.folder !== undefined || moved || offMock)
      patch = {
        ...patch,
        folder: placedFolder(patch.folder === undefined ? p.folder : patch.folder, patch.remote === undefined ? p.remote : patch.remote, this.hosted),
      };
    // A persona moved from the mock to a real model gets that backend’s default model.
    if (patch.backend && patch.backend !== 'mock' && (patch.model ?? p.model) === 'mock')
      patch = { ...patch, model: defaultModelFor(this.placement, patch.backend) };
    return this.#modelPatch(p, patchContextWindow(p, patch));
  }

  /**
   * Changes a persona, one version on, and signals persona.updated with it as written, as it was, and the change asked
   * for. @param {string} id @param {Record<string, any>} patch
   */
  update(id, patch) {
    // Pending: an agent made behind a held commit can be changed, and a change held there isn’t written over.
    const p = this.store.pending.persona(id);
    patch = this.checked(id, patch);
    const next = {
      ...p,
      ...pick(patch, [
        'description',
        'instructions',
        'backend',
        'model',
        'modelTier',
        'effort',
        'contextWindow',
        'permissionMode',
        'usesHostSetup',
        'canPublish',
        'allowRequested',
        'mcpOff',
        'skillsOff',
        'folder',
        'tools',
        'examples',
        'retired',
        'remote',
      ]),
      version: (p.version ?? 1) + 1,
    };
    Object.assign(next, changedGuideRevision(p, next));
    this.store.emit('persona', next);
    this.bus.emit('persona.updated', { persona: next, was: p, patch });
    return next;
  }

  /** A child agent’s record says where its task is, once that’s made (children.mjs). @param {string} id @param {Record<string, string>} where */
  markChild(id, where) {
    const p = this.store.pending.persona(id);
    if (p?.child) this.store.emit('persona', { ...p, child: { ...p.child, ...where } });
  }

  /**
   * A child agent the person made a room agent is one no longer (agent-nesting.mjs, #2594), with what `patch` changes of
   * its record as well. @param {string} id @param {Record<string, unknown>} [patch]
   */
  unmarkChild(id, patch = {}) {
    const { child, ...rest } = this.store.pending.persona(id) ?? {};
    if (child) this.store.emit('persona', { ...rest, ...patch });
  }

  /**
   * Removes a persona at once, with no Undo window, and each backend forgets what it remembered (an adapter’s forget,
   * such as the Claude adapters’ memory folders, #208). A new persona with the same name starts clean, since memory is
   * kept by id. Its sessions go first, in the facade’s deletePersona, and the backends forget it once `after` settles:
   * when its stopped turns have exited, which could otherwise write the memory again (#1797).
   * @param {string} id @param {Promise<unknown> | null} [after]
   * @returns {{ handle: string, forgotten: Promise<void> }}  forgotten settles once every backend has forgotten it
   */
  remove(id, after = null) {
    // Pending: an agent made behind a held commit can be removed.
    const p = this.store.pending.persona(id);
    if (!p) throw httpError(404, 'That agent doesn’t exist.');
    this.store.emit('remove', { kind: 'persona', id });
    return { handle: p.handle, forgotten: Promise.resolve(after).then(() => this.forget(p)) };
  }

  /**
   * Each backend forgets the persona. A memory that can’t be removed stays on disk, and the server log says where; the
   * persona is gone either way. @param {any} p
   */
  async forget(p) {
    for (const name of this.adapters.names()) {
      const adapter = this.adapters.get(name);
      if (typeof adapter.forget !== 'function') continue;
      await adapter.forget(p).catch((/** @type {any} */ e) => console.error(`Postbox couldn’t remove @${p.handle}’s memory (${name}): ${e.message}`));
    }
  }

  // ── What the persona sheet shows: server/setup-context.mjs ─────────────────────────

  /** @param {string|null} personaId @param {string|null} projectId */
  setupFor(personaId, projectId) {
    return setupFor(this.store.state, (id) => this.get(id), personaId, projectId);
  }
}
