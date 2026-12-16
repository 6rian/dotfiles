# Architecture

The installer turns `manifest.json` and a few fixed steps into a list of
items, runs them in order, and shows the results through one of two outputs.
Everything that decides what to do is in modules with no UI code. The
outputs only listen and, for `settings.json`, ask. To change something
specific, start at [Where to make a change](#where-to-make-a-change).

```
install.sh ─ builds dist/ if stale ─▶ main.ts ─▶ cli.ts
                                                  │ options, Config
                                                  ▼
                              engine.plan(cfg) ─▶ Section[] of Items
                                                  │
                    engine.run(plan, reporter, signal)
                     │                         │
          item.run(signal)                reporter.start / finish
           │                                   │
   ops.apply(entry)   steps.*.run()       ui/plain  or  ui/tui
   (filesystem)       (via Runner)        (lines)       (Ink)
           │
   copy-guarded ─▶ env.decide(changes) ─▶ plain Y/n prompt, or TUI checklist
```

## install.sh

A bash wrapper, so `~/repos/dotfiles/install.sh` keeps working for Ansible,
the NixOS login service and people.

1. Finds Node 22.12+ on `PATH`, or else uses `mise exec node@24`.
2. It builds when `pnpm-lock.yaml` is newer than the last `pnpm install`,
   or when anything in `src/`, `pnpm-lock.yaml` or `tsconfig*.json` is newer
   than `dist/main.js`. A change to `package.json` alone doesn't trigger a
   build. It finds pnpm on `PATH`, else through corepack, else through
   corepack in mise's Node 24. It holds a lock (`installer/.build-lock`) while
   building, so two runs that start together don't build over each other.
   A lock whose process has died is taken over.
3. `exec`s `node dist/main.js --repo <repo> "$@"`.

Build output goes to stderr. Stdout is only ever the installer's own output,
which Ansible parses. `noEmitOnError` makes sure a failed build leaves no
`dist/` that a later run would mistake for current.

## cli.ts and main.ts

`main.ts` turns SIGINT and SIGTERM into an `AbortSignal`, calls `main()`, and
flushes stdout before exiting.

`cli.ts` does everything else, and takes the process as an `IO` object
(argv, streams, env, home, platform, signal, optional runner) so tests can
call it directly:

- Parses options with `util.parseArgs`. An unknown option, a positional
  argument, `--upgrade` without `--mac`, or `--mac` off macOS exits 2.
- Builds a `Config`: repo, home, XDG state and data dirs, the manifest,
  the flags.
- Picks the output. It uses the TUI only when both stdin and stdout are
  terminals and `--plain` isn't given. Plain output still gets a Y/n prompt
  when stdin is a terminal.
- Maps the run's `Summary` to an exit code: 0, 1 for any failure, 130 for
  an abort.

## engine

`plan(cfg)` builds the sections in order:

| Section                      | Items                         |
| ---------------------------- | ----------------------------- |
| Bootstrap                    | git submodules                |
| one per manifest group       | one item per entry            |
| Homebrew (only with `--mac`) | `brew bundle`                 |
| Post-install                 | theme variant, Neovim plugins |

An **Item** has a label, a `run(signal)` that returns `Result[]`, and
`keepGoing`. A **Result** (`src/result`) is one outcome: a name, a status
such as `ok`, `created` or `failed`, and an optional detail. A **Reporter**
is told when each item starts and finishes; both outputs are one. `run(plan, reporter, signal)` goes through the items in order:

- It calls `reporter.start` and `reporter.finish` around each item.
- It tallies results into `changed`, `unchanged`, `skipped` and `failed`.
- After a failure it stops, unless the item is `keepGoing`. Every manifest
  entry is `keepGoing`, and so is Homebrew; the other steps aren't. The first
  failure becomes `summary.error`.
- A thrown error becomes a failed result. A thrown `AbortedError`, or a
  failure while the signal is aborted, ends the run as aborted.
- It checks the signal between items.

Entries skipped on this host (`"skip": ["work"]` with `--work`) stay in the
plan as items that report `skipped`, so they're shown and counted.

## manifest

`parse()` validates strictly: unknown fields, unknown kinds, a missing or
extra `src`, duplicate `dest`, and any path that is absolute or has an empty,
`.` or `..` part all fail. The last rule means no entry can name `$HOME` or
the repo root, or reach outside them.
`manifest.schema.json` states the same rules for editors, except duplicate
`dest`, which a schema can't express. A test keeps the two lists of kinds
and host kinds in step.

## ops

`ops.apply(env, entry)` dispatches to one function per kind. Each op:

- **is idempotent.** A second run reports `ok`.
- **touches only its dest.** It never scans `$HOME`.
- **honors dry runs.** Every change goes through `act(env, fn)`, which
  skips `fn` in a dry run. The op still reports what it would do.
- **never deletes a real file or directory.** One where a symlink belongs
  is renamed to `<dest>.bak-<date>-<time>` (`backUp`). The one exception is
  `repos-compat`, which removes an empty directory.

Symlinks at the dest are treated by kind. `link` repoints a symlink that
points anywhere else, and a file `copy` replaces a symlink with a real
file. That loses only the pointer, never what it pointed to. `dir` and a
directory `copy` are more careful, because older versions of this repo
linked whole directories (`~/.config/tmux -> <repo>/tmux`) where a real
directory now belongs. They replace a symlink only if it points into the
repo or nowhere (`isStaleLink`). A symlink to a directory of the user's own
is kept.

Before any op, `apply` checks the directories between `$HOME` and the dest
(`repoLinkAbove`). If one is a symlink into the repo, writing through it
would change the repo's own files, so the entry fails. Ops that turn such a
symlink into a real directory record it in `env.healed`, so later entries
under it pass, in dry runs too.

`apply` turns any thrown error into a failed result, except `AbortedError`,
which it lets through.

| Kind           | File             | Notes                                                                                                                                                                                          |
| -------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `link`         | `link.ts`        | Symlink to the repo.                                                                                                                                                                           |
| `dir`          | `realdir.ts`     | Real directory for places that mix managed and unmanaged files.                                                                                                                                |
| `copy`         | `copy.ts`        | For files apps rewrite in place. Writes through a temp file and a rename. An update takes the bitwise AND of the repo's and the live file's modes, so a permission the user removed stays off. |
| `copy-guarded` | `guarded.ts`     | `copy` for `settings.json`, with the merge below.                                                                                                                                              |
| `seed`         | `seed.ts`        | Copied once, never compared.                                                                                                                                                                   |
| `repos-compat` | `reposcompat.ts` | `~/working/repos` vs a legacy `~/repos`; to be deleted.                                                                                                                                        |

### copy-guarded, jsonmerge and jsonv

The repo's `claude/settings.json` is always the base.

1. `jsonv` parses both files into values that keep key order and the exact
   text of numbers. That way the merge can write the repo's layout back
   unchanged.
2. `jsonmerge.diff(repo, live)` lists real differences: keys added, changed
   or removed, and entries added to or removed from lists of scalars. Key
   order and formatting don't count. Objects are compared key by key, so
   each plugin is its own change.
3. If there are changes, `env.decide(dest, changes)` asks which to keep.
   Without a decider (no terminal) the op fails and lists the changes,
   hiding values that look secret (`isSecret`).
4. After the answer, it reads the live file again. If the file changed
   meanwhile, it fails rather than overwrite that change.
5. `jsonmerge.apply(repo, kept)` builds the result, which is written in the
   repo's layout with the live file's mode. If every change was kept, the
   file is left alone.

## steps and runner

Each step is `{ name, run(env, signal) }` and returns one `Result`. Steps run
commands through a `Runner`. `ExecRunner` runs real ones, and tests use
`FakeRunner`.

- `submodules`: `git submodule update --init --recursive` when any submodule
  isn't checked out yet.
- `homebrew`: `brew bundle check`, then `install` with `--no-upgrade` unless
  `--upgrade` is given. Shows brew's error lines and logs the rest.
- `themeVariant`: `theme/switch.sh --init` on the first run only.
- `nvimPlugins`: `Lazy! restore` to the commits in `nvim/lazy-lock.json`.
  It saves and restores the lockfile around it, because lazy rewrites it.

`findTool` looks on `PATH`, then in Homebrew's bin folders, because Ansible
and systemd run with a minimal `PATH`. Logs go to
`$XDG_STATE_HOME/dotfiles-*.log`, mode 0600.

`ExecRunner` never rejects. Under the TUI it runs each command detached, in
its own session. A command then can't prompt on the terminal, and an abort
can signal its whole process group: SIGTERM, then SIGKILL after 5 seconds.
`run` resolves only once the command has exited.

## Outputs

Both outputs are `Reporter`s, and each provides a `Decider` for
`copy-guarded`.

**Plain** (`ui/plain`): one `[tag] dest (detail)` line per result, then
`changed=N unchanged=M`, always last. The tags match the old bash script.
The decider is a Y/n prompt on the terminal that defaults to yes. If input
closes at the prompt, it throws `AbortedError`.

**TUI** (`ui/tui`), built on Ink:

- `run.tsx` wires the engine to the UI. It also turns SIGTERM and Ctrl-C into
  one abort.
- `model.tsx`: a mutable `Model` holds the state, and the engine's events
  are messages to it (`send`). React reads it through `useSyncExternalStore`,
  using a version counter. Finished sections go into Ink's `<Static>`, so
  they're printed once above the live area and long runs don't scroll away.
- `checklist.tsx`: the `settings.json` checklist. Every change starts
  checked. `j`/`k` move, Space toggles, `a` toggles all, Enter applies.
- `styles.tsx`: dark and light palettes, matching the tokyonight theme
  variant. Color is used only where it means something.

Ink can deliver several keys as one input string. `keypresses()` in
`model.tsx` splits
them, so a fast typist doesn't lose keys.

## Errors and exit codes

| Situation                                    | Result                                 | Exit |
| -------------------------------------------- | -------------------------------------- | ---- |
| Everything ok or changed                     |                                        | 0    |
| A manifest entry fails                       | later entries run; `summary.error` set | 1    |
| A step fails (not Homebrew)                  | the run stops                          | 1    |
| Homebrew fails                               | the run continues, then fails          | 1    |
| Ctrl-C, SIGTERM, or input closed at a prompt | `AbortedError`                         | 130  |
| Bad options                                  |                                        | 2    |
| `manifest.json` missing or invalid           | `[error]` on stderr, no summary line   | 1    |
| Build fails (`install.sh`)                   |                                        | 1    |

Plain output prints `changed=N unchanged=M` in every case that reaches the
engine.

## Where to make a change

- **A new dotfile:** an entry in `manifest.json`. No code.
- **Skip something on work machines:** `"skip": ["work"]` on its entry.
- **A new kind of host:**
  - `HostKind` and `hostKinds` in `manifest.ts`, and the schema's
    `skip.items.oneOf` (a test checks they match);
  - in `engine.ts`: a `Config` field, the `host` list in `plan`, and
    `hostLabel`;
  - in `cli.ts`: the option, the usage text, and `headerInfo`;
  - the headers: `Info` and `Header` in `ui/tui/model.tsx`, and `header` in
    `ui/plain/plain.ts`.
- **Skip a step on a kind of host:** not supported yet; only manifest
  entries take `skip`.
- **A new manifest kind:** `Kind` and `needsSrc` in `manifest.ts`, the
  schema, a case in `ops.apply`, a new op file and its test, and the kinds
  tables here and in the root README.
- **A new step:** a file in `src/steps`, exported from `steps.ts`, added to
  `engine.plan`, and run through `env.run` so it can be tested.
