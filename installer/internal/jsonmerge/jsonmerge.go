// Package jsonmerge finds the real differences between the repo's version
// of a JSON file and the live one, and applies the ones you keep on top of
// the repo's version.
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
package jsonmerge

import (
	"fmt"
	"strings"

	"github.com/6rian/dotfiles/installer/internal/jsonv"
)

// Kind is the type of difference.
type Kind int

const (
	Added       Kind = iota // key only in local
	Changed                 // key in both, different value
	Removed                 // key only in the repo (deleted locally)
	ListAdded               // list entry only in local
	ListRemoved             // list entry only in the repo
)

// Change is one difference. For list kinds, Path is the list and Local or
// Repo holds the single entry.
type Change struct {
	Kind  Kind
	Path  []string
	Repo  jsonv.Value // the repo's value (Changed, Removed, ListRemoved)
	Local jsonv.Value // the live value (Added, Changed, ListAdded)
}

// PathString joins the path with dots, e.g. enabledPlugins.wpx@fandom-plugins.
func (c Change) PathString() string { return strings.Join(c.Path, ".") }

// Sign is the one-character marker for the change: + added, ~ changed,
// - removed.
func (c Change) Sign() string {
	switch c.Kind {
	case Added, ListAdded:
		return "+"
	case Changed:
		return "~"
	default:
		return "-"
	}
}

// Summary is a one-line description, e.g.
// `~ model: "opus" (repo) -> "sonnet" (local)`.
func (c Change) Summary() string {
	p := c.PathString()
	switch c.Kind {
	case Added:
		return fmt.Sprintf("+ %s = %s   (only in local)", p, jsonv.Compact(c.Local))
	case Changed:
		return fmt.Sprintf("~ %s: %s (repo) -> %s (local)", p, jsonv.Compact(c.Repo), jsonv.Compact(c.Local))
	case Removed:
		return fmt.Sprintf("- %s   (deleted locally; repo has %s)", p, jsonv.Compact(c.Repo))
	case ListAdded:
		return fmt.Sprintf("+ %s += %s   (only in local)", p, jsonv.Compact(c.Local))
	default:
		return fmt.Sprintf("- %s -= %s   (deleted locally)", p, jsonv.Compact(c.Repo))
	}
}

// Diff lists the differences of local from repo, in the repo's key order
// followed by keys only in local.
func Diff(repo, local jsonv.Value) []Change {
	var out []Change
	diff(repo, local, nil, &out)
	return out
}

func diff(r, l jsonv.Value, path []string, out *[]Change) {
	at := func(k string) []string { return append(append([]string{}, path...), k) }

	ro, rIsObj := r.(*jsonv.Object)
	lo, lIsObj := l.(*jsonv.Object)
	if rIsObj && lIsObj {
		for _, k := range unionKeys(ro, lo) {
			rv, inR := ro.Get(k)
			lv, inL := lo.Get(k)
			switch {
			case !inR:
				addedKey(lv, at(k), out)
			case !inL:
				*out = append(*out, Change{Kind: Removed, Path: at(k), Repo: rv})
			default:
				diff(rv, lv, at(k), out)
			}
		}
		return
	}

	ra, rIsArr := r.([]jsonv.Value)
	la, lIsArr := l.([]jsonv.Value)
	if rIsArr && lIsArr && scalars(ra) && scalars(la) {
		for _, e := range minus(la, ra) {
			*out = append(*out, Change{Kind: ListAdded, Path: path, Local: e})
		}
		for _, e := range minus(ra, la) {
			*out = append(*out, Change{Kind: ListRemoved, Path: path, Repo: e})
		}
		return
	}

	if !jsonv.Equal(r, l) {
		*out = append(*out, Change{Kind: Changed, Path: path, Repo: r, Local: l})
	}
}

// addedKey reports a key that exists only locally. A non-empty object or
// list of scalars is split into one change per key or entry.
func addedKey(lv jsonv.Value, path []string, out *[]Change) {
	switch t := lv.(type) {
	case *jsonv.Object:
		if t.Len() > 0 {
			diff(jsonv.NewObject(), t, path, out)
			return
		}
	case []jsonv.Value:
		if len(t) > 0 && scalars(t) {
			diff([]jsonv.Value{}, t, path, out)
			return
		}
	}
	*out = append(*out, Change{Kind: Added, Path: path, Local: lv})
}

func unionKeys(a, b *jsonv.Object) []string {
	keys := append([]string{}, a.Keys()...)
	for _, k := range b.Keys() {
		if _, ok := a.Get(k); !ok {
			keys = append(keys, k)
		}
	}
	return keys
}

func scalars(a []jsonv.Value) bool {
	for _, e := range a {
		switch e.(type) {
		case *jsonv.Object, []jsonv.Value:
			return false
		}
	}
	return true
}

func contains(list []jsonv.Value, v jsonv.Value) bool {
	for _, e := range list {
		if jsonv.Equal(e, v) {
			return true
		}
	}
	return false
}

// minus is the entries of a not in b, like jq's `a - b`.
func minus(a, b []jsonv.Value) []jsonv.Value {
	var out []jsonv.Value
	for _, e := range a {
		if !contains(b, e) {
			out = append(out, e)
		}
	}
	return out
}

// Apply returns a copy of repo with the kept changes applied.
func Apply(repo jsonv.Value, kept []Change) jsonv.Value {
	root := jsonv.Clone(repo)
	for _, c := range kept {
		switch c.Kind {
		case Added, Changed:
			root = setPath(root, c.Path, jsonv.Clone(c.Local))
		case Removed:
			deletePath(root, c.Path)
		case ListAdded:
			list, _ := getPath(root, c.Path).([]jsonv.Value)
			if !contains(list, c.Local) {
				root = setPath(root, c.Path, append(append([]jsonv.Value{}, list...), jsonv.Clone(c.Local)))
			}
		case ListRemoved:
			list, _ := getPath(root, c.Path).([]jsonv.Value)
			kept := minus(list, []jsonv.Value{c.Repo})
			if kept == nil {
				kept = []jsonv.Value{}
			}
			root = setPath(root, c.Path, kept)
		}
	}
	return root
}

func getPath(v jsonv.Value, path []string) jsonv.Value {
	for _, k := range path {
		o, ok := v.(*jsonv.Object)
		if !ok {
			return nil
		}
		v, _ = o.Get(k)
	}
	return v
}

// setPath sets path to val, creating objects along the way (and replacing
// anything that isn't an object), and returns the new root.
func setPath(root jsonv.Value, path []string, val jsonv.Value) jsonv.Value {
	if len(path) == 0 {
		return val
	}
	o, ok := root.(*jsonv.Object)
	if !ok {
		o = jsonv.NewObject()
	}
	child, _ := o.Get(path[0])
	o.Set(path[0], setPath(child, path[1:], val))
	return o
}

func deletePath(root jsonv.Value, path []string) {
	parent, ok := getPath(root, path[:len(path)-1]).(*jsonv.Object)
	if ok {
		parent.Delete(path[len(path)-1])
	}
}

// Same reports whether a and b have no differences by Diff's rules (key
// order, formatting and the order of scalar lists don't count).
func Same(a, b jsonv.Value) bool { return len(Diff(a, b)) == 0 }
