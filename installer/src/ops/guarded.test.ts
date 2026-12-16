import path from "node:path";
import { describe, expect, test } from "vitest";
import type { Change } from "../jsonmerge/jsonmerge.js";
import { copyGuarded } from "./guarded.js";
import type { Decider } from "./ops.js";
import { fixture } from "./testutil.js";

const repoSettings = `{\n  "model": "opus",\n  "permissions": {\n    "allow": [\n      "a"\n    ]\n  }\n}\n`;
const liveSettings = `{"permissions":{"allow":["a","work"]},"model":"sonnet","enabledPlugins":{"w@m":true}}`;
const src = "claude/settings.json";
const dest = ".claude/settings.json";

function guarded(live: string) {
  const f = fixture();
  f.repoFile(src, repoSettings);
  f.homeFile(dest, live);
  return f;
}

const keep =
  (...indexes: number[]): Decider =>
  async (_dest, changes) =>
    indexes.map((i) => changes[i]!);

const never: Decider = async () => {
  throw new Error("asked, but there was nothing to ask about");
};

describe("copyGuarded", () => {
  test("merges the kept changes onto the repo's version", async () => {
    const f = guarded(liveSettings);
    // keep allow += work and enabledPlugins.w@m; drop model
    const [r] = await copyGuarded(f.env({ decide: keep(1, 2) }), src, dest);
    expect(r).toEqual({
      name: dest,
      status: "updated",
      detail: "repo's claude/settings.json + 2 of 3 local changes kept",
    });
    expect(f.read(dest)).toBe(
      `{\n  "model": "opus",\n  "permissions": {\n    "allow": [\n      "a",\n      "work"\n    ]\n  },\n  "enabledPlugins": {\n    "w@m": true\n  }\n}\n`,
    );
  });

  test("asks about the changes in order, naming the file", async () => {
    const f = guarded(liveSettings);
    let asked: [string, string[]] | undefined;
    const decide: Decider = async (d, changes) => {
      asked = [d, changes.map((c) => c.path.join("."))];
      return [];
    };
    await copyGuarded(f.env({ decide }), src, dest);
    expect(asked).toEqual([dest, ["model", "permissions.allow", "enabledPlugins.w@m"]]);
    expect(f.read(dest)).toBe(repoSettings); // kept none: the repo's version
  });

  test("keeping every change leaves the file alone", async () => {
    const f = guarded(liveSettings);
    const [r] = await copyGuarded(f.env({ decide: keep(0, 1, 2) }), src, dest);
    expect(r).toMatchObject({ status: "ok", detail: "kept all 3 local changes" });
    expect(f.read(dest)).toBe(liveSettings);
  });

  test("an identical file is ok without parsing", async () => {
    const f = guarded(repoSettings);
    expect(await copyGuarded(f.env({ decide: never }), src, dest)).toEqual([
      { name: dest, status: "ok", detail: undefined },
    ]);
  });

  test("a reorder only is ok, without asking", async () => {
    const f = guarded(`{"permissions":{"allow":["a"]},"model":"opus"}`);
    const [r] = await copyGuarded(f.env({ decide: never }), src, dest);
    expect(r).toMatchObject({ status: "ok", detail: "differs only in key order or formatting" });
  });

  test("with nobody to ask, lists the changes and fails without writing", async () => {
    const f = guarded(liveSettings);
    const [r] = await copyGuarded(f.env(), src, dest);
    expect(r!.status).toBe("failed");
    expect(r!.detail).toContain("run install.sh in a terminal");
    expect(r!.lines).toEqual([
      `~ model: "opus" (repo) -> "sonnet" (local)`,
      `+ permissions.allow += "work"   (only in local)`,
      `+ enabledPlugins.w@m = true   (only in local)`,
    ]);
    expect(f.read(dest)).toBe(liveSettings);
  });

  test("a dry run lists the changes without asking or writing", async () => {
    const f = guarded(liveSettings);
    const [r] = await copyGuarded(f.env({ dryRun: true, decide: never }), src, dest);
    expect(r).toMatchObject({
      status: "updated",
      detail: "would ask which of 3 local changes to keep",
    });
    expect(r!.lines).toHaveLength(3);
    expect(f.read(dest)).toBe(liveSettings);
  });

  test("overwrite replaces it without asking", async () => {
    const f = guarded(liveSettings);
    const [r] = await copyGuarded(f.env({ overwrite: true, decide: never }), src, dest);
    expect(r!.status).toBe("updated");
    expect(f.read(dest)).toBe(repoSettings);
  });

  test("a missing dest is copied", async () => {
    const f = fixture();
    f.repoFile(src, repoSettings);
    expect((await copyGuarded(f.env({ decide: never }), src, dest))[0]!.status).toBe("created");
    expect(f.read(dest)).toBe(repoSettings);
  });

  test("a symlinked dest from the old layout is migrated", async () => {
    const f = fixture();
    f.repoFile(src, repoSettings);
    f.homeLink(dest, path.join(f.repo, src));
    expect((await copyGuarded(f.env({ decide: never }), src, dest))[0]!.status).toBe("migrated");
    expect(f.linkTarget(dest)).toBeNull();
  });

  test("invalid live JSON fails", async () => {
    const f = guarded(`{"model":`);
    const [r] = await copyGuarded(f.env(), src, dest);
    expect(r!.status).toBe("failed");
    expect(r!.detail).toContain("isn't valid JSON");
    expect(r!.detail).toContain("-o/--overwrite");
  });

  test("invalid repo JSON fails", async () => {
    const f = guarded(liveSettings);
    f.repoFile(src, "{oops");
    const [r] = await copyGuarded(f.env(), src, dest);
    expect(r!.detail).toContain("the repo's claude/settings.json isn't valid JSON");
  });

  test("a missing source fails", async () => {
    const f = fixture();
    f.homeFile(dest, liveSettings);
    const [r] = await copyGuarded(f.env(), src, dest);
    expect(r).toMatchObject({ status: "failed", detail: `source ${src} is missing from the repo` });
  });

  test("a decider that throws (Ctrl-C) propagates, without writing", async () => {
    const f = guarded(liveSettings);
    const decide = async (): Promise<Change[]> => {
      throw new Error("aborted");
    };
    await expect(copyGuarded(f.env({ decide }), src, dest)).rejects.toThrow("aborted");
    expect(f.read(dest)).toBe(liveSettings);
  });
});
