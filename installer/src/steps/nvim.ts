import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { failed, message, ok } from "../result/result.js";
import { findTool, tilde, writeLog, type Env, type Step } from "./steps.js";

const name = "nvim plugins";

/**
 * Puts every lazy.nvim plugin on the commit nvim/lazy-lock.json pins, so
 * all machines run the same plugin versions. Plugins are updated on one
 * machine (`:Lazy update`) and the lockfile committed; everywhere else,
 * pulling and re-running the installer catches up (nvim/README.md, "Plugin
 * updates"). Skipped without a lockfile: `Lazy restore` would then move
 * every plugin to its latest commit.
 *
 * Trap: when nvim starts and lazy installs a missing plugin (a new machine,
 * or a pull that added one), lazy rewrites the whole lockfile with the
 * commits currently installed *before* `Lazy! restore` runs, so the restore
 * then has nothing to do. So the lockfile is saved first; if lazy rewrote
 * it, it's put back and the restore runs again (the plugin is installed by
 * then). The result is checked against the lockfile itself.
 */
export const nvimPlugins: Step = {
  name,
  async run(env, signal) {
    const nvim = findTool(env, "nvim");
    if (nvim === null) return { name, status: "skipped", detail: "nvim not installed" };
    const lockfile = path.join(env.repo, "nvim", "lazy-lock.json");
    let saved: string;
    try {
      saved = readFileSync(lockfile, "utf8");
    } catch {
      return { name, status: "skipped", detail: "no nvim/lazy-lock.json" };
    }
    let pins: Map<string, string>;
    try {
      pins = parseLock(saved);
    } catch (err) {
      return failed(name, `can't read nvim/lazy-lock.json: ${message(err)}`);
    }

    const lazyDir = path.join(env.dataHome, "nvim", "lazy");
    const logFile = path.join(env.stateHome, "dotfiles-lazy-restore.log");
    const before = await pluginRevs(env, lazyDir, signal);

    if (env.dryRun) {
      const off = mismatches(pins, before);
      if (off.length === 0) return ok(name, "match nvim/lazy-lock.json");
      const detail = `would restore ${off.length} to nvim/lazy-lock.json`;
      return { name, status: "updated", detail, lines: off };
    }

    const restore = async () => {
      const res = await env.run.run(
        env.home,
        nvim, // the full path: it may not be on PATH (see findTool)
        ["--headless", "+Lazy! restore", "+qa"],
        signal,
      );
      writeLog(logFile, res.out);
      return res.ok;
    };
    const rewritten = () => {
      try {
        return readFileSync(lockfile, "utf8") !== saved;
      } catch {
        return true; // gone counts too: put it back
      }
    };
    const putBack = () => writeFileSync(lockfile, saved);
    const restoreFailed = failed(name, `Lazy restore failed, see ${tilde(env.home, logFile)}`);

    // The trap described above. However this ends, the lockfile is left as
    // it was found.
    if (!(await restore())) {
      putBack();
      return restoreFailed;
    }
    if (rewritten()) {
      putBack();
      if (!(await restore())) {
        putBack();
        return restoreFailed;
      }
    }
    if (rewritten()) putBack(); // in case the second run rewrote it again

    const after = await pluginRevs(env, lazyDir, signal);
    const off = mismatches(pins, after);
    if (off.length > 0) {
      const detail = `not on nvim/lazy-lock.json's commits (see ${tilde(env.home, logFile)})`;
      return failed(name, detail, off);
    }
    const moved = [...after.keys()].filter((p) => before.get(p) !== after.get(p)).sort();
    if (moved.length === 0) return ok(name, "match nvim/lazy-lock.json");
    const detail = `restored ${moved.length} to nvim/lazy-lock.json`;
    return { name, status: "updated", detail, lines: moved };
  },
};

/** Reads lazy-lock.json: {"plugin": {"branch": ..., "commit": ...}}, as plugin -> commit. */
export function parseLock(text: string): Map<string, string> {
  const lock = JSON.parse(text) as Record<string, { commit?: string }>;
  const pins = new Map<string, string>();
  for (const [plugin, entry] of Object.entries(lock)) {
    if (entry?.commit) pins.set(plugin, entry.commit);
  }
  return pins;
}

/** The checked-out commit of each plugin under lazyDir. */
async function pluginRevs(env: Env, lazyDir: string, signal?: AbortSignal) {
  const revs = new Map<string, string>();
  let names: string[] = [];
  try {
    names = readdirSync(lazyDir);
  } catch {
    return revs; // nothing installed yet
  }
  for (const plugin of names) {
    const dir = path.join(lazyDir, plugin);
    if (!existsSync(path.join(dir, ".git"))) continue;
    const res = await env.run.run(dir, "git", ["-C", dir, "rev-parse", "HEAD"], signal);
    if (res.ok) revs.set(plugin, res.out.trim());
  }
  return revs;
}

/**
 * Lists pinned plugins not on their pinned commit, sorted, as
 * "name (have abc1234, want def5678)".
 */
function mismatches(pins: Map<string, string>, revs: Map<string, string>): string[] {
  const off: string[] = [];
  for (const [plugin, want] of pins) {
    const have = revs.get(plugin);
    if (have === undefined) off.push(`${plugin} (not installed)`);
    else if (have !== want) off.push(`${plugin} (have ${short(have)}, want ${short(want)})`);
  }
  return off.sort();
}

const short = (sha: string) => sha.slice(0, 7);
