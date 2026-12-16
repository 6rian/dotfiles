import { Readable } from "node:stream";
import { describe, expect, test } from "vitest";
import { AbortedError, type Summary } from "../../engine/engine.js";
import type { Change } from "../../jsonmerge/jsonmerge.js";
import { Tally } from "../../result/result.js";
import { decider, footer, header, line, reporter } from "./plain.js";

/** A Writer that collects what's written. */
function buffer() {
  const b = { text: "", write: (s: string) => (b.text += s) };
  return b;
}

const summary = (tally: Partial<Tally>, error: Error | null = null): Summary => ({
  tally: Object.assign(new Tally(), tally),
  elapsedMs: 0,
  error,
});

// Run `npx vitest run -u` to rewrite testdata/output.golden.
test("output matches the golden file", async () => {
  const b = buffer();
  header(b, { dryRun: true });
  reporter(b).finish(0, 0, [
    { name: ".zshrc", status: "ok" },
    {
      name: ".config/tmux",
      status: "relinked",
      detail: "was a symlink -> /old/tmux, now a real directory",
    },
    {
      name: ".config/nvim",
      status: "replaced",
      detail: "what was there is now nvim.bak-20261215-222504",
    },
    {
      name: ".claude/settings.json",
      status: "failed",
      detail: "has local changes",
      lines: ["+ enabledPlugins.w@m = true   (only in local)"],
    },
    { name: "nvim plugins", status: "skipped", detail: "nvim not installed" },
  ]);
  footer(b, summary({ changed: 2, unchanged: 1 }));
  await expect(b.text).toMatchFileSnapshot("testdata/output.golden");
});

// Ansible's changed_when and the NixOS service look for a line starting
// with changed=N; it must always be the last line.
test("the footer is the last line, even when aborted", () => {
  const b = buffer();
  footer(b, summary({}, new AbortedError()));
  expect(b.text).toBe("[error] aborted\nchanged=0 unchanged=0\n");
});

test("line leaves out an empty detail and indents lines", () => {
  const b = buffer();
  line(b, { name: "a", status: "created" });
  line(b, { name: "b", status: "updated", detail: "", lines: ["x", "y"] });
  expect(b.text).toBe("[changed] a\n[changed] b\n  x\n  y\n");
});

test("header says nothing for a normal run, and names each mode", () => {
  const b = buffer();
  header(b);
  expect(b.text).toBe("");
  header(b, { dryRun: true, overwrite: true, work: true });
  expect(b.text).toBe(
    "[dry-run] nothing will be changed\n" +
      "[overwrite] copy-guarded files are replaced without asking\n" +
      "[work] entries marked skip: work are skipped\n",
  );
});

test("the reporter writes nothing on start", () => {
  const b = buffer();
  reporter(b).start(0, 0);
  expect(b.text).toBe("");
});

test("a failed run's footer has no [error] line; the failure was already printed", () => {
  const b = buffer();
  footer(b, summary({ changed: 1, failed: 1 }, new Error("x: boom")));
  expect(b.text).toBe("changed=1 unchanged=0\n");
});

describe("decider", () => {
  const changes: Change[] = [
    { kind: "added", path: ["a"], local: true },
    { kind: "added", path: ["b"], local: true },
    { kind: "removed", path: ["c"], repo: "x" },
  ];

  test("keeps everything but a no", async () => {
    const out = buffer();
    const kept = await decider(Readable.from(["\nn\nyes\n"]), out)("s.json", changes);
    expect(kept.map((c) => c.path.join("."))).toEqual(["a", "c"]);
    expect(out.text).toContain("[Y/n]");
  });

  test("asks about each change, naming the file", async () => {
    const out = buffer();
    await decider(Readable.from(["y\nY\nNO\n"]), out)("s.json", changes);
    expect(out.text).toBe(
      "s.json has local changes not in the repo:\n" +
        "  + a = true   (only in local)\n    Keep this change? [Y/n] " +
        "  + b = true   (only in local)\n    Keep this change? [Y/n] " +
        '  - c   (deleted locally; repo has "x")\n    Keep this change? [Y/n] ',
    );
  });

  test("keeps reading the same input across files", async () => {
    const decide = decider(Readable.from(["n\ny\n"]), buffer());
    expect(await decide("one", changes.slice(0, 1))).toEqual([]);
    expect(await decide("two", changes.slice(1, 2))).toEqual([changes[1]]);
  });

  test("closed input aborts", async () => {
    await expect(decider(Readable.from([]), buffer())("s.json", changes)).rejects.toBeInstanceOf(
      AbortedError,
    );
  });

  test("an aborted signal ends the prompt", async () => {
    const controller = new AbortController();
    const input = new Readable({ read() {} }); // never answers
    const pending = decider(input, buffer(), controller.signal)("s.json", changes);
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(AbortedError);
  });
});
