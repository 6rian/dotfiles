package ops

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/6rian/dotfiles/installer/internal/jsonmerge"
	"github.com/6rian/dotfiles/installer/internal/manifest"
	"github.com/6rian/dotfiles/installer/internal/result"
)

// fixture is a temp repo and home.
type fixture struct {
	t          *testing.T
	repo, home string
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	root := t.TempDir()
	f := &fixture{t: t, repo: filepath.Join(root, "repo"), home: filepath.Join(root, "home")}
	for _, d := range []string{f.repo, f.home} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return f
}

func (f *fixture) env() Env { return Env{Repo: f.repo, Home: f.home} }

func write(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func (f *fixture) repoFile(rel, content string) { write(f.t, filepath.Join(f.repo, rel), content) }
func (f *fixture) homeFile(rel, content string) { write(f.t, filepath.Join(f.home, rel), content) }

func (f *fixture) homeLink(rel, target string) {
	f.t.Helper()
	p := filepath.Join(f.home, rel)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		f.t.Fatal(err)
	}
	if err := os.Symlink(target, p); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) read(rel string) string {
	f.t.Helper()
	b, err := os.ReadFile(filepath.Join(f.home, rel))
	if err != nil {
		f.t.Fatal(err)
	}
	return string(b)
}

func (f *fixture) linkTarget(rel string) string {
	link, target := isSymlink(filepath.Join(f.home, rel))
	if !link {
		return ""
	}
	return target
}

func expect(t *testing.T, r result.Result, want result.Status) {
	t.Helper()
	if r.Status != want {
		t.Fatalf("%s: got %s (%s), want %s", r.Name, r.Status.Verb(), r.Detail, want.Verb())
	}
}

func statuses(rs []result.Result) string {
	var s []string
	for _, r := range rs {
		s = append(s, r.Name+":"+r.Status.Verb())
	}
	return strings.Join(s, " ")
}

func TestLink(t *testing.T) {
	cases := []struct {
		name  string
		setup func(f *fixture)
		want  result.Status
	}{
		{"fresh", func(f *fixture) {}, result.Created},
		{"already right", func(f *fixture) { f.homeLink(".config/a", filepath.Join(f.repo, "a")) }, result.OK},
		{"stale symlink", func(f *fixture) { f.homeLink(".config/a", "/old/layout/a") }, result.Relinked},
		{"real file", func(f *fixture) { f.homeFile(".config/a", "x") }, result.Replaced},
		{"real dir", func(f *fixture) { f.homeFile(".config/a/inner", "x") }, result.Replaced},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newFixture(t)
			f.repoFile("a", "A")
			c.setup(f)
			expect(t, Link(f.env(), "a", ".config/a"), c.want)
			if got := f.linkTarget(".config/a"); got != filepath.Join(f.repo, "a") {
				t.Fatalf("link points at %q", got)
			}
			expect(t, Link(f.env(), "a", ".config/a"), result.OK)
		})
	}
}

func TestLinkMissingSource(t *testing.T) {
	f := newFixture(t)
	expect(t, Link(f.env(), "nope", ".nope"), result.Failed)
}

func TestRealDir(t *testing.T) {
	f := newFixture(t)
	expect(t, RealDir(f.env(), ".config/tmux"), result.Created)
	expect(t, RealDir(f.env(), ".config/tmux"), result.OK)

	f.homeLink(".claude", filepath.Join(f.repo, "claude"))
	r := RealDir(f.env(), ".claude")
	expect(t, r, result.Relinked)
	if f.linkTarget(".claude") != "" || !isDir(filepath.Join(f.home, ".claude")) {
		t.Fatal("stale symlink should become a real directory")
	}

	f.homeFile("afile", "x")
	expect(t, RealDir(f.env(), "afile"), result.Failed)
}

func TestCopyFile(t *testing.T) {
	f := newFixture(t)
	f.repoFile("s.sh", "#!/bin/sh\n")
	if err := os.Chmod(filepath.Join(f.repo, "s.sh"), 0o755); err != nil {
		t.Fatal(err)
	}
	expect(t, Copy(f.env(), "s.sh", ".claude/s.sh")[0], result.Created)
	if fi, _ := os.Stat(filepath.Join(f.home, ".claude/s.sh")); fi.Mode().Perm() != 0o755 {
		t.Fatalf("mode %v, want the repo file's 0755", fi.Mode().Perm())
	}
	expect(t, Copy(f.env(), "s.sh", ".claude/s.sh")[0], result.OK)

	f.homeFile(".claude/s.sh", "drifted")
	expect(t, Copy(f.env(), "s.sh", ".claude/s.sh")[0], result.Updated)
	if f.read(".claude/s.sh") != "#!/bin/sh\n" {
		t.Fatal("drift not replaced")
	}
}

