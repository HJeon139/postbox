// This module is an in-process stand-in for the host daemon (#120), speaking shared/remote-protocol.mjs over a pair of
// streams, so the SSH transport and the remote process test without a host. Every message it reads or sends goes
// through the protocol’s validators, so a test that passes here sends what the real daemon accepts. createFakeDaemon’s
// options and methods say what a test can do; the protocol’s side of it is fake-daemon-handlers.mjs, and readMessages
// is fake-daemon-reader.mjs’s.

import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { createMessageReader, HARNESSES } from '../shared/remote-protocol.mjs';
import { close, fail, finish, followers, HANDLERS, hello, key, makeTurn, push, send, sendEnded, sendLine, size } from './fake-daemon-handlers.mjs';

export { readMessages } from './fake-daemon-reader.mjs';

const FIXTURES = new URL('./fixtures/claude-code/', import.meta.url);

/** A token the fake accepts unless given another. */
export const FAKE_TOKEN = 'fake-token-0123456789abcdefghijklmnop';

/**
 * A recorded Claude Code stream’s lines, without their \n: permission-allow.jsonl by default (claude 2.1.296).
 * @param {string} [name]
 */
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
 * A fake daemon, with its first connection open.
 * lint-allow comment-length: createFakeDaemon’s fifteen options, one entry of interface each
 * @param {object} [opts]
 * @param {string} [opts.token]  the token its hello takes: FAKE_TOKEN by default
 * @param {string[]} [opts.lines]  what each started turn’s out.jsonl holds, at the byte offsets the real one would
 *   have: fixtureLines() by default
 * @param {boolean} [opts.autoEnd]  a started turn has already exited with `exit` (true by default); false keeps it
 *   running until end() or a stop
 * @param {{ code: number | null, signal: string | null }} [opts.exit]  how a turn ends by itself: code 0 by default
 * @param {{ code: number | null, signal: string | null } | null} [opts.stopExit]  how a stopped turn ends (SIGINT by
 *   default), or null for one that hears the stop and runs on until end(), as a turn handling its SIGINT in its own
 *   time does (#1680)
 * @param {string} [opts.home]  the home folder its welcome gives
 * @param {() => number} [opts.now]  its clock, fixed by default
 * @param {string[]} [opts.harnesses]  the harnesses the host has: all of them by default
 * @param {{ code: string, message: string }[]} [opts.problems]  the problems its welcome lists
 * @param {('out' | 'in')[]} [opts.holdCaughtUp]  logs whose `caught-up` a read holds until caughtUp(), so lines can
 *   arrive between a read’s first pass and it
 * @param {(argv: string[]) => { code: number | null } | Promise<{ code: number | null }>} [opts.check]  how the host’s
 *   signInCheck exits, given the argv hello sent: exit 0 by default; a promise holds the answer
 * @param {'removed' | 'refuse' | 'silent' | 'drop'} [opts.remove]  how `remove` goes: removed (the default), as the
 *   real daemon’s (turns stopped, `removed`, closed); refuse, the daemon’s error when it won’t delete the folder;
 *   silent, no answer; or drop, the connection ends first
 * @param {boolean} [opts.callLines]  a prompt for a call recorded in permission-subagent.jsonl comes after that call’s
 *   line, once a turn, as the CLI asks (#353); false by default
 * @param {boolean} [opts.keepsJobs]  its welcome says it keeps a stopped turn’s background jobs (#1614): true by
 *   default
 * @param {SignInsHow | (() => SignInsHow)} [opts.signins]  how `signins` is answered (#1608): each harness the host has
 *   signed in, but as this says per harness; refuse, as a daemon from before it; or silent, not at all. A function says
 *   it afresh at each asking
 * @typedef {Record<string, { state: string, method?: string, expiresAt?: number | null }> | 'refuse' | 'silent'} SignInsHow
 */
export function createFakeDaemon(opts = {}) {
  const d = fakeState(opts);
  connect(d);
  return Object.assign(
    {
      /** The current connection, as an ssh child’s: Postbox writes to stdin and reads stdout. */
      get stdin() {
        return d.current.stdin;
      },
      get stdout() {
        return d.current.stdout;
      },
      /**
       * A new connection beside the current one, as a reconnect makes, which becomes the current one. Returns its
       * { stdin, stdout }.
       */
      connect: () => connect(d),
      /** Ends the current connection, as a dropped SSH session does; turns go on. */
      drop() {
        close(d, d.current);
      },
      // What happened, to assert on: what it read and sent, the lines it refused, its turns, and the turns it was told
      // to stop.
      received: d.received,
      sent: d.sent,
      errors: d.errors,
      turns: d.turns,
      stops: d.stops,
      /** What a turn started from now on prints. @param {string[]} lines */
      set lines(lines) {
        d.lines = lines;
      },
      /** How a turn stopped from now on ends, as opts.stopExit. @param {{ code: number | null, signal: string | null } | null} how */
      set stopExit(how) {
        d.stopExit = how;
      },
      jobsKept: d.jobsKept,
      jobsEnded: d.jobsEnded,
      // The answers and replies Postbox sent it, and each signInCheck a `check` ran, as the argv its connection’s hello
      // sent.
      answers: d.answers,
      replies: d.replies,
      checks: d.checks,
      /** How many `remove`s it was sent. */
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
    /** A new out.jsonl line, sent to whoever follows the turn. @param {string} turn @param {string} text */
    append(turn, text) {
      const t = need(d, turn);
      const l = push(t.out, text);
      for (const c of followers(d, turn, 'out')) sendLine(d, c, t, 'out', l);
    },
    /**
     * A new in.jsonl line, a write the daemon made or one a test plays late, sent to followers.
     * @param {string} turn @param {string} text
     */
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
    /**
     * The harness exits: exit.json, then `ended` to followers.
     * @param {string} turn @param {{ code: number | null, signal: string | null }} [how]
     */
    end(turn, how = d.exit) {
      finish(d, need(d, turn), how);
    },
    /**
     * The runner is gone with no exit.json, as after a reboot or a SIGKILL: `ended` with exit null.
     * @param {string} turn @param {{ unkilled?: boolean }} [o]  unkilled: its process there wouldn’t stop (#872)
     */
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
    /**
     * A shim’s tool call, queued or asked, sent to the driver: its ID. A shim picks IDs per turn, so two turns may use
     * the same one: the fake keys what waits by (turn, id), as the real daemon does.
     * @param {string} turn @param {string} name @param {object} args
     * @param {string} [id]  the shim’s ID; a fresh one by default
     */
    tool(turn, name, args, id = `tool-${++d.ids}`) {
      if (d.tools.has(key(turn, id))) throw new Error(`The fake daemon already has tool call ${id} for turn ${turn}.`);
      d.tools.set(key(turn, id), { turn, id, name, args });
      toDriver(d, (c) => send(d, c, 'tool', { turn, id, name, args }));
      return id;
    },
    /**
     * A shim’s permission prompt, sent to the driver: its ID. The request is FIXTURE_PROMPT by default.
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
