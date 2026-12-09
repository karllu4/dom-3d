#!/usr/bin/env bash
# Shell confined to this project, safe to hand to a live-share guest.
# No network, no host home. Git history and private house plans are hidden.
# Usage: tools/share-shell.sh [command...]
set -euo pipefail
P="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"

hide=()
for d in .git dist public/houses public/plans; do
  [ -d "$P/$d" ] && hide+=(--tmpfs "$P/$d")
done
brew=()
[ -d /home/linuxbrew ] && brew=(--ro-bind /home/linuxbrew /home/linuxbrew)
[ $# -gt 0 ] || set -- bash --norc --noprofile

exec bwrap --unshare-all --die-with-parent --clearenv \
  --ro-bind /usr /usr \
  --symlink usr/bin /bin --symlink usr/sbin /sbin \
  --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --ro-bind /etc/alternatives /etc/alternatives \
  "${brew[@]}" \
  --proc /proc --dev /dev --tmpfs /tmp --tmpfs /home/guest \
  --bind "$P" "$P" "${hide[@]}" \
  --setenv HOME /home/guest \
  --setenv PATH /home/linuxbrew/.linuxbrew/bin:/usr/bin \
  --setenv TERM "${TERM:-xterm-256color}" \
  --setenv PS1 '[dom-3d guest] \w\$ ' \
  --chdir "$P" \
  -- "$@"
