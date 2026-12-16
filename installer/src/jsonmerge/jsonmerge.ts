// Finds the real differences between the repo's version of a JSON file and
// the live one, and applies the ones you keep on top of the repo's version.
//
// The repo is always the base. A difference is one of:
//   - a key added, changed or deleted locally
//   - an entry added to or removed from a list of scalars (strings, numbers,
//     booleans); the order of such lists is ignored
//
// Objects are compared key by key all the way down, so each work-only
// plugin under enabledPlugins is its own change. A key that exists only
// locally and holds an object or a list of scalars is split the same way.
// Lists holding objects or lists (e.g. hooks) are compared as one value.
// Key order and formatting never count as differences.

import { clone, compact, equal, JsonObject, type Value } from "../jsonv/jsonv.js";

/**
 * One difference. For the list kinds, path is the list, and local or repo
 * holds the single entry.
 */
export type Change =
  | { kind: "added"; path: string[]; local: Value } // key only in local
  | { kind: "changed"; path: string[]; repo: Value; local: Value } // key in both, different value
  | { kind: "removed"; path: string[]; repo: Value } // key only in the repo (deleted locally)
  | { kind: "list-added"; path: string[]; local: Value } // list entry only in local
  | { kind: "list-removed"; path: string[]; repo: Value }; // list entry only in the repo

export type Kind = Change["kind"];

/** The path joined with dots, e.g. enabledPlugins.wpx@fandom-plugins. */
export function pathString(c: Change): string {
  return c.path.join(".");
}

/** The one-character marker: + added, ~ changed, - removed. */
export function sign(c: Change): "+" | "~" | "-" {
  switch (c.kind) {
    case "added":
    case "list-added":
      return "+";
    case "changed":
      return "~";
    default:
      return "-";
  }
}

/**
 * Whether c's values may be secret: anything under an `env` key, or a key
 * whose name suggests a credential. Claude Code settings keep API keys and
 * tokens in `env`, and apiKeyHelper names a command that prints one.
 */
export function isSecret(c: Change): boolean {
  return c.path.some((k) => k === "env" || /key|token|secret|passw|credential|auth/i.test(k));
}

/**
 * A one-line description, e.g. `~ model: "opus" (repo) -> "sonnet" (local)`.
 * With opts.hide, values are shown as <hidden>, for output that ends up in logs.
 */
export function summary(c: Change, opts: { hide?: boolean } = {}): string {
  const p = pathString(c);
  const show = (v: Value) => (opts.hide ? "<hidden>" : compact(v));
  switch (c.kind) {
    case "added":
      return `+ ${p} = ${show(c.local)}   (only in local)`;
    case "changed":
      return `~ ${p}: ${show(c.repo)} (repo) -> ${show(c.local)} (local)`;
    case "removed":
      return `- ${p}   (deleted locally; repo has ${show(c.repo)})`;
    case "list-added":
      return `+ ${p} += ${show(c.local)}   (only in local)`;
    case "list-removed":
      return `- ${p} -= ${show(c.repo)}   (deleted locally)`;
  }
}

/**
 * Lists the differences of local from repo, in the repo's key order followed
 * by keys only in local.
 */
export function diff(repo: Value, local: Value): Change[] {
  const out: Change[] = [];
  walk(repo, local, [], out);
  return out;
}

/**
 * Compares r and l at path. Two objects are compared key by key and two
 * lists of scalars as sets; anything else that differs (including a change
 * of type) is one "changed" for the whole value.
 */
function walk(r: Value, l: Value, path: string[], out: Change[]): void {
  if (r instanceof JsonObject && l instanceof JsonObject) {
    for (const k of unionKeys(r, l)) {
      const at = [...path, k];
      if (!r.has(k)) addedKey(l.get(k)!, at, out);
      else if (!l.has(k)) out.push({ kind: "removed", path: at, repo: r.get(k)! });
      else walk(r.get(k)!, l.get(k)!, at, out);
    }
    return;
  }

  if (Array.isArray(r) && Array.isArray(l) && scalars(r) && scalars(l)) {
    for (const e of minus(l, r)) out.push({ kind: "list-added", path, local: e });
    for (const e of minus(r, l)) out.push({ kind: "list-removed", path, repo: e });
    return;
  }

  if (!equal(r, l)) out.push({ kind: "changed", path, repo: r, local: l });
}

/**
 * Reports a key that exists only locally. A non-empty object or list of
 * scalars is split into one change per key or entry, by walking it against
 * an empty one. An empty one has nothing to split, so it's reported whole.
 */
function addedKey(local: Value, path: string[], out: Change[]): void {
  if (local instanceof JsonObject && local.size > 0) {
    walk(new JsonObject(), local, path, out);
  } else if (Array.isArray(local) && local.length > 0 && scalars(local)) {
    walk([], local, path, out);
  } else {
    out.push({ kind: "added", path, local });
  }
}

/** a's keys in a's order, then the keys only b has. */
function unionKeys(a: JsonObject, b: JsonObject): string[] {
  return [...a.keys(), ...b.keys().filter((k) => !a.has(k))];
}

/** Whether list holds no objects or lists. An empty list counts. */
function scalars(list: Value[]): boolean {
  return list.every((e) => !(e instanceof JsonObject) && !Array.isArray(e));
}

function contains(list: Value[], v: Value): boolean {
  return list.some((e) => equal(e, v));
}

/** The entries of a not in b, like jq's `a - b`. */
function minus(a: Value[], b: Value[]): Value[] {
  return a.filter((e) => !contains(b, e));
}

/**
 * Returns a copy of repo with the kept changes applied. A change that isn't
 * kept is just left out, which is what reverts it to the repo's version.
 */
export function apply(repo: Value, kept: Change[]): Value {
  let root = clone(repo);
  for (const c of kept) {
    switch (c.kind) {
      case "added":
      case "changed":
        root = setPath(root, c.path, clone(c.local));
        break;
      case "removed":
        deletePath(root, c.path); // keeping a local deletion drops the repo's key
        break;
      case "list-added": {
        // A list that's only local isn't in root yet: listAt gives [], and
        // setPath creates it (and any objects above it).
        const list = listAt(root, c.path);
        if (!contains(list, c.local)) root = setPath(root, c.path, [...list, clone(c.local)]);
        break;
      }
      case "list-removed":
        root = setPath(root, c.path, minus(listAt(root, c.path), [c.repo]));
        break;
    }
  }
  return root;
}

function getPath(value: Value | undefined, path: string[]): Value | undefined {
  for (const k of path) {
    if (!(value instanceof JsonObject)) return undefined;
    value = value.get(k);
  }
  return value;
}

function listAt(root: Value, path: string[]): Value[] {
  const v = getPath(root, path);
  return Array.isArray(v) ? v : [];
}

/**
 * Sets path to value, creating objects along the way (and replacing anything
 * that isn't an object), and returns the new root.
 */
function setPath(root: Value | undefined, path: string[], value: Value): Value {
  const [head, ...rest] = path;
  if (head === undefined) return value;
  const obj = root instanceof JsonObject ? root : new JsonObject();
  return obj.set(head, setPath(obj.get(head), rest, value));
}

function deletePath(root: Value, path: string[]): void {
  const parent = getPath(root, path.slice(0, -1));
  if (parent instanceof JsonObject) parent.delete(path[path.length - 1]!);
}

/**
 * Whether a and b have no differences by diff's rules (key order,
 * formatting and the order of scalar lists don't count).
 */
export function same(a: Value, b: Value): boolean {
  return diff(a, b).length === 0;
}
