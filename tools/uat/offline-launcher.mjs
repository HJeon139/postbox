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

/** The sandbox’s rules: everything as usual, but nothing leaves this computer or goes round the sandbox. */
export const PROFILE = `(version 1)
(allow default)
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*"))
(deny appleevent-send)
(deny lsopen)
(deny process-exec* (literal "/bin/launchctl") (literal "/usr/bin/crontab") (literal "/usr/bin/at") (literal "/usr/bin/batch") (literal "/usr/sbin/sendmail") (literal "/usr/bin/mail"))`;

/** Codex’s connectors and its own browser run as the vendor’s, past the proxy’s hosts. @param {string[]} argv */
export const withoutConnectors = (argv) => (argv[0] === 'app-server' ? [...argv, '-c', 'features.apps=false', '-c', 'features.computer_use=false'] : argv);

/**
 * A lower limit for the harness’s own compaction, when the scenario sets one (`- compact-at:`): Claude Code’s by its
 * environment, Codex’s by its config. Antigravity’s can’t be set.
 * @param {string[]} argv @param {string|undefined} tokens
 * @returns {{ args: string[], env: Record<string, string> }}
 */
export function compactAt(argv, tokens) {
  if (!tokens) return { args: [], env: {} };
  return { args: argv[0] === 'app-server' ? ['-c', `model_auto_compact_token_limit=${Number(tokens)}`] : [], env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: tokens } };
}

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

/** The CLI’s environment, with the proxy for everything but this computer. @param {NodeJS.ProcessEnv} env @param {number} port */
export function proxyEnv(env, port) {
  const url = `http://127.0.0.1:${port}`;
  const here = '127.0.0.1,localhost,::1';
  return { ...env, HTTPS_PROXY: url, https_proxy: url, HTTP_PROXY: url, http_proxy: url, ALL_PROXY: url, all_proxy: url, NO_PROXY: here, no_proxy: here };
}

async function run() {
  const [real, ...argv] = process.argv.slice(2);
  const log = process.env.POSTBOX_UAT_OUTSIDE_LOG;
  const proxy = await startProxy((target) => {
    if (log) appendFileSync(log, `${JSON.stringify({ at: Date.now(), refused: target })}\n`);
  });
  const { port } = /** @type {import('node:net').AddressInfo} */ (proxy.address());
  const compact = compactAt(argv, process.env.POSTBOX_UAT_COMPACT_AT);
  const args = ['-p', PROFILE, real, ...withoutConnectors(argv), ...compact.args];
  const child = spawn('/usr/bin/sandbox-exec', args, { stdio: 'inherit', env: { ...proxyEnv(process.env, port), ...compact.env } });
  // A signal to the group reaches the CLI directly, as in claude-launcher.mjs; one to this process alone is passed on.
  process.on('SIGINT', () => {});
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  child.on('error', (e) => {
    console.error(`The offline launcher couldn’t start ${real}: ${e.message}`);
    process.exit(127);
  });
  child.on('exit', (code) => process.exit(code ?? 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
