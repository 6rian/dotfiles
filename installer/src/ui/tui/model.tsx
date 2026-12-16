// Shows a run live in the terminal: a header, one block per section that
// fills in as entries finish, a progress bar, and a checklist when a
// copy-guarded file has local changes to choose from.
//
// Only what needs attention is listed under a section (changes, skips,
// errors); entries that were already right are just counted. Finished
// sections move into Ink's <Static> output above the live view, so the run
// reads like a log afterwards.

import { useEffect, useSyncExternalStore } from "react";
import { Box, Static, Text, useAnimation, useApp, useInput, useWindowSize, type Key } from "ink";
import { AbortedError, type Section, type Summary } from "../../engine/engine.js";
import type { Change } from "../../jsonmerge/jsonmerge.js";
import { isChange, type Result } from "../../result/result.js";
import { Checklist, ChecklistView } from "./checklist.js";
import { Badge, Help, Spinner, statusLook, useColors } from "./styles.js";

/** What the header shows. */
export interface Info {
  host: string;
  platform: string;
  branch: string;
  commit: string;
  repo: string;
  dryRun?: boolean;
  overwrite?: boolean;
  mac?: boolean;
  upgrade?: boolean;
  work?: boolean;
}

interface ItemState {
  label: string;
  state: "pending" | "running" | "done";
  results: Result[];
}

interface SectionState {
  name: string;
  items: ItemState[];
}

const complete = (s: SectionState) => s.items.every((it) => it.state === "done");

/** The answer to a prompt: the kept changes, or an error (AbortedError). */
export type Decision = { kept: Change[] } | { error: Error };

/** Messages from the engine and the keyboard. */
export type Msg =
  | { type: "start"; section: number; item: number }
  | { type: "finish"; section: number; item: number; results: Result[] }
  | { type: "prompt"; dest: string; changes: Change[]; reply: (d: Decision) => void }
  | { type: "done"; summary: Summary }
  | { type: "key"; input: string; key: Partial<Key> };

/**
 * The TUI's state. The engine and the keyboard send it messages; every
 * message re-renders the view. It's changed in place, so version is what
 * tells React that something changed.
 */
export class Model {
  sections: SectionState[];
  total: number;
  finished = 0;
  prompt: Checklist | null = null;
  private reply: ((d: Decision) => void) | null = null;
  summary: Summary | null = null;
  aborting = false;
  /** Set when the UI should exit. */
  quit = false;
  /** How many sections have moved above the live view. */
  printed = 0;
  readonly start = Date.now();

  private listeners = new Set<() => void>();
  /** Counts messages; App re-renders when it moves. */
  version = 0;

  constructor(
    readonly info: Info,
    plan: Section[],
    private readonly cancel: () => void,
  ) {
    this.sections = plan.map((s) => ({
      name: s.name,
      items: s.items.map((it) => ({ label: it.label, state: "pending", results: [] })),
    }));
    this.total = this.sections.reduce((n, s) => n + s.items.length, 0);
  }

