// A Postbox of its own on one harness, for the live harness checks (tools/harness-checks.mjs): a fresh data folder and a
// small project in a temp folder, its agents’ streams recorded, and no way to the person’s GitHub (github-guard.mjs). It
// starts in this process, so a check can say what a person says and read what Postbox recorded, with no page.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { noGithubEnv } from '../uat/github-guard.mjs';
import { withheldEnv } from '../uat/passed-env.mjs';
import { talk } from './talk.mjs';

/** The harnesses the checks run on, each with its low tier model and where its raw stream is recorded. */
export const HARNESSES = Object.freeze({
  'claude-code': { name: 'Claude Code', model: 'claude-haiku-5-5', record: 'POSTBOX_CLAUDE_RECORD' },
  codex: { name: 'Codex', model: 'gpt-6-luna', record: 'POSTBOX_CODEX_RECORD' },
  'antigravity-cli': { name: 'Antigravity', model: 'gemini-4-hydrogen-medium', record: 'POSTBOX_AGY_RECORD' },
});

const pause = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** The project the agents work in: three short files, committed, with no remote. @param {string} folder */
function project(folder) {
  mkdirSync(folder);
  for (const [name, lines] of [
    ['a.txt', 7],
    ['b.txt', 8],
    ['c.txt', 9],
  ])
    writeFileSync(join(folder, String(name)), 'a line\n'.repeat(Number(lines)));
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync('git', ['-c', 'user.name=Robin', '-c', 'user.email=robin@example.invalid', ...args], { cwd: folder });
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'Three files');
}

/** A conversation’s threads and what they hold, as a check left them, for whoever reads its result. @param {any} app @param {string} threadId */
const heldIn = ({ store, rt }, threadId) =>
  rt.threads.conversationThreads(threadId).map((/** @type {string} */ id) => ({ items: store.items(id), work: rt.ledger.entries(id) }));

class Room {
  /** @param {{ harness: keyof typeof HARNESSES | 'kiro-cli', model: string, dir: string, base: string, open: (fresh: boolean) => Promise<any> }} o */
  constructor({ harness, model, dir, base, open }) {
    Object.assign(this, { harness, model, dir, base, open });
    this.harness = harness;
    this.folder = join(base, 'project');
    this.streams = join(dir, 'streams', harness);
    this.made = 0;
    /** @type {string[]} the conversations since the last end() */
    this.threads = [];
    /** @type {any} */
    this.app = null;
  }
  get rt() {
    return this.app.rt;
  }
  get store() {
    return this.app.store;
  }

  /** A conversation with agents of its own, all on this harness. @param {Record<string, any>[]} agents what differs from an agent in Auto with Shell and Web */
  conversation(...agents) {
    const usual = { backend: this.harness, model: this.model, effort: 'medium', permissionMode: 'auto', tools: ['shell', 'web.fetch'] };
    const personas = (agents.length ? agents : [{}]).map((a) => this.rt.createPersona({ handle: `agent${++this.made}`, ...usual, ...a }));
    const thread = this.rt.createThread({ projectId: 'checks', title: `Check ${this.made}`, personaIds: personas.map((p) => p.id) });
    this.threads.push(thread.id);
    return talk(
      this,
      thread.id,
      personas.map((p) => p.handle),
    );
  }

  /** A file the person attaches, as the page’s upload leaves it. @param {string} name @param {string} type @param {Buffer} bytes */
  async upload(name, type, bytes) {
    const { sha256 } = await this.rt.blobs.put(bytes);
    const id = `fi_check${++this.made}`;
    this.store.emit('file', { id, name, type, size: bytes.length, sha256, at: Date.now() });
    return { kind: 'file', fileId: id, name };
  }

  /** The session as the page sees it while its turn runs. @param {string} id */
  liveSession(id) {
    return this.liveFields(this.rt, this.rt.running.turnOf(id));
  }

  /** Postbox stops and starts again on the same data, as after an update or a crash the person didn’t notice. */
  async restart() {
    await this.app?.close();
    this.app = await this.open(false);
  }

  /** What the harness itself sent since `from`, as text: whether the agent even tried a thing is there. @param {number} from */
  stream(from) {
    const files = readdirSync(this.streams, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    const since = files.map((f) => join(f.parentPath, f.name)).filter((f) => Number(/(\d{13})-[^/]*$/.exec(f)?.[1] ?? Infinity) >= from);
    return since.map((f) => readFileSync(f, 'utf8')).join('\n');
  }

  /**
   * Ends a try: stops what still works, so it can’t hold up the next, and keeps what its conversations hold.
   * @param {string} name
   */
  async end(name) {
    const { running } = this.rt;
    for (const turn of running.all()) this.rt.requestStop(turn.sessionId, { jobs: 'stop' });
    for (let i = 0; i < 300 && (running.all().length || running.exiting.size); i++) await pause(100);
    const held = this.threads.flatMap((id) => heldIn(this.app, id));
    this.threads = [];
    mkdirSync(join(this.dir, 'conversations'), { recursive: true });
    writeFileSync(join(this.dir, 'conversations', `${this.harness}-${name}.json`), `${JSON.stringify(held, null, 1)}\n`);
  }

  async close() {
    await this.app.close();
    rmSync(this.base, { recursive: true, force: true });
  }
}

/**
 * Starts one. `dir` is the run’s folder, where the streams and conversations stay; everything else goes with close().
 * @param {{ harness: keyof typeof HARNESSES | 'kiro-cli', model?: string, port: number, dir: string, info?: { name: string, model: string, record: string } }} o
 */
export async function openRoom({ harness, model, port, dir, info }) {
  const backend = info ?? HARNESSES[harness];
  if (!backend) throw new Error(`No harness information for ${harness}.`);
  const modelName = model ?? backend.model;
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'postbox-harness-')));
  const streams = join(dir, 'streams', harness);
  mkdirSync(streams, { recursive: true });
  for (const name of Object.keys(withheldEnv({}, process.env))) delete process.env[name];
  Object.assign(process.env, noGithubEnv({}, dir), { [backend.record]: streams });
  // After the environment is set, which Postbox and its adapters read as they load.
  const { start } = await import('../../server/index.mjs');
  const { liveFields } = await import('../../server/live-buffer.mjs');
  const room = new Room({ harness, model: modelName, dir, base, open: (fresh) => start({ port, dataDir: join(base, 'data'), quiet: true, fresh }) });
  room.liveFields = liveFields;
  project(room.folder);
  room.app = await room.open(true);
  room.store.emit('project', { id: 'checks', name: 'Checks', folder: room.folder });
  return room;
}
