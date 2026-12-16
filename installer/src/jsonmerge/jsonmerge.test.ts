import { describe, expect, test } from "vitest";
import { compact, equal, parse } from "../jsonv/jsonv.js";
import { apply, diff, same, summary, type Change } from "./jsonmerge.js";

const repoJSON = `{"model":"opus","theme":"x","permissions":{"allow":["a"],"deny":["d1","d2"]},"hooks":{"Stop":[{"x":1}]},"gone":1}`;
const localJSON = `{"theme":"x","model":"sonnet","enabledPlugins":{"p1@m":true,"p2@m":true},"permissions":{"deny":["d2","d1"],"allow":["a","work"]},"hooks":{"Stop":[{"x":2}]},"newlist":["q"],"emptyobj":{}}`;

const summaries = (cs: Change[]) => cs.map(summary);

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
