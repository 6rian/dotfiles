import { describe, expect, test } from "vitest";
import { failed, isChange, message, ok, tag, Tally, type Status } from "./result.js";

const all: Status[] = [
  "ok",
  "created",
  "relinked",
  "replaced",
  "migrated",
  "seeded",
  "updated",
  "skipped",
  "failed",
];

describe("tag", () => {
  // The old install.sh's tags; anything reading its log relies on them.
  test.each<[Status, string]>([
    ["ok", "ok"],
    ["created", "changed"],
    ["updated", "changed"],
    ["relinked", "removed-stale"],
    ["replaced", "replaced-non-symlink"],
    ["migrated", "migrated-from-symlink"],
    ["seeded", "seeded"],
    ["skipped", "skip"],
    ["failed", "error"],
  ])("%s is [%s]", (status, want) => {
    expect(tag(status)).toBe(want);
  });
});

test("isChange counts everything but ok, skipped and failed", () => {
  expect(all.filter(isChange)).toEqual([
    "created",
    "relinked",
    "replaced",
    "migrated",
    "seeded",
    "updated",
  ]);
});

test("Tally counts each status once, the way the summary line does", () => {
  const t = new Tally();
  for (const status of all) t.add({ name: status, status });
  expect({ ...t }).toEqual({ changed: 6, unchanged: 1, skipped: 1, failed: 1 });
});

test("ok and failed build results", () => {
  expect(ok(".zshrc")).toEqual({ name: ".zshrc", status: "ok", detail: undefined });
  expect(ok(".zshrc", "fine")).toMatchObject({ detail: "fine" });
  expect(failed("x", "boom", ["why"])).toEqual({
    name: "x",
    status: "failed",
    detail: "boom",
    lines: ["why"],
  });
});

test("message reads errors and anything else", () => {
  expect(message(new Error("boom"))).toBe("boom");
  expect(message("plain")).toBe("plain");
  expect(message(42)).toBe("42");
});
