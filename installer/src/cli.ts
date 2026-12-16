// The command line: parses options, loads the manifest and runs the install
// with the TUI or plain output. Everything it touches comes in through IO,
// so it can be tested; main.ts passes the real process.

import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as engine from "./engine/engine.js";
import { load } from "./manifest/manifest.js";
import { message } from "./result/result.js";
import { ExecRunner, type Runner } from "./runner/runner.js";
import { readVariant } from "./steps/theme.js";
import * as plain from "./ui/plain/plain.js";
import type { Info } from "./ui/tui/model.js";
import { run as runTUI, type Streams } from "./ui/tui/run.js";
import { dark, light } from "./ui/tui/styles.js";

export const usage = `Usage: install.sh [options]

Puts this dotfiles repo in place. Safe to re-run: a clean run changes nothing.

Options:
  -n, --dry-run     show what would change, and change nothing
  -o, --overwrite   replace copy-guarded files (~/.claude/settings.json)
                    with the repo's version instead of asking which local
                    changes to keep
      --mac         also install what the Brewfile lists that's missing
                    (never upgrades or uninstalls anything)
      --upgrade     with --mac, also upgrade outdated Brewfile entries
      --work        this is a work machine: skip the manifest entries
                    marked "skip": ["work"]
      --plain       print plain lines instead of the TUI (automatic
                    without a terminal)
  -h, --help        show this help
`;

/** What the command line reads and writes. */
export interface IO {
  argv: string[];
  stdin: Streams["stdin"] & { isTTY?: boolean };
  stdout: Streams["stdout"] & { isTTY?: boolean };
  stderr: plain.Writer;
  env: Record<string, string | undefined>;
  home: string;
  platform: string;
  /** Aborted on SIGINT and SIGTERM. */
  signal: AbortSignal;
  /** Runs commands; tests pass a fake. Defaults to real ones. */
  runner?: Runner;
}

/** Runs the installer and returns the exit status: 0 done, 1 failed, 2 bad options, 130 aborted. */
export async function main(io: IO): Promise<number> {
  const error = (s: string) => io.stderr.write(`${s}\n`);
  let args;
  try {
    args = parseArgs({
      args: io.argv,
      options: {
        "dry-run": { type: "boolean", short: "n" },
        overwrite: { type: "boolean", short: "o" },
        mac: { type: "boolean" },
        upgrade: { type: "boolean" },
        work: { type: "boolean" },
        plain: { type: "boolean" },
        repo: { type: "string" }, // set by install.sh; not in --help
        help: { type: "boolean", short: "h" },
      },
      // Accepted here so a stray argument gets the usage below, not Node's error.
      allowPositionals: true,
    });
  } catch (err) {
    // Node's messages run on with advice about "--"; the first sentence is enough.
    error(`installer: ${message(err).split(". ")[0]}`);
    return 2;
  }
  const opts = args.values;
  if (opts.help) {
    io.stdout.write(usage);
    return 0;
  }
  if (args.positionals.length > 0) {
    io.stderr.write(usage);
    return 2;
  }
  if (opts.upgrade && !opts.mac) {
    error("[error] --upgrade only works with --mac");
    return 2;
  }
  if (opts.mac && io.platform !== "darwin") {
    error("[error] --mac only works on macOS");
    return 2;
  }

  let cfg: engine.Config;
  try {
    cfg = config(opts.repo, io.home, io.env);
  } catch (err) {
    error(`[error] ${message(err)}`);
    return 1;
  }
  cfg.dryRun = opts["dry-run"];
  cfg.overwrite = opts.overwrite;
  cfg.mac = opts.mac;
  cfg.upgrade = opts.upgrade;
  cfg.work = opts.work;

  // The TUI needs a terminal at both ends: stdin for keys, stdout to draw on.
  const stdinTTY = io.stdin.isTTY === true;
  const usePlain = opts.plain || !stdinTTY || !io.stdout.isTTY;

  let sum: engine.Summary;
  if (usePlain) {
    cfg.runner = io.runner ?? new ExecRunner();
    // Ask about local changes only if someone can answer. With no decider, a
    // copy-guarded file that has local changes fails the run (ops/guarded.ts).
    if (stdinTTY) cfg.decide = plain.decider(io.stdin, io.stdout, io.signal);
    plain.header(io.stdout, cfg);
    sum = await engine.run(engine.plan(cfg), plain.reporter(io.stdout), io.signal);
    plain.footer(io.stdout, sum);
  } else {
    // Detached, so no command can prompt over the TUI (see ExecRunner).
    cfg.runner = io.runner ?? new ExecRunner(true);
    const palette = readVariant(cfg.stateHome) === "light" ? light : dark;
    try {
      sum = await runTUI(cfg, headerInfo(cfg, io.platform), palette, io.signal, io);
    } catch (err) {
      error(`[error] ${message(err)}`);
      return 1;
    }
  }

  if (sum.error === null) return 0;
  if (sum.error instanceof engine.AbortedError) return 130;
  return 1;
}

/**
 * Finds the repo and loads the manifest. Without repo, it's the checkout
 * this file was built in (<repo>/installer/dist/cli.js). The run options
 * are left unset and runner is a placeholder: main fills them in.
 */
export function config(
  repo: string | undefined,
  home: string,
  env: Record<string, string | undefined>,
): engine.Config {
  repo = path.resolve(repo ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "../.."));
  return {
    repo,
    home,
    manifest: load(path.join(repo, "installer", "manifest.json")),
    stateHome: env.XDG_STATE_HOME || path.join(home, ".local", "state"),
    dataHome: env.XDG_DATA_HOME || path.join(home, ".local", "share"),
    runner: new ExecRunner(),
  };
}

/** Gathers what the TUI header shows. */
export function headerInfo(cfg: engine.Config, platform: string): Info {
  const git = (...args: string[]) => {
    try {
      return execFileSync("git", ["-C", cfg.repo, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      return "?"; // no git, or not a checkout: the header is only for show
    }
  };
  const rel = path.relative(cfg.home, cfg.repo); // shown as ~/... when under home
  return {
    host: os.hostname().split(".")[0]!,
    platform: `${platform}/${process.arch}`,
    branch: git("rev-parse", "--abbrev-ref", "HEAD"),
    commit: git("rev-parse", "--short", "HEAD"),
    repo: rel.startsWith("..") || path.isAbsolute(rel) ? cfg.repo : `~/${rel}`,
    dryRun: cfg.dryRun,
    overwrite: cfg.overwrite,
    mac: cfg.mac,
    upgrade: cfg.upgrade,
    work: cfg.work,
  };
}
