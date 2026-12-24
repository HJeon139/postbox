// The permissions panel (#66), moved from server/runtime.mjs, whose Runtime keeps a one-line method for each of
// these functions; each takes the runtime first (rt). The panel has no state of its own: it reads the persona, the
// session and the project from the runtime, and rules from the settings files (server/permission-rules.mjs); it
// writes a rule to those files, a conversation’s rules and folders to its session, and a persona’s mode to it.
//
// For one agent in one conversation (or, from the persona editor, an agent on its own): its mode, its rules with
// where each comes from, the folders it may work in, and what Postbox may change. Rules live where Claude Code
// reads them, so a rule made here shows in the CLI’s /permissions, and the reverse; rules for this conversation
// only live on the session and are passed with every turn.

import { stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { asksForWrites } from '../shared/hook-modes.mjs';
import { workFolder } from './adapters/folder.mjs';
import { fromHostsCopy, settingSourcesOf } from './adapters/hosts-copy.mjs';
import { PUBLISHING_TOOLS, setupOf, TOOL_RULES, writeRules } from './adapters/setup.mjs';
import { placesOf } from './child-grants.mjs';
import { copiesOf } from './child-worktree.mjs';
import { NO_ADDED_FOLDER, NO_SERVER_FOLDER } from './folder-path.mjs';
import { httpError } from './helpers.mjs';
import { changeHostRule, hostRuleList } from './host-rules.mjs';
import { guardConversation } from './narrow-save.mjs';
import { readHooks } from './permission-hooks.mjs';
import { BEHAVIORS, changeRule, cleanRule, readRules, settingsFiles } from './permission-rules.mjs';
import { hostOf } from './remote/placement.mjs';

export { PERMISSION_MODES } from './permission-modes.mjs';

// What a conversation keeps for the permissions panel (#66), bounded.
const MAX_CONVERSATION_RULES = 200;
const MAX_ADD_DIRS = 20;

/** The persona named, or null. @param {any} rt @param {string|null} personaId */
const personaOf = (rt, personaId) => (personaId ? rt.persona(personaId) : null);

/**
 * Who the panel is about: { se, persona, project, folder }. A session’s persona is the one it runs with now.
 * @param {any} rt @param {{ sessionId?: string|null, personaId?: string|null, projectId?: string|null }} who
 */
export async function panelTarget(rt, { sessionId = null, personaId = null, projectId = null }) {
  const se = sessionId ? rt.session(sessionId) : null;
  const persona = se ? rt.personas.forSession(se) : personaOf(rt, personaId);
  if (!persona) throw httpError(404, 'That agent doesn’t exist.');
  const project = rt.s.projects[se ? rt.s.threads[se.threadId]?.projectId : (projectId ?? '')] ?? rt.latestProject(persona.id) ?? null;
  const adapter = rt.placement.requestAdapter(persona.handle, persona);
  const folder = await workFolder(adapter, persona, project);
  return { se, persona, project, folder };
}
/** The project of a persona’s latest conversation, for the panel opened from the persona editor. */
export function latestProject(rt, personaId) {
  const recent = Object.values(rt.s.sessions)
    .filter((x) => x.personaId === personaId)
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0];
  return recent ? rt.s.projects[rt.s.threads[recent.threadId]?.projectId] : null;
}

/**
 * Everything the panel shows. Rule lists carry their source: user, project, local (the settings files), conversation
 * (this session’s), tools (the persona’s unticked Tools, as deny rules), publishing (when it may not publish outside
 * Postbox), writes (ask rules for writes outside Postbox, #112) and postbox (its own tools, always allowed). hooks
 * lists each settings file’s PreToolUse and PermissionRequest hooks, with the same sources (#817, #871).
 * @param {any} rt @param {{ sessionId?: string|null, personaId?: string|null, projectId?: string|null }} who
 */
