package steps

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/6rian/dotfiles/installer/internal/result"
	"github.com/6rian/dotfiles/installer/internal/runner"
)

func newEnv(t *testing.T, fake *runner.Fake) Env {
	t.Helper()
	root := t.TempDir()
	env := Env{
		Repo: filepath.Join(root, "repo"), Home: filepath.Join(root, "home"),
		StateHome: filepath.Join(root, "home/.local/state"), DataHome: filepath.Join(root, "home/.local/share"),
		Run: fake,
	}
	os.MkdirAll(env.Repo, 0o755)
	os.MkdirAll(env.Home, 0o755)
	return env
}

func want(t *testing.T, r result.Result, s result.Status, detail string) {
	t.Helper()
	if r.Status != s || !strings.Contains(r.Detail, detail) {
		t.Fatalf("got %s %q, want %s containing %q", r.Status.Verb(), r.Detail, s.Verb(), detail)
	}
}

func TestSubmodules(t *testing.T) {
	ctx := context.Background()
	f := &runner.Fake{Handlers: map[string]func(string) ([]byte, error){}}
	env := newEnv(t, f)
	status := "git -C " + env.Repo + " submodule status"
	update := "git -C " + env.Repo + " submodule update --init --recursive"

	f.Handlers[status] = runner.Out(" abc123 tmux/plugins/tmux2k (v1)\n")
	want(t, submodules(ctx, env), result.OK, "")

	f.Handlers[status] = runner.Out("")
	want(t, submodules(ctx, env), result.Skipped, "none")

	f.Handlers[status] = runner.Out("-abc123 tmux/plugins/tmux2k\n")
	env.DryRun = true
	want(t, submodules(ctx, env), result.Created, "tmux/plugins/tmux2k")
	if strings.Contains(strings.Join(f.Calls, "\n"), "update") {
		t.Fatal("dry run ran git submodule update")
	}
	env.DryRun = false
	f.Handlers[update] = runner.Out("")
	want(t, submodules(ctx, env), result.Created, "initialized tmux/plugins/tmux2k")

	f.Handlers[update] = runner.Fail("ssh: permission denied")
	want(t, submodules(ctx, env), result.Failed, "permission denied")
}

func TestThemeVariant(t *testing.T) {
	ctx := context.Background()
	f := &runner.Fake{Handlers: map[string]func(string) ([]byte, error){}}
	env := newEnv(t, f)
	f.Handlers[filepath.Join(env.Repo, "theme/switch.sh")+" --init"] = func(string) ([]byte, error) {
		os.MkdirAll(filepath.Join(env.StateHome, "tokyonight"), 0o755)
		return nil, os.WriteFile(filepath.Join(env.StateHome, "tokyonight/variant"), []byte("dark\n"), 0o644)
	}
	env.DryRun = true
	want(t, themeVariant(ctx, env), result.Created, "dark")
	if len(f.Calls) != 0 {
		t.Fatal("dry run ran switch.sh")
	}
	env.DryRun = false
	want(t, themeVariant(ctx, env), result.Created, "dark")
	want(t, themeVariant(ctx, env), result.OK, "dark")
}

// nvimFixture fakes a lazy.nvim install: plugin dirs with a .git, a
// `git rev-parse` that reads the sha from a file, and an `nvim` whose
// restore moves every plugin to the lockfile's commit.
type nvimFixture struct {
	env  Env
	fake *runner.Fake
	head map[string]string // plugin -> checked-out sha
}

func newNvimFixture(t *testing.T, lock string, installed map[string]string) *nvimFixture {
	n := &nvimFixture{fake: &runner.Fake{Handlers: map[string]func(string) ([]byte, error){}, Paths: map[string]string{"nvim": "/bin/nvim"}}, head: installed}
	n.env = newEnv(t, n.fake)
	lockPath := filepath.Join(n.env.Repo, "nvim/lazy-lock.json")
	os.MkdirAll(filepath.Dir(lockPath), 0o755)
	os.WriteFile(lockPath, []byte(lock), 0o644)
	for p := range installed {
		os.MkdirAll(filepath.Join(n.env.DataHome, "nvim/lazy", p, ".git"), 0o755)
	}
	n.fake.Handlers["git -C *"] = func(dir string) ([]byte, error) {
		return []byte(n.head[filepath.Base(dir)] + "\n"), nil
	}
	n.fake.Handlers["nvim --headless +Lazy! restore +qa"] = func(string) ([]byte, error) {
		pins, _ := parseLock([]byte(lock))
		for p, sha := range pins {
			n.head[p] = sha
		}
		return []byte("restored"), nil
	}
	return n
}

const lock = `{
  "a.nvim": { "branch": "main", "commit": "aaaaaaaaaa" },
  "b.nvim": { "branch": "main", "commit": "bbbbbbbbbb" }
}`

func TestNvimPluginsAlreadyPinned(t *testing.T) {
	n := newNvimFixture(t, lock, map[string]string{"a.nvim": "aaaaaaaaaa", "b.nvim": "bbbbbbbbbb"})
	want(t, nvimPlugins(context.Background(), n.env), result.OK, "match")
}

func TestNvimPluginsRestores(t *testing.T) {
	n := newNvimFixture(t, lock, map[string]string{"a.nvim": "1111111111", "b.nvim": "bbbbbbbbbb"})
	n.env.DryRun = true
	r := nvimPlugins(context.Background(), n.env)
	want(t, r, result.Updated, "would restore 1")
	if r.Lines[0] != "a.nvim (have 1111111, want aaaaaaa)" {
		t.Fatal(r.Lines)
	}
	n.env.DryRun = false
	r = nvimPlugins(context.Background(), n.env)
	want(t, r, result.Updated, "restored 1")
}

