import { symlinkSync, unlinkSync } from "node:fs";
import { failed, ok, type Result } from "../result/result.js";
import {
  act,
  backUp,
  destPath,
  ensureParent,
  exists,
  srcPath,
  symlinkTarget,
  type Env,
} from "./ops.js";

/**
 * Makes dest a symlink to src. A symlink pointing anywhere else is
 * relinked; a real file or directory in the way is moved aside to
 * dest.bak-<time>, never deleted.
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
    const backup = backUp(env, d);
    act(env, () => symlinkSync(s, d));
    return { name: dest, status: "replaced", detail: `what was there is now ${backup}` };
  }

  act(env, () => symlinkSync(s, d));
  return { name: dest, status: "created", detail: `-> ${src}` };
}
