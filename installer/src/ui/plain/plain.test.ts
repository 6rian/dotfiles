import { Readable } from "node:stream";
import { describe, expect, test } from "vitest";
import { AbortedError, type Summary } from "../../engine/engine.js";
import type { Change } from "../../jsonmerge/jsonmerge.js";
import { Tally } from "../../result/result.js";
import { decider, footer, header, reporter } from "./plain.js";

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
  header(b, true, false);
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
      detail: "a real file or directory was in the way",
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
