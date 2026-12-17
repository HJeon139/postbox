// What a harness keeps of a session, deleted by the session’s id once the temporary agent it was for has left (#2426; the
// owner, 17 December 2026; designs/architecture/disk.md, “A temporary agent’s transcript”). It can’t be undone, so only
// names made of that id are touched, in the folders listed here, and no link is followed. It runs where the agent did:
// here, or in a host’s daemon.

import { execFile } from 'node:child_process';
import { readdir, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { RECORDED, SESSION_RE } from '../../../shared/remote-protocol-place.mjs';

const DELETE_MS = 20_000;

/** Claude Code’s: its transcript, its subagents’ beside it, and its folders by the same id. @param {string} root @param {string} id */
async function claudeFiles(root, id) {
  const projects = await readdir(join(root, 'projects'), { withFileTypes: true }).catch(() => []);
  return [
    ...projects.filter((p) => p.isDirectory()).flatMap((p) => [join(root, 'projects', p.name, `${id}.jsonl`), join(root, 'projects', p.name, id)]),
    join(root, 'session-env', id),
    join(root, 'file-history', id),
  ];
}

/**
 * Antigravity’s: its conversation, its lock, and the two folders it keeps for itself in the session’s folder in `brain`.
 * Anything else there is the agent’s own, which may write to it without asking: documents, and files in `scratch`.
 * @param {string} root @param {string} id
 */
const agyFiles = (root, id) => [
  ...['.db', '.db-wal', '.db-shm'].map((end) => join(root, 'conversations', `${id}${end}`)),
  ...['.system_generated', '.user_uploaded'].map((name) => join(root, 'brain', id, name)),
  join(root, 'presence', `${id}.lock`),
];

/**
 * Removes a folder that holds no file at any depth, and says whether it went. It deletes no file, one written meanwhile
 * included, since rmdir refuses; a link counts as one, and isn’t followed. @param {string} dir @returns {Promise<boolean>}
 */
export async function removeEmpty(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) if (!e.isDirectory() || !(await removeEmpty(join(dir, e.name)))) return false;
  await rmdir(dir);
  return true;
}

/** Codex deletes its own. @param {string} bin @param {string} id @param {NodeJS.ProcessEnv} env @param {typeof execFile} run @returns {Promise<void>} */
const codexDelete = (bin, id, env, run) =>
  new Promise((done, failed) => {
    const child = run(bin, ['delete', '--force', id], { env, timeout: DELETE_MS }, (e, _out, err) =>
      e ? failed(new Error(String(err).trim().split('\n').at(-1) || e.message)) : done(),
    );
    child.stdin?.end();
  });

/**
 * Deletes a harness’s record of one session. One that’s already gone is no error, except for Codex, which says the same
 * of any it can’t delete. Gives the folder that stays because the agent’s own files are in it, or null.
 * @param {{ harness: string, session: string, home: string, env: NodeJS.ProcessEnv, codex?: string | null, run?: typeof execFile }} o
 *   env: the environment the harness ran with, which may name Claude Code’s folder
 */
export async function dropRecord({ harness, session, home, env, codex, run = execFile }) {
  if (!RECORDED.includes(harness) || !SESSION_RE.test(session)) throw new Error(`Postbox can’t tell what ${harness} keeps of that session`);
  if (harness === 'codex') {
    if (!codex) throw new Error('Codex isn’t there');
    await codexDelete(codex, session, env, run);
    return null;
  }
  const agy = harness === 'antigravity-cli' ? join(home, '.gemini', 'antigravity-cli') : null;
  const files = agy ? agyFiles(agy, session) : await claudeFiles(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), session);
  for (const f of files) await rm(f, { recursive: true, force: true });
  if (!agy) return null;
  const own = join(agy, 'brain', session);
  const gone = await removeEmpty(own).catch((e) => e.code === 'ENOENT');
  return gone ? null : own;
}
