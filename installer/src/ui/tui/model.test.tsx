import { describe, expect, test } from "vitest";
import { AbortedError } from "../../engine/engine.js";
import type { Result } from "../../result/result.js";
import {
  Footer,
  Header,
  keypresses,
  LiveView,
  Model,
  ResultRow,
  SectionView,
  type Decision,
  type Info,
} from "./model.js";
import { changes, press, summary, testPlan, view } from "./testutil.js";

const info: Info = {
  host: "nurv",
  platform: "darwin/arm64",
  branch: "main",
  commit: "abc1234",
  repo: "~/repos/dotfiles",
};
const newModel = (more: Partial<Info> = {}, cancel = () => {}) =>
  new Model({ ...info, ...more }, testPlan(), cancel);

describe("Model", () => {
  test("counts the plan's items", () => {
    const m = newModel();
    expect(m.total).toBe(3);
    expect(m.sections.map((s) => s.items.map((it) => it.state))).toEqual([
      ["pending", "pending"],
      ["pending"],
    ]);
  });

  test("a run from start to finish", () => {
    let cancelled = false;
    const m = newModel({ dryRun: true }, () => (cancelled = true));
    const live = () => view(<LiveView model={m} width={80} />);

    m.update({ type: "start", section: 0, item: 0 });
    expect(m.sections[0]!.items[0]!.state).toBe("running");
    m.update({ type: "finish", section: 0, item: 0, results: [{ name: ".zshrc", status: "ok" }] });
    m.update({ type: "start", section: 0, item: 1 });
    let v = live();
    expect(v).toContain("SHELL");
    expect(v).toContain(".gitconfig");
    expect(v).toContain("1/3");

    m.update({
      type: "finish",
      section: 0,
      item: 1,
      results: [{ name: ".gitconfig", status: "relinked", detail: "was -> /old" }],
    });
    expect(m.printed, "a finished section moves above the live view").toBe(1);
    expect(live()).not.toContain("SHELL");

    let decision: Decision | undefined;
    m.update({
      type: "prompt",
      dest: ".claude/settings.json",
      changes: changes(2),
      reply: (d) => (decision = d),
    });
    v = live();
    expect(v).toContain("KEEP LOCAL CHANGES?");
    expect(v).not.toContain("ctrl+c abort\n ━"); // the checklist replaces the footer
    m.update({ type: "key", ...press(" ") });
    m.update({ type: "key", ...press("enter") });
    expect(decision).toEqual({ kept: [changes(2)[1]] });
    expect(m.prompt).toBeNull();

    m.update({
      type: "finish",
      section: 1,
      item: 0,
      results: [{ name: ".claude/settings.json", status: "updated" }],
    });
    expect(m.finished).toBe(3);
    expect(m.printed).toBe(2);
    m.update({ type: "done", summary: summary({ changed: 2, unchanged: 1 }) });
    expect(m.quit).toBe(true);
    v = live();
    expect(v).toContain("DRY RUN DONE");
    expect(v).toContain("2 would change");
    expect(cancelled).toBe(false);
  });

  test("sections finished out of order move up only once the earlier ones are done", () => {
    const m = newModel();
    m.update({ type: "finish", section: 1, item: 0, results: [] });
    expect(m.printed).toBe(0);
    m.update({ type: "finish", section: 0, item: 0, results: [] });
    m.update({ type: "finish", section: 0, item: 1, results: [] });
    expect(m.printed).toBe(2);
  });

  test("keys with no prompt open do nothing", () => {
    const m = newModel();
    m.update({ type: "key", ...press("enter") });
    expect(m.quit).toBe(false);
    expect(m.aborting).toBe(false);
  });

  // Keys typed quickly arrive as one input event, e.g. "j \r".
  test("keys that arrive together are handled one by one", () => {
    const m = newModel();
    let decision: Decision | undefined;
    m.update({ type: "prompt", dest: "x", changes: changes(3), reply: (d) => (decision = d) });
    m.update({ type: "key", input: "j \r", key: {} });
    expect(decision).toEqual({ kept: [changes(3)[0], changes(3)[2]] });
  });

  test("ctrl+c stops the run; a second one quits", () => {
    let cancelled = 0;
    const m = newModel({}, () => cancelled++);
    m.update({ type: "key", ...press("ctrl+c") });
    expect([cancelled, m.aborting, m.quit]).toEqual([1, true, false]);
    expect(view(<LiveView model={m} width={80} />)).toContain("aborting after this step…");
    m.update({ type: "key", ...press("ctrl+c") });
    expect([cancelled, m.quit]).toEqual([1, true]);
  });

  test("ctrl+c during a prompt answers it with AbortedError", () => {
    const m = newModel();
    let decision: Decision | undefined;
    m.update({ type: "prompt", dest: "x", changes: changes(1), reply: (d) => (decision = d) });
    m.update({ type: "key", ...press("ctrl+c") });
    expect(decision).toEqual({ error: expect.any(AbortedError) });
    expect(m.prompt).toBeNull();
  });

  test("send updates, bumps the version and tells subscribers", () => {
    const m = newModel();
    let heard = 0;
    const unsubscribe = m.subscribe(() => heard++);
    m.send({ type: "start", section: 0, item: 0 });
    expect([m.version, heard]).toEqual([1, 1]);
    unsubscribe();
    m.send({ type: "start", section: 0, item: 1 });
    expect([m.version, heard]).toEqual([2, 1]);
  });
});

test("keypresses splits batched input, mapping return", () => {
  expect(keypresses("j", {})).toEqual([{ input: "j", key: {} }]);
  expect(keypresses("j \r", {})).toEqual([
    { input: "j", key: {} },
    { input: " ", key: {} },
    { input: "", key: { return: true } },
  ]);
  expect(keypresses("c", { ctrl: true })).toEqual([{ input: "c", key: { ctrl: true } }]);
});

