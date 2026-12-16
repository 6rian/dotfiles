import { describe, expect, test } from "vitest";
import type { Change } from "../../jsonmerge/jsonmerge.js";
import { parse } from "../../jsonv/jsonv.js";
import { Checklist, checklistRows, ChecklistView, shortValue } from "./checklist.js";
import { changes, press, view } from "./testutil.js";

const send = (list: Checklist, name: string) => {
  const { input, key } = press(name);
  return list.update(input, key);
};
const kept = (list: Checklist) => list.kept().map((c) => c.path.join("."));

describe("Checklist", () => {
  test("starts with every change kept, so enter keeps them all", () => {
    const list = new Checklist(".claude/settings.json", changes(3));
    expect(list.keptCount()).toBe(3);
    expect(send(list, "enter")).toBe(true);
    expect(list.kept()).toHaveLength(3);
  });

  test("space and x toggle the change under the cursor", () => {
    const list = new Checklist("x", changes(3));
    send(list, "down");
    expect(send(list, " ")).toBe(false);
    expect(kept(list)).toEqual(["enabledPlugins.a", "enabledPlugins.c"]);
    send(list, "x");
    expect(kept(list)).toHaveLength(3);
  });

  test("a selects all when some are off, and none when all are on", () => {
    const list = new Checklist("x", changes(3));
    send(list, "x");
    send(list, "a");
    expect(list.keptCount()).toBe(3);
    send(list, "a");
    expect(list.keptCount()).toBe(0);
  });

  test("arrows and j/k move the cursor, stopping at both ends", () => {
    const list = new Checklist("x", changes(3));
    send(list, "k");
    send(list, "up");
    expect(list.cursor).toBe(0);
    for (const k of ["j", "down", "j", "j"]) send(list, k);
    expect(list.cursor).toBe(2);
  });

  test("other keys do nothing", () => {
    const list = new Checklist("x", changes(2));
    for (const k of ["q", "?", "Z"]) expect(send(list, k)).toBe(false);
    expect(list.cursor).toBe(0);
    expect(list.keptCount()).toBe(2);
  });

  test(`scrolls to keep the cursor within ${checklistRows} rows`, () => {
    const list = new Checklist("x", changes(15));
    for (let i = 0; i < 12; i++) send(list, "j");
    expect(list.offset).toBe(3);
    for (let i = 0; i < 10; i++) send(list, "k");
    expect(list.offset).toBe(2);
  });
});

describe("ChecklistView", () => {
  test("shows the file, counts, rows, the highlighted change and the keys", () => {
    const list = new Checklist(".claude/settings.json", changes(2));
    send(list, "down");
    send(list, " ");
    const v = view(<ChecklistView list={list} width={80} />);
    expect(v).toContain("KEEP LOCAL CHANGES?  ~/.claude/settings.json");
    expect(v).toContain("2 local changes not in the repo · 1 kept");
    expect(v).toContain("   [✓] + enabledPlugins.a  true");
    expect(v).toContain(" ❯ [ ] + enabledPlugins.b  true");
    expect(v).toContain("enabledPlugins.b · only in local");
    expect(v).toContain("space toggle");
  });

  test("every line fits a narrow terminal instead of wrapping", () => {
    const list = new Checklist(".claude/settings.json", changes(2));
    const lines = view(<ChecklistView list={list} width={60} />, 60).split("\n");
    expect(lines.filter((l) => l.length > 60)).toEqual([]);
    expect(lines.some((l) => l === "version")).toBe(false);
  });

  test("marks rows scrolled out of view", () => {
    const list = new Checklist("x", changes(15));
    for (let i = 0; i < 12; i++) send(list, "j");
    const v = view(<ChecklistView list={list} width={80} />);
    expect(v).toContain("↑ 3 more");
    expect(v).toContain("↓ 2 more");
    expect(v).not.toContain("enabledPlugins.a ");
  });

  test.each<[string, Change, string[]]>([
    [
      "changed",
      { kind: "changed", path: ["model"], repo: "opus", local: "sonnet" },
      ["changed locally", `repo   "opus"`, `local  "sonnet"`],
    ],
    [
      "removed",
      { kind: "removed", path: ["gone"], repo: parse("1") },
      ["keeping it leaves the key out", "repo   1"],
    ],
    [
      "list-added",
      { kind: "list-added", path: ["l"], local: "w" },
      ["entry added locally", `local  "w"`],
    ],
    [
      "list-removed",
      { kind: "list-removed", path: ["l"], repo: "d" },
      ["entry removed locally", `repo   "d"`],
    ],
  ])("the detail box for a %s change", (_kind, change, want) => {
    const v = view(<ChecklistView list={new Checklist("x", [change])} width={80} />);
    for (const w of want) expect(v).toContain(w);
  });

  test("a long value is cut off after eight lines", () => {
    const local = parse(JSON.stringify({ list: Array.from({ length: 20 }, (_, i) => i) }));
    const v = view(
      <ChecklistView
        list={new Checklist("x", [{ kind: "added", path: ["k"], local }])}
        width={80}
      />,
    );
    expect(v).toContain("… 16 more lines");
  });
});

test("shortValue is one line for each kind", () => {
  expect(shortValue({ kind: "added", path: [], local: parse(`{"a":1}`) })).toBe(`{"a":1}`);
  expect(shortValue({ kind: "list-added", path: [], local: "x" })).toBe(`+= "x"`);
  expect(shortValue({ kind: "changed", path: [], repo: "a", local: "b" })).toBe(`"a" → "b"`);
  expect(shortValue({ kind: "removed", path: [], repo: "a" })).toBe("deleted locally");
  expect(shortValue({ kind: "list-removed", path: [], repo: "x" })).toBe(
    `-= "x" (removed locally)`,
  );
});
