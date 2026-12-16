import { mkdirSync, unlinkSync } from "node:fs";
import { failed, ok, type Result } from "../result/result.js";
import { act, destPath, exists, isDir, isStaleLink, symlinkTarget, type Env } from "./ops.js";

/**
 * Makes dest a real directory. These are places that hold both managed and
 * unmanaged files (e.g. ~/.config/tmux, ~/.claude), so a symlink left there
 * by an older layout, when the whole directory was linked, is replaced with
 * a real directory. A symlink to a directory outside the repo is the
 * user's own and is kept.
 */
export function realDir(env: Env, dest: string): Result {
  const d = destPath(env, dest);

  const current = symlinkTarget(d);
  if (current !== null && !isStaleLink(env, d, current)) {
    if (isDir(d)) return ok(dest, `symlink -> ${current}, kept`);
    return failed(dest, `is a symlink -> ${current}, not a directory -- resolve manually`);
  }
  if (current !== null) {
    act(env, () => {
      unlinkSync(d);
      mkdirSync(d, { recursive: true });
    });
    env.healed?.add(d);
    return {
      name: dest,
      status: "relinked",
      detail: `was a symlink -> ${current}, now a real directory`,
    };
  }

  if (isDir(d)) return ok(dest);
  if (exists(d)) return failed(dest, "exists and is not a directory -- resolve manually");
  act(env, () => mkdirSync(d, { recursive: true }));
  return { name: dest, status: "created", detail: "directory" };
}
