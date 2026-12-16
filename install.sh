#!/usr/bin/env bash
# Puts this repo in place by building and running the TypeScript installer
# in installer/ (see README.md, "Install"). Works two ways:
#   - Run directly on any host: git clone ... && ~/repos/dotfiles/install.sh
#   - Called by Ansible's `dotfiles` role in the cyberdelia.lab repo, and at
#     login by the NixOS desktop's dotfiles-bootstrap service.
#
# Dependencies are installed (npm ci) when package-lock.json changes, and the
# app is rebuilt whenever its sources are newer than the build (e.g. after a
# pull). Node comes from PATH if it's new enough, or else from mise, which
# installs the pinned version on first use. Build messages go to stderr so
# stdout stays the installer's own output, which Ansible and the NixOS
# service parse. All options are passed through; run with --help to list
# them.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$REPO_DIR/installer"
ENTRY="$APP_DIR/dist/main.js"
NODE_MIN=22   # installer/package.json's engines.node
MISE_NODE=24  # what mise installs

find_node() {
  if command -v node >/dev/null 2>&1 &&
    [ "$(node -p 'process.versions.node.split(".")[0]')" -ge "$NODE_MIN" ]; then
    NODE=(node)
    NPM=(npm)
    return
  fi
  # Ansible and systemd don't load a login shell, so mise may not be on PATH.
  local mise
  for mise in "$(command -v mise 2>/dev/null || true)" "$HOME/.local/bin/mise" \
    /opt/homebrew/bin/mise /usr/local/bin/mise; do
    if [ -n "$mise" ] && [ -x "$mise" ]; then
      NODE=("$mise" exec "node@$MISE_NODE" -- node)
      NPM=("$mise" exec "node@$MISE_NODE" -- npm)
      return
    fi
  done
  return 1
}

needs_deps() {
  [ -f "$APP_DIR/node_modules/.package-lock.json" ] || return 0
  [ "$APP_DIR/package-lock.json" -nt "$APP_DIR/node_modules/.package-lock.json" ]
}

needs_build() {
  [ -f "$ENTRY" ] || return 0
  [ -n "$(find "$APP_DIR/src" "$APP_DIR/package-lock.json" "$APP_DIR"/tsconfig*.json \
    -newer "$ENTRY" -print -quit)" ]
}

if ! find_node; then
  echo "[error] the installer needs Node $NODE_MIN+ or mise (https://mise.jdx.dev) -- install one, then re-run" >&2
  exit 1
fi

if needs_deps || needs_build; then
  echo "building the installer (installer/) ..." >&2
  if ! (cd "$APP_DIR" &&
    { ! needs_deps || "${NPM[@]}" ci --no-audit --no-fund --loglevel=error; } &&
    "${NPM[@]}" run --silent build) >&2; then
    echo "[error] building the installer failed -- see the errors above" >&2
    exit 1
  fi
  touch "$ENTRY" # tsc leaves unchanged outputs alone
fi

exec "${NODE[@]}" "$ENTRY" --repo "$REPO_DIR" "$@"
