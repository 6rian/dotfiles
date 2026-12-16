// Reads manifest.json: the ordered list of what the installer puts in
// place, grouped for display. manifest.schema.json describes the same rules
// for editors.

import { readFileSync } from "node:fs";
import path from "node:path";

/** How an entry is put in place. See manifest.schema.json and src/ops. */
export type Kind = "link" | "dir" | "copy" | "copy-guarded" | "seed" | "repos-compat";

/** Which kinds take a src. */
const needsSrc: Record<Kind, boolean> = {
  link: true,
  dir: false,
  copy: true,
  "copy-guarded": true,
  seed: true,
  "repos-compat": false,
};

/** Every kind, in manifest.schema.json's order. */
export const kinds = Object.keys(needsSrc) as Kind[];

/** A kind of host an entry can be skipped on. "work" is set by --work. */
export type HostKind = "work";

/** Every host kind, in manifest.schema.json's order. */
export const hostKinds: HostKind[] = ["work"];

/** One destination to put in place. */
export interface Entry {
  kind: Kind;
  /** Relative to the repo root; absent for dir and repos-compat. */
  src?: string;
  /** Relative to $HOME. */
  dest: string;
  /** Host kinds this entry is skipped on. */
  skip?: HostKind[];
}

/** A named run of entries, shown together. */
export interface Group {
  name: string;
  entries: Entry[];
}

export interface Manifest {
  groups: Group[];
}

/** Reads and validates the manifest at file. */
export function load(file: string): Manifest {
  return parse(readFileSync(file, "utf8"));
}

/**
 * Decodes and validates manifest JSON. Unknown fields are errors, so a typo
 * like `"dst"` fails loudly instead of being ignored.
 */
export function parse(text: string): Manifest {
  try {
    return validate(JSON.parse(text));
  } catch (err) {
    throw new Error(`manifest: ${err instanceof Error ? err.message : err}`);
  }
}

function validate(doc: unknown): Manifest {
  const root = record(doc, "the file", ["$schema", "groups"]);
  if (!Array.isArray(root.groups) || root.groups.length === 0) throw new Error("no groups");

  const seen = new Set<string>(); // dests so far, across all groups
  const groups = root.groups.map((g: unknown): Group => {
    const group = record(g, "a group", ["name", "entries"]);
    if (typeof group.name !== "string" || group.name === "") {
      throw new Error("a group has no name");
    }
    const name = group.name;
    const list: unknown[] = Array.isArray(group.entries) ? group.entries : [];

    const entries = list.map((e, i): Entry => {
      const where = `group "${name}" entry ${i + 1}`;
      const raw = record(e, where, ["kind", "src", "dest", "skip"]);
      const kind = raw.kind as Kind;
      // Object.hasOwn, not `in`: `in` also accepts inherited names like "toString".
      if (!Object.hasOwn(needsSrc, kind)) throw new Error(`${where}: unknown kind "${raw.kind}"`);

      const dest = checkRel(raw.dest, `${where}: dest`);
      const src = raw.src as string | undefined;
      if (needsSrc[kind]) {
        checkRel(src, `${where} (${dest}): src`);
      } else if (src !== undefined) {
        throw new Error(`${where} (${dest}): kind ${kind} takes no src`);
      }

      if (seen.has(dest)) throw new Error(`${where}: dest ${dest} is listed twice`);
      seen.add(dest);
      const entry: Entry = src === undefined ? { kind, dest } : { kind, src, dest };
      if (raw.skip !== undefined) entry.skip = checkSkip(raw.skip, `${where} (${dest}): skip`);
      return entry;
    });
    return { name, entries };
  });
  return { groups };
}

/** Checks that value is an object with only the allowed keys. */
function record(value: unknown, where: string, allowed: string[]): Record<string, any> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${where} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`${where}: unknown field "${key}"`);
  }
  return value as Record<string, any>;
}

/** Checks that skip is a list of known host kinds. */
function checkSkip(value: unknown, where: string): HostKind[] {
  if (!Array.isArray(value)) throw new Error(`${where} must be a list`);
  for (const v of value) {
    if (!hostKinds.includes(v)) {
      throw new Error(`${where}: unknown host kind "${v}" (known: ${hostKinds.join(", ")})`);
    }
  }
  if (new Set(value).size !== value.length) throw new Error(`${where} lists a host kind twice`);
  return value as HostKind[];
}

/**
 * Rejects empty, absolute and escaping paths, so an entry can only ever
 * touch something under the repo or $HOME, and never the root itself.
 * Paths must be in plain form, so each dest has one spelling and the
 * duplicate check can compare strings.
 */
function checkRel(p: unknown, where: string): string {
  if (typeof p !== "string" || p === "") throw new Error(`${where}: missing`);
  if (path.isAbsolute(p)) {
    throw new Error(`${where}: ${p} is absolute; give it relative to the repo or $HOME`);
  }
  const parts = p.split("/");
  // "x/.." normalizes to "." (the root itself), so any ".." is refused, not
  // only a leading one.
  if (parts.includes("..")) throw new Error(`${where}: ${p} may not contain ".."`);
  if (parts.some((s) => s === "" || s === ".")) {
    throw new Error(`${where}: ${p} has an empty or "." part; write it as a plain path`);
  }
  return p;
}

/** The number of entries in all groups. */
export function count(m: Manifest): number {
  return m.groups.reduce((n, g) => n + g.entries.length, 0);
}
