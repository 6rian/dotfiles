import { rmSync, symlinkSync, unlinkSync } from "node:fs";
import { failed, ok, type Result } from "../result/result.js";
import { act, destPath, ensureParent, exists, srcPath, symlinkTarget, type Env } from "./ops.js";

/**
 * Makes dest a symlink to src. A symlink pointing anywhere else is
 * relinked; a real file or directory in the way is replaced.
 */
export function link(env: Env, src: string, dest: string): Result {
  const s = srcPath(env, src);
  const d = destPath(env, dest);
  if (!exists(s)) return failed(dest, `source ${src} is missing from the repo`);
  ensureParent(env, d);

  const current = symlinkTarget(d);
  if (current !== null) {
    if (current === s) return ok(dest);
    act(env, () => {
      unlinkSync(d);
      symlinkSync(s, d);
    });
    return { name: dest, status: "relinked", detail: `was -> ${current}` };
  }

  if (exists(d)) {
    act(env, () => {
      rmSync(d, { recursive: true, force: true });
      symlinkSync(s, d);
    });
    return { name: dest, status: "replaced", detail: "a real file or directory was in the way" };
  }

  act(env, () => symlinkSync(s, d));
  return { name: dest, status: "created", detail: `-> ${src}` };
}
