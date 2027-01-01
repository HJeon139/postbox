// A host on this same computer (#2897), for a test or a live room that has no other machine: Postbox’s real install,
// connection, daemon, runner and shim, with only `ssh` replaced.
//
//   node tools/host-here.mjs <folder>
//
// <folder>/bin/ssh runs what Postbox sends one made-up destination in <folder>/h, the host’s home, and hands every other
// destination to the real ssh. Each harness runs there with the person’s own home folder, so its sign-in is never
// copied. What it can’t show: tests/uat/e2e/README.md, “A host on this computer”.

import { accessSync, constants, mkdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostVersion } from '../server/remote/host/paths.mjs';
import { hostPaths, TURN_FILES } from '../shared/remote-protocol.mjs';

/** The destination it answers. `.test` is never a real name (RFC 6761), so without this ssh it reaches nothing. */
export const HOST_HERE = 'host-here.test';
/** The harnesses a launcher is made for. Not kiro-cli: it reads Postbox’s agent file from its own home folder. */
const HARNESSES = ['claude', 'codex', 'agy'];
/** The longest path a Unix socket can have, on macOS and Linux, without its ending NUL. */
const SOCKET_MAX = process.platform === 'linux' ? 107 : 103;

/** @param {string} s */
const quoted = (s) => `'${s.replaceAll("'", "'\\''")}'`;

/** Where a program is on a PATH, or null. @param {string} name @param {string} path @param {string} [besides]  a folder to skip */
function onPath(name, path, besides) {
  for (const dir of path.split(delimiter)) {
    if (!dir.startsWith('/') || dir === besides) continue;
    try {
      accessSync(join(dir, name), constants.X_OK);
      if (statSync(join(dir, name)).isFile()) return join(dir, name);
    } catch {} // not in this folder: the next
  }
  return null;
}

/**
 * The `ssh`: a session to HOST_HERE gets its command run by sh in the host’s home, with the little an sshd gives one.
 * Postbox’s arguments end with `-- <destination> <command>` (server/remote/ssh-args.mjs).
 * @param {{ home: string, real: string }} o
 */
const sshScript = ({ home, real }) => `#!/bin/sh
# Made by tools/host-here.mjs: a host on this same computer. Every other destination goes to the real ssh.
mark='' to='' run=''
for arg; do
  mark=$to; to=$run; run=$arg
done
if [ "$mark" = -- ] && [ "$to" = ${HOST_HERE} ]; then
  cd ${quoted(home)} || exit 255
  exec /usr/bin/env -i HOME=${quoted(home)} USER="\${USER:-}" LOGNAME="\${LOGNAME:-}" TMPDIR="\${TMPDIR:-/tmp}" \\
    PATH=${quoted(`${home}/bin`)}:/usr/bin:/bin:/usr/sbin:/sbin /bin/sh -c "$run"
fi
exec ${quoted(real)} "$@"
`;

/**
 * Makes the host’s folder and its ssh. Run again on the same folder, it writes the same files and keeps the rest.
 * @param {string} folder
 * @param {{ path?: string, realHome?: string, programs?: Record<string, string | null> }} [o]
 *   path: the PATH to find ssh and the harnesses on, which the host’s login shell gets too; realHome: the home folder a
 *   harness runs with; programs: each harness’s program, by its name, in place of looking
 * @returns {{ name: string, home: string, bin: string, node: string, harnesses: string[] }}  node: the host’s nodePath setting
 */
export function makeHostHere(folder, { path = process.env.PATH ?? '', realHome = homedir(), programs } = {}) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const root = realpathSync.native(folder);
  const [home, bin] = [join(root, 'h'), join(root, 'bin')];
  const p = hostPaths(home, hostVersion());
  const longest = Math.max(...[p.turn('t'.repeat(36), TURN_FILES.socket), p.socket].map((s) => Buffer.byteLength(s)));
  if (longest > SOCKET_MAX)
    throw new Error(`${root} is ${longest - SOCKET_MAX} characters too long for the host’s sockets. Name a shorter folder, such as one in /tmp.`);
  const launchers = join(home, 'bin');
  for (const dir of [home, bin, launchers]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const write = (/** @type {string} */ file, /** @type {string} */ text, mode = 0o700) => writeFileSync(file, text, { mode });
  write(join(bin, 'ssh'), sshScript({ home, real: onPath('ssh', path, bin) ?? '/usr/bin/ssh' }));
  const found = programs ?? Object.fromEntries(HARNESSES.map((name) => [name, onPath(name, path, launchers)]));
  const harnesses = Object.keys(found).filter((name) => found[name]);
  for (const name of harnesses) write(join(launchers, name), `#!/bin/sh\nexec /usr/bin/env HOME=${quoted(realHome)} ${quoted(String(found[name]))} "$@"\n`);
  // Postbox’s shim is started by the harness, so it would look for its turn in the person’s home folder: this node, the
  // host’s nodePath, gives it the host’s. Nothing else an agent runs goes through it.
  const node = join(home, 'node-for-shim');
  const real = quoted(process.execPath);
  write(node, `#!/bin/sh\ncase "\${1:-}" in */server/remote/host/shim.mjs) HOME=${quoted(home)}; export HOME ;; esac\nexec ${real} "$@"\n`);
  rmSync(join(launchers, 'node'), { force: true });
  symlinkSync(process.execPath, join(launchers, 'node'));
  // The daemon asks the login shell for its PATH, and agents’ commands get it (server/remote/host/login-path.mjs).
  const profile = `export PATH=${quoted([launchers, path].join(delimiter))}\n`;
  for (const file of ['.profile', '.bash_profile', '.zprofile']) write(join(home, file), profile, 0o600);
  return { name: HOST_HERE, home, bin, node, harnesses };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2];
  if (!folder || folder.startsWith('-')) {
    console.error('Usage: node tools/host-here.mjs <folder>\nName a short folder of its own, such as /tmp/pb-host.');
    process.exit(2);
  }
  const host = makeHostHere(resolve(folder));
  console.log(`A host on this computer is ready: ${host.name}
Its home folder: ${host.home}
Harnesses it can run: ${host.harnesses.join(', ') || 'none found on your PATH'}

Start Postbox with its ssh first on the PATH:
  PATH=${quoted(host.bin)}:"$PATH" node server/index.mjs --port <yours> --data <a folder of your own>
Then, in Settings › Hosts, add ${host.name}, set Node’s path to ${host.node}, and choose Install…. Set an agent’s “Runs on” to it.`);
}
