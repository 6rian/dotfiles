import { readdirSync, rmdirSync, symlinkSync, unlinkSync } from "node:fs";
import path from "node:path";
import { failed, ok, type Result } from "../result/result.js";
import { act, destPath, ensureParent, exists, isDir, symlinkTarget, type Env } from "./ops.js";
import { realDir } from "./realdir.js";

/**
 * Puts ~/working/repos in place on hosts that may still have a legacy
 * ~/repos that other config hardcodes. If ~/repos is a real directory, dest
 * becomes a symlink to it rather than a second, empty repos directory;
 * otherwise dest is a plain real directory.
 *
 * TODO: once nothing refers to ~/repos any more, delete this and use a plain
 * `dir` entry for working/repos.
 */
export function reposCompat(env: Env, dest: string): Result {
  const d = destPath(env, dest);
  const legacy = path.join(env.home, "repos");

  // Only a real ~/repos directory counts as legacy, not a symlink.
  if (symlinkTarget(legacy) !== null || !isDir(legacy)) return realDir(env, dest);

  const current = symlinkTarget(d);
  if (current !== null) {
    if (current === legacy) return ok(dest, "-> ~/repos");
    act(env, () => {
      unlinkSync(d);
      symlinkSync(legacy, d);
    });
    return { name: dest, status: "relinked", detail: `was -> ${current}` };
  }

  if (isDir(d)) {
    if (readdirSync(d).length > 0) {
      return failed(
        dest,
        "is a non-empty real directory but ~/repos also exists -- resolve manually",
      );
    }
    act(env, () => {
      rmdirSync(d);
      symlinkSync(legacy, d);
    });
    return {
      name: dest,
      status: "replaced",
      detail: "empty dir replaced with symlink to ~/repos",
    };
  }

  if (exists(d)) {
    return failed(dest, "exists and is not a directory or symlink -- resolve manually");
  }
  ensureParent(env, d);
  act(env, () => symlinkSync(legacy, d));
  return { name: dest, status: "created", detail: "symlinked to ~/repos" };
}
