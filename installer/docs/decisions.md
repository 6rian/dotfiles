# Requirements and decisions

What the installer must keep doing, and why it is built the way it is. Read
this before changing something it describes. If you change one of these,
update the entry, or add a new one, and say what replaced the old answer.

## Requirements

These came over from the bash `install.sh` it replaced, or were set while
building it. Ansible's `dotfiles` role (in the cyberdelia.lab repo) and the
NixOS desktop's `dotfiles-bootstrap` login service depend on the first four.

1. **The entry point stays `~/repos/dotfiles/install.sh`**, run with no
   arguments, on macOS and Linux.
2. **Without a terminal, stdout is the plain output**: one `[tag] dest
(detail)` line per result, with the old script's tags (`ok`, `changed`,
   `skip`, `error` and the rest; see `tag()` in `src/result/result.ts`), and
   `changed=N unchanged=M` as the last line, on every path that gets as far
   as running. Build messages go to stderr.
3. **The exit status means the same thing**: 0 on success, 1 on any failure.
   That includes `settings.json` local changes that need a decision when
   there's no terminal to ask on. 130 means aborted, 2 means bad options.
4. **A clean re-run reports `changed=0`.** Ansible's `changed_when` relies
   on it.
5. **It touches only the destinations the manifest lists.** It never scans
   or cleans `$HOME`, and no entry can name `$HOME` itself, the repo root,
   or anything outside them.
6. **It never deletes the user's files or directories.** A real file or
   directory in the way is moved aside. A symlink at a dest may be
   repointed, which loses only the pointer. A symlink to a directory of the
   user's own, where a real directory belongs, is kept.
7. **Manifest entries never write into the repo's working tree.** Two steps
   do touch the checkout: submodules are initialized, and the Neovim step
   puts `nvim/lazy-lock.json` back after lazy.nvim rewrites it.
8. **The repo's `claude/settings.json` is the source of truth.** Local
   changes are kept only when someone chooses to keep them.
9. **Nothing prompts without a terminal**, so unattended runs never hang.

## Decisions

Each entry records the choice, why, and what was turned down. All of these
were decided in December 2026, while the installer was rewritten; date any
entry added later.

### TypeScript, not Go or bash

It was first rewritten in Go (branch `install-tui`, kept for now). The owner
reads TypeScript faster than Go's idioms, so it was ported, keeping the same
module structure. Bash was outgrown: about 500 lines, with the settings
merge done in `jq`.

### Ink and Vitest

Ink (React for terminals) is the closest TypeScript match to Bubble Tea,
the Go TUI library the Go version used. Vitest runs the tests in about a second and
needs no setup.

### Built on each host, not shipped prebuilt

`install.sh` builds `dist/` on the host when it's stale. Release binaries
would need GitHub auth to download from a private repo, and committing
build output to git was ruled out. The cost is that the first run needs
Node, pnpm and the npm registry. Ansible installs Node with mise, and on
NixOS the service's `PATH` has `nodejs_24`.

### pnpm, through corepack when it isn't installed

pnpm was chosen by the owner. When it's not on `PATH`, `install.sh` uses
corepack, which ships with Node 24 and fetches exactly the pinned version.
On a host with mise but no Node on `PATH`, it uses the corepack in mise's
Node 24. Installing pnpm itself with mise was tried first, but mise's
attestation check failed on the owner's Mac, and a host could hit the same
failure. `packageManager` pins pnpm's sha512, so corepack verifies what it
downloads.

### A JSON manifest read at runtime

Adding a dotfile means editing data, with no rebuild. It was YAML at first,
then switched to JSON: there's no YAML dependency, and `manifest.schema.json`
gives editors completion and checks. The validator in `src/manifest` is the
one that counts: it checks everything the schema does, plus duplicate
`dest`, which a schema can't express. A test keeps their lists of kinds in step.

### The engine has no UI code

The engine reports progress to a `Reporter` and asks questions through a
`Decider`, and both outputs implement those. All logic can then be tested
without a terminal, and the two outputs can't drift apart in behavior.

### Plain output whenever there's no terminal

