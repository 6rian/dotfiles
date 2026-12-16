import { failed, ok } from "../result/result.js";
import type { Step } from "./steps.js";

const name = "git submodules";

/**
 * Initializes any git submodule that isn't yet (e.g. tmux plugins after a
 * fresh clone without --recurse-submodules).
 */
export const submodules: Step = {
  name,
  async run(env, signal) {
    const git = (...args: string[]) =>
      env.run.run(env.repo, "git", ["-C", env.repo, ...args], signal);

    const status = await git("submodule", "status");
    if (!status.ok) return failed(name, `git submodule status failed: ${status.out.trim()}`);
    if (status.out.trim() === "") {
      return { name, status: "skipped", detail: "none in this repo" };
    }

    // An uninitialized submodule's line starts with "-": "-<sha> <path>".
    const missing = status.out
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("-"))
      .map((line) => line.split(/\s+/)[1])
      .filter((p): p is string => p !== undefined);
    if (missing.length === 0) return ok(name);

    if (!env.dryRun) {
      const update = await git("submodule", "update", "--init", "--recursive");
      if (!update.ok) return failed(name, `git submodule update failed: ${update.out.trim()}`);
    }
    return { name, status: "created", detail: `initialized ${missing.join(", ")}` };
  },
};
