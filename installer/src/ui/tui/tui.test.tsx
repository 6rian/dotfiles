import { renderToString, type Key } from "ink";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, test } from "vitest";
import { AbortedError, type Section, type Summary } from "../../engine/engine.js";
import type { Change } from "../../jsonmerge/jsonmerge.js";
import { Tally } from "../../result/result.js";
import { Checklist, ChecklistView } from "./checklist.js";
import { LiveView, Model, type Decision } from "./model.js";

/** A key press as Ink's useInput reports it. */
function press(name: string): { input: string; key: Partial<Key> } {
  switch (name) {
    case "enter":
      return { input: "", key: { return: true } };
    case "down":
      return { input: "", key: { downArrow: true } };
    case "ctrl+c":
      return { input: "c", key: { ctrl: true } };
    default:
      return { input: name, key: {} };
  }
}

const changes = (n: number): Change[] =>
  Array.from({ length: n }, (_, i) => ({
    kind: "added",
    path: ["enabledPlugins", String.fromCharCode(97 + i)],
    local: true,
  }));

const view = (el: React.ReactElement) => stripVTControlCharacters(renderToString(el));

describe("checklist", () => {
  const send = (list: Checklist, name: string) => {
    const { input, key } = press(name);
    return list.update(input, key);
  };

  test("enter keeps every change", () => {
    const list = new Checklist(".claude/settings.json", changes(3));
    expect(send(list, "enter")).toBe(true);
    expect(list.kept()).toHaveLength(3);
  });

  test("toggle, all/none, and the cursor stops at the top", () => {
    const list = new Checklist("x", changes(3));
    send(list, "down");
    send(list, " ");
    expect(list.kept().map((c) => c.path.join("."))).toEqual([
      "enabledPlugins.a",
      "enabledPlugins.c",
    ]);
    send(list, "a"); // some off: keep all
    expect(list.kept()).toHaveLength(3);
    send(list, "a"); // all on: clear all
    expect(list.kept()).toHaveLength(0);
    send(list, "k");
    send(list, "k");
    expect(list.cursor).toBe(0);
  });

  test("scrolls past ten rows", () => {
    const list = new Checklist("x", changes(15));
    for (let i = 0; i < 12; i++) send(list, "j");
    expect(list.offset).toBe(3);
    const v = view(<ChecklistView list={list} width={80} />);
    expect(v).toContain("↑ 3 more");
    expect(v).toContain("↓ 2 more");
  });
});

const testPlan = (): Section[] => {
  const run = async () => [];
  return [
    {
      name: "Shell",
      items: [
        { label: ".zshrc", run },
        { label: ".gitconfig", run },
      ],
    },
    { name: "Claude Code", items: [{ label: ".claude/settings.json", run }] },
  ];
};

const summary = (tally: Partial<Tally>, error: Error | null = null): Summary => ({
  tally: Object.assign(new Tally(), tally),
  elapsedMs: 1234,
  error,
});

describe("model", () => {
  test("a run from start to finish", () => {
    let cancelled = false;
    const info = {
      host: "nurv",
      platform: "",
      branch: "main",
      commit: "abc1234",
      repo: "",
      dryRun: true,
    };
    const m = new Model(info, testPlan(), () => (cancelled = true));
    const live = () => view(<LiveView model={m} width={80} />);

    m.update({ type: "start", section: 0, item: 0 });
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
    expect(v).toContain("enabledPlugins.a");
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
    m.update({ type: "done", summary: summary({ changed: 2, unchanged: 1 }) });
    expect(m.quit).toBe(true);
    v = live();
    expect(v).toContain("DRY RUN DONE");
    expect(v).toContain("2 would change");
    expect(cancelled).toBe(false);
  });

  // Keys typed quickly arrive as one input event, e.g. "j \r".
  test("keys that arrive together are handled one by one", () => {
    const m = new Model({} as never, testPlan(), () => {});
    let decision: Decision | undefined;
    m.update({ type: "prompt", dest: "x", changes: changes(3), reply: (d) => (decision = d) });
    m.update({ type: "key", input: "j \r", key: {} });
    expect(decision).toEqual({ kept: [changes(3)[0], changes(3)[2]] });
  });

  test("ctrl+c during a prompt aborts; a second one quits", () => {
    let cancelled = false;
    const m = new Model({} as never, testPlan(), () => (cancelled = true));
    let decision: Decision | undefined;
    m.update({ type: "prompt", dest: "x", changes: changes(1), reply: (d) => (decision = d) });
    m.update({ type: "key", ...press("ctrl+c") });
    expect(decision).toEqual({ error: expect.any(AbortedError) });
    expect(cancelled).toBe(true);
    expect(m.quit).toBe(false);
    m.update({ type: "key", ...press("ctrl+c") });
    expect(m.quit).toBe(true);
  });

  test("a failed run shows why", () => {
    const m = new Model({} as never, testPlan(), () => {});
    m.update({
      type: "done",
      summary: summary({ failed: 1 }, new Error(".claude/settings.json: boom")),
    });
    const v = view(<LiveView model={m} width={80} />);
    expect(v).toContain("FAILED");
    expect(v).toContain("boom");
  });
});
