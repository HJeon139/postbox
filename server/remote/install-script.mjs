// The two remote commands an install runs over ssh (designs/architecture/remote-hosts.md, “Installing the host code”):
// the install script, one line in single quotes, with the version as its $1, and the launcher’s `token`.
// lint-allow-file quotes: INSTALL_SCRIPT is a shell script, whose straight quotes are the shell’s.

import { REMOTE_DIR } from '../../shared/remote-protocol.mjs';
import { LOCK_OWNER } from './host/proc.mjs';
import { checkVersion, MANIFEST, NODE_PATH_FILE } from './install-bundle.mjs';
import { remoteCommand, sshArgs } from './ssh.mjs';

// The node check, for a host with neither sha256sum nor shasum: each manifest line’s hash against its file’s. It sits
// in the script’s double quotes, so its strings are template literals with escaped backquotes, and it has no $ or !.
const NODE_CHECK = [
  'const c=require(`node:crypto`),f=require(`node:fs`);let bad=0;',
  `for(const l of f.readFileSync(\`${MANIFEST}\`,\`utf8\`).split(String.fromCharCode(10))){`,
  'if(l.length==0)continue;const h=l.slice(0,64),p=l.slice(66);let s=``;',
  'try{s=c.createHash(`sha256`).update(f.readFileSync(p)).digest(`hex`)}catch{}',
  'if(s==h)continue;bad=1;console.log(p+`: FAILED`)}process.exit(bad)',
]
  .join('')
  .replaceAll('`', '\\`');

/** The longest a test-only pause waits for its path, in seconds: past any test’s timeout (#824). */
export const TEST_PAUSE_LIMIT_S = 300;

/**
 * The script’s `pause <path> <mark>`: with a path, it makes `<path>.<mark>` and waits until the path exists, for at most
 * `limitS` seconds; with none, it returns at once.
 */
export const pauseFunction = (limitS = TEST_PAUSE_LIMIT_S) =>
  `pause() { [ -n "$1" ] || return 0; : > "$1.$2"; pw=0; until [ -e "$1" ] || [ $pw -ge ${limitS} ]; do sleep 1; pw=$((pw+1)); done; };`;

/**
 * The install script, joined into one line. $1 is the version, which installCommand checks. Exit codes are install.mjs’s
 * SCRIPT_EXITS, and 75 (`busy` or `starting`); any other failure exits as set -e does, with the command’s own message
 * on stderr. `same` appends an x to each file it compares, since $(…) drops trailing new lines. What it refuses, when
 * it exits 75, when it replaces a version, how it holds the start lock, and what `takeb` and its last check do about
 * mv putting a folder inside one that’s there already: designs/architecture/remote-hosts.md, “Installing the host
 * code” and “Locks on the host”.
 */
