// Package tui shows a run live in the terminal: a header, one block per
// section that fills in as entries finish, a progress bar, and a checklist
// when a copy-guarded file has local changes to choose from.
//
// Only what needs attention is listed under a section (changes, skips,
// errors); entries that were already right are just counted. The final
// frame stays in the scrollback, so the run reads like a log afterwards.
package tui

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/spinner"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/charmbracelet/x/ansi"

	"github.com/6rian/dotfiles/installer/internal/engine"
	"github.com/6rian/dotfiles/installer/internal/jsonmerge"
	"github.com/6rian/dotfiles/installer/internal/result"
)

// Info is shown in the header.
type Info struct {
	Host, Platform, Branch, Commit, Repo string
	DryRun, Overwrite, Mac, Upgrade      bool
}

type state int

const (
	pending state = iota
	running
	done
)

type item struct {
	label   string
	state   state
	results []result.Result
}

type section struct {
	name  string
	items []item
}

func (s section) complete() bool {
	for _, it := range s.items {
		if it.state != done {
			return false
		}
	}
	return true
}

// Messages from the engine goroutine.
type (
	startMsg  struct{ s, i int }
	finishMsg struct {
		s, i int
		rs   []result.Result
	}
	promptMsg struct {
		dest    string
		changes []jsonmerge.Change
		reply   chan decision
	}
	doneMsg  struct{ sum engine.Summary }
	decision struct {
		kept []jsonmerge.Change
		err  error
	}
)

// Model is the Bubble Tea model.
type Model struct {
	info     Info
	sections []section
	total    int
	finished int
	spinner  spinner.Model
	prompt   *checklist
	reply    chan decision
	sum      *engine.Summary
	aborting bool
	cancel   context.CancelFunc
	start    time.Time
	width    int
	printed  int // sections already printed above the live view
}

func newModel(info Info, plan []engine.Section, cancel context.CancelFunc) Model {
	m := Model{info: info, cancel: cancel, start: time.Now(), width: 80,
		spinner: spinner.New(spinner.WithSpinner(spinner.MiniDot), spinner.WithStyle(sMagenta))}
	for _, s := range plan {
		sec := section{name: s.Name}
		for _, it := range s.Items {
			sec.items = append(sec.items, item{label: it.Label})
		}
		m.total += len(sec.items)
		m.sections = append(m.sections, sec)
	}
	return m
}

// Init prints the header above the live view, where it stays.
func (m Model) Init() tea.Cmd {
	return tea.Batch(m.spinner.Tick, tea.Println(m.header(m.contentWidth())))
}

func (m Model) contentWidth() int { return min(m.width, 100) }

func (m Model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width = msg.Width
	case spinner.TickMsg:
		var cmd tea.Cmd
		m.spinner, cmd = m.spinner.Update(msg)
		return m, cmd
	case startMsg:
		m.sections[msg.s].items[msg.i].state = running
	case finishMsg:
		it := &m.sections[msg.s].items[msg.i]
		it.state, it.results = done, msg.rs
		m.finished++
		return m, m.flush()
	case promptMsg:
		m.prompt, m.reply = newChecklist(msg.dest, msg.changes), msg.reply
	case doneMsg:
		m.sum = &msg.sum
		return m, tea.Quit
	case tea.KeyMsg:
		if msg.String() == "ctrl+c" {
			return m.abort()
		}
		if m.prompt != nil && m.prompt.update(msg) {
			m.reply <- decision{kept: m.prompt.kept()}
			m.prompt, m.reply = nil, nil
		}
	}
	return m, nil
}

// flush prints finished sections above the live view, so the view stays
// short (an inline view taller than the terminal loses its top lines) and
// the scrollback keeps a full log.
func (m *Model) flush() tea.Cmd {
	var out []string
	for m.printed < len(m.sections) && m.sections[m.printed].complete() {
		out = append(out, strings.TrimRight(m.sectionView(m.sections[m.printed], m.contentWidth()), "\n"))
		m.printed++
	}
	if len(out) == 0 {
		return nil
	}
	return tea.Println(strings.Join(out, "\n"))
}

// abort stops the run after the current item. A second Ctrl-C quits now.
func (m Model) abort() (tea.Model, tea.Cmd) {
	if m.aborting {
		return m, tea.Quit
	}
	m.aborting = true
	m.cancel()
	if m.prompt != nil {
		m.reply <- decision{err: engine.ErrAborted}
		m.prompt, m.reply = nil, nil
	}
	return m, nil
}

func (m Model) View() string {
	w := m.contentWidth()
	var b strings.Builder
	for _, s := range m.sections[m.printed:] {
		b.WriteString(m.sectionView(s, w))
	}
	b.WriteString("\n")
	if m.prompt != nil {
		b.WriteString(m.prompt.view(w) + "\n")
	} else {
		b.WriteString(m.footer(w) + "\n")
	}
	return b.String()
}

func (m Model) header(w int) string {
	logo := sMagenta.Render("▓▒░") + " " + sBold.Render("DOTFILES") + sDim.Render(" // ") + sCyan.Render("installer") + " " + sBlue.Render("░▒▓")
	sep := sFaint.Render(" · ")
	ref := sMagenta.Render(m.info.Branch) + sDim.Render("@") + sYellow.Render(m.info.Commit)
	meta := sDim.Render("host ") + sFg.Render(m.info.Host) + sep + sFg.Render(m.info.Platform) + sep + ref + sep + sDim.Render(m.info.Repo)

	var badges []string
	if m.info.DryRun {
		badges = append(badges, badge("DRY RUN", cYellow))
	}
	if m.info.Overwrite {
		badges = append(badges, badge("OVERWRITE", cOrange))
	}
	if m.info.Mac {
		badges = append(badges, badge("+BREW", cBlue))
	}
	if m.info.Upgrade {
		badges = append(badges, badge("+UPGRADE", cBlue))
	}
	out := "\n " + logo + "\n " + ansi.Truncate(meta, w-2, "…")
	if len(badges) > 0 {
		out += "\n " + strings.Join(badges, " ")
	}
	return out + "\n"
}

