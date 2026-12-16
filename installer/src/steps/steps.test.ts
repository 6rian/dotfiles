import { chmodSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempDir, write } from "../testutil.js";
import { FakeRunner } from "../runner/fake.js";
import { brewBins, findTool, tilde, writeLog } from "./steps.js";
import { newEnv } from "./testutil.js";

test("tilde shortens paths under home only", () => {
  expect(tilde("/home/me", "/home/me/.local/state/x.log")).toBe("~/.local/state/x.log");
  expect(tilde("/home/me", "/var/log/x.log")).toBe("/var/log/x.log");
  expect(tilde("/home/me", "/home/me")).toBe("/home/me");
  expect(tilde("/home/me", "/home/meow/x")).toBe("/home/meow/x");
});

test("writeLog creates the directory and replaces an old log", () => {
  const dir = tempDir();
  const log = path.join(dir, "state/sub/x.log");
  writeLog(log, "first");
  writeLog(log, "second");
  expect(readFileSync(log, "utf8")).toBe("second");
});

test("writeLog never throws", () => {
  const dir = tempDir();
  write(path.join(dir, "file"), "a file where a directory should be");
  expect(() => writeLog(path.join(dir, "file/x.log"), "x")).not.toThrow();
});

test("writeLog makes the log private, even one an older run left readable", () => {
  const file = path.join(tempDir(), "log");
  write(file, "old");
  chmodSync(file, 0o644);
  writeLog(file, "new");
  expect(statSync(file).mode & 0o777).toBe(0o600);
});

test("findTool looks on PATH, then in toolDirs", () => {
  const fake = new FakeRunner();
  const env = newEnv(fake);
  const dir = tempDir();
  write(path.join(dir, "brew"), "");
  expect(findTool(env, "brew")).toBeNull(); // newEnv sets no toolDirs
  expect(findTool({ ...env, toolDirs: ["/nonexistent", dir] }, "brew")).toBe(
    path.join(dir, "brew"),
  );
  fake.paths.brew = "/on/path/brew";
  expect(findTool({ ...env, toolDirs: [dir] }, "brew")).toBe("/on/path/brew");
});

test("findTool falls back to Homebrew's folders by default", () => {
  const env = { ...newEnv(new FakeRunner()), toolDirs: undefined };
  expect(brewBins).toEqual(["/opt/homebrew/bin", "/usr/local/bin"]);
  expect(findTool(env, "no-such-tool-anywhere")).toBeNull();
});