export const INSTALL_SCRIPT = `
  set -eu;
  umask 077;
  v=$1;
  say() { printf "postbox install: %s\\n" "$1" >&2; };
  ${pauseFunction()}
  case $HOME in /*) ;; *) say "HOME is not an absolute path"; exit 78;; esac;
  r=$HOME/${REMOTE_DIR};
  d=$r/$v;
  b=.install-$v-$$;
  t=$r/$b;
  o=$r/.old-$v-$$;
  lk=$r/locks/$v.lock;
  h="";
  hb="";
  if [ -L "$r" ] || [ -L "$d" ] || [ -L "$r/locks" ]; then say "$r, $d or $r/locks is a symbolic link; Postbox installs only into real folders"; exit 77; fi;
  busy() { say "Postbox $v is running on this host with different code; stop its turns, then install again"; exit 75; };
  starting() { say "Postbox $v is starting on this host; install again in a moment"; exit 75; };
  field() { sed -n "s/.*.$1.:[^0-9A-Za-z]*\\([0-9A-Za-z.+-]*\\).*/\\1/p" "$2"; };
  live() {
  [ -f "$1" ] || return 1;
  j=$1;
  p=$(field pid "$j") || return 0;
  case $p in ""|0*|*[A-Za-z.+-]*) return 1;; esac;
  kill -0 "$p" 2>/dev/null || [ -d "/proc/$p" ] || return 1;
  if [ -r /proc/sys/kernel/random/boot_id ] && [ -r "/proc/$p/stat" ]; then :; else return 0; fi;
  [ "$(field bootId "$j")" = "$(cat /proc/sys/kernel/random/boot_id)" ] || return 1;
  s=$(cat "/proc/$p/stat") || return 0;
  s=\${s##*)};
  set -- $s;
  [ $# -ge 20 ] || return 0;
  shift 19;
  [ "$1" = "$(field startTime "$j")" ]; };
  me="{\\"pid\\":$$}";
  self() {
  [ -r /proc/sys/kernel/random/boot_id ] && [ -r "/proc/$$/stat" ] || return 0;
  s=$(cat "/proc/$$/stat") || return 0;
  s=\${s##*)};
  set -- $s;
  [ $# -ge 20 ] || return 0;
  shift 19;
  me="{\\"pid\\":$$,\\"bootId\\":\\"$(cat /proc/sys/kernel/random/boot_id)\\",\\"startTime\\":$1}"; };
  self;
  dead() { if [ -f "$1/${LOCK_OWNER}" ]; then if live "$1/${LOCK_OWNER}"; then return 1; fi; return 0; fi; [ -n "$(find "$1" -prune -mmin +1 2>/dev/null)" ]; };
  mine() { [ "$(cat "$1/${LOCK_OWNER}" 2>/dev/null)" = "$me" ] || [ -e "$1/.${LOCK_OWNER}.$$" ]; };
  drop() { if mine "$1"; then rm -rf "$1.free.$$"; mv "$1" "$1.free.$$" && rm -rf "$1.free.$$" || true; fi; };
  held() { for a in "$lk".break.gone.*; do [ -d "$a" ] || continue; mine "$a" && continue; dead "$a" || return 0; rm -rf "$a"; done; return 1; };
  takeb() { q=$lk.break.new.$$; rm -rf "$q"; if mkdir "$q" && printf "%s\\n" "$me" > "$q/${LOCK_OWNER}" && mv "$q" "$lk.break" 2>/dev/null && mine "$lk.break"; then held || return 0; dropb; return 1; fi; rm -rf "$q" "$lk.break/\${q##*/}"; return 1; };
  unb() { g=$lk.break.gone.$$; dead "$lk.break" || return 0; if [ -e "$g" ]; then dead "$g" || return 0; rm -rf "$g"; fi; mv "$lk.break" "$g" 2>/dev/null || return 0; if dead "$g"; then rm -rf "$g"; fi; };
  dropb() { g=$lk.break.gone.$$.f; if [ -e "$g" ] && dead "$g"; then rm -rf "$g"; fi; if [ -e "$g" ]; then :; elif mine "$lk.break"; then mv "$lk.break" "$g" 2>/dev/null || true; fi; for a in "$lk".break.gone.*; do if [ -d "$a" ] && mine "$a"; then rm -rf "$a"; fi; done; };
  clean() { cd /; rm -rf "$t"; if [ -n "$h" ]; then drop "$lk"; fi; if [ -n "$hb" ]; then dropb; fi; };
  trap clean EXIT;
  mkdir -p "$r";
  chmod 700 "$r";
  rm -rf "$t";
  mkdir "$t";
  tar -x -f - -C "$t" || { say "tar could not unpack the files"; exit 65; };
  cd "$t";
  n="";
  if [ -f ${NODE_PATH_FILE} ]; then n=$(cat ${NODE_PATH_FILE}); fi;
  if [ -z "$n" ]; then n=$(command -v node 2>/dev/null || true); fi;
  if command -v sha256sum >/dev/null 2>&1; then k=sha256sum;
  elif command -v shasum >/dev/null 2>&1; then k=shasum;
  elif [ -n "$n" ] && [ -x "$n" ]; then k=node;
  else say "found no sha256sum, shasum or node to check the files with"; exit 69; fi;
  out="";
  check() { case $k in
  sha256sum) out=$(sha256sum -c ${MANIFEST} 2>&1);;
  shasum) out=$(shasum -a 256 -c ${MANIFEST} 2>&1);;
  *) out=$("$n" -e "${NODE_CHECK}" 2>&1);; esac; };
  same() { [ -f "$2" ] && [ "$(cat "$1"; echo x)" = "$(cat "$2"; echo x)" ]; };
  if check; then :; else printf "%s\\n" "$out" | grep -v -e ": OK" >&2 || true; say "checksums did not match"; exit 66; fi;
  if [ -d "$d" ] && same ${MANIFEST} "$d/${MANIFEST}" && (cd "$d" && check); then
  if [ -f ${NODE_PATH_FILE} ]; then mv -f ${NODE_PATH_FILE} "$d/${NODE_PATH_FILE}"; else rm -f "$d/${NODE_PATH_FILE}"; fi;
  echo "present $v"; exit 0; fi;
  cd /;
  pause "\${POSTBOX_INSTALL_TEST_WAIT:-}" paused;
  mkdir -p "$r/locks";
  chmod 700 "$r/locks";
  if mkdir "$lk" 2>/dev/null; then :;
  elif dead "$lk" && { takeb || { unb; takeb; }; }; then
  hb=1;
  if dead "$lk"; then pause "\${POSTBOX_INSTALL_TEST_BREAK:-}" breaking; mv "$lk" "$lk.stale.$$" 2>/dev/null || true; rm -rf "$lk.stale.$$"; fi;
  dropb;
  hb="";
  mkdir "$lk" 2>/dev/null || starting;
  else starting; fi;
  h=1;
  printf "%s\\n" "$me" > "$lk/.${LOCK_OWNER}.$$";
  mv -f "$lk/.${LOCK_OWNER}.$$" "$lk/${LOCK_OWNER}";
  pause "\${POSTBOX_INSTALL_TEST_HOLD:-}" held;
  if [ -e "$d" ]; then
  if live "$d/daemon.pid"; then busy; fi;
  for f in "$r"/turns/*/runner.json; do if [ -f "$f" ]; then w=$(field version "$f") || busy; if [ "$w" = "$v" ] && live "$f"; then busy; fi; fi; done;
  say "replacing $d, whose files are not these";
  mv "$d" "$o"; fi;
  mv "$t" "$d";
  rm -rf "$o";
  if [ -e "$d/$b" ]; then rm -rf "$d/$b"; say "something made $d again while this installed"; starting; fi;
  echo "installed $v"
`
  .trim()
  .split('\n')
  .map((l) => l.trim())
  .join(' ');

/**
 * The command sshd runs to install one version, through the login shell. The script never changes; only the
 * version, checked, follows it as $1.
 * @param {string} version
 */
export function installCommand(version) {
  return `/bin/sh -c '${INSTALL_SCRIPT}' postbox-install ${checkVersion(version)}`;
}

/**
 * The command sshd runs to make and print the token: the version’s launcher, as remoteCommand names it, with `token`.
 * @param {string} version
 */
export function tokenCommand(version) {
  checkVersion(version);
  return remoteCommand(version).replace(/ attach$/, ' token');
}

/**
 * ssh’s arguments for a remote command: sshArgs’ fixed options and destination, with `command` in place of attach’s.
 * @param {{ name: string, settings: import('../../shared/remote-settings.mjs').HostSettings }} host
 * @param {string} version @param {string} command
 */
export function installArgs(host, version, command) {
  const args = sshArgs({ destination: host.name, settings: host.settings, version });
  if (args.at(-1) !== remoteCommand(version)) throw new Error('ssh’s arguments don’t end with the remote command.');
  return [...args.slice(0, -1), command];
}
