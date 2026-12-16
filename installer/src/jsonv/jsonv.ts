// Parses and writes JSON while keeping the order of object keys and the
// exact text of numbers, so a file the installer rewrites keeps the repo's
// layout. (JSON.parse moves integer-like keys first and turns 2.50 into 2.5.)

/** Any JSON value. */
export type Value = null | boolean | string | JsonNumber | Value[] | JsonObject;

/** A number, kept as written. */
export class JsonNumber {
  constructor(readonly text: string) {}
}

/** A JSON object that remembers key order. */
export class JsonObject {
  private readonly map = new Map<string, Value>();

  keys(): string[] {
    return [...this.map.keys()];
  }

  get size(): number {
    return this.map.size;
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  get(key: string): Value | undefined {
    return this.map.get(key);
  }

  /** Sets key, keeping its position if it exists and appending it if not. */
  set(key: string, value: Value): this {
    this.map.set(key, value);
    return this;
  }

  delete(key: string): void {
    this.map.delete(key);
  }
}

/** Decodes one JSON document. Throws a SyntaxError on bad input. */
export function parse(text: string): Value {
  const p = new Parser(text);
  const value = p.value();
  p.skipSpace();
  if (p.pos < text.length) p.fail("unexpected data after the JSON value");
  return value;
}

class Parser {
  pos = 0;
  constructor(private readonly text: string) {}

  fail(what: string): never {
    throw new SyntaxError(`${what} at offset ${this.pos}`);
  }

  skipSpace(): void {
    // "x" stands in past the end of the text, to stop the loop there.
    while (" \t\n\r".includes(this.text[this.pos] ?? "x")) this.pos++;
  }

  /** Consumes s, or fails. */
  expect(s: string): void {
    if (!this.text.startsWith(s, this.pos)) this.fail(`expected ${s}`);
    this.pos += s.length;
  }

  value(): Value {
    this.skipSpace();
    const c = this.text[this.pos];
    switch (c) {
      case "{":
        return this.object();
      case "[":
        return this.array();
      case '"':
        return this.string();
      case "t":
        this.expect("true");
        return true;
      case "f":
        this.expect("false");
        return false;
      case "n":
        this.expect("null");
        return null;
      case undefined:
        return this.fail("unexpected end of JSON");
      default:
        return this.number();
    }
  }

  object(): JsonObject {
    const obj = new JsonObject();
    this.expect("{");
    this.skipSpace();
    if (this.text[this.pos] === "}") {
      this.pos++;
      return obj;
    }
    for (;;) {
      this.skipSpace();
      const key = this.string();
      this.skipSpace();
      this.expect(":");
      obj.set(key, this.value());
      this.skipSpace();
      if (this.text[this.pos] === ",") {
        this.pos++;
        continue;
      }
      this.expect("}");
      return obj;
    }
  }

  array(): Value[] {
    const arr: Value[] = [];
    this.expect("[");
    this.skipSpace();
    if (this.text[this.pos] === "]") {
      this.pos++;
      return arr;
    }
    for (;;) {
      arr.push(this.value());
      this.skipSpace();
      if (this.text[this.pos] === ",") {
        this.pos++;
        continue;
      }
      this.expect("]");
      return arr;
    }
  }

  string(): string {
    if (this.text[this.pos] !== '"') this.fail("expected a string");
    // Find the closing quote, stepping over escaped characters so that \"
    // doesn't end the string.
    let end = this.pos + 1;
    while (end < this.text.length && this.text[end] !== '"') {
      end += this.text[end] === "\\" ? 2 : 1;
    }
    if (end >= this.text.length) this.fail("unterminated string");
    const raw = this.text.slice(this.pos, end + 1);
    this.pos = end + 1;
    return JSON.parse(raw); // decodes the escapes, and rejects bad ones
  }

  number(): JsonNumber {
    const re = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    re.lastIndex = this.pos; // sticky (y): matches only right here
    const m = re.exec(this.text);
    if (!m) this.fail(`unexpected character ${JSON.stringify(this.text[this.pos])}`);
    this.pos += m[0].length;
    return new JsonNumber(m[0]);
  }
}

/**
 * Writes value indented by two spaces with a trailing newline, the way jq
 * and Claude Code write settings.json.
 */
export function marshal(value: Value): string {
  return write(value, "", "  ") + "\n";
}

/** Writes value on one line, for display. */
export function compact(value: Value): string {
  return write(value, "", "");
}

function write(value: Value, indent: string, step: string): string {
  const nl = step ? "\n" : "";
  const inner = indent + step;
  if (value instanceof JsonObject) {
    if (value.size === 0) return "{}";
    const colon = step ? ": " : ":";
    const items = value
      .keys()
      .map((k) => inner + JSON.stringify(k) + colon + write(value.get(k)!, inner, step));
    return "{" + nl + items.join("," + nl) + nl + indent + "}";
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const items = value.map((v) => inner + write(v, inner, step));
    return "[" + nl + items.join("," + nl) + nl + indent + "]";
  }
  if (value instanceof JsonNumber) return value.text;
  return JSON.stringify(value); // string, boolean, null
}

/**
 * Compares two values; object key order doesn't matter, and numbers compare
 * by value (1 == 1.0).
 */
export function equal(a: Value, b: Value): boolean {
  if (a instanceof JsonObject) {
    return (
      b instanceof JsonObject &&
      a.size === b.size &&
      a.keys().every((k) => b.has(k) && equal(a.get(k)!, b.get(k)!))
    );
  }
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(v, b[i]!));
  }
  if (a instanceof JsonNumber) {
    return b instanceof JsonNumber && (a.text === b.text || Number(a.text) === Number(b.text));
  }
  return a === b;
}

/** Deep-copies value, so changing the copy leaves the original alone. */
export function clone(value: Value): Value {
  if (value instanceof JsonObject) {
    const obj = new JsonObject();
    for (const k of value.keys()) obj.set(k, clone(value.get(k)!));
    return obj;
  }
  if (Array.isArray(value)) return value.map(clone);
  return value; // immutable
}
