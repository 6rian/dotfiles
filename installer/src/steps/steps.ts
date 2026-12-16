// The install steps that aren't manifest entries: git submodules,
// Homebrew, the first-run theme and nvim plugin versions.

import { mkdirSync, writeFileSync } from "node:fs";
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
    writeFileSync(file, out);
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
