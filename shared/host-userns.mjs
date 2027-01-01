// A host supplies only the problem code. No host path or message belongs in a command (#2888).

const broader = 'The broader, system-wide option is kernel.apparmor_restrict_unprivileged_userns=0. It removes this protection for every program.';

/** @param {'bwrap' | 'agy'} program @param {string} target */
function profile(program, target) {
  return `# On the host, check for an existing profile first. Ask an administrator to update it if present.
# Use only a trusted executable and folder. Anyone who can replace it gets this permission.
# ${target}
/bin/sh <<'POSTBOX'
export LC_ALL=C PATH=/usr/sbin:/usr/bin:/sbin:/bin
printf 'Enter the full, resolved path to ${program}: '
IFS= read -r exe </dev/tty || exit 1
case "$exe" in
  *[!A-Za-z0-9._@+/-]*) echo 'Unsupported path characters.' >&2; exit 1 ;;
  /*/${program}) ;;
  *) echo 'Check the executable path.' >&2; exit 1 ;;
esac
[ -f "$exe" ] && [ -x "$exe" ] && [ "$(realpath -e -- "$exe")" = "$exe" ] || exit 1
file=/etc/apparmor.d/postbox-${program}$(printf %s "$exe" | tr / .)
if [ -e "$file" ] || [ -L "$file" ]; then echo 'Profile already exists.' >&2; exit 1; fi
profile="abi <abi/4.0>,
include <tunables/global>
\\"$exe\\" flags=(unconfined) {
  userns,
}"
printf '%s\\n' "$profile" | sudo apparmor_parser -a || exit 1
printf '%s\\n' "$profile" | sudo dd of="$file" conv=excl status=none
POSTBOX
# Reconnect the host after the profile loads.`;
}

/**
 * Ubuntu 24.04 release notes, “Unprivileged user namespace restrictions”.
 * @param {unknown} code
 * @returns {{reason: string, command: string | null, broader: string | null} | null}
 */
export function usernsAdvice(code) {
  if (code === 'userns-codex')
    return {
      reason: 'Codex in Ask, Accept edits and Auto may fail here because AppArmor restricts unprivileged user namespaces for its bwrap sandbox.',
      command: profile('bwrap', 'Check /usr/bin/bwrap and codex-resources/bwrap in the active Codex install. Run once per copy Codex uses.'),
      broader,
    };
  if (code === 'userns-antigravity')
    return {
      reason: 'Antigravity in Auto may fall back to its default mode here because AppArmor restricts unprivileged user namespaces for its sandbox.',
      command: profile('agy', 'Use the real agy binary. Check its path with realpath -e -- "$(command -v agy)".'),
      broader,
    };
  if (code === 'userns-codex-uncertain' || code === 'userns-antigravity-uncertain') {
    const codex = code === 'userns-codex-uncertain';
    const effect = codex ? 'Codex commands in Ask, Accept edits and Auto may fail.' : 'Antigravity in Auto may fall back to its default mode.';
    const program = codex ? 'bwrap' : 'agy';
    return {
      reason: `${effect} Postbox couldn’t verify that AppArmor allows unprivileged user namespaces for ${program}. Ask an administrator to check the active profile.`,
      command: null,
      broader: null,
    };
  }
  return null;
}
