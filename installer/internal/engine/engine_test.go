package engine

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/6rian/dotfiles/installer/internal/manifest"
	"github.com/6rian/dotfiles/installer/internal/result"
	"github.com/6rian/dotfiles/installer/internal/runner"
)

type recorder struct{ lines []string }

func (r *recorder) Start(int, int) {}
func (r *recorder) Finish(_, _ int, rs []result.Result) {
	for _, x := range rs {
		r.lines = append(r.lines, x.Status.Tag()+" "+x.Name)
	}
}

const testManifest = `
groups:
  - name: Shell
    entries:
      - { kind: link, src: .zshrc, dest: .zshrc }
  - name: Claude Code
    entries:
      - { kind: dir, dest: .claude }
      - { kind: copy-guarded, src: claude/settings.json, dest: .claude/settings.json }
      - { kind: copy, src: claude/themes, dest: .claude/themes }
  - name: Working dirs
    entries:
      - { kind: dir, dest: working }
      - { kind: repos-compat, dest: working/repos }
      - { kind: seed, src: local.example, dest: working/local }
`

func setup(t *testing.T) Config {
	t.Helper()
	root := t.TempDir()
	cfg := Config{
		Repo: filepath.Join(root, "repo"), Home: filepath.Join(root, "home"),
		StateHome: filepath.Join(root, "home/.local/state"), DataHome: filepath.Join(root, "home/.local/share"),
	}
	files := map[string]string{
		".zshrc": "# zsh", "claude/settings.json": `{"model":"opus"}`,
		"claude/themes/t.json": "{}", "local.example": "x",
	}
	for p, c := range files {
		os.MkdirAll(filepath.Dir(filepath.Join(cfg.Repo, p)), 0o755)
		os.WriteFile(filepath.Join(cfg.Repo, p), []byte(c), 0o644)
	}
	os.MkdirAll(cfg.Home, 0o755)
	m, err := manifest.Parse([]byte(testManifest))
	if err != nil {
		t.Fatal(err)
	}
	cfg.Manifest = m
	cfg.Runner = &runner.Fake{Handlers: map[string]func(string) ([]byte, error){
		"git -C " + cfg.Repo + " submodule status": runner.Out(""),
		filepath.Join(cfg.Repo, "theme/switch.sh") + " --init": func(string) ([]byte, error) {
			p := filepath.Join(cfg.StateHome, "tokyonight/variant")
			os.MkdirAll(filepath.Dir(p), 0o755)
			return nil, os.WriteFile(p, []byte("dark"), 0o644)
		},
	}}
	return cfg
}

func TestFreshInstallThenIdempotent(t *testing.T) {
	cfg := setup(t)
	rec := &recorder{}
	sum := Run(context.Background(), Plan(cfg), rec)
	if sum.Err != nil {
		t.Fatal(sum.Err)
	}
	want := []string{
		"skip git submodules", "changed .zshrc", "changed .claude", "changed .claude/settings.json",
		"changed .claude/themes/t.json", "changed working", "changed working/repos",
		"seeded working/local", "changed theme variant", "skip nvim plugins",
	}
	if strings.Join(rec.lines, "\n") != strings.Join(want, "\n") {
		t.Fatalf("got:\n%s", strings.Join(rec.lines, "\n"))
	}
	if sum.Changed != 8 || sum.Unchanged != 0 || sum.Skipped != 2 {
		t.Fatalf("tally %+v", sum.Tally)
	}

	sum = Run(context.Background(), Plan(cfg), &recorder{})
	if sum.Err != nil || sum.Changed != 0 || sum.Unchanged != 8 {
		t.Fatalf("second run: %+v err=%v", sum.Tally, sum.Err)
	}
}

func TestStopsAtFirstFailure(t *testing.T) {
	cfg := setup(t)
	Run(context.Background(), Plan(cfg), &recorder{})
	os.WriteFile(filepath.Join(cfg.Home, ".claude/settings.json"), []byte(`{"model":"sonnet"}`), 0o644)
	os.Remove(filepath.Join(cfg.Home, "working/local"))

	rec := &recorder{}
	sum := Run(context.Background(), Plan(cfg), rec) // no Decide: like Ansible
	if sum.Err == nil || !strings.Contains(sum.Err.Error(), ".claude/settings.json") {
		t.Fatalf("err = %v", sum.Err)
	}
	if last := rec.lines[len(rec.lines)-1]; last != "error .claude/settings.json" {
		t.Fatalf("ran past the failure: %s", last)
	}
	if _, err := os.Stat(filepath.Join(cfg.Home, "working/local")); err == nil {
		t.Fatal("later entries ran after the failure")
	}
}

func TestAbort(t *testing.T) {
	cfg := setup(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if sum := Run(ctx, Plan(cfg), &recorder{}); sum.Err != ErrAborted {
		t.Fatalf("err = %v", sum.Err)
	}
}

func TestPlanSections(t *testing.T) {
	cfg := setup(t)
	var names []string
	for _, s := range Plan(cfg) {
		names = append(names, s.Name)
	}
	if got := strings.Join(names, ","); got != "Bootstrap,Shell,Claude Code,Working dirs,Post-install" {
		t.Fatal(got)
	}
	cfg.Mac = true
	names = nil
	for _, s := range Plan(cfg) {
		names = append(names, s.Name)
	}
	if got := strings.Join(names, ","); got != "Bootstrap,Shell,Claude Code,Working dirs,Homebrew,Post-install" {
		t.Fatalf("--mac should run Homebrew after the config files: %s", got)
	}
}

// A Brewfile failure fails the run, but the steps after it still run.
func TestHomebrewFailureKeepsGoing(t *testing.T) {
	cfg := setup(t)
	cfg.Mac = true
	fake := cfg.Runner.(*runner.Fake)
	fake.Paths = map[string]string{"brew": "/bin/brew"}
	brewfile := filepath.Join(cfg.Repo, "Brewfile")
	fake.Handlers["/bin/brew bundle check --verbose --no-upgrade --file="+brewfile] = runner.Fail("→ Cask bad needs to be installed or updated.")
	fake.Handlers["/bin/brew bundle install --no-upgrade --file="+brewfile] = runner.Fail("Error: Download failed on Cask 'bad'\nInstalling bad has failed!")

	rec := &recorder{}
	sum := Run(context.Background(), Plan(cfg), rec)
	if sum.Err == nil || !strings.Contains(sum.Err.Error(), "brew bundle failed") {
		t.Fatalf("err = %v", sum.Err)
	}
	got := strings.Join(rec.lines, "\n")
	for _, want := range []string{"changed .zshrc", "error homebrew (Brewfile)", "changed theme variant", "skip nvim plugins"} {
		if !strings.Contains(got, want) {
			t.Fatalf("missing %q in:\n%s", want, got)
		}
	}
	if strings.Index(got, "changed .zshrc") > strings.Index(got, "error homebrew") {
		t.Fatal("Homebrew ran before the config files")
	}
}