func TestCopyMigratesSymlinkWithoutWritingIntoRepo(t *testing.T) {
	f := newFixture(t)
	f.repoFile("claude/settings.json", "{}\n")
	f.homeLink(".claude/x.json", filepath.Join(f.repo, "claude/settings.json"))
	f.repoFile("x.json", "new\n")
	expect(t, Copy(f.env(), "x.json", ".claude/x.json")[0], result.Migrated)
	if f.linkTarget(".claude/x.json") != "" {
		t.Fatal("still a symlink")
	}
	if b, _ := os.ReadFile(filepath.Join(f.repo, "claude/settings.json")); string(b) != "{}\n" {
		t.Fatal("copy wrote through the symlink into the repo")
	}
}

func TestCopyDir(t *testing.T) {
	f := newFixture(t)
	f.repoFile("themes/a.json", "a")
	f.repoFile("themes/sub/b.json", "b")
	f.homeLink(".claude/themes", filepath.Join(f.repo, "themes")) // old `link` layout

	got := statuses(Copy(f.env(), "themes", ".claude/themes"))
	want := ".claude/themes:relinked .claude/themes/a.json:created .claude/themes/sub/b.json:created"
	if got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
	f.homeFile(".claude/themes/mine.json", "unmanaged")
	got = statuses(Copy(f.env(), "themes", ".claude/themes"))
	if got != ".claude/themes/a.json:ok .claude/themes/sub/b.json:ok" {
		t.Fatalf("second run: %s", got)
	}
	if f.read(".claude/themes/mine.json") != "unmanaged" {
		t.Fatal("unmanaged file touched")
	}
}

func TestSeed(t *testing.T) {
	f := newFixture(t)
	f.repoFile("local.toml.example", "template")
	expect(t, Seed(f.env(), "local.toml.example", ".config/sesh/local.toml"), result.Seeded)
	f.homeFile(".config/sesh/local.toml", "mine")
	expect(t, Seed(f.env(), "local.toml.example", ".config/sesh/local.toml"), result.OK)
	if f.read(".config/sesh/local.toml") != "mine" {
		t.Fatal("seed overwrote an existing file")
	}
}

func TestReposCompat(t *testing.T) {
	legacy := func(f *fixture) { f.homeFile("repos/project/README", "x") }
	cases := []struct {
		name     string
		setup    func(f *fixture)
		want     result.Status
		wantLink bool
	}{
		{"no legacy: real dir", func(f *fixture) {}, result.Created, false},
		{"legacy is a symlink: real dir", func(f *fixture) {
			f.homeFile("elsewhere/x", "x")
			f.homeLink("repos", filepath.Join(f.home, "elsewhere"))
		}, result.Created, false},
		{"legacy: fresh symlink", legacy, result.Created, true},
		{"legacy: already linked", func(f *fixture) {
			legacy(f)
			f.homeLink("working/repos", filepath.Join(f.home, "repos"))
		}, result.OK, true},
		{"legacy: stale link", func(f *fixture) {
			legacy(f)
			f.homeLink("working/repos", "/old")
		}, result.Relinked, true},
		{"legacy: empty dir replaced", func(f *fixture) {
			legacy(f)
			os.MkdirAll(filepath.Join(f.home, "working/repos"), 0o755)
		}, result.Replaced, true},
		{"legacy: non-empty dir", func(f *fixture) {
			legacy(f)
			f.homeFile("working/repos/x", "x")
		}, result.Failed, false},
		{"legacy: file in the way", func(f *fixture) {
			legacy(f)
			f.homeFile("working/repos", "x")
		}, result.Failed, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newFixture(t)
			c.setup(f)
			expect(t, ReposCompat(f.env(), "working/repos"), c.want)
			if c.want == result.Failed {
				return
			}
			if got := f.linkTarget("working/repos") != ""; got != c.wantLink {
				t.Fatalf("symlink=%v, want %v", got, c.wantLink)
			}
			expect(t, ReposCompat(f.env(), "working/repos"), result.OK)
		})
	}
}

const repoSettings = "{\n  \"model\": \"opus\",\n  \"permissions\": {\n    \"allow\": [\n      \"a\"\n    ]\n  }\n}\n"

func guardedFixture(t *testing.T, live string) *fixture {
	f := newFixture(t)
	f.repoFile("claude/settings.json", repoSettings)
	f.homeFile(".claude/settings.json", live)
	return f
}

func keep(indexes ...int) Decider {
	return func(_ string, cs []jsonmerge.Change) ([]jsonmerge.Change, error) {
		var kept []jsonmerge.Change
		for _, i := range indexes {
			kept = append(kept, cs[i])
		}
		return kept, nil
	}
}

