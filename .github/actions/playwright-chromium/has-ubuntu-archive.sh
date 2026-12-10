#!/usr/bin/env bash
# Exits 0 when apt’s source files configure an enabled Ubuntu archive, 1 otherwise (#2183).
# Reads the source files directly instead of calling `apt-cache policy`, which parses the whole
# package cache and costs 1.5–12 s on every healthy runner.
set -euo pipefail

apt_dir=${POSTBOX_APT_DIR:-/etc/apt}
shopt -s nullglob
sources_files=("$apt_dir"/sources.list "$apt_dir"/sources.list.d/*.list "$apt_dir"/sources.list.d/*.sources)

for f in "${sources_files[@]}"; do
  [ -f "$f" ] || continue
  if [[ "$f" == *.sources ]] && grep -Eqi '^[[:space:]]*Enabled:[[:space:]]*no\b' "$f"; then
    continue
  fi
  if grep -Eq '^[[:space:]]*(deb|URIs:).*ubuntu\.com/ubuntu' "$f"; then
    exit 0
  fi
  if grep -Eq 'mirror\+file:/etc/apt/apt-mirrors\.txt' "$f" \
    && [ -f "$apt_dir/apt-mirrors.txt" ] \
    && grep -Eq 'ubuntu\.com/ubuntu' "$apt_dir/apt-mirrors.txt"; then
    exit 0
  fi
done

exit 1
