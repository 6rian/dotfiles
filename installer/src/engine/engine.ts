// Runs the install: builds the ordered list of sections (bootstrap steps,
// the manifest's groups, post-install steps) and runs them, telling a
// Reporter about progress. It has no UI code; the TUI and the plain
// renderer are both Reporters.

import type { Entry, HostKind, Manifest } from "../manifest/manifest.js";
import * as ops from "../ops/ops.js";
import { AbortedError, failed, message, Tally, type Result } from "../result/result.js";
import type { Runner } from "../runner/runner.js";
import * as steps from "../steps/steps.js";

/** Everything a run needs. */
export interface Config {
  repo: string;
  home: string;
  stateHome: string;
  dataHome: string;
  dryRun?: boolean;
  /** -o: replace copy-guarded files without asking. */
  overwrite?: boolean;
  /** --mac: install what the Brewfile lists that's missing. */
  mac?: boolean;
  /** --upgrade: with mac, also upgrade outdated entries. */
  upgrade?: boolean;
  /** --work: a work machine; entries with skip: ["work"] are skipped. */
  work?: boolean;
  manifest: Manifest;
  runner: Runner;
  /** Where steps look for brew and nvim after PATH; tests set []. */
  toolDirs?: string[];
  /**
   * Asks which local changes to a copy-guarded file to keep.
   * Unset when nobody can be asked.
   */
  decide?: ops.Decider;
}

/** One thing to put in place: a manifest entry or a step. */
export interface Item {
  label: string;
  /** A failure here is reported and fails the run, but the items after it still run. */
  keepGoing?: boolean;
  run(signal: AbortSignal): Promise<Result[]>;
}

/** A titled list of items. */
export interface Section {
  name: string;
  items: Item[];
}

/** Hears about progress, in order. section and item are indexes into the plan. */
export interface Reporter {
  start(section: number, item: number): void;
  finish(section: number, item: number, results: Result[]): void;
}

/** The outcome of a run. */
export interface Summary {
  tally: Tally;
  elapsedMs: number;
  /** null, an AbortedError, or what failed. */
  error: Error | null;
}

export { AbortedError } from "../result/result.js";

/** How a skipped entry explains itself. */
const hostLabel: Record<HostKind, string> = { work: "work machine" };

/** Lists the sections a run of cfg will go through, in order. */
export function plan(cfg: Config): Section[] {
  const stepEnv: steps.Env = {
    repo: cfg.repo,
    home: cfg.home,
    stateHome: cfg.stateHome,
    dataHome: cfg.dataHome,
    dryRun: cfg.dryRun,
    upgrade: cfg.upgrade,
    run: cfg.runner,
    toolDirs: cfg.toolDirs,
  };
  const step = (s: steps.Step, keepGoing = false): Item => ({
    label: s.name,
    keepGoing,
    run: async (signal) => [await s.run(stepEnv, signal)],
  });

  const opsEnv: ops.Env = {
    repo: cfg.repo,
    home: cfg.home,
    dryRun: cfg.dryRun,
    overwrite: cfg.overwrite,
    decide: cfg.decide,
    healed: new Set(),
  };
  const host: HostKind[] = cfg.work ? ["work"] : [];
  // An entry skipped on this host stays in the plan as an item that only
  // reports "skipped", so it's shown and counted instead of quietly dropped.
  const entry = (e: Entry): Item => {
    const skipOn = e.skip?.find((k) => host.includes(k));
    const run = skipOn
      ? async (): Promise<Result[]> => [
          { name: e.dest, status: "skipped", detail: hostLabel[skipOn] },
        ]
      : () => ops.apply(opsEnv, e);
    // Entries don't depend on each other, so one that fails (a settings
    // file with local changes under Ansible, say) doesn't stop the rest.
    return { label: e.dest, keepGoing: true, run };
  };
  const groups = cfg.manifest.groups.map((g): Section => ({
    name: g.name,
    items: g.entries.map(entry),
  }));

  return [
    { name: "Bootstrap", items: [step(steps.submodules)] },
    ...groups,
    // Homebrew runs after the config files, so a cask that fails to download
    // doesn't leave them unlinked, and before the nvim step, so a Neovim the
    // Brewfile installs is there for it. Its failure doesn't stop the run.
    ...(cfg.mac ? [{ name: "Homebrew", items: [step(steps.homebrew, true)] }] : []),
    { name: "Post-install", items: [step(steps.themeVariant), step(steps.nvimPlugins)] },
  ];
}

/**
 * Goes through the plan in order and stops at the first failure, except
 * after an item marked keepGoing (every manifest entry, and Homebrew); then
 * summary.error is still set. Aborting signal stops it before the next item.
 */
export async function run(
  sections: Section[],
  rep: Reporter,
  signal: AbortSignal,
): Promise<Summary> {
  const start = performance.now();
  const sum: Summary = { tally: new Tally(), elapsedMs: 0, error: null };
  const finish = (error?: Error) => {
    if (error) sum.error = error;
    sum.elapsedMs = performance.now() - start;
    return sum;
  };

  for (const [si, section] of sections.entries()) {
    for (const [ii, item] of section.items.entries()) {
      if (signal.aborted) return finish(new AbortedError());
      rep.start(si, ii);
      let results: Result[];
      try {
        results = await item.run(signal);
      } catch (err) {
        // A step that throws (a filesystem error, say) is a failed result
        // like any other, so the summary line is still printed. An
        // AbortedError (a prompt closed or cancelled) ends the run.
        if (err instanceof AbortedError) {
          rep.finish(si, ii, [failed(item.label, "aborted")]);
          return finish(err);
        }
        results = [failed(item.label, message(err))];
      }
      rep.finish(si, ii, results);

      let failedHere = false;
      for (const r of results) {
        sum.tally.add(r);
        if (r.status === "failed") {
          failedHere = true;
          // The first failure is the one reported.
          sum.error ??= new Error(`${r.name}: ${r.detail}`);
        }
      }
      // A failure during an abort is the abort's doing (a killed command, a
      // closed prompt), so the run counts as aborted, not failed.
      if (failedHere && signal.aborted) return finish(new AbortedError());
      if (failedHere && !item.keepGoing) return finish();
    }
  }
  return finish();
}
