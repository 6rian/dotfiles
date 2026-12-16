package plain

import (
	"bytes"
	"errors"
	"flag"
	"os"
	"strings"
	"testing"

	"github.com/6rian/dotfiles/installer/internal/engine"
	"github.com/6rian/dotfiles/installer/internal/jsonmerge"
	"github.com/6rian/dotfiles/installer/internal/jsonv"
	"github.com/6rian/dotfiles/installer/internal/result"
)

var update = flag.Bool("update", false, "rewrite golden files")

func TestOutputGolden(t *testing.T) {
	var b bytes.Buffer
	Header(&b, true, false)
	p := Reporter{W: &b}
	p.Finish(0, 0, []result.Result{
		{Name: ".zshrc", Status: result.OK},
		{Name: ".config/tmux", Status: result.Relinked, Detail: "was a symlink -> /old/tmux, now a real directory"},
		{Name: ".config/nvim", Status: result.Replaced, Detail: "a real file or directory was in the way"},
		{Name: ".claude/settings.json", Status: result.Failed, Detail: "has local changes",
			Lines: []string{`+ enabledPlugins.w@m = true   (only in local)`}},
		{Name: "nvim plugins", Status: result.Skipped, Detail: "nvim not installed"},
	})
	Footer(&b, engine.Summary{Tally: result.Tally{Changed: 2, Unchanged: 1}})

	golden := "testdata/output.golden"
	if *update {
		os.WriteFile(golden, b.Bytes(), 0o644)
	}
	want, err := os.ReadFile(golden)
	if err != nil {
		t.Fatal(err)
	}
	if b.String() != string(want) {
		t.Fatalf("got:\n%s\nwant:\n%s", b.String(), want)
	}
}

// Ansible's changed_when and the NixOS service look for a line starting
// with changed=N; it must always be the last line.
func TestFooterIsLastLine(t *testing.T) {
	var b bytes.Buffer
	Footer(&b, engine.Summary{Err: engine.ErrAborted})
	lines := strings.Split(strings.TrimSpace(b.String()), "\n")
	if lines[len(lines)-1] != "changed=0 unchanged=0" {
		t.Fatal(b.String())
	}
}

func TestDecider(t *testing.T) {
	cs := []jsonmerge.Change{
		{Kind: jsonmerge.Added, Path: []string{"a"}, Local: true},
		{Kind: jsonmerge.Added, Path: []string{"b"}, Local: true},
		{Kind: jsonmerge.Removed, Path: []string{"c"}, Repo: jsonv.Value("x")},
	}
	var out bytes.Buffer
	kept, err := Decider(strings.NewReader("\nn\nyes\n"), &out)("s.json", cs)
	if err != nil {
		t.Fatal(err)
	}
	if len(kept) != 2 || kept[0].PathString() != "a" || kept[1].PathString() != "c" {
		t.Fatalf("kept %v", kept)
	}
	if !strings.Contains(out.String(), "[Y/n]") {
		t.Fatal(out.String())
	}
	if _, err := Decider(strings.NewReader(""), &out)("s.json", cs); !errors.Is(err, engine.ErrAborted) {
		t.Fatalf("closed stdin: %v", err)
	}
}
