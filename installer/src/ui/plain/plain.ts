// Prints a run as one line per result, for Ansible, the NixOS login service,
// and anything else without a terminal. The format matches the old
// install.sh: `[tag] dest (detail)` lines and a final `changed=N
// unchanged=M` line, which Ansible's changed_when and the NixOS bootstrap
// service parse.

import { createInterface } from "node:readline";
import { AbortedError, type Reporter, type Summary } from "../../engine/engine.js";
import { summary, type Change } from "../../jsonmerge/jsonmerge.js";
import type { Decider } from "../../ops/ops.js";
import { tag, type Result } from "../../result/result.js";

/** Where output goes: process.stdout, or a buffer in tests. */
export interface Writer {
  write(s: string): unknown;
}

/** Writes results to w as they finish. */
export function reporter(w: Writer): Reporter {
  return {
    start() {},
    finish(_s, _i, results) {
      for (const r of results) line(w, r);
    },
  };
}

/** Writes one result. */
export function line(w: Writer, r: Result): void {
  w.write(`[${tag(r.status)}] ${r.name}${r.detail ? ` (${r.detail})` : ""}\n`);
  for (const l of r.lines ?? []) w.write(`  ${l}\n`);
}

/** Writes what kind of run this is, if it's not a normal one. */
export function header(
  w: Writer,
  mode: { dryRun?: boolean; overwrite?: boolean; work?: boolean } = {},
): void {
  if (mode.dryRun) w.write("[dry-run] nothing will be changed\n");
  if (mode.overwrite) w.write("[overwrite] copy-guarded files are replaced without asking\n");
  if (mode.work) w.write("[work] entries marked skip: work are skipped\n");
}

/** Writes the summary line (always last). */
export function footer(w: Writer, sum: Summary): void {
  if (sum.error instanceof AbortedError) w.write("[error] aborted\n");
  w.write(`changed=${sum.tally.changed} unchanged=${sum.tally.unchanged}\n`);
}

/**
 * Asks about each change on input/output with a Y/n prompt (default: keep).
 * It's for --plain runs in a terminal. Closed input or an aborted signal
 * throws AbortedError.
 */
export function decider(
  input: NodeJS.ReadableStream,
  output: Writer,
  signal?: AbortSignal,
): Decider {
  const aborted = new Promise<never>((_, reject) =>
    signal?.addEventListener("abort", () => reject(new AbortedError()), { once: true }),
  );
  // Only awaited while a prompt is open; an abort at any other time must
  // not count as an unhandled rejection.
  aborted.catch(() => {});
  let lines: AsyncIterator<string> | undefined; // opened on the first question

  return async (dest: string, changes: Change[]) => {
    // terminal: false leaves Ctrl-C to the terminal, which sends SIGINT.
    lines ??= createInterface({ input, terminal: false })[Symbol.asyncIterator]();
    output.write(`${dest} has local changes not in the repo:\n`);
    const kept: Change[] = [];
    for (const c of changes) {
      output.write(`  ${summary(c)}\n    Keep this change? [Y/n] `);
      const next = await Promise.race([lines.next(), aborted]);
      if (next.done) throw new AbortedError(); // input closed mid-prompt
      const answer = next.value.trim().toLowerCase();
      if (answer !== "n" && answer !== "no") kept.push(c);
    }
    return kept;
  };
}