The TUI runs only when stdin and stdout are both terminals. Ansible and the
service then get plain output without passing a flag, so the same Ansible
task works with the old bash script and this one.

### A checklist for `settings.json`, every change kept by default

The old bash prompts defaulted to keeping each change, and this matches
them. Answers aren't remembered, so the same changes come up on every run
until they're committed to the repo or dropped. That keeps the repo the
only record of what a machine should have.

### `settings.json` is compared two ways, with no record of the last install

The live file is compared with the repo's version only. A three-way merge
would need a copy of what was last installed, kept on every host. The repo
is always the base, and kept changes are applied on top.

### Hidden values for possible secrets in plain output

Without a terminal, the list of local changes goes to Ansible's output and
the journal. Values under `env`, or with key names like token, key,
password or auth, are shown as `<hidden>`. The interactive prompts still
show them, because the person deciding needs them.

### `--dry-run`, `--mac` and `--upgrade`

`--dry-run` was added so a change can be checked against a real home.
`--mac` runs the Brewfile, and only installs what's missing. `--upgrade`
also upgrades outdated entries. Upgrades are opt-in because an unattended
upgrade can break a working machine. It never uninstalls anything.
`--only <group>` was considered and left out.

### Homebrew runs after the config files, and its failure doesn't stop the run

A cask that fails to download shouldn't leave the config files unlinked.
It runs before the Neovim step, so a Neovim the Brewfile installs is there
for it. Its error lines are shown, and the run still fails at the end, so
Ansible sees it.

### A failed manifest entry doesn't stop the others

Entries don't depend on each other. Under Ansible the usual failure is
`settings.json` with local changes. Stopping there used to leave every
later group, and the post-install steps, undone. A failed step still stops
the run, as in the bash script. Revisit that if it gets in the way.

### Moved aside, never deleted

The bash script ran `rm -rf` on a real file or directory where a symlink
belonged. Now `link` renames it to `<dest>.bak-<date>-<time>` (local time).
A clean run never creates backups, so they don't pile up.

### A symlinked directory of the user's own is kept

`dir` and directory `copy` used to replace any symlink, assuming an older
version of this repo left it. Now they replace one only if it points into
the repo or nowhere. A symlink to the user's own directory (a synced folder, another
volume) is kept, and files go into it.

### Refuse to write through a symlink into the repo

If a directory above a dest is a symlink into the repo (for example
`~/.config/karabiner -> <repo>/karabiner`, left by an older version of this
repo), writing the dest would change the repo's own file: `link` would
replace the repo's `karabiner.json` with a symlink to itself. Such an entry
fails, and its output gives the exact fix (`rm ~/.config/karabiner`, then
re-run) on its own line, so the TUI doesn't cut it off. The owner chose
stopping over repairing it automatically: that would need a `dir` entry for
each such parent, and these links exist only on a few older hosts. A
directory that an earlier `dir` entry heals in the same run doesn't count.

### `--work` and `"skip"` on entries

Work machines skip some entries. The first is the `host-sync` Claude skill.
The manifest marks them `"skip": ["work"]`, so the list stays in data. Known
host kinds are validated, so a typo fails. Skipped entries are reported as
`skipped`. Something an earlier run put in place isn't removed. That would
be the installer's first deletion, so it was left out. Steps can't be
skipped this way yet.

### Aborting

Ctrl-C, SIGTERM, and input closing at a prompt all end the run as aborted
(exit 130). The summary line is still printed. Commands are killed by
process group, SIGTERM then SIGKILL after 5 seconds. Without that, brew's
or lazy.nvim's child processes kept running after the installer exited.
There are no command timeouts, because brew and Neovim can legitimately
run for a long time.

### Commands run detached under the TUI

Without a controlling terminal, anything that would prompt (sudo, an ssh
passphrase) fails, instead of drawing over the TUI and waiting forever.

### A failed build leaves nothing behind

`tsc` emits even with type errors, and `install.sh` would then run that
build next time without rebuilding. `noEmitOnError` prevents that.

### `--help` on stdout; option errors exit 2

This matches the old script and common practice. Option errors are an
unknown option, a positional argument, `--upgrade` without `--mac`, and
`--mac` off macOS.
