#!/usr/bin/env bash
# Moves the apt source files that name packages.microsoft.com out of sources.list.d, so `apt-get update` doesn’t
# depend on a repository Postbox installs nothing from (#2239). Finds them by URI, not by file name, and does nothing
# when there are none. Run as root on a runner; POSTBOX_APT_DIR points it at another folder to try it out.
set -euo pipefail

apt_dir=${POSTBOX_APT_DIR:-/etc/apt}
parked=$apt_dir/postbox-disabled-sources
shopt -s nullglob

for f in "$apt_dir"/sources.list.d/*.list "$apt_dir"/sources.list.d/*.sources; do
  [ -f "$f" ] || continue
  grep -q 'packages\.microsoft\.com' "$f" || continue
  mkdir -p "$parked"
  mv "$f" "$parked/"
  echo "Disabled apt source $f: it names packages.microsoft.com, which Postbox installs nothing from."
done
