import { existsSync } from "node:fs";
import path from "node:path";
import { failed, ok } from "../result/result.js";
import { tilde, writeLog, type Env, type Step } from "./steps.js";

const name = "homebrew (Brewfile)";

/**
 * Installs whatever the repo's Brewfile lists that's missing (`--mac`
 * only). Outdated entries are left alone unless env.upgrade (`--upgrade`)
 * is set: brew bundle would otherwise upgrade them too. Additive only, like
 * the Ansible path: it never runs `brew bundle cleanup`, so nothing that
 * isn't listed is ever uninstalled. Casks that need an interactive sudo
 * prompt are deliberately not in the Brewfile (see README.md).
 *
 * A failure here doesn't stop the run (see engine.plan): the rest of the
 * install still happens, and the run still fails at the end.
 */
export const homebrew: Step = {
  name,
  async run(env, signal) {
    const brew = findBrew(env);
    if (brew === null) {
      return failed(
        name,
        "Homebrew isn't installed -- install it first (https://brew.sh), then re-run",
      );
    }
    const brewfile = path.join(env.repo, "Brewfile");
    const logFile = path.join(env.stateHome, "dotfiles-brew-bundle.log");
    const bundle = (cmd: string, ...extra: string[]) => {
      const args = ["bundle", cmd, ...extra];
      // On check too, so outdated entries don't count as missing.
      if (!env.upgrade) args.push("--no-upgrade");
      args.push(`--file=${brewfile}`);
      return env.run.run(env.repo, brew, args, signal);
    };
    const [wouldDo, did] = env.upgrade
      ? ["would install or upgrade", "installed or upgraded"]
      : ["would install", "installed"];

    const check = await bundle("check", "--verbose");
    if (check.ok) {
      return ok(
        name,
        env.upgrade
          ? "everything in the Brewfile is installed and up to date"
          : "everything in the Brewfile is installed",
      );
    }
    const missing = missingFromCheck(check.out);
    // The check failed without naming anything to install: brew itself went wrong.
    if (missing.length === 0) {
      writeLog(logFile, check.out);
      return failed(name, `brew bundle check failed, see ${tilde(env.home, logFile)}`);
    }
    if (env.dryRun) {
      return { name, status: "updated", detail: `${wouldDo} ${missing.length}`, lines: missing };
    }

    const install = await bundle("install");
    writeLog(logFile, install.out);
    if (!install.ok) {
      // Show brew's own reasons, so the cause is visible without the log
      // (e.g. in Ansible output); fall back to what was missing.
      const reasons = failuresFromInstall(install.out);
      return failed(
        name,
        `brew bundle failed, full output in ${tilde(env.home, logFile)}`,
        reasons.length > 0 ? reasons : missing,
      );
    }
    return { name, status: "updated", detail: `${did} ${missing.length}`, lines: missing };
  },
};

/**
 * Finds brew on PATH or at its default prefixes (Ansible and fresh shells
 * may not have it on PATH).
 */
export function findBrew(
  env: Env,
  prefixes = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"],
): string | null {
  return env.run.lookPath("brew") ?? prefixes.find((p) => existsSync(p)) ?? null;
}

/**
 * Pulls the entries out of `brew bundle check --verbose` lines like
 * "→ Formula bat needs to be installed or updated.".
 */
export function missingFromCheck(out: string): string[] {
  return out
    .split("\n")
    .map((line) => line.trim().replace(/^→/, "").trim())
    .filter((line) => line.indexOf(" needs to be") > 0)
    .map((line) => line.slice(0, line.indexOf(" needs to be")).trim());
}

/**
 * Pulls brew's failure lines out of `brew bundle install` output:
 * "Error: ..." and "Installing X has failed!", plus the closing "N Brewfile
 * dependencies failed to install" count.
 */
export function failuresFromInstall(out: string): string[] {
  const lines = out
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.startsWith("Error:") ||
        line.includes("has failed!") ||
        line.includes("failed to install"),
    );
  return [...new Set(lines)];
}
