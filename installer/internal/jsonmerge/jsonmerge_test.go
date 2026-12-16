package jsonmerge

import (
	"strings"
	"testing"

	"github.com/6rian/dotfiles/installer/internal/jsonv"
)

const repoJSON = `{"model":"opus","theme":"x","permissions":{"allow":["a"],"deny":["d1","d2"]},"hooks":{"Stop":[{"x":1}]},"gone":1}`
const localJSON = `{"theme":"x","model":"sonnet","enabledPlugins":{"p1@m":true,"p2@m":true},"permissions":{"deny":["d2","d1"],"allow":["a","work"]},"hooks":{"Stop":[{"x":2}]},"newlist":["q"],"emptyobj":{}}`

func parse(t *testing.T, s string) jsonv.Value {
	t.Helper()
	v, err := jsonv.Parse([]byte(s))
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func summaries(cs []Change) string {
	var lines []string
	for _, c := range cs {
		lines = append(lines, c.Summary())
	}
	return strings.Join(lines, "\n")
}

func TestDiff(t *testing.T) {
	got := summaries(Diff(parse(t, repoJSON), parse(t, localJSON)))
	want := strings.Join([]string{
		`~ model: "opus" (repo) -> "sonnet" (local)`,
		`+ permissions.allow += "work"   (only in local)`,
		`~ hooks.Stop: [{"x":1}] (repo) -> [{"x":2}] (local)`,
		`- gone   (deleted locally; repo has 1)`,
		`+ enabledPlugins.p1@m = true   (only in local)`,
		`+ enabledPlugins.p2@m = true   (only in local)`,
		`+ newlist += "q"   (only in local)`,
		`+ emptyobj = {}   (only in local)`,
	}, "\n")
	if got != want {
		t.Fatalf("got:\n%s\n\nwant:\n%s", got, want)
	}
}

func TestDiffIgnoresOrderAndFormatting(t *testing.T) {
	a := parse(t, `{"a":1,"l":["x","y"],"o":{"p":true,"q":null}}`)
	b := parse(t, "{\n \"o\": {\"q\": null, \"p\": true},\n \"l\": [\"y\", \"x\"],\n \"a\": 1.0\n}")
	if cs := Diff(a, b); len(cs) != 0 {
		t.Fatalf("want no changes, got:\n%s", summaries(cs))
	}
}

func TestDiffListRemovedAndTypeChange(t *testing.T) {
	got := summaries(Diff(parse(t, `{"l":["a","b"],"t":{"x":1}}`), parse(t, `{"l":["a"],"t":"str"}`)))
	want := `- l -= "b"   (deleted locally)` + "\n" + `~ t: {"x":1} (repo) -> "str" (local)`
	if got != want {
		t.Fatalf("got:\n%s", got)
	}
}

func TestApplySome(t *testing.T) {
	repo := parse(t, repoJSON)
	cs := Diff(repo, parse(t, localJSON))
	var kept []Change
	for _, i := range []int{1, 3, 5, 6} { // allow+=work, delete gone, p2, newlist
		kept = append(kept, cs[i])
	}
	got := jsonv.Compact(Apply(repo, kept))
	want := `{"model":"opus","theme":"x","permissions":{"allow":["a","work"],"deny":["d1","d2"]},"hooks":{"Stop":[{"x":1}]},"enabledPlugins":{"p2@m":true},"newlist":["q"]}`
	if got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
	if jsonv.Compact(repo) != jsonv.Compact(parse(t, repoJSON)) {
		t.Fatal("Apply modified the repo value")
	}
}

func TestApplyAllRebuildsLocal(t *testing.T) {
	repo, local := parse(t, repoJSON), parse(t, localJSON)
	merged := Apply(repo, Diff(repo, local))
	if !Same(merged, local) {
		t.Fatalf("keeping every change should rebuild the local file, got %s", jsonv.Compact(merged))
	}
	if cs := Diff(repo, merged); len(cs) != len(Diff(repo, local)) {
		t.Fatal("merged file should show the same changes on the next run")
	}
}

func TestApplyNone(t *testing.T) {
	repo := parse(t, repoJSON)
	if !jsonv.Equal(Apply(repo, nil), repo) {
		t.Fatal("no kept changes should give the repo's version")
	}
}

func TestApplyListRemovedToEmpty(t *testing.T) {
	repo := parse(t, `{"l":["a"]}`)
	got := jsonv.Compact(Apply(repo, Diff(repo, parse(t, `{"l":[]}`))))
	if got != `{"l":[]}` {
		t.Fatal(got)
	}
}