func TestNvimPluginsLockfileRewrittenByLazy(t *testing.T) {
	n := newNvimFixture(t, lock, map[string]string{"a.nvim": "1111111111", "b.nvim": "bbbbbbbbbb"})
	lockPath := filepath.Join(n.env.Repo, "nvim/lazy-lock.json")
	runs := 0
	n.fake.Handlers["nvim --headless +Lazy! restore +qa"] = func(string) ([]byte, error) {
		runs++
		if runs == 1 { // lazy rewrote the lockfile with what's installed; restore did nothing
			return nil, os.WriteFile(lockPath, []byte(`{"a.nvim":{"commit":"1111111111"}}`), 0o644)
		}
		n.head["a.nvim"] = "aaaaaaaaaa"
		return nil, nil
	}
	want(t, nvimPlugins(context.Background(), n.env), result.Updated, "restored 1")
	if runs != 2 {
		t.Fatalf("restore ran %d times, want 2", runs)
	}
	if b, _ := os.ReadFile(lockPath); string(b) != lock {
		t.Fatal("lockfile not put back")
	}
}

func TestNvimPluginsStillOff(t *testing.T) {
	n := newNvimFixture(t, lock, map[string]string{"a.nvim": "1111111111", "b.nvim": "bbbbbbbbbb"})
	n.fake.Handlers["nvim --headless +Lazy! restore +qa"] = runner.Out("did nothing")
	r := nvimPlugins(context.Background(), n.env)
	want(t, r, result.Failed, "not on nvim/lazy-lock.json's commits")
	if len(r.Lines) != 1 {
		t.Fatal(r.Lines)
	}
}

func TestNvimPluginsSkips(t *testing.T) {
	f := &runner.Fake{}
	env := newEnv(t, f)
	want(t, nvimPlugins(context.Background(), env), result.Skipped, "nvim not installed")
	f.Paths = map[string]string{"nvim": "/bin/nvim"}
	want(t, nvimPlugins(context.Background(), env), result.Skipped, "no nvim/lazy-lock.json")
}

func TestHomebrew(t *testing.T) {
	ctx := context.Background()
	f := &runner.Fake{Handlers: map[string]func(string) ([]byte, error){}, Paths: map[string]string{"brew": "/opt/homebrew/bin/brew"}}
	env := newEnv(t, f)
	check := "/opt/homebrew/bin/brew bundle check --verbose --no-upgrade --file=" + filepath.Join(env.Repo, "Brewfile")
	install := "/opt/homebrew/bin/brew bundle install --no-upgrade --file=" + filepath.Join(env.Repo, "Brewfile")

	f.Handlers[check] = runner.Out("The Brewfile's dependencies are satisfied.")
	want(t, homebrew(ctx, env), result.OK, "installed")

	f.Handlers[check] = runner.Fail("brew bundle can't satisfy your Brewfile's dependencies.\n→ Formula bat needs to be installed or updated.\n→ Cask ghostty needs to be installed or updated.\nSatisfy missing dependencies with `brew bundle install`.\n")
	env.DryRun = true
	r := homebrew(ctx, env)
	want(t, r, result.Updated, "would install 2")
	if strings.Join(r.Lines, ",") != "Formula bat,Cask ghostty" {
		t.Fatal(r.Lines)
	}
	env.DryRun = false
	f.Handlers[install] = runner.Out("Installing bat\n")
	want(t, homebrew(ctx, env), result.Updated, "installed 2")
	f.Handlers[install] = runner.Fail("Installing bat\n==> Downloading ghostty\nError: Download failed on Cask 'ghostty'\nInstalling ghostty has failed!\n`brew bundle` failed! 1 Brewfile dependency failed to install\n")
	r = homebrew(ctx, env)
	want(t, r, result.Failed, "dotfiles-brew-bundle.log")
	wantLines := "Error: Download failed on Cask 'ghostty'|Installing ghostty has failed!|`brew bundle` failed! 1 Brewfile dependency failed to install"
	if got := strings.Join(r.Lines, "|"); got != wantLines {
		t.Fatalf("brew's reasons not shown: %s", got)
	}
	f.Handlers[install] = runner.Fail("something unexpected")
	if r = homebrew(ctx, env); strings.Join(r.Lines, ",") != "Formula bat,Cask ghostty" {
		t.Fatalf("no reasons found: should fall back to what was missing, got %v", r.Lines)
	}
}

func TestHomebrewUpgrade(t *testing.T) {
	ctx := context.Background()
	f := &runner.Fake{Handlers: map[string]func(string) ([]byte, error){}, Paths: map[string]string{"brew": "/b/brew"}}
	env := newEnv(t, f)
	env.Upgrade = true
	brewfile := "--file=" + filepath.Join(env.Repo, "Brewfile")
	f.Handlers["/b/brew bundle check --verbose "+brewfile] = runner.Fail("→ Formula tmux needs to be installed or updated.")
	f.Handlers["/b/brew bundle install "+brewfile] = runner.Out("Upgrading tmux")

	env.DryRun = true
	want(t, homebrew(ctx, env), result.Updated, "would install or upgrade 1")
	env.DryRun = false
	want(t, homebrew(ctx, env), result.Updated, "installed or upgraded 1")
	for _, c := range f.Calls {
		if strings.Contains(c, "--no-upgrade") {
			t.Fatalf("--upgrade still passed --no-upgrade: %s", c)
		}
	}
}
