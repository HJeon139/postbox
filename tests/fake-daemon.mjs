// In-process stand-in for the host daemon (#120), speaking shared/remote-protocol.mjs over PassThrough streams with
// full protocol validation. Replays tests/fixtures/claude-code/permission-allow.jsonl (claude 2.1.296) and
// permission-prompts.json by default; protocol handlers live in fake-daemon-handlers.mjs and readMessages in
// fake-daemon-reader.mjs.

import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { createMessageReader, HARNESSES } from '../shared/remote-protocol.mjs';
import { close, fail, finish, followers, HANDLERS, hello, key, makeTurn, push, send, sendEnded, sendLine, size } from './fake-daemon-handlers.mjs';

export { readMessages } from './fake-daemon-reader.mjs';

const FIXTURES = new URL('./fixtures/claude-code/', import.meta.url);

/** A token the fake accepts unless given another. */
export const FAKE_TOKEN = 'fake-token-0123456789abcdefghijklmnop';

/** A recorded Claude Code stream’s lines, without their \n. @param {string} [name] */
export function fixtureLines(name = 'permission-allow') {
  return readFileSync(new URL(`${name}.jsonl`, FIXTURES), 'utf8')
    .split('\n')
    .slice(0, -1);
}

/** The permission_prompt arguments Claude Code sent, recorded (permission-prompts.json): its own call’s, then its subagent’s. */
export const FIXTURE_PROMPTS = JSON.parse(readFileSync(new URL('permission-prompts.json', FIXTURES), 'utf8')).prompts;
export const FIXTURE_PROMPT = FIXTURE_PROMPTS[0];
const CALLS = fixtureLines('permission-subagent').filter((l) => l.startsWith('{"type":"assistant"'));
/** The recorded line of the call a prompt asks about, the assistant message with its whole tool_use, if it’s recorded. */
export const callLine = (request) => (typeof request?.tool_use_id === 'string' && CALLS.find((l) => l.includes(`"id":"${request.tool_use_id}"`))) || null;

/**
 * @typedef {import('./fake-daemon-handlers.mjs').Line} Line
 * @typedef {import('./fake-daemon-handlers.mjs').FakeTurn} FakeTurn
 * @typedef {import('./fake-daemon-handlers.mjs').Conn} Conn
 * @typedef {import('./fake-daemon-handlers.mjs').FakeState} FakeState
 */

/**
 * Creates a fake host daemon wired to a fresh PassThrough connection. Set `autoEnd: false` to keep started turns open
 * until `end()` or stop, `stopExit: null` for a turn that ignores stop until `end()` (#1680), `holdCaughtUp` to pause
 * `caught-up` until `caughtUp()`, and `callLines: true` to emit a recorded call line before its prompt (#353).
 * @param {{ token?: string, lines?: string[], autoEnd?: boolean, exit?: { code: number | null, signal: string | null },
 *           stopExit?: { code: number | null, signal: string | null } | null, home?: string, now?: () => number,
 *           harnesses?: string[], problems?: { code: string, message: string }[], holdCaughtUp?: ('out' | 'in')[],
 *           check?: (argv: string[]) => { code: number | null } | Promise<{ code: number | null }>,
 *           remove?: 'removed' | 'refuse' | 'silent' | 'drop', callLines?: boolean,
 *           keepsJobs?: boolean, signins?: SignInsHow | (() => SignInsHow) }} [opts]
 * @typedef {Record<string, { state: string, method?: string, expiresAt?: number | null }> | 'refuse' | 'silent'} SignInsHow
 */
export function createFakeDaemon(opts = {}) {
  const d = fakeState(opts);
  connect(d);
  return Object.assign(
    {
      get stdin() {
        return d.current.stdin;
      },
      get stdout() {
        return d.current.stdout;
      },
      connect: () => connect(d),
      drop() {
        close(d, d.current);
      },
      received: d.received,
      sent: d.sent,
      errors: d.errors,
      turns: d.turns,
      stops: d.stops,
      /** What a turn started from now on prints. @param {string[]} lines */
      set lines(lines) {
        d.lines = lines;
      },
      jobsKept: d.jobsKept,
      jobsEnded: d.jobsEnded,
      answers: d.answers,
      replies: d.replies,
      checks: d.checks,
      get removes() {
        return d.removes;
      },
      /** What’s still waiting for Postbox, as (turn, id) pairs. */
      get queued() {
        return {
          tools: [...d.tools.values()].map(({ turn, id }) => ({ turn, id })),
          prompts: [...d.prompts.values()].map(({ turn, id }) => ({ turn, id })),
        };
      },
    },
    turnMethods(d),
    shimMethods(d),
  );
}

