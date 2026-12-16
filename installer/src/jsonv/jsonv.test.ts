import { describe, expect, test } from "vitest";
import { clone, compact, equal, JsonObject, marshal, parse } from "./jsonv.js";

describe("jsonv", () => {
  test("round trip keeps key order and number text", () => {
    const text = `{
  "zeta": 1,
  "alpha": {
    "b": [
      "x<y>&z",
      2.50,
      true,
      null
    ],
    "a": {}
  },
  "2": "integer-like keys stay put",
  "list": []
}
`;
    const v = parse(text);
    expect(marshal(v)).toBe(text);
    expect(compact(v)).toBe(
      `{"zeta":1,"alpha":{"b":["x<y>&z",2.50,true,null],"a":{}},"2":"integer-like keys stay put","list":[]}`,
    );
  });

  test("equal ignores key order but not list order", () => {
    const a = parse(`{"a":1,"b":{"c":[1,2],"d":"x"}}`);
    const b = parse(`{"b":{"d":"x","c":[1,2.0]},"a":1}`);
    const c = parse(`{"b":{"d":"x","c":[2,1]},"a":1}`);
    expect(equal(a, b)).toBe(true);
    expect(equal(a, c)).toBe(false);
  });

  test("set keeps an existing key's position; delete removes", () => {
    const o = new JsonObject().set("a", "1").set("b", "2").set("c", "3").set("a", "9");
    o.delete("b");
    o.delete("nope");
    expect(compact(o)).toBe(`{"a":"9","c":"3"}`);
  });

  test.each([``, `   `, `{} {}`, `{"a":`, `{"a" 1}`, `[1,]`, `"unterminated`, `nul`])(
    "parse rejects %s",
    (text) => {
      expect(() => parse(text)).toThrow(SyntaxError);
    },
  );

  test("parse decodes string escapes", () => {
    expect(parse(`"a\\"b\\\\c\\u00e9\\n"`)).toBe('a"b\\cé\n');
  });

  test("clone is deep", () => {
    const v = parse(`{"a":{"b":[1]}}`);
    const c = clone(v) as JsonObject;
    (c.get("a") as JsonObject).set("b", "changed");
    expect(compact(v)).toBe(`{"a":{"b":[1]}}`);
  });
});
