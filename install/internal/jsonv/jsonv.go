// Package jsonv parses and writes JSON while keeping the order of object
// keys, so a file the installer rewrites keeps the repo's layout instead of
// coming out alphabetized (which encoding/json's maps would do).
//
// A Value is one of: nil, bool, json.Number, string, []Value, *Object.
package jsonv

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"strings"
)

// Value is any JSON value.
type Value = any

// Object is a JSON object that remembers key order.
type Object struct {
	keys []string
	vals map[string]Value
}

// NewObject returns an empty object.
func NewObject() *Object { return &Object{vals: map[string]Value{}} }

// Keys returns the keys in order.
func (o *Object) Keys() []string { return o.keys }

// Len is the number of keys.
func (o *Object) Len() int { return len(o.keys) }

// Get returns the value for k.
func (o *Object) Get(k string) (Value, bool) {
	v, ok := o.vals[k]
	return v, ok
}

// Set sets k, keeping its position if it exists and appending it if not.
func (o *Object) Set(k string, v Value) {
	if _, ok := o.vals[k]; !ok {
		o.keys = append(o.keys, k)
	}
	o.vals[k] = v
}

// Delete removes k.
func (o *Object) Delete(k string) {
	if _, ok := o.vals[k]; !ok {
		return
	}
	delete(o.vals, k)
	for i, kk := range o.keys {
		if kk == k {
			o.keys = append(o.keys[:i:i], o.keys[i+1:]...)
			break
		}
	}
}

// Parse decodes one JSON document.
func Parse(data []byte) (Value, error) {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	v, err := parseValue(dec)
	if err != nil {
		return nil, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, fmt.Errorf("unexpected data after the JSON value")
	}
	return v, nil
}

func parseValue(dec *json.Decoder) (Value, error) {
	tok, err := dec.Token()
	if err != nil {
		return nil, err
	}
	switch t := tok.(type) {
	case json.Delim:
		switch t {
		case '{':
			o := NewObject()
			for dec.More() {
				kt, err := dec.Token()
				if err != nil {
					return nil, err
				}
				v, err := parseValue(dec)
				if err != nil {
					return nil, err
				}
				o.Set(kt.(string), v)
			}
			_, err := dec.Token() // }
			return o, err
		case '[':
			arr := []Value{}
			for dec.More() {
				v, err := parseValue(dec)
				if err != nil {
					return nil, err
				}
				arr = append(arr, v)
			}
			_, err := dec.Token() // ]
			return arr, err
		}
		return nil, fmt.Errorf("unexpected %v", t)
	default:
		return t, nil // nil, bool, json.Number, string
	}
}

// Marshal writes v indented by two spaces with a trailing newline, the way
// jq and Claude Code write settings.json.
func Marshal(v Value) []byte {
	var b strings.Builder
	write(&b, v, "", "  ")
	b.WriteByte('\n')
	return []byte(b.String())
}

// Compact writes v on one line, for display.
func Compact(v Value) string {
	var b strings.Builder
	write(&b, v, "", "")
	return b.String()
}

func write(b *strings.Builder, v Value, indent, step string) {
	nl, inner, sep := "", indent+step, ","
	if step != "" {
		nl = "\n"
	}
	switch t := v.(type) {
	case *Object:
		if t.Len() == 0 {
			b.WriteString("{}")
			return
		}
		b.WriteString("{" + nl)
		for i, k := range t.keys {
			b.WriteString(inner)
			writeString(b, k)
			b.WriteString(":")
			if step != "" {
				b.WriteString(" ")
			}
			write(b, t.vals[k], inner, step)
			if i < len(t.keys)-1 {
				b.WriteString(sep)
			}
			b.WriteString(nl)
		}
		b.WriteString(indent + "}")
	case []Value:
		if len(t) == 0 {
			b.WriteString("[]")
			return
		}
		b.WriteString("[" + nl)
		for i, e := range t {
			b.WriteString(inner)
			write(b, e, inner, step)
			if i < len(t)-1 {
				b.WriteString(sep)
			}
			b.WriteString(nl)
		}
		b.WriteString(indent + "]")
	case string:
		writeString(b, t)
	case json.Number:
		b.WriteString(t.String())
	case bool:
		fmt.Fprint(b, t)
	case nil:
		b.WriteString("null")
	default:
		panic(fmt.Sprintf("jsonv: unsupported type %T", v))
	}
}

func writeString(b *strings.Builder, s string) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(s)
	b.WriteString(strings.TrimSuffix(buf.String(), "\n"))
}

// Equal compares two values; object key order doesn't matter, and numbers
// compare by value (1 == 1.0).
func Equal(a, b Value) bool {
	switch at := a.(type) {
	case *Object:
		bt, ok := b.(*Object)
		if !ok || at.Len() != bt.Len() {
			return false
		}
		for _, k := range at.keys {
			bv, ok := bt.vals[k]
			if !ok || !Equal(at.vals[k], bv) {
				return false
			}
		}
		return true
	case []Value:
		bt, ok := b.([]Value)
		if !ok || len(at) != len(bt) {
			return false
		}
		for i := range at {
			if !Equal(at[i], bt[i]) {
				return false
			}
		}
		return true
	case json.Number:
		bt, ok := b.(json.Number)
		if !ok {
			return false
		}
		if at == bt {
			return true
		}
		af, err1 := at.Float64()
		bf, err2 := bt.Float64()
		return err1 == nil && err2 == nil && af == bf
	default:
		return a == b // nil, bool, string
	}
}

// Clone deep-copies v.
func Clone(v Value) Value {
	switch t := v.(type) {
	case *Object:
		o := NewObject()
		for _, k := range t.keys {
			o.Set(k, Clone(t.vals[k]))
		}
		return o
	case []Value:
		out := make([]Value, len(t))
		for i, e := range t {
			out[i] = Clone(e)
		}
		return out
	default:
		return v
	}
}
