import { describe, expect, test } from "vitest";
import { compact, equal, parse } from "../jsonv/jsonv.js";
import {
  apply,
  diff,
  isSecret,
  pathString,
  same,
  sign,
  summary,
  type Change,
} from "./jsonmerge.js";

const repoJSON = `{"model":"opus","theme":"x","permissions":{"allow":["a"],"deny":["d1","d2"]},"hooks":{"Stop":[{"x":1}]},"gone":1}`;
const localJSON = `{"theme":"x","model":"sonnet","enabledPlugins":{"p1@m":true,"p2@m":true},"permissions":{"deny":["d2","d1"],"allow":["a","work"]},"hooks":{"Stop":[{"x":2}]},"newlist":["q"],"emptyobj":{}}`;

const summaries = (cs: Change[]) => cs.map((c) => summary(c));

describe("diff", () => {
  test("lists each real change, repo order first", () => {
    expect(summaries(diff(parse(repoJSON), parse(localJSON)))).toEqual([
      `~ model: "opus" (repo) -> "sonnet" (local)`,
      `+ permissions.allow += "work"   (only in local)`,
      `~ hooks.Stop: [{"x":1}] (repo) -> [{"x":2}] (local)`,
      `- gone   (deleted locally; repo has 1)`,
      `+ enabledPlugins.p1@m = true   (only in local)`,
      `+ enabledPlugins.p2@m = true   (only in local)`,
      `+ newlist += "q"   (only in local)`,
      `+ emptyobj = {}   (only in local)`,
    ]);
  });

  test("ignores key order, scalar list order and formatting", () => {
    const a = parse(`{"a":1,"l":["x","y"],"o":{"p":true,"q":null}}`);
    const b = parse(`{\n "o": {"q": null, "p": true},\n "l": ["y", "x"],\n "a": 1.0\n}`);
    expect(summaries(diff(a, b))).toEqual([]);
  });

  test("list entry removed, and a type change", () => {
    const changes = diff(parse(`{"l":["a","b"],"t":{"x":1}}`), parse(`{"l":["a"],"t":"str"}`));
    expect(summaries(changes)).toEqual([
      `- l -= "b"   (deleted locally)`,
      `~ t: {"x":1} (repo) -> "str" (local)`,
    ]);
  });
});

describe("apply", () => {
  test("applies only the kept changes, without touching repo", () => {
    const repo = parse(repoJSON);
    const cs = diff(repo, parse(localJSON));
    const kept = [1, 3, 5, 6].map((i) => cs[i]!); // allow+=work, delete gone, p2, newlist
    expect(compact(apply(repo, kept))).toBe(
      `{"model":"opus","theme":"x","permissions":{"allow":["a","work"],"deny":["d1","d2"]},"hooks":{"Stop":[{"x":1}]},"enabledPlugins":{"p2@m":true},"newlist":["q"]}`,
    );
    expect(compact(repo)).toBe(compact(parse(repoJSON)));
  });

  test("keeping every change rebuilds the local file", () => {
    const repo = parse(repoJSON);
    const local = parse(localJSON);
    const merged = apply(repo, diff(repo, local));
    expect(same(merged, local)).toBe(true);
    // ...and the next run shows the same changes again.
    expect(diff(repo, merged)).toHaveLength(diff(repo, local).length);
  });

  test("keeping none gives the repo's version", () => {
    const repo = parse(repoJSON);
    expect(equal(apply(repo, []), repo)).toBe(true);
  });

  test("removing a list's last entry leaves an empty list", () => {
    const repo = parse(`{"l":["a"]}`);
    expect(compact(apply(repo, diff(repo, parse(`{"l":[]}`))))).toBe(`{"l":[]}`);
  });
});

