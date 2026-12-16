import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { count, hostKinds, kinds, load, parse } from "./manifest.js";

const installerDir = path.resolve(import.meta.dirname, "../..");

describe("manifest", () => {
  test("parses a valid manifest", () => {
    const m = parse(
      JSON.stringify({
        $schema: "./manifest.schema.json",
        groups: [
          {
            name: "One",
            entries: [
              { kind: "dir", dest: ".config/x" },
              { kind: "link", src: "x/a", dest: ".config/x/a" },
            ],
          },
          { name: "Two", entries: [{ kind: "repos-compat", dest: "working/repos" }] },
        ],
      }),
    );
    expect(m.groups).toHaveLength(2);
    expect(count(m)).toBe(3);
    expect(m.groups[0]!.entries[1]).toEqual({ kind: "link", src: "x/a", dest: ".config/x/a" });
  });

  test.each<[string, object[], string]>([
    ["unknown kind", [{ kind: "hardlink", src: "a", dest: "a" }], `unknown kind "hardlink"`],
    ["inherited name as kind", [{ kind: "toString", src: "a", dest: "a" }], "unknown kind"],
    ["missing src", [{ kind: "link", dest: "a" }], "src: missing"],
    ["src on dir", [{ kind: "dir", src: "a", dest: "a" }], "takes no src"],
    ["absolute dest", [{ kind: "dir", dest: "/etc/x" }], "is absolute"],
    ["escaping src", [{ kind: "link", src: "../x", dest: "a" }], 'may not contain ".."'],
    ["dest that is $HOME", [{ kind: "link", src: "x", dest: "." }], 'empty or "." part'],
    ["dest that resolves to $HOME", [{ kind: "link", src: "x", dest: "a/.." }], "contain"],
    ["src that is the repo", [{ kind: "link", src: "./", dest: "a" }], 'empty or "." part'],
    ["dest with a trailing slash", [{ kind: "dir", dest: "a/" }], 'empty or "." part'],
    ["dest spelled with ./", [{ kind: "dir", dest: "./a" }], 'empty or "." part'],
    ["unknown field", [{ kind: "dir", dst: "a" }], `unknown field "dst"`],
    [
      "duplicate dest",
      [
        { kind: "dir", dest: "a" },
        { kind: "dir", dest: "a" },
      ],
      "listed twice",
    ],
  ])("rejects %s", (_name, entries, want) => {
    expect(() => parse(JSON.stringify({ groups: [{ name: "G", entries }] }))).toThrow(want);
  });

  test.each<[string, unknown, string]>([
    ["a list at the top", [], "the file must be an object"],
    ["no groups", { groups: [] }, "no groups"],
    ["a group without a name", { groups: [{ entries: [] }] }, "a group has no name"],
    [
      "an entry that isn't an object",
      { groups: [{ name: "G", entries: ["x"] }] },
      "entry 1 must be an object",
    ],
    ["an unknown top-level field", { groups: [], extra: 1 }, `the file: unknown field "extra"`],
  ])("rejects %s", (_name, doc, want) => {
    expect(() => parse(JSON.stringify(doc))).toThrow(want);
  });

  test("skip lists host kinds", () => {
    const entry = { kind: "link", src: "a", dest: "a", skip: ["work"] };
    const m = parse(JSON.stringify({ groups: [{ name: "G", entries: [entry] }] }));
    expect(m.groups[0]!.entries[0]).toEqual(entry);
  });

  test.each([
    ["not a list", "work", /G" entry 1 \(a\): skip must be a list/],
    ["a repeat", ["work", "work"], /skip lists a host kind twice/],
    ["an unknown host kind", ["home"], /unknown host kind "home" \(known: work\)/],
  ])("rejects a skip that is %s", (_name, skip, want) => {
    const entry = { kind: "link", src: "a", dest: "a", skip };
    expect(() => parse(JSON.stringify({ groups: [{ name: "G", entries: [entry] }] }))).toThrow(
      want,
    );
  });

  test("a group may have no entries yet", () => {
    expect(count(parse(JSON.stringify({ groups: [{ name: "G" }] })))).toBe(0);
  });

  test("rejects invalid JSON", () => {
    expect(() => parse(`{"groups": [`)).toThrow(/^manifest: /);
  });

  // The real manifest must always load, and every src must exist.
  test("the repo's manifest loads", () => {
    const m = load(path.join(installerDir, "manifest.json"));
    expect(count(m), "was the manifest truncated?").toBeGreaterThanOrEqual(40);
    const repo = path.dirname(installerDir);
    const missing = m.groups
      .flatMap((g) => g.entries)
      .filter((e) => e.src !== undefined && !existsSync(path.join(repo, e.src)))
      .map((e) => `${e.dest}: src ${e.src}`);
    expect(missing).toEqual([]);
  });

  // manifest.schema.json is for editors; it must offer the same kinds.
  test("the schema lists the same kinds", () => {
    const schema = JSON.parse(
      readFileSync(path.join(installerDir, "manifest.schema.json"), "utf8"),
    );
    const consts = schema.$defs.entry.properties.kind.oneOf.map((k: { const: string }) => k.const);
    expect(consts).toEqual(kinds);
    const hosts = schema.$defs.entry.properties.skip.items.oneOf.map(
      (k: { const: string }) => k.const,
    );
    expect(hosts).toEqual(hostKinds);
  });
});