export async function permissionsView(rt, who) {
  const { se, persona, project, folder } = await rt.panelTarget(who);
  const real = persona.backend !== 'mock';
  // The mock shows its rules too (the Tools ones); a real backend that doesn’t read Claude Code’s shows none.
  const readsRules = !real || rt.readsRules(persona.backend);
  const { usesHostSetup, canPublish, allowRequested } = setupOf(persona);
  const read = { folder, home: rt.home, configDir: rt.configDir, usesHostSetup, sources: settingSourcesOf(persona, usesHostSetup) };
  // This computer’s files, which an agent on a host never reads: listed, but not changed for it (#404).
  const onHost = Boolean(hostOf(persona));
  const files = (real && readsRules && folder ? await readRules(read) : []).map((f) => (onHost ? { ...f, writable: false } : f));
  // The hooks there that can approve a call, which Postbox’s settings turn off in Ask me and Accept edits (#817, #871, #806).
  const hooks = real && readsRules && folder ? await readHooks(read) : [];
  const has = new Set(persona.tools ?? []);
  const tools = Object.entries(TOOL_RULES).map(([id, rules]) => ({ id, on: has.has(id), rules }));
  const conversation = se ? { allow: [...(se.rules?.allow ?? [])], ask: [...(se.rules?.ask ?? [])], deny: [...(se.rules?.deny ?? [])] } : null;
  return {
    persona: {
      id: persona.id,
      handle: persona.handle,
      backend: persona.backend,
      permissionMode: persona.permissionMode ?? 'auto',
      usesHostSetup,
      canPublish,
      allowRequested,
      // On a host (#120), its Claude Code reads the settings files there, not the ones this panel reads here.
      host: persona.remote?.hostId ? (rt.s.hosts?.[persona.remote.hostId]?.name ?? 'a host') : null,
    },
    sessionId: se?.id ?? null,
    projectId: project?.id ?? null,
    real,
    readsRules,
    folder,
    projectFolder: project?.folder ?? null,
    home: rt.home,
    files,
    hooks,
    conversation,
    // The allow rules Postbox keeps for this persona on a host (#120, host-rules.mjs), each with its host’s name.
    hostRules: real && readsRules ? hostRuleList(rt, persona) : [],
    tools,
    publishing: canPublish ? [] : [...PUBLISHING_TOOLS],
    // Writes outside Postbox ask first (#112), except what the persona may publish, for a backend that reads rules.
    writes: { rules: real && readsRules ? writeRules(persona) : [], unless: canPublish ? [...PUBLISHING_TOOLS] : [] },
    folders: foldersOf({ se, persona, project, folder, files }),
    ...runningOf(rt, persona),
  };
}

/**
 * The folders the panel lists for an agent: its own, the project’s, those the person added, those it may only read,
 * and each settings file’s. @param {{ se: any, persona: any, project: any, folder: string | null, files: any[] }} o
 */
function foldersOf({ se, persona, project, folder, files }) {
  return [
    ...(folder ? [{ path: folder, source: 'folder' }] : []),
    // A host’s copy here isn’t given this computer’s project folder (folderGrantsOf).
    ...(project?.folder && project.folder !== folder && !fromHostsCopy(persona) ? [{ path: project.folder, source: 'project' }] : []),
    ...(se?.addDirs ?? []).map((path) => ({ path, source: 'conversation' })),
    // Folders it may only read, from Always allow on a read card (#338, read-folders.mjs).
    ...(se?.readDirs ?? []).map((path) => ({ path, source: 'read' })),
    ...files.flatMap((f) => f.dirs.map((path) => ({ path, source: f.source }))),
  ];
}

/**
 * The persona’s agents with a turn running now, by handle: a mode change reaches them now only where the backend
 * allows. hooksRunning: those whose turn loaded the person’s hooks when it started (#806), which run there until it
 * ends, whatever the mode is now; a turn that started without them runs without them (#1030).
 * @param {any} rt @param {any} persona
 */
function runningOf(rt, persona) {
  const running = Object.values(rt.s.sessions).filter((x) => x.personaId === persona.id && rt.turns.has(x.id));
  return {
    running: running.map((x) => x.handle),
    hooksRunning: running.filter((x) => !asksForWrites(rt.turns.get(x.id)?.mode)).map((x) => x.handle),
  };
}

/**
 * A rule for this conversation only (#66), kept on its session. One removed or a denial added narrows a process still
 * running work, which asks first (narrow-save.mjs, #2156).
 * @param {any} rt @param {any} se
 * @param {{ behavior: 'allow'|'ask'|'deny', rule: string, remove: boolean, confirmStop: boolean }} change
 */