  send(msg: Msg): void {
    this.update(msg);
    this.version++;
    for (const l of this.listeners) l();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  update(msg: Msg): void {
    switch (msg.type) {
      case "start":
        this.sections[msg.section]!.items[msg.item]!.state = "running";
        break;
      case "finish": {
        const it = this.sections[msg.section]!.items[msg.item]!;
        it.state = "done";
        it.results = msg.results;
        this.finished++;
        // Finished sections move above the live view, so it stays short (an
        // inline view taller than the terminal loses its top lines).
        while (this.printed < this.sections.length && complete(this.sections[this.printed]!)) {
          this.printed++;
        }
        break;
      }
      case "prompt":
        this.prompt = new Checklist(msg.dest, msg.changes);
        this.reply = msg.reply;
        break;
      case "done":
        this.summary = msg.summary;
        this.quit = true;
        break;
      case "key":
        // One event can hold several key presses (see keypresses).
        for (const { input, key } of keypresses(msg.input, msg.key)) {
          if (key.ctrl && input === "c") this.abort();
          else if (this.prompt?.update(input, key)) this.answer({ kept: this.prompt.kept() });
        }
        break;
    }
  }

  /**
   * Stops the run: the command in flight is killed, an open prompt is
   * closed, and no further item starts. A second Ctrl-C quits the UI
   * without waiting for that.
   */
  private abort(): void {
    if (this.aborting) {
      this.quit = true;
      return;
    }
    this.aborting = true;
    this.cancel();
    if (this.prompt) this.answer({ error: new AbortedError() });
  }

  private answer(d: Decision): void {
    this.reply?.(d);
    this.prompt = null;
    this.reply = null;
  }
}

/**
 * Splits one input event into key presses. Ink delivers keys typed quickly
 * (or pasted) as one string, e.g. "j \r"; the checklist handles one key at a
 * time.
 */
export function keypresses(
  input: string,
  key: Partial<Key>,
): { input: string; key: Partial<Key> }[] {
  // A single key, or a chord Ink has already decoded: nothing to split.
  if (input.length <= 1 || key.ctrl || key.meta) return [{ input, key }];
  return [...input].map((ch) =>
    ch === "\r" || ch === "\n" ? { input: "", key: { return: true } } : { input: ch, key: {} },
  );
}

/** The whole TUI: the header and finished sections above, the live view below. */
export function App({ model }: { model: Model }) {
  useSyncExternalStore(model.subscribe, () => model.version);
  const { exit } = useApp();
  const width = Math.min(useWindowSize().columns, 100);
  useInput((input, key) => model.send({ type: "key", input, key }));
  useEffect(() => {
    if (model.quit) exit();
  }, [model.quit]);

  // <Static> prints each item once and never redraws it, so a section goes
  // in only once it's complete (model.printed).
  const above = ["header" as const, ...model.sections.slice(0, model.printed)];
  return (
    <>
      <Static items={above}>
        {(item, i) =>
          item === "header" ? (
            <Header key={i} info={model.info} width={width} />
          ) : (
            <SectionView key={i} section={item} width={width} />
          )
        }
      </Static>
      <LiveView model={model} width={width} />
    </>
  );
}

/** The sections still running, then the checklist or the footer. */
export function LiveView({ model, width }: { model: Model; width: number }) {
  return (
    <Box flexDirection="column">
      {model.sections.slice(model.printed).map((s, i) => (
        <SectionView key={i} section={s} width={width} />
      ))}
      <Text> </Text>
      {model.prompt ? (
        <ChecklistView list={model.prompt} width={width} />
      ) : (
        <Footer model={model} width={width} />
      )}
    </Box>
  );
}

export function Header({ info, width }: { info: Info; width: number }) {
  const c = useColors();
  const sep = <Text color={c.faint}> · </Text>;
  return (
    <Box flexDirection="column" marginTop={1} marginBottom={1} width={width}>
      <Text>
        {" "}
        <Text color={c.magenta}>▓▒░</Text>{" "}
        <Text color={c.fg} bold>
          DOTFILES
        </Text>
        <Text color={c.dim}> // </Text>
        <Text color={c.cyan}>installer</Text> <Text color={c.blue}>░▒▓</Text>
      </Text>
      <Text wrap="truncate-end">
        {" "}
        <Text color={c.dim}>host </Text>
        <Text color={c.fg}>{info.host}</Text>
        {sep}
        <Text color={c.fg}>{info.platform}</Text>
        {sep}
        <Text color={c.magenta}>{info.branch}</Text>
        <Text color={c.dim}>@</Text>
        <Text color={c.yellow}>{info.commit}</Text>
        {sep}
        <Text color={c.dim}>{info.repo}</Text>
      </Text>
      {(info.dryRun || info.overwrite || info.mac || info.upgrade || info.work) && (
        <Box gap={1} marginLeft={1}>
          {info.dryRun && <Badge text="DRY RUN" bg={c.yellow} />}
          {info.overwrite && <Badge text="OVERWRITE" bg={c.orange} />}
          {info.mac && <Badge text="+BREW" bg={c.blue} />}
          {info.upgrade && <Badge text="+UPGRADE" bg={c.blue} />}
          {info.work && <Badge text="WORK" bg={c.cyan} />}
        </Box>
      )}
    </Box>
  );
}

export function SectionView({ section, width }: { section: SectionState; width: number }) {
  const c = useColors();
  let ok = 0;
  let changed = 0;
  let skipped = 0;
  let failed = 0;
  for (const r of section.items.flatMap((it) => it.results)) {
    if (r.status === "failed") failed++;
    else if (r.status === "skipped") skipped++;
    else if (isChange(r.status)) changed++;
    else ok++;
  }
  const finished = section.items.filter((it) => it.state === "done").length;
  const active = section.items.some((it) => it.state === "running");
  const done = finished === section.items.length;
  const started = active || finished > 0;

  const marker =
    failed > 0 ? (
      <Text color={c.red}>✗</Text>
    ) : started && !done ? (
      <Spinner />
    ) : done ? (
      <Text color={c.green}>✓</Text>
    ) : (
      <Text color={c.faint}>·</Text>
    );

  // [text, color] pairs, shown after the rule: the result counts once the
  // section is done or has failed, finished/total while it runs, and the
  // number of items before it starts.
  const counts: [string, string][] =
    done || failed > 0
      ? (
          [
            [ok, `✓${ok}`, c.green],
            [changed, `●${changed}`, c.cyan],
            [skipped, `–${skipped}`, c.dim],
            [failed, `✗${failed}`, c.red],
          ] as const
        )
          .filter(([n]) => n > 0)
          .map(([, text, color]) => [text, color])
      : started
        ? [[`${finished}/${section.items.length}`, c.magenta]]
        : [[`${section.items.length}`, c.faint]];

  const title = section.name.toUpperCase();
  const right = counts.map(([text]) => text).join(" ");
  // 6: the marker, the spaces around it, the title and the counts, and one
  // spare column.
  const fill = Math.max(width - 6 - title.length - right.length, 2);

  return (
    <Box flexDirection="column" width={width}>
      <Text>
        {" "}
        {marker}{" "}
        <Text color={started || done ? c.blue : c.dim} bold={started || done}>
          {title}
        </Text>{" "}
        <Text color={c.faint}>{"─".repeat(fill)}</Text>
        {counts.map(([text, color]) => (
          <Text key={text} color={color}>
            {" "}
            {text}
          </Text>
        ))}
      </Text>
      {section.items.map((it, i) => (
        <Box key={i} flexDirection="column">
          {it.state === "running" && (
            <Text>
              {"    "}
              <Spinner /> <Text color={c.fg}>{it.label}</Text>
            </Text>
          )}
          {it.results
            .filter((r) => r.status !== "ok")
            .map((r, j) => (
              <ResultRow key={j} result={r} />
            ))}
        </Box>
      ))}
    </Box>
  );
}

/** One result row plus its detail lines. */
export function ResultRow({ result: r }: { result: Result }) {
  const c = useColors();
  const { glyph, color } = statusLook(r.status, c);
  const maxLines = 12;
  const lines = r.lines ?? [];
  return (
    <>
      <Text wrap="truncate-end">
        {"    "}
        <Text color={color}>{glyph}</Text> <Text color={c.fg}>{r.name}</Text>
        {"  "}
        <Text color={color}>{r.status}</Text>
        {r.detail && <Text color={c.dim}>{`  ${r.detail}`}</Text>}
      </Text>
      {lines.slice(0, maxLines).map((l, i) => (
        <Text key={i} color={c.dim} wrap="truncate-end">
          {`        ${l}`}
        </Text>
      ))}
      {lines.length > maxLines && (
        <Text color={c.dim}>{`        … ${lines.length - maxLines} more`}</Text>
      )}
    </>
  );
}

/** The progress bar while running; the verdict and stats when done. */
export function Footer({ model, width }: { model: Model; width: number }) {
  const c = useColors();
  useAnimation({ interval: 200, isActive: model.summary === null }); // ticks the elapsed time
  const rule = <Text color={c.faint}>{` ${"━".repeat(width - 2)}`}</Text>;

  if (model.summary === null) {
    const barWidth = Math.max(width - 36, 10);
    const filled = model.total > 0 ? Math.floor((barWidth * model.finished) / model.total) : 0;
    return (
      <Box flexDirection="column">
        {rule}
        <Text>
          {" "}
          <Text color={c.magenta}>{"█".repeat(filled)}</Text>
          <Text color={c.faint}>{"░".repeat(barWidth - filled)}</Text>
          <Text color={c.dim}>
            {`  ${model.finished}/${model.total}  ${elapsed(Date.now() - model.start)}`}
          </Text>
          {model.aborting && <Text color={c.yellow}>{"  aborting after this step…"}</Text>}
        </Text>
        {!model.aborting && <Help keys={[["ctrl+c", "abort"]]} />}
      </Box>
    );
  }

  const { tally, error, elapsedMs } = model.summary;
  const aborted = error instanceof AbortedError;
  const verdict = aborted ? (
    <Badge text="ABORTED" bg={c.yellow} />
  ) : error ? (
    <Badge text="FAILED" bg={c.red} />
  ) : model.info.dryRun ? (
    <Badge text="DRY RUN DONE" bg={c.yellow} />
  ) : tally.changed === 0 ? (
    <Badge text="IN SYNC" bg={c.green} />
  ) : (
    <Badge text="SYNCED" bg={c.green} />
  );
  const stats: [string, string][] = [
    [`${tally.changed} ${model.info.dryRun && !error ? "would change" : "changed"}`, c.cyan],
    [`${tally.unchanged} ok`, c.green],
    ...(tally.skipped > 0 ? [[`${tally.skipped} skipped`, c.dim] as [string, string]] : []),
    ...(tally.failed > 0 ? [[`${tally.failed} failed`, c.red] as [string, string]] : []),
    [elapsed(elapsedMs), c.dim],
  ];

  return (
    <Box flexDirection="column" width={width}>
      {rule}
      <Text>
        {" "}
        {verdict}
        {"  "}
        {stats.map(([text, color], i) => (
          <Text key={i}>
            {i > 0 && <Text color={c.faint}> · </Text>}
            <Text color={color}>{text}</Text>
          </Text>
        ))}
      </Text>
      {error && !aborted && (
        <Text color={c.red} wrap="truncate-end">
          {` ${error.message}`}
        </Text>
      )}
    </Box>
  );
}

function elapsed(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}
