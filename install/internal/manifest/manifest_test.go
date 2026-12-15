package manifest

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestParseValid(t *testing.T) {
	m, err := Parse([]byte(`
groups:
  - name: One
    entries:
      - { kind: dir, dest: .config/x }
      - { kind: link, src: x/a, dest: .config/x/a }
  - name: Two
    entries:
      - { kind: repos-compat, dest: working/repos }
`))
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Groups) != 2 || m.Count() != 3 {
		t.Fatalf("got %d groups, %d entries", len(m.Groups), m.Count())
	}
	if e := m.Groups[0].Entries[1]; e.Kind != Link || e.Src != "x/a" || e.Dest != ".config/x/a" {
		t.Fatalf("entry decoded wrong: %+v", e)
	}
}

func TestParseErrors(t *testing.T) {
	cases := map[string]struct{ yaml, want string }{
		"unknown kind":   {`{ kind: hardlink, src: a, dest: a }`, `unknown kind "hardlink"`},
		"missing src":    {`{ kind: link, dest: a }`, "src: missing"},
		"src on dir":     {`{ kind: dir, src: a, dest: a }`, "takes no src"},
		"absolute dest":  {`{ kind: dir, dest: /etc/x }`, "is absolute"},
		"escaping src":   {`{ kind: link, src: ../x, dest: a }`, "points outside"},
		"unknown field":  {`{ kind: dir, dst: a }`, "field dst not found"},
		"duplicate dest": {"{ kind: dir, dest: a }\n      - { kind: dir, dest: a }", "listed twice"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := Parse([]byte("groups:\n  - name: G\n    entries:\n      - " + c.yaml + "\n"))
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("want error containing %q, got %v", c.want, err)
			}
		})
	}
}

// The real manifest must always load.
func TestRepoManifestLoads(t *testing.T) {
	_, file, _, _ := runtime.Caller(0)
	m, err := Load(filepath.Join(filepath.Dir(file), "..", "..", "manifest.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if m.Count() < 40 {
		t.Fatalf("only %d entries; was the manifest truncated?", m.Count())
	}
	repo := filepath.Join(filepath.Dir(file), "..", "..", "..")
	for _, g := range m.Groups {
		for _, e := range g.Entries {
			if e.Src == "" {
				continue
			}
			if _, err := os.Stat(filepath.Join(repo, e.Src)); err != nil {
				t.Errorf("%s: src %s is missing from the repo", e.Dest, e.Src)
			}
		}
	}
}
