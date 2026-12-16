// Puts this dotfiles repo in place: symlinks and copies what manifest.json
// lists into $HOME, initializes submodules, sets the first-run theme, pins
// nvim plugins to the lockfile, and (with --mac) installs the Brewfile. Run
// it through ../install.sh, which builds it.
//
// In a terminal it shows a TUI. Without one (Ansible, the NixOS login
// service) or with --plain, it prints one line per result and a final
// `changed=N unchanged=M` line. Exit status: 0 done, 1 failed, 2 bad
// options, 130 aborted.

import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as engine from "./engine/engine.js";
import { load } from "./manifest/manifest.js";
import { message } from "./result/result.js";
import { ExecRunner } from "./runner/runner.js";
import { readVariant } from "./steps/theme.js";
import * as plain from "./ui/plain/plain.js";
import type { Info } from "./ui/tui/model.js";
import { run as runTUI } from "./ui/tui/run.js";
import { dark, light } from "./ui/tui/styles.js";

const usage = `Usage: install.sh [options]

Puts this dotfiles repo in place. Safe to re-run: a clean run changes nothing.

Options:
  -n, --dry-run     show what would change, and change nothing
  -o, --overwrite   replace copy-guarded files (~/.claude/settings.json)
                    with the repo's version instead of asking which local
                    changes to keep
      --mac         also install what the Brewfile lists that's missing
                    (never upgrades or uninstalls anything)
      --upgrade     with --mac, also upgrade outdated Brewfile entries
      --plain       print plain lines instead of the TUI (automatic
                    without a terminal)
  -h, --help        show this help
`;

async function main(): Promise<number> {
  let args;
  try {
    args = parseArgs({
      options: {
        "dry-run": { type: "boolean", short: "n" },
        overwrite: { type: "boolean", short: "o" },
        mac: { type: "boolean" },
        upgrade: { type: "boolean" },
        plain: { type: "boolean" },
        repo: { type: "string" }, // set by install.sh; not in --help
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
    });
  } catch (err) {
    // Node's messages run on with advice about "--"; the first sentence is enough.
    console.error(`installer: ${message(err).split(". ")[0]}`);
    return 2;
  }
  const opts = args.values;
  if (opts.help) {
    process.stderr.write(usage);
    return 0;
  }
  if (args.positionals.length > 0) {
    process.stderr.write(usage);
    return 2;
  }
  if (opts.upgrade && !opts.mac) {
    console.error("[error] --upgrade only works with --mac");
    return 2;
  }
  if (opts.mac && process.platform !== "darwin") {
    console.error("[error] --mac only works on macOS");
    return 1;
  }

  let cfg: engine.Config;
  try {
    cfg = config(opts.repo);
  } catch (err) {
    console.error(`[error] ${message(err)}`);
    return 1;
  }
  cfg.dryRun = opts["dry-run"];
  cfg.overwrite = opts.overwrite;
  cfg.mac = opts.mac;
  cfg.upgrade = opts.upgrade;

  const controller = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => controller.abort());
  }

  const stdinTTY = process.stdin.isTTY === true;
  const usePlain = opts.plain || !stdinTTY || !process.stdout.isTTY;

  let sum: engine.Summary;
  if (usePlain) {
    cfg.runner = new ExecRunner();
    if (stdinTTY) cfg.decide = plain.decider(process.stdin, process.stdout, controller.signal);
    plain.header(process.stdout, cfg.dryRun, cfg.overwrite);
    sum = await engine.run(engine.plan(cfg), plain.reporter(process.stdout), controller.signal);
    plain.footer(process.stdout, sum);
  } else {
    cfg.runner = new ExecRunner(true);
    const palette = readVariant(cfg.stateHome) === "light" ? light : dark;
    try {
      sum = await runTUI(cfg, headerInfo(cfg), palette, controller.signal);
    } catch (err) {
      console.error(`[error] ${message(err)}`);
      return 1;
    }
  }

  if (sum.error === null) return 0;
  if (sum.error instanceof engine.AbortedError) return 130;
  return 1;
}

/** Finds the repo and home, and loads the manifest. runner is set by main. */
function config(repo: string | undefined): engine.Config {
  // Built to <repo>/installer/dist/main.js.
  repo = path.resolve(repo ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "../.."));
  const home = os.homedir();
  return {
    repo,
    home,
    manifest: load(path.join(repo, "installer", "manifest.json")),
    stateHome: process.env.XDG_STATE_HOME || path.join(home, ".local", "state"),
    dataHome: process.env.XDG_DATA_HOME || path.join(home, ".local", "share"),
    runner: new ExecRunner(),
  };
}

/** Gathers what the TUI header shows. */
function headerInfo(cfg: engine.Config): Info {
  const git = (...args: string[]) => {
    try {
      return execFileSync("git", ["-C", cfg.repo, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      return "?";
    }
  };
  const rel = path.relative(cfg.home, cfg.repo);
  return {
    host: os.hostname().split(".")[0]!,
    platform: `${process.platform}/${process.arch}`,
    branch: git("rev-parse", "--abbrev-ref", "HEAD"),
    commit: git("rev-parse", "--short", "HEAD"),
    repo: rel.startsWith("..") ? cfg.repo : `~/${rel}`,
    dryRun: cfg.dryRun,
    overwrite: cfg.overwrite,
    mac: cfg.mac,
    upgrade: cfg.upgrade,
  };
}

// Exit explicitly, since an open stdin (the plain prompt) would keep Node
// running, but only once stdout is flushed: writes to a pipe are async on
// macOS, and the last line is the one Ansible reads.
function exit(code: number): void {
  process.stdout.write("", () => process.exit(code));
}

main().then(exit, (err) => {
  console.error(`[error] ${err instanceof Error ? (err.stack ?? err.message) : err}`);
  exit(1);
});