function conversationRule(rt, se, { behavior: b, rule, remove, confirmStop }) {
  if (!se) throw httpError(409, 'Open the panel from a conversation to make a rule for it only.');
  const rules = { allow: [...(se.rules?.allow ?? [])], ask: [...(se.rules?.ask ?? [])], deny: [...(se.rules?.deny ?? [])] };
  if (remove) rules[b] = rules[b].filter((r) => r !== rule);
  else if (!rules[b].includes(rule)) {
    if (rules[b].length >= MAX_CONVERSATION_RULES) throw httpError(422, `A conversation keeps up to ${MAX_CONVERSATION_RULES} ${b} rules.`);
    rules[b].push(rule);
  }
  const after = guardConversation(rt, { id: se.id, rules }, confirmStop === true);
  rt.sessions.update(se.id, { rules });
  after();
  return { ok: true, where: 'conversation', applies: 'next turn' };
}

/**
 * Adds or removes a rule. where: local (the default, as the CLI saves “don’t ask again”), user (the person’s own
 * settings, only for a persona that loads them), conversation (this session only) or host (an allow rule Postbox keeps
 * for the persona on hostId, #120). The project’s shared settings.json is never written.
 * @param {any} rt @param {{ sessionId?: string|null, personaId?: string|null, projectId?: string|null, behavior: string, rule: string,
 *           where?: string, remove?: boolean, hostId?: string|null, confirmStop?: boolean }} change
 *   confirmStop: the person confirmed a save that stops running work (narrow-save.mjs)
 */
export async function changePermissionRule(
  rt,
  { sessionId = null, personaId = null, projectId = null, behavior, rule, where = 'local', remove = false, hostId = null, confirmStop = false },
) {
  if (!BEHAVIORS.includes(/** @type {any} */ (behavior))) throw httpError(422, 'A rule allows, asks or denies.');
  const clean = cleanRule(rule);
  if (!clean)
    throw httpError(
      422,
      'That isn’t a rule. Write a tool name, and what it covers in parentheses: Bash(npm test:*), WebFetch(domain:example.com), Read(./src/**).',
    );
  if (where === 'project')
    throw httpError(
      409,
      'The project’s settings are shared with your team, so Postbox doesn’t change them. Save the rule in this folder’s local settings, or edit .claude/settings.json yourself.',
    );
  if (!['local', 'user', 'conversation', 'host'].includes(where))
    throw httpError(422, 'A rule is saved in this folder’s local settings, your user settings or this conversation.');
  const { se, persona, folder } = await rt.panelTarget({ sessionId, personaId, projectId });
  if (persona.backend === 'mock' || !rt.readsRules(persona.backend)) throw httpError(409, 'Only Claude Code agents read permission rules.');
  const b = /** @type {'allow'|'ask'|'deny'} */ (behavior);
  // A rule Postbox keeps for the persona on a host (#120): only Always allow makes one, so only an allow rule.
  if (where === 'host') {
    if (b !== 'allow') throw httpError(422, 'Postbox keeps only allow rules for a host.');
    const { changed } = changeHostRule(rt, { personaId: persona.id, hostId: String(hostId ?? ''), rule: clean, remove });
    return { ok: true, where, changed, applies: 'next turn' };
  }
  if (where === 'conversation') return conversationRule(rt, se, { behavior: b, rule: clean, remove, confirmStop });
  const unread = unreadFile(rt, persona, where);
  if (unread) throw unread;
  if (!folder) throw httpError(409, `@${persona.handle} has no folder yet, so there’s no local settings file to save in.`);
  const files = settingsFiles(folder, rt.home, rt.configDir);
  const change = { behavior: b, rule: clean, remove };
  const { file, changed } = await changeRule(files[/** @type {'local'|'user'} */ (where)], change);
  // A child at work has a copy of the folder’s local settings (child-worktree.mjs): the rule reaches it too.
  if (where === 'local') for (const copy of copiesOf(placesOf(rt), folder)) await changeRule(settingsFiles(copy, rt.home, rt.configDir).local, change);
  return { ok: true, where, file, changed, applies: 'next turn' };
}

