package jsonv

import "testing"

func TestRoundTripKeepsOrderAndFormat(t *testing.T) {
	in := `{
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
  "list": []
}
`
	v, err := Parse([]byte(in))
	if err != nil {
		t.Fatal(err)
	}
	if got := string(Marshal(v)); got != in {
		t.Fatalf("round trip changed the file:\n%s", got)
	}
	if got := Compact(v); got != `{"zeta":1,"alpha":{"b":["x<y>&z",2.50,true,null],"a":{}},"list":[]}` {
		t.Fatalf("compact: %s", got)
	}
}

func TestEqualIgnoresKeyOrder(t *testing.T) {
	a, _ := Parse([]byte(`{"a":1,"b":{"c":[1,2],"d":"x"}}`))
	b, _ := Parse([]byte(`{"b":{"d":"x","c":[1,2.0]},"a":1}`))
	c, _ := Parse([]byte(`{"b":{"d":"x","c":[2,1]},"a":1}`))
	if !Equal(a, b) {
		t.Fatal("reordered keys should be equal")
	}
	if Equal(a, c) {
		t.Fatal("list order still matters to Equal")
	}
}

func TestObjectSetDelete(t *testing.T) {
	o := NewObject()
	o.Set("a", "1")
	o.Set("b", "2")
	o.Set("c", "3")
	o.Set("a", "9") // keeps position
	o.Delete("b")
	o.Delete("nope")
	if got := Compact(o); got != `{"a":"9","c":"3"}` {
		t.Fatal(got)
	}
}

func TestParseRejectsTrailingData(t *testing.T) {
	if _, err := Parse([]byte(`{} {}`)); err == nil {
		t.Fatal("want error")
	}
	if _, err := Parse([]byte(`{"a":`)); err == nil {
		t.Fatal("want error")
	}
}

func TestCloneIsDeep(t *testing.T) {
	v, _ := Parse([]byte(`{"a":{"b":[1]}}`))
	c := Clone(v).(*Object)
	inner, _ := c.Get("a")
	inner.(*Object).Set("b", "changed")
	if Compact(v) != `{"a":{"b":[1]}}` {
		t.Fatal("clone shares state with the original")
	}
}
