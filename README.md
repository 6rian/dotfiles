# 6rian's dotfiles

## Dev Env Setup Process

On a host managed by the `cyberdelia.lab` homelab repo (`github.com/6rian/cyberdelia.lab`, private), this repo is cloned and symlinked into place by Ansible. On any other host (e.g. a work laptop that will never run this project's Ansible), `install.sh` in this repo does the same setup on its own — see "Manual setup" below. Either way, an SSH key registered with GitHub is a real prerequisite, since this repo itself is private:

- [ ] `ssh-keygen -t ed25519 -C "wbgriffin@pm.me"`
- [ ] [add the public key to GitHub](https://github.com/settings/keys)

### Ansible (managed hosts)

Run the relevant playbook out of `infra/ansible/` in the homelab repo:

- **Linux (`devbox`):** `ansible-playbook playbooks/devbox.yml` — installs everything from scratch (packages, Neovim, tmux, mise, and this repo's clone/symlinks).
- **Mac:** `ansible-playbook playbooks/mac.yml` — runs against the `macs` group (localhost and any other Mac added to it, e.g. a second remote Mac reachable over SSH), handles mise, this repo's Homebrew formulae/casks (`Brewfile`, below — additive only), and this repo's clone/symlinks.

Both are idempotent — safe to re-run any time; a clean run reports `changed=0`.

### Manual setup (unmanaged hosts)

```sh
git clone git@github.com:6rian/dotfiles.git ~/repos/dotfiles
~/repos/dotfiles/install.sh --mac   # leave out --mac on Linux
```

`install.sh` puts this repo's config in place, and `--mac` also installs
what the Brewfile lists that's missing (add `--upgrade` to upgrade outdated
entries too). It doesn't install Neovim, tmux, mise, etc.
on Linux; Ansible does that on managed hosts. See [Install](#install) for
everything it does and its options.

The Brewfile install is additive, as on the Ansible path: it installs
what's missing and never uninstalls anything that isn't listed.

A handful of casks need their own interactive sudo/`.pkg` install prompt
mid-install and are deliberately left out of the Brewfile entirely —
`brew bundle` can't satisfy them non-interactively either way, on the
Ansible path or this one. Install by hand once, same one-time
human-bootstrap category as Homebrew itself:

```sh
brew install --cask expressvpn openvpn-connect protonvpn viscosity \
  karabiner-elements realvnc-connect-viewer windows-app zoom
```

- **expressvpn** — postflight `sudo mkdir -p /usr/local/bin` (CLI symlink)
- **realvnc-connect-viewer**, **windows-app**, **zoom** — ship as a
  `.pkg`, need `sudo installer -pkg ... -target /` (macOS's native
  installer, not brew-specific)
- **openvpn-connect**, **karabiner-elements** — confirmed via a `pkg`
  artifact in `brew info --cask <name> --json=v2`
- **protonvpn**, **viscosity** — predicted same pattern (no `pkg`
  artifact, but not individually verified against the postflight-script
  case the way expressvpn was)

`brew cat` and grepping the cask tap's local files don't work for
checking this — modern Homebrew installs from a remote API with no local
tap clone (`brew cat` returns `{}`); `brew info --cask <name>
--json=v2`'s `artifacts` array is the only reliable way. Every other cask
in the Brewfile was checked that way — none have a `pkg` or `postflight`
artifact, so no further additions are expected.

> [!IMPORTANT] Your terminal must have a [Nerd Font](https://www.nerdfonts.com/) installed.

## Install

`install.sh` builds and runs the installer in [`installer/`](installer/), a
TypeScript app. Run it again after every pull: a run where everything is already in
place changes nothing. It:

1. initializes git submodules (the tmux plugins)
2. puts everything in [`installer/manifest.json`](installer/manifest.json) in
   place: symlinks, copies and directories under `$HOME`
3. with `--mac`, installs what the Brewfile lists that's missing, with
   `brew bundle`. Outdated entries are only upgraded with `--upgrade`.
   If an entry fails,
   brew's error lines are shown and the rest of the run still happens, but
   the run fails at the end. The full output is in
   `~/.local/state/dotfiles-brew-bundle.log`.
4. on the first run, sets the theme to the dark variant (`theme-switch --init`)
5. moves every Neovim plugin to the commit `nvim/lazy-lock.json` pins
   (see [`nvim/README.md`](nvim/README.md), "Plugin updates")

It also repairs what an older layout of this repo left behind: a symlink to
a source that has moved is relinked, and a symlink into this repo where a
real directory now belongs is replaced. A symlink to a directory of your
own (a synced folder, another volume) is kept. A real file or directory
where a symlink belongs is never deleted: it's moved aside to
`<name>.bak-<date>-<time>`. It only touches the destinations the manifest
lists.

An entry whose destination is under a symlink into this repo (say
`~/.config/karabiner` left linked to the repo's `karabiner/`) fails instead
of writing into the repo: remove that symlink and re-run.

If a manifest entry fails, the entries after it still run and the run
fails at the end. A failed step (submodules, the theme, Neovim plugins)
stops the run.

| Option | What it does |
|---|---|
| `-n`, `--dry-run` | Show what would change, and change nothing. |
| `--mac` | Also install what the Brewfile lists that's missing (macOS only). Never upgrades or uninstalls anything. |
| `--upgrade` | With `--mac`, also upgrade Brewfile entries that are outdated. |
| `--work` | This is a work machine: skip the manifest entries marked `"skip": ["work"]` (today, the `host-sync` skill). It doesn't remove what an earlier run already put there. |
| `-o`, `--overwrite` | Replace `~/.claude/settings.json` with the repo's version, without asking which local changes to keep. |
| `--plain` | Print one line per result instead of the TUI. |
| `-h`, `--help` | List the options. |

**Building it.** `install.sh` runs `pnpm install` when `pnpm-lock.yaml`
changes and rebuilds the app (`installer/dist/`, not tracked) whenever its
sources are newer, e.g. after a pull. It uses `node` (22.12 or newer) from
`PATH`, or else `mise exec node@24`, which installs that Node on first use.
It uses `pnpm` from `PATH`, or else Node's `corepack`, which fetches the
pnpm version and checksum `package.json` pins. When it can't find what it
needs, it stops and says so. If two runs start at once (a manual run and
the login service), one builds and the other waits for it.

**In a terminal** you get a TUI: each section fills in as it runs, listing
only what changed, was skipped or failed. Things already in place are just
counted.

**Without a terminal** (Ansible, the NixOS login service), or with
`--plain`, it prints a `[status] destination (detail)` line per result,
then `changed=N unchanged=M` as the last line. Ansible and the NixOS
service read that last line. The exit status is 0 on success, 1 on any
failure, 2 for options it can't use, and 130 if you abort with Ctrl-C or
input closes at a prompt.

### Local changes to Claude Code settings

`~/.claude/settings.json` is copied, not linked, because Claude Code
rewrites it in place. Some changes made on one machine are worth keeping,
such as work-only plugins. If the live file differs from
`claude/settings.json` in more than key order or formatting, the installer
lists each difference (a key added, changed or deleted, or an entry added
to or removed from a list) in a checklist. Every change starts checked:
uncheck any you don't want and press Enter. The repo's version is written
with the checked changes applied on top. If you keep every change, the
file isn't touched.

It doesn't remember your answers, so the same changes come up on the next
run. Without a terminal it can't ask, so it lists the changes and fails:
run it in a terminal, or pass `-o`. That list ends up in Ansible's output
and the journal, so values that may be secret (anything under `env`, or a
key named like a token, key or password) are shown as `<hidden>`. If the
file changes while the checklist is open, nothing is written and the run
fails; re-run to compare again.

### Adding a config file

Add an entry to `installer/manifest.json` in the right group. `src` is
relative to the repo root and `dest` to `$HOME`:

```json
{ "kind": "link", "src": "tmux/new.conf", "dest": ".config/tmux/new.conf" }
```

To leave an entry out on work machines (`install.sh --work`), add
`"skip": ["work"]` to it.

[`manifest.schema.json`](installer/manifest.schema.json) describes the
format, so editors with a JSON language server complete and check entries.

| Kind | Use it for |
|---|---|
| `link` | Most config: `dest` is a symlink to `src`. |
| `dir` | A real directory holding both managed and unmanaged files, e.g. `~/.config/tmux`. List it before the entries that go inside it. |
| `copy` | Files an app rewrites in place; a symlink would put those writes in this repo's working tree. A directory `src` is copied file by file. |
| `copy-guarded` | A `copy` of a JSON file whose local changes may be worth keeping (see above). |
| `seed` | A per-machine file this repo must never track: copied from a template only when it doesn't exist yet. |
| `repos-compat` | Only `~/working/repos`: a symlink to a legacy `~/repos` if one exists, otherwise a real directory. |

No rebuild is needed: the installer reads the manifest when it runs.
`pnpm test` in `installer/` checks the manifest and that every `src` exists.

### Working on the installer

```sh
cd installer && pnpm install && pnpm test
```

It's [Ink](https://github.com/vadimdemedes/ink) (React for the terminal)
for the TUI, and [Vitest](https://vitest.dev) for the tests. Every source
file has a `.test.ts` (or `.test.tsx`) beside it; shared fixtures are in
`testutil.ts` files. The TUI tests render components with Ink's
`renderToString`, and `run.test.tsx` drives the whole app through a fake
terminal. `pnpm coverage` shows what the tests reach.

| Module | Does |
|---|---|
| `src/cli.ts` | Options, choosing the TUI or plain output, exit codes. `main.ts` passes it the real process. |
| `src/manifest` | Reads and validates `manifest.json`. |
| `src/ops` | One file per manifest kind. |
| `src/jsonmerge`, `src/jsonv` | The Claude settings diff and merge; JSON that keeps key order. |
| `src/steps` | Submodules, Homebrew, theme and nvim plugins. |
| `src/runner` | Runs commands; `fake.ts` stands in for them in tests. |
| `src/engine` | Runs everything in order and reports progress. |
| `src/ui/tui`, `src/ui/plain` | The two outputs. |

`pnpm typecheck` runs `tsc`, and `pnpm format` runs Prettier. CI
(`.github/workflows/installer.yml`) runs the format check, the typecheck
and the tests on Linux and macOS.

## Theme

Every tool uses tokyonight: a custom night variant for dark mode and stock
day for light, following the system's light/dark setting. The colors live in
`nvim/lua/tokyonight-cyberpunk.lua`, and `theme/generate.sh` writes every
other tool's theme from them. See [`theme/README.md`](theme/README.md).


## Mac Setup

### System Settings

Most Dock/Mission Control/Accessibility settings, and the Caps Lock ->
Control remap, are automated — the former by the homelab repo's
`base_mac` Ansible role (`infra/ansible/roles/base_mac/tasks/dock_settings.yml`,
runs on any host that runs `playbooks/mac.yml`), the latter by this
repo's own `karabiner.json` (a device-level remap, live as soon as it's
symlinked into place — no Ansible required, see `karabiner/README.md`).
What's left is what genuinely has no automated equivalent —
either because changing it isn't a simple `defaults write` (default
browser), or because it lives in a settings pane Ansible doesn't touch
(global keyboard shortcuts):

- Open 9 workspaces before opening system settings
- Desktop & Dock -> Default Web Browser: Vivaldi
- Keyboard -> Keyboard Shortcuts -> Mission Control ->
    - Turn Do Not Disturb On/Off: Shift+Cmd+D
    - Check everything.

