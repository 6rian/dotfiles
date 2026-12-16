import { chmodSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { describe, expect, test, vi } from "vitest";
import { tempDir, write } from "../testutil.js";
import { ExecRunner } from "./runner.js";

describe("ExecRunner.run", () => {
  const runner = new ExecRunner();

  test("returns stdout and stderr together", async () => {
    const res = await runner.run(".", "sh", ["-c", "echo out; echo err >&2"]);
    expect(res.ok).toBe(true);
    expect(res.out.split("\n").sort()).toEqual(["", "err", "out"]);
  });

  test("a non-zero exit is not ok", async () => {
    expect(await runner.run(".", "sh", ["-c", "echo nope; exit 3"])).toEqual({
      out: "nope\n",
      ok: false,
    });
  });

  test("a missing command is not ok, and says why", async () => {
    const res = await runner.run(".", "no-such-command-here", []);
    expect(res.ok).toBe(false);
    expect(res.out).toContain("ENOENT");
  });

  test("runs in dir", async () => {
    const dir = realpathSync(tempDir());
    expect((await runner.run(dir, "pwd", [])).out.trim()).toBe(dir);
  });

  test("gets no stdin", async () => {
    // With stdin ignored, cat sees end of input at once instead of waiting.
    expect(await runner.run(".", "cat", [])).toEqual({ out: "", ok: true });
  });

  test("aborting the signal kills the command", async () => {
    const controller = new AbortController();
    const started = Date.now();
    const pending = runner.run(".", "sleep", ["10"], controller.signal);
    controller.abort();
    expect((await pending).ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  test("an already aborted signal starts nothing", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await runner.run(".", "sh", ["-c", "exit 0"], controller.signal)).toEqual({
      out: "aborted",
      ok: false,
    });
  });

  test("detached, an abort also kills what the command started", async () => {
    const pidFile = path.join(tempDir(), "pid");
    const controller = new AbortController();
    const pending = new ExecRunner(true).run(
      ".",
      "sh",
      ["-c", `sleep 30 & echo $! > ${pidFile}; wait`],
      controller.signal,
    );
    await vi.waitFor(() => readFileSync(pidFile, "utf8").trim() || Promise.reject());
    const grandchild = Number(readFileSync(pidFile, "utf8"));
    controller.abort();
    expect((await pending).ok).toBe(false);
    await vi.waitFor(() => expect(() => process.kill(grandchild, 0)).toThrow());
  });

  test("a command that ignores SIGTERM is killed after the grace period", async () => {
    const controller = new AbortController();
    const pending = new ExecRunner(true, 100).run(
      ".",
      "sh",
      ["-c", "trap '' TERM; echo ready; sleep 30"],
      controller.signal,
    );
    await new Promise((r) => setTimeout(r, 100)); // let the trap be set
    controller.abort();
    expect((await pending).ok).toBe(false);
  });

  // In its own session, a command can't prompt on the terminal: its process
  // group is its own (pgid == pid) instead of the test runner's.
  test.each([
    [true, true],
    [false, false],
  ])("detach=%s runs in its own session: %s", async (detach, ownGroup) => {
    const res = await new ExecRunner(detach).run(".", "sh", ["-c", "echo $$; ps -o pgid= -p $$"]);
    const [pid, pgid] = res.out.trim().split(/\s+/);
    expect(pid === pgid).toBe(ownGroup);
  });
});

describe("ExecRunner.lookPath", () => {
  test("finds executables on PATH, and only executables", () => {
    const dir = tempDir();
    write(path.join(dir, "tool"), "#!/bin/sh\n");
    chmodSync(path.join(dir, "tool"), 0o755);
    write(path.join(dir, "notes"), "not executable");
    vi.stubEnv("PATH", `/nonexistent${path.delimiter}${path.delimiter}${dir}`);
    try {
      const runner = new ExecRunner();
      expect(runner.lookPath("tool")).toBe(path.join(dir, "tool"));
      expect(runner.lookPath("notes")).toBeNull();
      expect(runner.lookPath("missing")).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
