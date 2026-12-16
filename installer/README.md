# installer

The TypeScript app behind `../install.sh`. It puts this dotfiles repo in place
under `$HOME`, as [`manifest.json`](manifest.json) lists: each entry has a
kind (`link`, `dir`, `copy`, ...) that says how. To add a dotfile, add an
entry there; no code changes. It also runs the steps that aren't files: git
submodules, Homebrew (`--mac`), setting the theme on the first run, and
moving Neovim plugins to the commits `nvim/lazy-lock.json` pins.

How to run it and what its options do: the root [README](../README.md#install).
This file is for working on it.

- [docs/architecture.md](docs/architecture.md): how it's put together, and
  where to make a change.
- [docs/decisions.md](docs/decisions.md): what it must keep doing, and why it
  was built this way.

## Working on it

```sh
pnpm install          # once, and after pnpm-lock.yaml changes
pnpm test             # Vitest, about a second
pnpm typecheck        # tsc
pnpm format           # Prettier; CI runs pnpm format:check
pnpm coverage         # what the tests reach
```

You don't need to build it by hand. `../install.sh` rebuilds `dist/` whenever
anything in `src/`, `pnpm-lock.yaml` or `tsconfig*.json` is newer than the
build. To try a change:

```sh
../install.sh --dry-run    # against your real home, changing nothing
../install.sh --dry-run --plain   # the output Ansible sees
# A real run against an empty home. Slow: Neovim clones every plugin.
env -u XDG_STATE_HOME -u XDG_DATA_HOME HOME="$(mktemp -d)" ../install.sh
```

A real run, even against a scratch home, still changes the repo's checkout
in two ways. It initializes submodules, and the Neovim step rewrites
`nvim/lazy-lock.json`. It puts the lockfile back afterwards.

Node 22.12 or newer, and pnpm 12. `package.json` pins pnpm's version and
checksum; `corepack pnpm` gets that exact one.

## Layout

| Path                                    | What's there                                                                                                                |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `manifest.json`, `manifest.schema.json` | What to put where. The schema is for editors; `src/manifest` checks the same rules (plus no duplicate `dest`) when it runs. |
| `src/main.ts`                           | Entry point: wires signals to an `AbortController` and passes the real process to `cli.ts`.                                 |
| `src/cli.ts`                            | Options, plain or TUI output, exit codes.                                                                                   |
| `src/engine`                            | Builds the plan (sections of items) and runs it, reporting progress.                                                        |
| `src/manifest`                          | Reads and validates `manifest.json`.                                                                                        |
| `src/ops`                               | One file per manifest kind (`link`, `dir`, `copy`, ...).                                                                    |
| `src/jsonmerge`, `src/jsonv`            | The `settings.json` diff and merge; a JSON parser that keeps key order and number text.                                     |
| `src/steps`                             | Submodules, Homebrew, theme, Neovim plugins.                                                                                |
| `src/runner`                            | Runs commands; `fake.ts` replaces it in tests.                                                                              |
| `src/result`                            | The status of each result, the tally, `AbortedError`.                                                                       |
| `src/ui/tui`, `src/ui/plain`            | The two outputs, built on Ink and plain text.                                                                               |

## Tests

Every source file except `main.ts` has a `.test.ts` or `.test.tsx` beside it. Shared fixtures
are in the `testutil.ts` files, which the build leaves out.

- Ops run against a temporary repo and home on the real filesystem; nothing
  is mocked.
- Steps run commands through `FakeRunner`, which maps a command line to its
  output.
- The plain output is checked against `src/ui/plain/testdata/output.golden`.
  `pnpm vitest run -u` rewrites it; review the diff.
- TUI components are rendered with Ink's `renderToString`, and
  `src/ui/tui/run.test.tsx` drives the whole app through a fake terminal.
- `src/manifest/manifest.test.ts` loads the real `manifest.json`, and fails if
  any `src` is missing or the schema and the code list different kinds.

CI (`../.github/workflows/installer.yml`) runs the format check, the type
check, the tests and `install.sh --help` on Linux and macOS.