const liveSettings = `{"permissions":{"allow":["a","work"]},"model":"sonnet","enabledPlugins":{"w@m":true}}`

func TestCopyGuardedMergesKeptChanges(t *testing.T) {
	f := guardedFixture(t, liveSettings)
	env := f.env()
	env.Decide = keep(1, 2) // allow += work, enabledPlugins.w@m; drop model
	r := CopyGuarded(env, "claude/settings.json", ".claude/settings.json")[0]
	expect(t, r, result.Updated)
	if !strings.Contains(r.Detail, "2 of 3") {
		t.Fatal(r.Detail)
	}
	want := "{\n  \"model\": \"opus\",\n  \"permissions\": {\n    \"allow\": [\n      \"a\",\n      \"work\"\n    ]\n  },\n  \"enabledPlugins\": {\n    \"w@m\": true\n  }\n}\n"
	if got := f.read(".claude/settings.json"); got != want {
		t.Fatalf("got:\n%s", got)
	}
}

func TestCopyGuardedKeepAllLeavesFileAlone(t *testing.T) {
	f := guardedFixture(t, liveSettings)
	env := f.env()
	env.Decide = keep(0, 1, 2)
	expect(t, CopyGuarded(env, "claude/settings.json", ".claude/settings.json")[0], result.OK)
	if f.read(".claude/settings.json") != liveSettings {
		t.Fatal("file rewritten although nothing changed")
	}
}

func TestCopyGuardedReorderOnly(t *testing.T) {
	f := guardedFixture(t, `{"permissions":{"allow":["a"]},"model":"opus"}`)
	env := f.env()
	env.Decide = func(string, []jsonmerge.Change) ([]jsonmerge.Change, error) {
		t.Fatal("asked although only the order differs")
		return nil, nil
	}
	expect(t, CopyGuarded(env, "claude/settings.json", ".claude/settings.json")[0], result.OK)
}

func TestCopyGuardedNoTerminalFailsWithoutWriting(t *testing.T) {
	f := guardedFixture(t, liveSettings)
	r := CopyGuarded(f.env(), "claude/settings.json", ".claude/settings.json")[0]
	expect(t, r, result.Failed)
	if len(r.Lines) != 3 {
		t.Fatalf("changes not listed: %v", r.Lines)
	}
	if f.read(".claude/settings.json") != liveSettings {
		t.Fatal("wrote without a decision")
	}
}

func TestCopyGuardedOverwrite(t *testing.T) {
	f := guardedFixture(t, liveSettings)
	env := f.env()
	env.Overwrite = true
	expect(t, CopyGuarded(env, "claude/settings.json", ".claude/settings.json")[0], result.Updated)
	if f.read(".claude/settings.json") != repoSettings {
		t.Fatal("not overwritten")
	}
}

func TestCopyGuardedInvalidLiveJSON(t *testing.T) {
	f := guardedFixture(t, `{"model":`)
	expect(t, CopyGuarded(f.env(), "claude/settings.json", ".claude/settings.json")[0], result.Failed)
}

func TestDryRunChangesNothing(t *testing.T) {
	f := newFixture(t)
	f.repoFile("a", "A")
	f.repoFile("themes/t.json", "t")
	f.repoFile("claude/settings.json", repoSettings)
	f.homeFile(".claude/settings.json", liveSettings)
	f.homeLink("stale", "/old")
	env := f.env()
	env.DryRun = true

	entries := []manifest.Entry{
		{Kind: manifest.Link, Src: "a", Dest: ".config/a"},
		{Kind: manifest.Link, Src: "a", Dest: "stale"},
		{Kind: manifest.Dir, Dest: "newdir"},
		{Kind: manifest.Copy, Src: "themes", Dest: ".claude/themes"},
		{Kind: manifest.CopyGuarded, Src: "claude/settings.json", Dest: ".claude/settings.json"},
		{Kind: manifest.Seed, Src: "a", Dest: "seeded"},
		{Kind: manifest.ReposCompat, Dest: "working/repos"},
	}
	var all []result.Result
	for _, e := range entries {
		all = append(all, Apply(env, e)...)
	}
	got := statuses(all)
	want := ".config/a:created stale:relinked newdir:created .claude/themes/t.json:created .claude/settings.json:updated seeded:seeded working/repos:created"
	if got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
	for _, p := range []string{".config", "newdir", ".claude/themes", "seeded", "working"} {
		if exists(filepath.Join(f.home, p)) {
			t.Errorf("dry run created %s", p)
		}
	}
	if f.linkTarget("stale") != "/old" || f.read(".claude/settings.json") != liveSettings {
		t.Fatal("dry run changed an existing file")
	}
}
