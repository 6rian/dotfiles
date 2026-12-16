import { Box, Text, type Key } from "ink";
import { pathString, sign, type Change } from "../../jsonmerge/jsonmerge.js";
import { compact, marshal, type Value } from "../../jsonv/jsonv.js";
import { Badge, Help, useColors } from "./styles.js";

/** How many changes are shown at once; the list scrolls past that. */
export const checklistRows = 10;

/**
 * Picks which local changes to a copy-guarded file to keep. Every change
 * starts selected, so pressing Enter keeps them all.
 */
export class Checklist {
  keep: boolean[];
  cursor = 0;
  /** The first visible row. */
  offset = 0;

  constructor(
    readonly dest: string,
    readonly changes: Change[],
  ) {
    this.keep = changes.map(() => true);
  }

  /** Handles a key; returns true once the choice is made. */
  update(input: string, key: Partial<Key>): boolean {
    if (key.upArrow || input === "k") {
      this.cursor = Math.max(this.cursor - 1, 0);
    } else if (key.downArrow || input === "j") {
      this.cursor = Math.min(this.cursor + 1, this.changes.length - 1);
    } else if (input === " " || input === "x") {
      this.keep[this.cursor] = !this.keep[this.cursor];
    } else if (input === "a") {
      // Select all, unless all already are: then select none.
      const all = this.keptCount() < this.keep.length;
      this.keep.fill(all);
    } else if (key.return) {
      return true;
    }
    // Scroll just enough to keep the cursor in view.
    if (this.cursor < this.offset) this.offset = this.cursor;
    if (this.cursor >= this.offset + checklistRows) this.offset = this.cursor - checklistRows + 1;
    return false;
  }

  kept(): Change[] {
    return this.changes.filter((_, i) => this.keep[i]);
  }

  keptCount(): number {
    return this.keep.filter(Boolean).length;
  }
}

export function ChecklistView({ list, width }: { list: Checklist; width: number }) {
  const c = useColors();
  const end = Math.min(list.offset + checklistRows, list.changes.length);
  const visible = list.changes.slice(list.offset, end);
  return (
    <Box flexDirection="column" width={width}>
      <Text>
        {" "}
        <Badge text="KEEP LOCAL CHANGES?" bg={c.magenta} />{" "}
        <Text color={c.fg} bold>
          ~/{list.dest}
        </Text>
      </Text>
      <Text color={c.dim} wrap="truncate-end">
        {`  ${list.changes.length} local changes not in the repo · ${list.keptCount()} kept · the rest revert to the repo's version`}
      </Text>
      <Text> </Text>
      {list.offset > 0 && <Text color={c.dim}>{`     ↑ ${list.offset} more`}</Text>}
      {visible.map((ch, j) => (
        <Row
          key={list.offset + j}
          change={ch}
          kept={list.keep[list.offset + j]!}
          current={list.offset + j === list.cursor}
        />
      ))}
      {end < list.changes.length && (
        <Text color={c.dim}>{`     ↓ ${list.changes.length - end} more`}</Text>
      )}
      <Box
        borderStyle="round"
        borderColor={c.faint}
        paddingX={1}
        marginLeft={2}
        width={Math.min(width - 4, 92)}
      >
        <Detail change={list.changes[list.cursor]!} />
      </Box>
      <Help
        keys={[
          ["↑↓/jk", "move"],
          ["space", "toggle"],
          ["a", "all/none"],
          ["↵", "apply"],
          ["ctrl+c", "abort"],
        ]}
      />
    </Box>
  );
}

function Row({ change, kept, current }: { change: Change; kept: boolean; current: boolean }) {
  const c = useColors();
  const signColor = { "+": c.green, "~": c.yellow, "-": c.red }[sign(change)];
  return (
    <Text wrap="truncate-end">
      <Text color={c.magenta}>{current ? " ❯ " : "   "}</Text>
      <Text color={kept ? c.green : c.dim}>{kept ? "[✓]" : "[ ]"}</Text>{" "}
      <Text color={signColor}>{sign(change)}</Text>{" "}
      <Text color={c.fg} bold={current}>
        {pathString(change)}
      </Text>
      {"  "}
      <Text color={c.dim}>{shortValue(change)}</Text>
    </Text>
  );
}

/** The one-line value shown in a row. */
export function shortValue(ch: Change): string {
  switch (ch.kind) {
    case "added":
      return compact(ch.local);
    case "list-added":
      return `+= ${compact(ch.local)}`;
    case "changed":
      return `${compact(ch.repo)} → ${compact(ch.local)}`;
    case "removed":
      return "deleted locally";
    case "list-removed":
      return `-= ${compact(ch.repo)} (removed locally)`;
  }
}

const what: Record<Change["kind"], string> = {
  added: "only in local · the repo has no such key",
  changed: "changed locally",
  removed: "deleted locally · keeping it leaves the key out",
  "list-added": "entry added locally to the list",
  "list-removed": "entry removed locally from the list · keeping it leaves the entry out",
};

/** The highlighted change in full. */
function Detail({ change }: { change: Change }) {
  const c = useColors();
  return (
    <Box flexDirection="column">
      <Text color={c.dim} wrap="truncate-end">
        {`${pathString(change)} · ${what[change.kind]}`}
      </Text>
      {"repo" in change && <Pretty label="repo" value={change.repo} color={c.red} />}
      {"local" in change && <Pretty label="local" value={change.local} color={c.green} />}
    </Box>
  );
}

/** A labeled value as indented JSON, cut off after a few lines. */
function Pretty({ label, value, color }: { label: string; value: Value; color: string }) {
  const c = useColors();
  const maxLines = 8;
  const lines = marshal(value).trimEnd().split("\n");
  return (
    <>
      {lines.slice(0, maxLines).map((l, j) => (
        <Text key={j} wrap="truncate-end">
          <Text color={c.dim}>{j === 0 ? label.padEnd(7) : " ".repeat(7)}</Text>
          <Text color={color}>{l}</Text>
        </Text>
      ))}
      {lines.length > maxLines && (
        <Text color={c.dim}>{`       … ${lines.length - maxLines} more lines`}</Text>
      )}
    </>
  );
}
