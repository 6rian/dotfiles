// The outcome of putting one thing in place, shared by every kind of step
// so the UIs can show them all the same way.

/** What happened (or, in a dry run, what would happen). */
export type Status =
  | "ok" // already right; nothing done
  | "created" // made from nothing
  | "relinked" // a symlink pointed somewhere else; fixed
  | "replaced" // a real file or directory was in the way; moved aside
  | "migrated" // a symlink from the old layout became a copy
  | "seeded" // a per-machine file was created from its template
  | "updated" // existing content was brought in line with the repo
  | "skipped" // not applicable on this host
  | "failed"; // went wrong; fails the run

/** One outcome. */
export interface Result {
  /** What it's about: a $HOME-relative dest, or a step name. */
  name: string;
  status: Status;
  /** Short note shown after the name, e.g. "was -> /old/path". */
  detail?: string;
  /** Longer detail shown under it, one item per line. */
  lines?: string[];
}

/**
 * The label in plain output. The tags match the old install.sh, so anything
 * reading its log keeps working.
 */
export function tag(status: Status): string {
  switch (status) {
    case "ok":
      return "ok";
    case "created":
    case "updated":
      return "changed";
    case "relinked":
      return "removed-stale";
    case "replaced":
      return "replaced-non-symlink";
    case "migrated":
      return "migrated-from-symlink";
    case "seeded":
      return "seeded";
    case "skipped":
      return "skip";
    case "failed":
      return "error";
  }
}

/** Whether the status counts toward `changed=`. */
export function isChange(status: Status): boolean {
  return status !== "ok" && status !== "skipped" && status !== "failed";
}

export function ok(name: string, detail?: string): Result {
  return { name, status: "ok", detail };
}

export function failed(name: string, detail: string, lines?: string[]): Result {
  return { name, status: "failed", detail, lines };
}

/** Counts results the way the summary line does. */
export class Tally {
  changed = 0;
  unchanged = 0;
  skipped = 0;
  failed = 0;

  add(r: Result): void {
    if (r.status === "failed") this.failed++;
    else if (r.status === "skipped") this.skipped++;
    else if (isChange(r.status)) this.changed++;
    else this.unchanged++;
  }
}

/** The message of a caught value, for a result's detail. */
export function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The run was cancelled: Ctrl-C or SIGTERM, between items or while a
 * prompt was open, or the prompt's input closed. Ops let it through instead
 * of turning it into a failed result, so the run exits 130.
 */
export class AbortedError extends Error {
  constructor() {
    super("aborted");
  }
}
