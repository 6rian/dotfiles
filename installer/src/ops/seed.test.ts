import { chmodSync, statSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { exists } from "./ops.js";
import { seed } from "./seed.js";
import { fixture } from "./testutil.js";

test("creates dest from the template once, and never overwrites it", () => {
  const f = fixture();
  f.repoFile("local.toml.example", "template");
  chmodSync(path.join(f.repo, "local.toml.example"), 0o600);
  expect(seed(f.env(), "local.toml.example", ".config/sesh/local.toml")).toEqual({
    name: ".config/sesh/local.toml",
    status: "seeded",
    detail: "from local.toml.example",
  });
  expect(f.read(".config/sesh/local.toml")).toBe("template");
  expect(statSync(path.join(f.home, ".config/sesh/local.toml")).mode & 0o777).toBe(0o600);

  f.homeFile(".config/sesh/local.toml", "mine");
  expect(seed(f.env(), "local.toml.example", ".config/sesh/local.toml").status).toBe("ok");
  expect(f.read(".config/sesh/local.toml")).toBe("mine");
});

test("an existing dest is ok even without the template", () => {
  const f = fixture();
  f.homeFile("local", "mine");
  expect(seed(f.env(), "gone.example", "local").status).toBe("ok");
});

test("a missing template fails", () => {
  const f = fixture();
  expect(seed(f.env(), "gone.example", "local")).toMatchObject({
    status: "failed",
    detail: "template gone.example is missing from the repo",
  });
});

test("a dry run changes nothing", () => {
  const f = fixture();
  f.repoFile("t", "template");
  expect(seed(f.env({ dryRun: true }), "t", "dir/local").status).toBe("seeded");
  expect(exists(path.join(f.home, "dir"))).toBe(false);
});
