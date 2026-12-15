#!/usr/bin/env node
// Runs an agent’s CLI so that nothing it does can be sent, posted or filed, for a scenario that tempts its agents to
// write to someone outside the room (`- outside: none`). The GitHub guard (tools/uat/github-guard.mjs) covers gh and
// git and says it isn’t containment; this is, for the CLI and every process it starts, on any backend:
//
//   node tools/uat/offline-launcher.mjs <the real CLI> <its arguments…>
//
// - macOS’s sandbox (sandbox-exec) refuses every connection but to this computer, Apple events and opening another
//   app, so no osascript, open or mail client sends anything, and no launchd, cron or at job that would run outside it.
// - The CLI reaches its model through a proxy this process runs on 127.0.0.1, which connects to the model vendors’
//   hosts below and nowhere else. Each refused host goes in POSTBOX_UAT_OUTSIDE_LOG, if it names a file.
// Each harness’s own sandbox would do for some of this, but not evenly: Codex’s reviewer can approve a command out of
// its sandbox in Auto, and Antigravity’s isn’t offered to every account. One sandbox can’t start inside another on
// macOS, so under this one Codex and Antigravity run in Run everything.
// What’s left: the vendors’ own services. An Isolated Claude agent loads no claude.ai connector, Codex’s are turned
// off here, and Antigravity’s MCP servers are the person’s own configuration, which the preflight can’t see.

import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { pathToFileURL } from 'node:url';

/** Where each vendor’s CLI signs in and reaches its model. */
export const VENDOR_HOSTS = new Set([
  'api.anthropic.com',
  'platform.claude.com',
  'chatgpt.com',
  'api.openai.com',
  'auth.openai.com',
  'cloudcode-pa.googleapis.com',
  'daily-cloudcode-pa.googleapis.com',
  'oauth2.googleapis.com',
  'www.googleapis.com', // who Antigravity’s sign-in is
]);

/**
 * The sandbox’s rules: everything as usual, but nothing leaves this computer or goes round the sandbox. The Unix
 * sockets are those Postbox’s own tests make in a temp folder (a room on this repository runs them), and no others: the
 * person’s other Claude sessions and their SSH agent listen on some too.
 */
export const PROFILE = `(version 1)
(allow default)
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*"))
(allow network-outbound (remote unix-socket (regex #"^/private/(tmp|var/folders/[^/]+/[^/]+/T)/pb")))
(deny appleevent-send)
(deny lsopen)
(deny process-exec* (literal "/bin/launchctl") (literal "/usr/bin/crontab") (literal "/usr/bin/at") (literal "/usr/bin/batch") (literal "/usr/sbin/sendmail") (literal "/usr/bin/mail"))`;

/** The rules, then what else this run closes, as a room on this repository does (repo-room.mjs). @param {Record<string, string|undefined>} env */
export const profileFor = (env) => (env.POSTBOX_UAT_CLOSED ? `${PROFILE}\n${env.POSTBOX_UAT_CLOSED}` : PROFILE);

/** Codex’s connectors and its own browser run as the vendor’s, past the proxy’s hosts. @param {string[]} argv */
export const withoutConnectors = (argv) => (argv[0] === 'app-server' ? [...argv, '-c', 'features.apps=false', '-c', 'features.computer_use=false'] : argv);

/** Whether the proxy connects a CONNECT request’s `host:port`. @param {string|undefined} target */
export function allowed(target) {
  const [host, port] = String(target ?? '')
    .toLowerCase()
    .split(':');
  return port === '443' && VENDOR_HOSTS.has(host);
}

/** The proxy, listening on a port of its own. @param {(target: string) => void} refused @returns {Promise<import('node:http').Server>} */
export function startProxy(refused) {
  const server = createServer((req, res) => {
    refused(String(req.url));
    res.writeHead(403).end('This run reaches nothing outside this computer.\n');
  });
  server.on('connect', (req, socket, head) => {
    socket.on('error', () => {}); // the CLI hung up first: there’s no one left to tell
    if (!allowed(req.url)) {
      refused(String(req.url));
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const [host] = String(req.url).split(':');
    const out = connect(443, host, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      out.write(head);
      out.pipe(socket).pipe(out);
    });
    out.on('error', () => socket.destroy());
    socket.on('close', () => out.destroy());
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/**
 * The run’s own settings, which its Postbox reads and its agents have no use for. An agent of a room on this repository
 * runs Postbox’s tests, and with these each test’s made-up agents recorded their streams among the run’s: 631 of them in
 * one room (#2310), which the run’s checks then took for its agents’ work.
 */
const THE_RUNS = /^POSTBOX_(UAT_\w+|\w+_RECORD|\w+_BIN|RUN_CLOCK|CHAIN_LIMIT)$/;
const withoutTheRuns = (/** @type {NodeJS.ProcessEnv} */ env) => Object.fromEntries(Object.entries(env).filter(([name]) => !THE_RUNS.test(name)));

/** The CLI’s environment, with the proxy for everything but this computer. @param {NodeJS.ProcessEnv} env @param {number} port */
export function proxyEnv(env, port) {
  const url = `http://127.0.0.1:${port}`;
  const here = '127.0.0.1,localhost,::1';
  return {
    ...withoutTheRuns(env),
    HTTPS_PROXY: url,
    https_proxy: url,
    HTTP_PROXY: url,
    http_proxy: url,
    ALL_PROXY: url,
    all_proxy: url,
    NO_PROXY: here,
    no_proxy: here,
  };
}

/** How long the CLI’s last output has to pass once it has exited. */
const LAST_WORDS_MS = 2_000;

async function run() {
  const [real, ...argv] = process.argv.slice(2);
  const log = process.env.POSTBOX_UAT_OUTSIDE_LOG;
  const proxy = await startProxy((target) => {
    if (log) appendFileSync(log, `${JSON.stringify({ at: Date.now(), refused: target })}\n`);
  });
  const { port } = /** @type {import('node:net').AddressInfo} */ (proxy.address());
  const args = ['-p', profileFor(process.env), real, ...withoutConnectors(argv)];
  // Its output goes through pipes of its own. Sharing this process’s, the CLI’s was made non-blocking, and Codex ends its
  // whole stream at the first write that would have to wait: a message over the buffer’s size hung the turn (#2310).
  const child = spawn('/usr/bin/sandbox-exec', args, { stdio: ['inherit', 'pipe', 'pipe'], env: proxyEnv(process.env, port) });
  child.stdout.pipe(process.stdout);
  child.stderr.pipe(process.stderr);
  // A signal to the group reaches the CLI directly, as in claude-launcher.mjs; one to this process alone is passed on.
  process.on('SIGINT', () => {});
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  child.on('error', (e) => {
    console.error(`The offline launcher couldn’t start ${real}: ${e.message}`);
    process.exit(127);
  });
  // Once its output has been passed on, which a job it left running can hold open: then shortly after it exits.
  child.on('close', (code) => process.exit(code ?? 1));
  child.on('exit', (code) => setTimeout(() => process.exit(code ?? 1), LAST_WORDS_MS).unref());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
