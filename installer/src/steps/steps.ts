// The install steps that aren't manifest entries: git submodules,
// Homebrew, the first-run theme and nvim plugin versions.

import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Result } from "../result/result.js";
import type { Runner } from "../runner/runner.js";

/** What the steps need. */
export interface Env {
  repo: string;
  home: string;
  /** $XDG_STATE_HOME, or ~/.local/state */
  stateHome: string;
  /** $XDG_DATA_HOME, or ~/.local/share */
  dataHome: string;
  dryRun?: boolean;
  /** Homebrew: also upgrade outdated Brewfile entries. */
  upgrade?: boolean;
  run: Runner;
  /** Where findTool looks after PATH. Defaults to Homebrew's bin folders. */
  toolDirs?: string[];
}

/**
 * Homebrew's bin folders (Apple silicon, then Intel). Ansible and systemd
 * run with a minimal PATH that often leaves them out, so a brew, or a
 * Neovim brew just installed, would otherwise look missing.
 */
export const brewBins = ["/opt/homebrew/bin", "/usr/local/bin"];

/** Finds name on PATH, then in env.toolDirs; returns its full path or null. */
export function findTool(env: Env, name: string): string | null {
  return (
    env.run.lookPath(name) ??
    (env.toolDirs ?? brewBins).map((d) => path.join(d, name)).find((p) => existsSync(p)) ??
    null
  );
}

/** One named step. */
export interface Step {
  name: string;
  run(env: Env, signal?: AbortSignal): Promise<Result>;
}

/** Saves a command's output where the user can read it after a failure. */
export function writeLog(file: string, out: string): void {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    // Private: command output can hold URLs with credentials, or paths
    // that say more than they should. chmod also tightens an older log.
    writeFileSync(file, out, { mode: 0o600 });
    chmodSync(file, 0o600);
  } catch {
    // the log is a convenience; never fail a step over it
  }
}

/** Shortens a path under home for display. */
export function tilde(home: string, file: string): string {
  const rel = path.relative(home, file);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? `~/${rel}` : file;
}

export { submodules } from "./submodules.js";
export { themeVariant } from "./theme.js";
export { nvimPlugins } from "./nvim.js";
export { homebrew } from "./homebrew.js";
