package tui

import (
	"fmt"
	"strings"

	"github.com/charmbracelet/bubbles/key"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/x/ansi"

	"github.com/6rian/dotfiles/installer/internal/jsonmerge"
	"github.com/6rian/dotfiles/installer/internal/jsonv"
)

// checklist picks which local changes to a copy-guarded file to keep. Every
// change starts selected, so pressing Enter keeps them all.
type checklist struct {
	dest    string
	changes []jsonmerge.Change
	keep    []bool
	cursor  int
	offset  int // first visible row
}

const checklistRows = 10

func newChecklist(dest string, changes []jsonmerge.Change) *checklist {
	keep := make([]bool, len(changes))
	for i := range keep {
		keep[i] = true
	}
	return &checklist{dest: dest, changes: changes, keep: keep}
}

var keys = struct {
	up, down, toggle, all, apply key.Binding
}{
	up:     key.NewBinding(key.WithKeys("up", "k")),
	down:   key.NewBinding(key.WithKeys("down", "j")),
	toggle: key.NewBinding(key.WithKeys(" ", "x")),
	all:    key.NewBinding(key.WithKeys("a")),
	apply:  key.NewBinding(key.WithKeys("enter")),
}

// update handles a key; done is true once the choice is made.
func (c *checklist) update(msg tea.KeyMsg) (done bool) {
	switch {
	case key.Matches(msg, keys.up):
		if c.cursor > 0 {
			c.cursor--
		}
	case key.Matches(msg, keys.down):
		if c.cursor < len(c.changes)-1 {
			c.cursor++
		}
	case key.Matches(msg, keys.toggle):
		c.keep[c.cursor] = !c.keep[c.cursor]
	case key.Matches(msg, keys.all):
		all := c.keptCount() < len(c.keep)
		for i := range c.keep {
			c.keep[i] = all
		}
	case key.Matches(msg, keys.apply):
		return true
	}
	if c.cursor < c.offset {
		c.offset = c.cursor
	} else if c.cursor >= c.offset+checklistRows {
		c.offset = c.cursor - checklistRows + 1
	}
	return false
}

func (c *checklist) kept() []jsonmerge.Change {
	var out []jsonmerge.Change
	for i, ch := range c.changes {
		if c.keep[i] {
			out = append(out, ch)
		}
	}
	return out
}

func (c *checklist) keptCount() int {
	n := 0
	for _, k := range c.keep {
		if k {
			n++
		}
	}
	return n
}

func (c *checklist) view(width int) string {
	var b strings.Builder
	b.WriteString(" " + badge("KEEP LOCAL CHANGES?", cMagenta) + " " + sBold.Render("~/"+c.dest) + "\n")
	b.WriteString(sDim.Render(fmt.Sprintf("  %d local changes not in the repo · %d kept · the rest revert to the repo's version",
		len(c.changes), c.keptCount())) + "\n\n")

	end := min(c.offset+checklistRows, len(c.changes))
	if c.offset > 0 {
		b.WriteString(sDim.Render(fmt.Sprintf("     ↑ %d more", c.offset)) + "\n")
	}
	for i := c.offset; i < end; i++ {
		b.WriteString(c.row(i, width) + "\n")
	}
	if end < len(c.changes) {
		b.WriteString(sDim.Render(fmt.Sprintf("     ↓ %d more", len(c.changes)-end)) + "\n")
	}

	b.WriteString(sBox.MarginLeft(2).Width(min(width-6, 90)).Render(c.detail(min(width-10, 86))) + "\n")
	b.WriteString(help("↑↓/jk", "move", "space", "toggle", "a", "all/none", "↵", "apply", "ctrl+c", "abort"))
	return b.String()
}

func (c *checklist) row(i, width int) string {
	ch := c.changes[i]
	cursor, box := "   ", sDim.Render("[ ]")
	if c.keep[i] {
		box = sGreen.Render("[✓]")
	}
	if i == c.cursor {
		cursor = sMagenta.Render(" ❯ ")
	}
	sign := map[string]string{"+": sGreen.Render("+"), "~": sYellow.Render("~"), "-": sRed.Render("-")}[ch.Sign()]
	path := sFg.Render(ch.PathString())
	if i == c.cursor {
		path = sBold.Render(ch.PathString())
	}
	line := cursor + box + " " + sign + " " + path + "  " + sDim.Render(shortValue(ch))
	return ansi.Truncate(line, width-1, "…")
}

// shortValue is the one-line value shown in a row.
func shortValue(ch jsonmerge.Change) string {
	switch ch.Kind {
	case jsonmerge.Added:
		return jsonv.Compact(ch.Local)
	case jsonmerge.ListAdded:
		return "+= " + jsonv.Compact(ch.Local)
	case jsonmerge.Changed:
		return jsonv.Compact(ch.Repo) + " → " + jsonv.Compact(ch.Local)
	case jsonmerge.Removed:
		return "deleted locally"
	default:
		return "-= " + jsonv.Compact(ch.Repo) + " (removed locally)"
	}
}

// detail describes the highlighted change in full.
func (c *checklist) detail(width int) string {
	ch := c.changes[c.cursor]
	var what string
	switch ch.Kind {
	case jsonmerge.Added:
		what = "only in local · the repo has no such key"
	case jsonmerge.Changed:
		what = "changed locally"
	case jsonmerge.Removed:
		what = "deleted locally · keeping it leaves the key out"
	case jsonmerge.ListAdded:
		what = "entry added locally to the list"
	default:
		what = "entry removed locally from the list · keeping it leaves the entry out"
	}
	lines := []string{sDim.Render(ch.PathString() + " · " + what)}
	add := func(label string, v jsonv.Value, style func(...string) string) {
		pretty := strings.Split(strings.TrimSpace(string(jsonv.Marshal(v))), "\n")
		const maxLines = 8
		for j, l := range pretty {
			if j == maxLines {
				lines = append(lines, sDim.Render(fmt.Sprintf("       … %d more lines", len(pretty)-maxLines)))
				break
			}
			prefix := "       "
			if j == 0 {
				prefix = fmt.Sprintf("%-6s ", label)
			}
			lines = append(lines, ansi.Truncate(sDim.Render(prefix)+style(l), width, "…"))
		}
	}
	switch ch.Kind {
	case jsonmerge.Added, jsonmerge.ListAdded:
		add("local", ch.Local, sGreen.Render)
	case jsonmerge.Changed:
		add("repo", ch.Repo, sRed.Render)
		add("local", ch.Local, sGreen.Render)
	default:
		add("repo", ch.Repo, sRed.Render)
	}
	return strings.Join(lines, "\n")
}

// help renders key/description pairs.
func help(pairs ...string) string {
	var parts []string
	for i := 0; i+1 < len(pairs); i += 2 {
		parts = append(parts, sKey.Render(pairs[i])+" "+sDim.Render(pairs[i+1]))
	}
	return "  " + strings.Join(parts, sFaint.Render("  ·  "))
}