/** @param {Parameters<typeof createFakeDaemon>[0]} [opts] @returns {FakeState} */
function fakeState({
  token = FAKE_TOKEN,
  lines = fixtureLines(),
  autoEnd = true,
  exit = { code: 0, signal: null },
  stopExit = { code: null, signal: 'SIGINT' },
  home = '/home/user',
  now = () => 1_760_000_000_000,
  harnesses = [...HARNESSES],
  problems = [],
  holdCaughtUp = [],
  check = () => ({ code: 0 }),
  remove: removing = 'removed',
  callLines = false,
  signins = {},
  keepsJobs = true,
} = {}) {
  return {
    callLines,
    signins,
    token,
    lines,
    autoEnd,
    exit,
    stopExit,
    home,
    now,
    harnesses,
    problems,
    holdCaughtUp,
    check,
    removing,
    turns: new Map(),
    pending: new Map(),
    tools: new Map(),
    prompts: new Map(),
    answers: [],
    replies: [],
    received: [],
    sent: [],
    errors: [],
    stops: [],
    jobsKept: new Map(),
    jobsEnded: new Set(),
    keepsJobs,
    checks: [],
    removes: 0,
    ids: 0,
    conns: new Set(),
    driver: null,
    current: /** @type {any} */ (null),
  };
}

/** A new connection beside the current one, which becomes the current one. @param {FakeState} d */
function connect(d) {
  /** @type {Conn} */
  const c = { stdin: new PassThrough(), stdout: new PassThrough(), ready: false, closed: false, follows: new Map() };
  const reader = createMessageReader('postbox-to-daemon', {
    onMessage(m) {
      d.received.push(m);
      if (m.type === 'hello') return hello(d, c, m);
      if (!c.ready) return fail(d, c, 'not-ready', 'Say hello with the host’s token first.', m.type);
      HANDLERS[m.type](d, c, m);
    },
    onError(e) {
      d.errors.push(e);
      fail(d, c, 'bad-message', e.message);
    },
  });
  c.stdin.on('data', (b) => reader.push(b));
  c.stdin.on('end', () => {
    reader.end();
    close(d, c);
  });
  d.conns.add(c);
  d.current = c;
  return { stdin: c.stdin, stdout: c.stdout };
}

/** @param {FakeState} d @param {string} turn */
function need(d, turn) {
  const t = d.turns.get(turn);
  if (!t) throw new Error(`The fake daemon has no turn ${turn}.`);
  return t;
}

/** @param {FakeState} d @param {(c: Conn) => void} fn */
const toDriver = (d, fn) => d.driver && !d.driver.closed && fn(d.driver);