/**
 * Why `persona` wouldn’t read a rule saved in this computer’s `where` settings file, as an error to throw, or null.
 * @param {any} rt @param {any} persona @param {string} where  'local' or 'user'
 */
function unreadFile(rt, persona, where) {
  // An agent on a host reads the settings files there, never this computer’s, which local agents in the same folder
  // do read (#404): a rule saved here would change them and not it, as Always allow on a host card would (#120).
  const host = hostOf(persona);
  if (host)
    return httpError(
      409,
      `@${persona.handle} runs on ${rt.s.hosts[host]?.name ?? 'a host'}, where Claude Code reads its folder’s settings there, not this computer’s, so Postbox doesn’t change this computer’s for it. Save the rule for this conversation, or use Always allow on its card. To change this computer’s settings files, open the panel on an agent that runs here.`,
    );
  if (where === 'user' && !setupOf(persona).usesHostSetup)
    return httpError(
      409,
      `@${persona.handle} is isolated, so it doesn’t read your user settings. Save the rule in this folder’s local settings, or this conversation.`,
    );
  // A host’s copy here loads no settings from its folder (settingSourcesOf, #2592).
  if (where === 'local' && fromHostsCopy(persona))
    return httpError(
      409,
      `@${persona.handle} works in a copy from a host, and reads no rules saved in its folder. Save the rule for this conversation, or use Allow once on its card.`,
    );
  return null;
}

/**
 * Adds a folder this conversation’s agent may work in, passed as --add-dir / additionalDirectories from its next
 * turn, or removes one. path is absolute, or relative to the project’s folder (from the folder picker).
 * @param {any} rt @param {{ sessionId: string, path: string, remove?: boolean, read?: boolean, confirmStop?: boolean }} change
 */
export async function changePermissionFolder(rt, { sessionId, path, remove = false, read = false, confirmStop = false }) {
  const se = rt.session(sessionId);
  // A readable folder (#338) is only ever removed here; Always allow on a read card adds it.
  if (read) return removeReadFolder(rt, se.id, String(path ?? ''));
  // Hosted, no path on the server is added, and the answer is the same whatever is there (folder-path.mjs).
  // An agent placed on the server is told to move to a host; one on a host, where its folder is set there.
  if (rt.config?.hosted === true && !remove) throw httpError(422, rt.s.personas[se.personaId]?.remote?.hostId ? NO_ADDED_FOLDER : NO_SERVER_FOLDER);
  const project = rt.s.projects[rt.s.threads[se.threadId]?.projectId];
  const raw = String(path ?? '').trim();
  if (!raw || raw.length > 1000) throw httpError(422, 'Pick a folder, or write its full path.');
  const dir = isAbsolute(raw) ? resolve(raw) : project?.folder ? resolve(project.folder, raw) : null;
  if (!dir) throw httpError(422, 'Write the folder’s full path.');
  const dirs = [...(se.addDirs ?? [])];
  if (remove) {
    const addDirs = dirs.filter((d) => d !== dir);
    // A folder removed narrows a process still running work: asked first (narrow-save.mjs, #2156).
    const after = guardConversation(rt, { id: se.id, addDirs }, confirmStop === true);
    rt.sessions.update(se.id, { addDirs });
    after();
    return { ok: true, path: dir };
  }
  const st = await stat(dir).catch(() => null);
  if (!st?.isDirectory()) throw httpError(422, `${dir} isn’t a folder on this computer.`);
  if (!dirs.includes(dir)) {
    if (dirs.length >= MAX_ADD_DIRS) throw httpError(422, `A conversation can add up to ${MAX_ADD_DIRS} folders.`);
    rt.sessions.update(se.id, { addDirs: [...dirs, dir] });
  }
  return { ok: true, path: dir, applies: 'next turn' };
}

/**
 * Takes a readable folder out of the conversation (#338), built from the pending session (#796’s class).
 * @param {any} rt @param {string} sessionId @param {string} dir
 */
function removeReadFolder(rt, sessionId, dir) {
  rt.sessions.update(sessionId, (/** @type {any} */ pending) => ({ readDirs: (pending.readDirs ?? []).filter((/** @type {string} */ d) => d !== dir) }));
  return { ok: true, path: dir };
}