func (m Model) sectionView(s section, w int) string {
	var ok, changed, skipped, failed, finished int
	active := false
	for _, it := range s.items {
		if it.state == running {
			active = true
		}
		if it.state == done {
			finished++
		}
		for _, r := range it.results {
			switch {
			case r.Status == result.Failed:
				failed++
			case r.Status == result.Skipped:
				skipped++
			case r.Status.Changed():
				changed++
			default:
				ok++
			}
		}
	}
	complete := finished == len(s.items)

	var marker string
	switch {
	case failed > 0:
		marker = sRed.Render("✗")
	case active || (finished > 0 && !complete):
		marker = m.spinner.View()
	case complete:
		marker = sGreen.Render("✓")
	default:
		marker = sFaint.Render("·")
	}

	var counts []string
	switch {
	case complete || failed > 0:
		if ok > 0 {
			counts = append(counts, sGreen.Render(fmt.Sprintf("✓%d", ok)))
		}
		if changed > 0 {
			counts = append(counts, sCyan.Render(fmt.Sprintf("●%d", changed)))
		}
		if skipped > 0 {
			counts = append(counts, sDim.Render(fmt.Sprintf("–%d", skipped)))
		}
		if failed > 0 {
			counts = append(counts, sRed.Render(fmt.Sprintf("✗%d", failed)))
		}
	case finished > 0 || active:
		counts = append(counts, sMagenta.Render(fmt.Sprintf("%d/%d", finished, len(s.items))))
	default:
		counts = append(counts, sFaint.Render(fmt.Sprintf("%d", len(s.items))))
	}

	title := sSection.Render(strings.ToUpper(s.name))
	if !complete && !active && finished == 0 {
		title = sDim.Render(strings.ToUpper(s.name))
	}
	right := strings.Join(counts, " ")
	fill := w - 6 - lipgloss.Width(title) - lipgloss.Width(right)
	line := " " + marker + " " + title + " " + sFaint.Render(strings.Repeat("─", max(fill, 2))) + " " + right + "\n"

	for _, it := range s.items {
		if it.state == running {
			line += "    " + m.spinner.View() + " " + sFg.Render(it.label) + "\n"
		}
		for _, r := range it.results {
			if r.Status != result.OK {
				line += resultView(r, w)
			}
		}
	}
	return line
}

// resultView is one result row plus its detail lines.
func resultView(r result.Result, w int) string {
	g, st := statusLook(r.Status)
	row := "    " + st.Render(g) + " " + sFg.Render(r.Name) + "  " + st.Render(r.Status.Verb())
	if r.Detail != "" {
		row += "  " + sDim.Render(r.Detail)
	}
	out := ansi.Truncate(row, w-1, "…") + "\n"
	const maxLines = 12
	for i, l := range r.Lines {
		if i == maxLines {
			out += sDim.Render(fmt.Sprintf("        … %d more", len(r.Lines)-maxLines)) + "\n"
			break
		}
		out += ansi.Truncate("        "+sDim.Render(l), w-1, "…") + "\n"
	}
	return out
}

func (m Model) footer(w int) string {
	rule := " " + sFaint.Render(strings.Repeat("━", w-2)) + "\n"
	if m.sum == nil {
		barW := max(w-36, 10)
		filled := 0
		if m.total > 0 {
			filled = barW * m.finished / m.total
		}
		bar := sMagenta.Render(strings.Repeat("█", filled)) + sFaint.Render(strings.Repeat("░", barW-filled))
		status := fmt.Sprintf(" %d/%d  %s", m.finished, m.total, elapsed(time.Since(m.start)))
		if m.aborting {
			return rule + " " + bar + sDim.Render(status) + "  " + sYellow.Render("aborting after this step…")
		}
		return rule + " " + bar + sDim.Render(status) + "\n" + help("ctrl+c", "abort")
	}

	s := *m.sum
	parts := []string{sCyan.Render(fmt.Sprintf("%d changed", s.Changed)), sGreen.Render(fmt.Sprintf("%d ok", s.Unchanged))}
	if s.Skipped > 0 {
		parts = append(parts, sDim.Render(fmt.Sprintf("%d skipped", s.Skipped)))
	}
	if s.Failed > 0 {
		parts = append(parts, sRed.Render(fmt.Sprintf("%d failed", s.Failed)))
	}
	parts = append(parts, sDim.Render(elapsed(s.Elapsed)))
	stats := strings.Join(parts, sFaint.Render(" · "))

	var verdict string
	switch {
	case s.Err == engine.ErrAborted:
		verdict = badge("ABORTED", cYellow)
	case s.Err != nil:
		verdict = badge("FAILED", cRed)
	case m.info.DryRun:
		verdict = badge("DRY RUN DONE", cYellow)
		stats = strings.Replace(stats, "changed", "would change", 1)
	case s.Changed == 0:
		verdict = badge("IN SYNC", cGreen)
	default:
		verdict = badge("SYNCED", cGreen)
	}
	out := rule + " " + verdict + "  " + stats
	if s.Err != nil && s.Err != engine.ErrAborted {
		out += "\n " + ansi.Truncate(sRed.Render(s.Err.Error()), w-2, "…")
	}
	return out
}

func elapsed(d time.Duration) string {
	if d < time.Second {
		return fmt.Sprintf("%dms", d.Milliseconds())
	}
	return fmt.Sprintf("%.1fs", d.Seconds())
}
