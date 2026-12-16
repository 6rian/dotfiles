import { createContext, useContext } from "react";
import { Text, useAnimation } from "ink";
import type { Status } from "../../result/result.js";

/** The colors the TUI uses, by meaning. */
export interface Palette {
  fg: string;
  dim: string;
  faint: string;
  green: string;
  cyan: string;
  blue: string;
  magenta: string;
  yellow: string;
  orange: string;
  red: string;
}

/** tokyonight night, to match the rest of the dotfiles. */
export const dark: Palette = {
  fg: "#c0caf5",
  dim: "#565f89",
  faint: "#3b4261",
  green: "#9ece6a",
  cyan: "#7dcfff",
  blue: "#7aa2f7",
  magenta: "#bb9af7",
  yellow: "#e0af68",
  orange: "#ff9e64",
  red: "#f7768e",
};

/** tokyonight day. */
export const light: Palette = {
  fg: "#3760bf",
  dim: "#848cb5",
  faint: "#c4c8da",
  green: "#587539",
  cyan: "#007197",
  blue: "#2e7de9",
  magenta: "#9854f1",
  yellow: "#8c6c3e",
  orange: "#b15c00",
  red: "#f52a65",
};

const Colors = createContext<Palette>(dark);
export const ColorsProvider = Colors.Provider;
export const useColors = () => useContext(Colors);

/** A short label on a colored background, e.g. DRY RUN. */
export function Badge({ text, bg }: { text: string; bg: string }) {
  return (
    <Text backgroundColor={bg} color="#1a1b26" bold>
      {` ${text} `}
    </Text>
  );
}

const spinnerFrames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export function Spinner() {
  const { frame } = useAnimation({ interval: 80 });
  return <Text color={useColors().magenta}>{spinnerFrames[frame % spinnerFrames.length]}</Text>;
}

/**
 * The glyph and color for each status. Color only where it means something:
 * green good, cyan created or updated, yellow a stale symlink fixed, orange
 * a real file or directory replaced, red failed, dim skipped.
 */
export function statusLook(status: Status, c: Palette): { glyph: string; color: string } {
  switch (status) {
    case "ok":
      return { glyph: "✓", color: c.green };
    case "created":
    case "seeded":
      return { glyph: "+", color: c.cyan };
    case "updated":
      return { glyph: "●", color: c.cyan };
    case "relinked":
    case "migrated":
      return { glyph: "↻", color: c.yellow };
    case "replaced":
      return { glyph: "⇄", color: c.orange };
    case "skipped":
      return { glyph: "–", color: c.dim };
    case "failed":
      return { glyph: "✗", color: c.red };
  }
}

/** Key/description pairs, e.g. `↵ apply · ctrl+c abort`. */
export function Help({ keys }: { keys: [string, string][] }) {
  const c = useColors();
  return (
    <Text>
      {"  "}
      {keys.map(([key, what], i) => (
        <Text key={key}>
          {i > 0 && <Text color={c.faint}>{"  ·  "}</Text>}
          <Text color={c.magenta} bold>
            {key}
          </Text>
          <Text color={c.dim}> {what}</Text>
        </Text>
      ))}
    </Text>
  );
}
