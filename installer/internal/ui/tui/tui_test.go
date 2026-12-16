package tui

import (
	"errors"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/charmbracelet/x/ansi"
	"github.com/muesli/termenv"

	"github.com/6rian/dotfiles/installer/internal/engine"
	"github.com/6rian/dotfiles/installer/internal/jsonmerge"
	"github.com/6rian/dotfiles/installer/internal/result"
)

func init() { lipgloss.SetColorProfile(termenv.Ascii) }

func press(s string) tea.KeyMsg {
	switch s {
	case "enter":
		return tea.KeyMsg{Type: tea.KeyEnter}
	case "down":
		return tea.KeyMsg{Type: tea.KeyDown}
	case "ctrl+c":
		return tea.KeyMsg{Type: tea.KeyCtrlC}
	case " ":
		return tea.KeyMsg{Type: tea.KeySpace, Runes: []rune(" ")}
	}
	return tea.KeyMsg{Type: tea.KeyRunes, Runes: []rune(s)}
}

func changes(n int) []jsonmerge.Change {
	var cs []jsonmerge.Change
	for i := range n {
		cs = append(cs, jsonmerge.Change{Kind: jsonmerge.Added, Path: []string{"enabledPlugins", string(rune('a' + i))}, Local: true})
	}
	return cs
}

func TestChecklistDefaultsToKeepAll(t *testing.T) {
	c := newChecklist(".claude/settings.json", changes(3))
	if !c.update(press("enter")) || len(c.kept()) != 3 {
		t.Fatal("enter should keep every change")
	}
}

func TestChecklistToggleAndAll(t *testing.T) {
	c := newChecklist("x", changes(3))
	c.update(press("down"))
	c.update(press(" "))
	if got := c.kept(); len(got) != 2 || got[1].PathString() != "enabledPlugins.c" {
		t.Fatalf("kept %v", got)
	}
	c.update(press("a")) // not all kept -> keep all
	if len(c.kept()) != 3 {
		t.Fatal("a should select all when some are off")
	}
	c.update(press("a"))
	if len(c.kept()) != 0 {
		t.Fatal("a should clear all when all are on")
	}
	c.update(press("k"))
	c.update(press("k")) // stays at the top
	if c.cursor != 0 {
		t.Fatal(c.cursor)
	}
}

func TestChecklistScrolls(t *testing.T) {
	c := newChecklist("x", changes(15))
	for range 12 {
		c.update(press("j"))
	}
	if c.offset != 3 {
		t.Fatalf("offset %d", c.offset)
	}
	v := ansi.Strip(c.view(80))
	if !strings.Contains(v, "↑ 3 more") || !strings.Contains(v, "↓ 2 more") {
		t.Fatal(v)
	}
}

func testPlan() []engine.Section {
	return []engine.Section{
		{Name: "Shell", Items: []engine.Item{{Label: ".zshrc"}, {Label: ".gitconfig"}}},
		{Name: "Claude Code", Items: []engine.Item{{Label: ".claude/settings.json"}}},
	}
}

func TestModelFlow(t *testing.T) {
	cancelled := false
	m := newModel(Info{Host: "nurv", Branch: "main", Commit: "abc1234", DryRun: true}, testPlan(), func() { cancelled = true })
	step := func(msg tea.Msg) tea.Cmd {
		var cmd tea.Cmd
		var mm tea.Model
		mm, cmd = m.Update(msg)
		m = mm.(Model)
		return cmd
	}

	step(startMsg{0, 0})
	step(finishMsg{0, 0, []result.Result{{Name: ".zshrc", Status: result.OK}}})
	step(startMsg{0, 1})
	v := ansi.Strip(m.View())
	if !strings.Contains(v, "SHELL") || !strings.Contains(v, ".gitconfig") || !strings.Contains(v, "1/3") {
		t.Fatalf("running view:\n%s", v)
	}
	if cmd := step(finishMsg{0, 1, []result.Result{{Name: ".gitconfig", Status: result.Relinked, Detail: "was -> /old"}}}); cmd == nil {
		t.Fatal("a finished section should be printed above the view")
	}
	if strings.Contains(ansi.Strip(m.View()), "SHELL") {
		t.Fatal("printed section still in the live view")
	}

	reply := make(chan decision, 1)
	step(promptMsg{dest: ".claude/settings.json", changes: changes(2), reply: reply})
	if v := ansi.Strip(m.View()); !strings.Contains(v, "KEEP LOCAL CHANGES?") || !strings.Contains(v, "enabledPlugins.a") {
		t.Fatalf("prompt view:\n%s", v)
	}
	step(press(" "))
	step(press("enter"))
	if d := <-reply; len(d.kept) != 1 || d.err != nil {
		t.Fatalf("decision %+v", d)
	}

	step(finishMsg{1, 0, []result.Result{{Name: ".claude/settings.json", Status: result.Updated}}})
	sum := engine.Summary{Tally: result.Tally{Changed: 2, Unchanged: 1}}
	if cmd := step(doneMsg{sum}); cmd == nil {
		t.Fatal("done should quit")
	}
	v = ansi.Strip(m.View())
	if !strings.Contains(v, "DRY RUN DONE") || !strings.Contains(v, "2 would change") {
		t.Fatalf("final view:\n%s", v)
	}
	if cancelled {
		t.Fatal("cancelled without ctrl+c")
	}
}

func TestCtrlCDuringPromptAborts(t *testing.T) {
	cancelled := false
	m := newModel(Info{}, testPlan(), func() { cancelled = true })
	reply := make(chan decision, 1)
	mm, _ := m.Update(promptMsg{dest: "x", changes: changes(1), reply: reply})
	mm, cmd := mm.(Model).Update(press("ctrl+c"))
	if d := <-reply; !errors.Is(d.err, engine.ErrAborted) || !cancelled || cmd != nil {
		t.Fatalf("decision %+v cancelled=%v", d, cancelled)
	}
	if _, cmd = mm.(Model).Update(press("ctrl+c")); cmd == nil {
		t.Fatal("second ctrl+c should quit")
	}
}

func TestFailedFooter(t *testing.T) {
	m := newModel(Info{}, testPlan(), func() {})
	mm, _ := m.Update(doneMsg{engine.Summary{Tally: result.Tally{Failed: 1}, Err: errors.New(".claude/settings.json: boom")}})
	v := ansi.Strip(mm.(Model).View())
	if !strings.Contains(v, "FAILED") || !strings.Contains(v, "boom") {
		t.Fatal(v)
	}
}
