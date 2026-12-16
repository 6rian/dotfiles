import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempDir, write } from "../testutil.js";
import { tilde, writeLog } from "./steps.js";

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
