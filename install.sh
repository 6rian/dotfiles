#!/usr/bin/env bash
# Puts this repo in place by building and running the TypeScript installer
# in installer/ (see README.md, "Install"). Works two ways:
#   - Run directly on any host: git clone ... && ~/repos/dotfiles/install.sh
#   - Called by Ansible's `dotfiles` role in the cyberdelia.lab repo, and at
#     login by the NixOS desktop's dotfiles-bootstrap service.
#
# Dependencies are installed (pnpm install) when pnpm-lock.yaml changes, and
# the app is rebuilt whenever its sources are newer than the build (e.g. after
# a pull). Node comes from PATH if it's new enough, or else from mise, which
# installs the pinned version on first use. pnpm comes from PATH, or else from
# Node's corepack, which fetches the version package.json's packageManager pins.
# Build messages go to stderr so stdout stays the installer's own output, which
# Ansible and the NixOS service parse. All options are passed through; run with
# --help to list them.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$REPO_DIR/installer"
ENTRY="$APP_DIR/dist/main.js"
NODE_MIN=22.12 # installer/package.json's engines.node
MISE_NODE=24  # what mise installs
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 # corepack may download pnpm; don't ask

# Ansible and systemd don't load a login shell, so mise may not be on PATH.
find_mise() {
  local m
  for m in "$(command -v mise 2>/dev/null || true)" "$HOME/.local/bin/mise" \
    /opt/homebrew/bin/mise /usr/local/bin/mise; do
    if [ -n "$m" ] && [ -x "$m" ]; then
      MISE="$m"
      return
    fi
  done
  return 1
}

find_node() {
  # Compares major.minor numerically: 22.9 is older than 22.12.
  if command -v node >/dev/null 2>&1 &&
    [ "$(node -p "const [a, b] = process.versions.node.split('.').map(Number);
      const [x, y] = '$NODE_MIN'.split('.').map(Number); a > x || (a === x && b >= y)")" = true ]; then
    NODE=(node)
  elif find_mise; then
    NODE=("$MISE" exec "node@$MISE_NODE" -- node)
  else
    return 1
  fi
}

# Only needed to build, so it's looked up only when something is out of date.
find_pnpm() {
  if command -v pnpm >/dev/null 2>&1; then
    PNPM=(pnpm)
  elif command -v corepack >/dev/null 2>&1; then
    PNPM=(corepack pnpm)
  elif find_mise; then # Node 25+ no longer bundles corepack; mise's Node 24 does
    PNPM=("$MISE" exec "node@$MISE_NODE" -- corepack pnpm)
  else
    return 1
  fi
}

# node_modules/.modules.yaml is pnpm's record of its last install.
needs_deps() {
  [ -f "$APP_DIR/node_modules/.modules.yaml" ] || return 0
  [ "$APP_DIR/pnpm-lock.yaml" -nt "$APP_DIR/node_modules/.modules.yaml" ]
}

# True if anything the build depends on is newer than the built entry point.
needs_build() {
  [ -f "$ENTRY" ] || return 0
  [ -n "$(find "$APP_DIR/src" "$APP_DIR/pnpm-lock.yaml" "$APP_DIR"/tsconfig*.json \
    -newer "$ENTRY" -print -quit)" ]
}

if ! find_node; then
  echo "[error] the installer needs Node $NODE_MIN+ or mise (https://mise.jdx.dev) -- install one, then re-run" >&2
  exit 1
fi

if needs_deps || needs_build; then
  if ! find_pnpm; then
    echo "[error] building the installer needs pnpm, corepack or mise -- install one, then re-run" >&2
    exit 1
  fi
  echo "building the installer (installer/) ..." >&2
  # confirm-modules-purge=false: replace a node_modules made by another
  # package manager without asking (there's no terminal to ask on).
  if ! (cd "$APP_DIR" &&
    { ! needs_deps || "${PNPM[@]}" install --frozen-lockfile --reporter=append-only \
      --config.confirm-modules-purge=false; } &&
    "${PNPM[@]}" run --silent build) >&2; then
    echo "[error] building the installer failed -- see the errors above" >&2
    exit 1
  fi
  touch "$ENTRY" # so needs_build compares against the end of this build
fi

exec "${NODE[@]}" "$ENTRY" --repo "$REPO_DIR" "$@"
