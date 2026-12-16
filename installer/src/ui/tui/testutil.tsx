// Helpers for the TUI tests (not part of the build).

import { renderToString, type Key } from "ink";
import { stripVTControlCharacters } from "node:util";
import type { ReactElement } from "react";
import type { Section, Summary } from "../../engine/engine.js";
import type { Change } from "../../jsonmerge/jsonmerge.js";
import { Tally } from "../../result/result.js";

/** Renders el as plain text (vitest sets FORCE_COLOR=0; codes are stripped anyway). */
export const view = (el: ReactElement, columns = 100) =>
  stripVTControlCharacters(renderToString(el, { columns }));

/** A key press as Ink's useInput reports it. */
export function press(name: string): { input: string; key: Partial<Key> } {
  switch (name) {
    case "enter":
      return { input: "\r", key: { return: true } };
    case "up":
      return { input: "", key: { upArrow: true } };
    case "down":
      return { input: "", key: { downArrow: true } };
    case "ctrl+c":
      return { input: "c", key: { ctrl: true } };
    default:
      return { input: name, key: {} };
  }
}

/** n added keys under enabledPlugins: a, b, c, ... */
export const changes = (n: number): Change[] =>
  Array.from({ length: n }, (_, i) => ({
    kind: "added",
    path: ["enabledPlugins", String.fromCharCode(97 + i)],
    local: true,
  }));

export const testPlan = (): Section[] => {
  const run = async () => [];
  return [
    {
      name: "Shell",
      items: [
        { label: ".zshrc", run },
        { label: ".gitconfig", run },
      ],
    },
    { name: "Claude Code", items: [{ label: ".claude/settings.json", run }] },
  ];
};

export const summary = (tally: Partial<Tally>, error: Error | null = null): Summary => ({
  tally: Object.assign(new Tally(), tally),
  elapsedMs: 1234,
  error,
});