describe("one change", () => {
  const all: Change[] = [
    { kind: "added", path: ["a", "b"], local: true },
    { kind: "changed", path: ["m"], repo: "x", local: "y" },
    { kind: "removed", path: ["r"], repo: parse("1") },
    { kind: "list-added", path: ["l"], local: "e" },
    { kind: "list-removed", path: ["l"], repo: "e" },
  ];

  test("sign", () => {
    expect(all.map(sign)).toEqual(["+", "~", "-", "+", "-"]);
  });

  test("pathString joins with dots, keeping dots inside keys", () => {
    expect(pathString(all[0]!)).toBe("a.b");
    expect(pathString({ kind: "added", path: ["enabledPlugins", "x@m.y"], local: true })).toBe(
      "enabledPlugins.x@m.y",
    );
  });
});

describe("apply, edge cases", () => {
  test("creates the objects on a kept change's path", () => {
    const repo = parse(`{}`);
    const local = parse(`{"a":{"b":{"c":1}}}`);
    expect(compact(apply(repo, diff(repo, local)))).toBe(`{"a":{"b":{"c":1}}}`);
  });

  test("replaces a value that isn't an object on the way", () => {
    const repo = parse(`{"a":"str"}`);
    const kept: Change[] = [{ kind: "added", path: ["a", "b"], local: parse("true") }];
    expect(compact(apply(repo, kept))).toBe(`{"a":{"b":true}}`);
  });

  test("a list entry kept twice is added once", () => {
    const repo = parse(`{"l":["a"]}`);
    const c: Change = { kind: "list-added", path: ["l"], local: "b" };
    expect(compact(apply(repo, [c, c]))).toBe(`{"l":["a","b"]}`);
  });

  test("a list entry added where there's no list yet makes one", () => {
    const repo = parse(`{}`);
    expect(compact(apply(repo, [{ kind: "list-added", path: ["l"], local: "x" }]))).toBe(
      `{"l":["x"]}`,
    );
  });

  test("removing a key that's already gone does nothing", () => {
    const repo = parse(`{"a":1}`);
    expect(compact(apply(repo, [{ kind: "removed", path: ["x", "y"], repo: null }]))).toBe(
      `{"a":1}`,
    );
  });

  test("a changed top-level value replaces the whole document", () => {
    expect(compact(apply(parse(`[1]`), diff(parse(`[1]`), parse(`{"a":1}`))))).toBe(`{"a":1}`);
  });
});

test("lists of objects compare as one value, in order", () => {
  const repo = parse(`{"h":[{"a":1},{"b":2}]}`);
  expect(diff(repo, parse(`{"h":[{"b":2},{"a":1}]}`)).map((c) => c.kind)).toEqual(["changed"]);
  expect(diff(repo, parse(`{"h":[{"a":1.0},{"b":2}]}`))).toEqual([]);
});

test("same", () => {
  expect(same(parse(`{"a":[1,2]}`), parse(`{"a":[2,1]}`))).toBe(true);
  expect(same(parse(`{"a":1}`), parse(`{"a":2}`))).toBe(false);
});

test.each<[string[], boolean]>([
  [["env", "ANTHROPIC_API_KEY"], true],
  [["env"], true],
  [["apiKeyHelper"], true],
  [["mcpServers", "x", "headers", "Authorization"], true],
  [["github_token"], true],
  [["model"], false],
  [["enabledPlugins", "wpx@fandom-plugins"], false],
])("isSecret(%j) is %s", (p, want) => {
  expect(isSecret({ kind: "added", path: p, local: null } as Change)).toBe(want);
});

test("summary with hide shows no values", () => {
  const c = diff(parse(`{"a":"x","b":[1]}`), parse(`{"a":"y","b":[2],"c":3}`));
  expect(c.map((x) => summary(x, { hide: true }))).toEqual([
    "~ a: <hidden> (repo) -> <hidden> (local)",
    "+ b += <hidden>   (only in local)",
    "- b -= <hidden>   (deleted locally)",
    "+ c = <hidden>   (only in local)",
  ]);
});