/** What a test does to the fake’s turns. @param {FakeState} d */
function turnMethods(d) {
  return {
    /**
     * A turn already on the host: running, ended (with `exit`) or interrupted.
     * @param {string} turn @param {{ harness?: string, stdin?: string, lines?: string[], exit?: { code: number | null, signal: string | null } | null, interrupted?: boolean }} [o]
     */
    addTurn(turn, { harness = 'claude-code', stdin = 'file', lines: l = d.lines, exit: e = null, interrupted = false } = {}) {
      const t = makeTurn(d, turn, harness, stdin, l);
      if (e) t.exit = { code: e.code, signal: e.signal, at: d.now() };
      t.interrupted = interrupted;
      return t;
    },
    /** @param {string} turn @param {string} text */
    append(turn, text) {
      const t = need(d, turn);
      const l = push(t.out, text);
      for (const c of followers(d, turn, 'out')) sendLine(d, c, t, 'out', l);
    },
    /** @param {string} turn @param {string} text */
    appendIn(turn, text) {
      const t = need(d, turn);
      const l = push(t.in, text);
      for (const c of followers(d, turn, 'in')) sendLine(d, c, t, 'in', l);
    },
    /** Sends the `caught-up` a read held back (holdCaughtUp), at the log’s size now. @param {string} turn @param {'out' | 'in'} log */
    caughtUp(turn, log) {
      const t = need(d, turn);
      for (const c of d.conns) {
        const i = (c.held ?? []).findIndex((h) => h.turn === turn && h.log === log);
        if (i === -1) continue;
        c.held.splice(i, 1);
        send(d, c, 'caught-up', { turn, log, size: size(log === 'in' ? t.in : t.out) });
      }
    },
    /** @param {string} turn @param {{ code: number | null, signal: string | null }} [how] */
    end(turn, how = d.exit) {
      finish(d, need(d, turn), how);
    },
    /** @param {string} turn @param {{ unkilled?: boolean }} [o]  unkilled: its process there wouldn’t stop (#872) */
    interrupt(turn, { unkilled = false } = {}) {
      const t = need(d, turn);
      if (t.exit || t.interrupted) return;
      t.interrupted = true;
      t.unkilled = unkilled;
      for (const c of followers(d, turn, 'out')) {
        sendEnded(d, c, t);
        c.follows.delete(`${turn}:out`);
      }
    },
  };
}

/** What a test has the fake’s shims do. @param {FakeState} d */
function shimMethods(d) {
  return {
    /** @param {string} turn @param {string} name @param {object} args @param {string} [id]  the shim’s ID; a fresh one by default */
    tool(turn, name, args, id = `tool-${++d.ids}`) {
      if (d.tools.has(key(turn, id))) throw new Error(`The fake daemon already has tool call ${id} for turn ${turn}.`);
      d.tools.set(key(turn, id), { turn, id, name, args });
      toDriver(d, (c) => send(d, c, 'tool', { turn, id, name, args }));
      return id;
    },
    /**
     * @param {string} turn @param {object} [request] @param {string} [id]  the shim’s ID; a fresh one by default
     * @param {string} [entry]  the daemon’s own ID for its record of the prompt; a fresh one by default
     */
    prompt(turn, request = FIXTURE_PROMPT, id = `prompt-${++d.ids}`, entry = `entry-${++d.ids}`) {
      if (d.prompts.has(key(turn, id))) throw new Error(`The fake daemon already has prompt ${id} for turn ${turn}.`);
      const call = d.callLines ? callLine(request) : null;
      if (call && d.turns.has(turn) && !d.turns.get(turn).out.some((l) => l.text === call)) this.append(turn, call);
      d.prompts.set(key(turn, id), { turn, id, entry, request });
      toDriver(d, (c) => send(d, c, 'prompt', { id, turn, entry, request }));
      return id;
    },
    /**
     * The daemon couldn’t relay a turn left under an older Postbox (off), or its relay ended while it ran (lost, #759).
     * @param {string} turn @param {string} version @param {'off' | 'lost'} state
     */
    relay(turn, version, state) {
      toDriver(d, (c) => send(d, c, 'relay', { turn, version, state }));
    },
    /** The host denied a waiting prompt at permissionWaitMax. @param {string} turn @param {string} id */
    expire(turn, id) {
      if (!d.prompts.delete(key(turn, id))) throw new Error(`The fake daemon has no prompt ${id} for turn ${turn}.`);
      toDriver(d, (c) => send(d, c, 'prompt-expired', { id, turn, at: d.now() }));
    },
    /**
     * A waiting prompt ended, but the daemon couldn’t write that down (the broker’s endPrompt): Postbox hears an error
     * naming the prompt, not prompt-expired. @param {string} turn @param {string} id
     */
    expireUnrecorded(turn, id) {
      if (!d.prompts.delete(key(turn, id))) throw new Error(`The fake daemon has no prompt ${id} for turn ${turn}.`);
      toDriver(d, (c) =>
        send(d, c, 'error', { code: 'internal', re: 'prompt-expired', turn, id, message: `Couldn’t write down that prompt ${id} in turn ${turn} expired.` }),
      );
    },
  };
}
