#!/usr/bin/env bash
# Puts this repo in place by building and running the Go installer in
# installer/ (see README.md, "Install"). Works two ways:
#   - Run directly on any host: git clone ... && ~/repos/dotfiles/install.sh
#   - Called by Ansible's `dotfiles` role in the cyberdelia.lab repo, and at
#     login by the NixOS desktop's dotfiles-bootstrap service.
#
# The binary is rebuilt whenever the Go sources are newer than it (e.g.
# after a pull). Go comes from PATH, or else from mise, which installs the
# pinned version on first use. Build messages go to stderr so stdout stays
# the installer's own output, which Ansible and the NixOS service parse.
# All options are passed through; run with --help to list them.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$REPO_DIR/installer"
BIN="$APP_DIR/bin/installer"
MISE_GO=1.27 # what mise installs; go.mod needs 1.26+

find_go() {
  if command -v go >/dev/null 2>&1; then
    GO=(go)
    return
  fi
  # Ansible and systemd don't load a login shell, so mise may not be on PATH.
  local mise
  for mise in "$(command -v mise 2>/dev/null || true)" "$HOME/.local/bin/mise" \
    /opt/homebrew/bin/mise /usr/local/bin/mise; do
    if [ -n "$mise" ] && [ -x "$mise" ]; then
      GO=("$mise" exec "go@$MISE_GO" -- go)
      return
    fi
  done
  return 1
}

needs_build() {
  [ -x "$BIN" ] || return 0
  [ -n "$(find "$APP_DIR" -path "$APP_DIR/bin" -prune -o \
    \( -name '*.go' -o -name go.mod -o -name go.sum \) -newer "$BIN" -print -quit)" ]
}

if needs_build; then
  if ! find_go; then
    echo "[error] building the installer needs Go 1.26+ or mise (https://mise.jdx.dev) -- install one, then re-run" >&2
    exit 1
  fi
  echo "building the installer (installer/) ..." >&2
  if ! (cd "$APP_DIR" && "${GO[@]}" build -o bin/installer .) >&2; then
    echo "[error] building the installer failed -- see the errors above" >&2
    exit 1
  fi
fi

exec "$BIN" --repo "$REPO_DIR" "$@"
