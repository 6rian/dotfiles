// Puts manifest entries in place, one function per kind.
//
// Every op is idempotent: run twice, the second run reports "ok" for every
// entry. Ops also heal what an older repo layout left behind (a symlink
// pointing at a moved source, a symlink where a real directory now belongs),
// but they only ever touch the destination they're given; they never scan
// $HOME.
//
// In a dry run, ops report what they would do and change nothing.

import { lstatSync, mkdirSync, readlinkSync, realpathSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import type { Change } from "../jsonmerge/jsonmerge.js";
import type { Entry } from "../manifest/manifest.js";
import { AbortedError, failed, message, type Result } from "../result/result.js";
import { copy } from "./copy.js";
import { copyGuarded } from "./guarded.js";
import { link } from "./link.js";
import { realDir } from "./realdir.js";
import { reposCompat } from "./reposcompat.js";
import { seed } from "./seed.js";

/**
 * Asks which local changes to a copy-guarded file to keep, and resolves to
 * the kept ones.
 */
export type Decider = (dest: string, changes: Change[]) => Promise<Change[]>;

/** What every op needs. */
export interface Env {
  /** Repo root. */
  repo: string;
  /** Target home directory. */
  home: string;
  dryRun?: boolean;
  /** copy-guarded: replace without comparing. */
  overwrite?: boolean;
  /** copy-guarded: asks which changes to keep. Without it, nobody can be asked. */
  decide?: Decider;
}

/**
 * Puts one entry in place. Most kinds give one result; a copy of a directory
 * gives one per file (plus one if a stale symlink was removed). It rejects
 * only with AbortedError.
 */
export async function apply(env: Env, e: Entry): Promise<Result[]> {
  try {
    switch (e.kind) {
      case "link":
        return [link(env, e.src!, e.dest)];
      case "dir":
        return [realDir(env, e.dest)];
      case "copy":
        return copy(env, e.src!, e.dest);
      case "copy-guarded":
        return await copyGuarded(env, e.src!, e.dest);
      case "seed":
        return [seed(env, e.src!, e.dest)];
      case "repos-compat":
        return [reposCompat(env, e.dest)];
    }
  } catch (err) {
    // Anything an op throws (a filesystem error) becomes a failed result,
    // except an AbortedError from the decider, which ends the run.
    if (err instanceof AbortedError) throw err;
    return [failed(e.dest, message(err))];
  }
}

export const srcPath = (env: Env, rel: string) => path.join(env.repo, rel);
export const destPath = (env: Env, rel: string) => path.join(env.home, rel);

/** Runs fn unless this is a dry run. */
export function act(env: Env, fn: () => void): void {
  if (!env.dryRun) fn();
}

/** Creates file's parent directory. */
export function ensureParent(env: Env, file: string): void {
  act(env, () => mkdirSync(path.dirname(file), { recursive: true }));
}

/** Where the symlink at file points, or null if it isn't one. */
export function symlinkTarget(file: string): string | null {
  const st = lstatSync(file, { throwIfNoEntry: false });
  return st?.isSymbolicLink() ? readlinkSync(file) : null;
}

/** Whether anything (even a dangling symlink) is at file. */
export function exists(file: string): boolean {
  return lstatSync(file, { throwIfNoEntry: false }) !== undefined;
}

/** Whether file is a directory, or a symlink to one. */
export function isDir(file: string): boolean {
  return statSync(file, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/**
 * Whether the symlink at file, pointing at target, was left by this repo's
 * older layout (it points into the repo) or points nowhere. Only those are
 * safe to replace: a symlink to a directory of the user's own (a synced
 * folder, another volume) is their setup, not ours.
 */
export function isStaleLink(env: Env, file: string, target: string): boolean {
  const resolved = path.resolve(path.dirname(file), target);
  if (!exists(resolved)) return true;
  const real = realpathSync(resolved);
  const repo = realpathSync(env.repo);
  return real === repo || real.startsWith(repo + path.sep);
}

/**
 * Moves what's at file aside to file.bak-<time>, so nothing in the way is
 * ever deleted. Returns the backup's name. A dry run moves nothing but
 * still names it.
 */
export function backUp(env: Env, file: string, now = new Date()): string {
  // Local time, e.g. 20261215-222504, so it matches the clock you read.
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const backup = `${file}.bak-${stamp}`;
  if (exists(backup)) throw new Error(`${path.basename(backup)} already exists`);
  act(env, () => renameSync(file, backup));
  return path.basename(backup);
}
