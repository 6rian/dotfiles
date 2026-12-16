import { Box, Text } from "ink";
import { describe, expect, test } from "vitest";
import type { Status } from "../../result/result.js";
import { Badge, dark, Help, light, Spinner, statusLook } from "./styles.js";
import { view } from "./testutil.js";

describe("statusLook", () => {
  const all: Status[] = [
    "ok",
    "created",
    "relinked",
    "replaced",
    "migrated",
    "seeded",
    "updated",
    "skipped",
    "failed",
  ];

  test.each<[Status, string, keyof typeof dark]>([
    ["ok", "✓", "green"],
    ["created", "+", "cyan"],
    ["seeded", "+", "cyan"],
    ["updated", "●", "cyan"],
    ["relinked", "↻", "yellow"],
    ["migrated", "↻", "yellow"],
    ["replaced", "⇄", "orange"],
    ["skipped", "–", "dim"],
    ["failed", "✗", "red"],
  ])("%s is %s in %s", (status, glyph, color) => {
    expect(statusLook(status, dark)).toEqual({ glyph, color: dark[color] });
    expect(statusLook(status, light).color).toBe(light[color]);
  });

  test("only ok is green and only failed is red", () => {
    expect(all.filter((s) => statusLook(s, dark).color === dark.green)).toEqual(["ok"]);
    expect(all.filter((s) => statusLook(s, dark).color === dark.red)).toEqual(["failed"]);
  });
});

test("the light and dark palettes name the same colors", () => {
  expect(Object.keys(light)).toEqual(Object.keys(dark));
  expect(Object.values(light)).not.toEqual(Object.values(dark));
});

test("Badge pads its text", () => {
  const v = view(
    <Box>
      <Badge text="DRY RUN" bg={dark.yellow} />
      <Text>|</Text>
    </Box>,
  );
  expect(v).toBe(" DRY RUN |");
});

test("Help lists keys and what they do", () => {
  expect(
    view(
      <Help
        keys={[
          ["↵", "apply"],
          ["ctrl+c", "abort"],
        ]}
      />,
    ),
  ).toBe("  ↵ apply  ·  ctrl+c abort");
});

test("Spinner shows one braille frame", () => {
  expect(
    view(
      <Box>
        <Spinner />
      </Box>,
    ),
  ).toMatch(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]$/);
});