describe("Header", () => {
  test("shows the logo, host, platform, branch, commit and repo", () => {
    const v = view(<Header info={info} width={100} />);
    expect(v).toContain("▓▒░ DOTFILES // installer ░▒▓");
    expect(v).toContain("host nurv · darwin/arm64 · main@abc1234 · ~/repos/dotfiles");
    expect(v).not.toContain("DRY RUN");
  });

  test("shows a badge for each mode", () => {
    const v = view(
      <Header
        info={{ ...info, dryRun: true, overwrite: true, mac: true, upgrade: true, work: true }}
        width={100}
      />,
    );
    expect(v).toContain("DRY RUN   OVERWRITE   +BREW   +UPGRADE   WORK");
  });
});

describe("SectionView", () => {
  const section = (states: ("pending" | "running" | "done")[], results: Result[][] = []) => ({
    name: "Dev tools",
    items: states.map((state, i) => ({ label: `item${i}`, state, results: results[i] ?? [] })),
  });

  test("pending: dim, with the item count", () => {
    const v = view(<SectionView section={section(["pending", "pending"])} width={60} />);
    expect(v).toMatch(/^ · DEV TOOLS ─+ 2$/);
  });

  test("running: progress and the running item", () => {
    const v = view(
      <SectionView
        section={section(["done", "running"], [[{ name: "a", status: "ok" }]])}
        width={60}
      />,
    );
    expect(v).toMatch(/ DEV TOOLS ─+ 1\/2/);
    expect(v).toMatch(/item1/);
  });

  test("done: counts by kind, and lists all but ok", () => {
    const v = view(
      <SectionView
        section={section(
          ["done", "done", "done"],
          [
            [{ name: "a", status: "ok" }],
            [{ name: "b", status: "created", detail: "-> b" }],
            [{ name: "c", status: "skipped", detail: "n/a" }],
          ],
        )}
        width={60}
      />,
    );
    const [title, ...rows] = v.split("\n");
    expect(title).toMatch(/^ ✓ DEV TOOLS ─+ ✓1 ●1 –1$/);
    expect(title).toHaveLength(59);
    expect(rows).toEqual(["    + b  created  -> b", "    – c  skipped  n/a"]);
  });

  test("a failure marks the section", () => {
    const v = view(
      <SectionView
        section={section(["done", "pending"], [[{ name: "a", status: "failed", detail: "boom" }]])}
        width={60}
      />,
    );
    expect(v).toMatch(/^ ✗ DEV TOOLS ─+ ✗1/);
    expect(v).toContain("✗ a  failed  boom");
  });
});

describe("ResultRow", () => {
  test("shows the glyph, name, status and detail", () => {
    expect(
      view(<ResultRow result={{ name: ".zshrc", status: "relinked", detail: "was -> /old" }} />),
    ).toBe("    ↻ .zshrc  relinked  was -> /old");
  });

  test("shows up to twelve detail lines", () => {
    const lines = Array.from({ length: 15 }, (_, i) => `line ${i}`);
    const v = view(<ResultRow result={{ name: "x", status: "failed", detail: "d", lines }} />);
    expect(v).toContain("        line 11");
    expect(v).not.toContain("line 12");
    expect(v).toContain("        … 3 more");
  });

  test("a long row is cut off, not wrapped", () => {
    const v = view(
      <ResultRow result={{ name: "x", status: "failed", detail: "y".repeat(200) }} />,
      50,
    );
    expect(v.split("\n")).toHaveLength(1);
    expect(v.endsWith("…")).toBe(true);
  });
});

describe("Footer", () => {
  test("while running: the progress bar and the abort key", () => {
    const m = newModel();
    m.update({ type: "finish", section: 0, item: 0, results: [] });
    const v = view(<Footer model={m} width={60} />);
    expect(v).toMatch(/█+░+ {2}1\/3 {2}\d+ms/);
    expect(v).toContain("ctrl+c abort");
  });

  test.each<[string, Partial<Info>, ReturnType<typeof summary>, string]>([
    ["in sync", {}, summary({ unchanged: 3 }), "IN SYNC   0 changed · 3 ok · 1.2s"],
    ["synced", {}, summary({ changed: 2, unchanged: 1 }), "SYNCED   2 changed · 1 ok · 1.2s"],
    [
      "dry run",
      { dryRun: true },
      summary({ changed: 2 }),
      "DRY RUN DONE   2 would change · 0 ok · 1.2s",
    ],
    [
      "aborted",
      {},
      summary({ changed: 1 }, new AbortedError()),
      "ABORTED   1 changed · 0 ok · 1.2s",
    ],
    [
      "failed, with skips",
      {},
      summary({ changed: 1, skipped: 2, failed: 1 }, new Error("x: boom")),
      "FAILED   1 changed · 0 ok · 2 skipped · 1 failed · 1.2s",
    ],
  ])("when done: %s", (_name, more, sum, want) => {
    const m = newModel(more);
    m.update({ type: "done", summary: sum });
    expect(view(<Footer model={m} width={80} />)).toContain(want);
  });

  test("a failure says what failed; an abort doesn't", () => {
    const m = newModel();
    m.update({
      type: "done",
      summary: summary({ failed: 1 }, new Error(".claude/settings.json: boom")),
    });
    expect(view(<Footer model={m} width={80} />)).toContain(" .claude/settings.json: boom");

    const a = newModel();
    a.update({ type: "done", summary: summary({}, new AbortedError()) });
    expect(view(<Footer model={a} width={80} />)).not.toContain("aborted");
  });
});
