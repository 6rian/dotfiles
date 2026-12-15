// Package manifest reads manifest.yaml: the ordered list of what the
// installer puts in place, grouped for display.
package manifest

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"gopkg.in/yaml.v3"
)

// Kind is how an entry is put in place. See manifest.yaml's header and
// package ops for what each does.
type Kind string

const (
	Link        Kind = "link"
	Dir         Kind = "dir"
	Copy        Kind = "copy"
	CopyGuarded Kind = "copy-guarded"
	Seed        Kind = "seed"
	ReposCompat Kind = "repos-compat"
)

// needsSrc says which kinds take a src.
var needsSrc = map[Kind]bool{
	Link: true, Copy: true, CopyGuarded: true, Seed: true,
	Dir: false, ReposCompat: false,
}

// Entry is one destination to put in place.
type Entry struct {
	Kind Kind   `yaml:"kind"`
	Src  string `yaml:"src"`  // relative to the repo root; empty for dir and repos-compat
	Dest string `yaml:"dest"` // relative to $HOME
}

// Group is a named run of entries, shown together.
type Group struct {
	Name    string  `yaml:"name"`
	Entries []Entry `yaml:"entries"`
}

// Manifest is the whole file.
type Manifest struct {
	Groups []Group `yaml:"groups"`
}

// Load reads and validates the manifest at path.
func Load(path string) (Manifest, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return Manifest{}, err
	}
	return Parse(data)
}

// Parse decodes and validates manifest YAML. Unknown fields are errors, so a
// typo like `dst:` fails loudly instead of being ignored.
func Parse(data []byte) (Manifest, error) {
	var m Manifest
	dec := yaml.NewDecoder(strings.NewReader(string(data)))
	dec.KnownFields(true)
	if err := dec.Decode(&m); err != nil {
		return Manifest{}, fmt.Errorf("manifest: %w", err)
	}
	if err := m.validate(); err != nil {
		return Manifest{}, fmt.Errorf("manifest: %w", err)
	}
	return m, nil
}

func (m Manifest) validate() error {
	if len(m.Groups) == 0 {
		return fmt.Errorf("no groups")
	}
	seen := map[string]bool{}
	for _, g := range m.Groups {
		if g.Name == "" {
			return fmt.Errorf("a group has no name")
		}
		for i, e := range g.Entries {
			where := fmt.Sprintf("group %q entry %d", g.Name, i+1)
			wantSrc, known := needsSrc[e.Kind]
			if !known {
				return fmt.Errorf("%s: unknown kind %q", where, e.Kind)
			}
			if err := checkRel(e.Dest); err != nil {
				return fmt.Errorf("%s: dest: %w", where, err)
			}
			if wantSrc {
				if err := checkRel(e.Src); err != nil {
					return fmt.Errorf("%s (%s): src: %w", where, e.Dest, err)
				}
			} else if e.Src != "" {
				return fmt.Errorf("%s (%s): kind %s takes no src", where, e.Dest, e.Kind)
			}
			if seen[e.Dest] {
				return fmt.Errorf("%s: dest %s is listed twice", where, e.Dest)
			}
			seen[e.Dest] = true
		}
	}
	return nil
}

// checkRel rejects empty, absolute and escaping paths, so an entry can
// only ever touch something under the repo or $HOME.
func checkRel(p string) error {
	switch {
	case p == "":
		return fmt.Errorf("missing")
	case filepath.IsAbs(p):
		return fmt.Errorf("%s is absolute; give it relative to the repo or $HOME", p)
	case p == ".." || strings.HasPrefix(filepath.Clean(p), "../"):
		return fmt.Errorf("%s points outside its root", p)
	}
	return nil
}

// Count is the number of entries in all groups.
func (m Manifest) Count() int {
	n := 0
	for _, g := range m.Groups {
		n += len(g.Entries)
	}
	return n
}
