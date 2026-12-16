import { expect, test } from "vitest";
import { fail, FakeRunner, out } from "./fake.js";

test("matches a whole command line first, then a prefix ending in *", async () => {
  const fake = new FakeRunner({
    "git status": out("exact"),
    "git *": out("prefix"),
  });
  expect(await fake.run(".", "git", ["status"])).toEqual({ out: "exact", ok: true });
  expect(await fake.run(".", "git", ["log", "-1"])).toEqual({ out: "prefix", ok: true });
});

test("an unexpected command fails instead of throwing", async () => {
  const res = await new FakeRunner().run(".", "rm", ["-r", "x"]);
  expect(res).toEqual({ out: "fake: unexpected command: rm -r x", ok: false });
});

test("records every call and passes dir to the handler", async () => {
  const dirs: string[] = [];
  const fake = new FakeRunner({ "*": (dir) => (dirs.push(dir), { out: "", ok: true }) });
  await fake.run("/a", "one", []);
  await fake.run("/b", "two", ["x"]);
  expect(fake.calls).toEqual(["one", "two x"]);
  expect(dirs).toEqual(["/a", "/b"]);
});

test("lookPath reads paths", () => {
  const fake = new FakeRunner({}, { brew: "/opt/homebrew/bin/brew" });
  expect(fake.lookPath("brew")).toBe("/opt/homebrew/bin/brew");
  expect(fake.lookPath("nvim")).toBeNull();
});

test("out and fail", async () => {
  expect(await out("hi")(".")).toEqual({ out: "hi", ok: true });
  expect(await fail("no")(".")).toEqual({ out: "no", ok: false });
});
