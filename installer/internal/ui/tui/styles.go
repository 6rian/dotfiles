package tui

import (
	"github.com/charmbracelet/lipgloss"

	"github.com/6rian/dotfiles/installer/internal/result"
)

// tokyonight night (dark) and day (light), to match the rest of the dotfiles.
var (
	cFg      = lipgloss.AdaptiveColor{Dark: "#c0caf5", Light: "#3760bf"}
	cDim     = lipgloss.AdaptiveColor{Dark: "#565f89", Light: "#848cb5"}
	cFaint   = lipgloss.AdaptiveColor{Dark: "#3b4261", Light: "#c4c8da"}
	cGreen   = lipgloss.AdaptiveColor{Dark: "#9ece6a", Light: "#587539"}
	cCyan    = lipgloss.AdaptiveColor{Dark: "#7dcfff", Light: "#007197"}
	cBlue    = lipgloss.AdaptiveColor{Dark: "#7aa2f7", Light: "#2e7de9"}
	cMagenta = lipgloss.AdaptiveColor{Dark: "#bb9af7", Light: "#9854f1"}
	cYellow  = lipgloss.AdaptiveColor{Dark: "#e0af68", Light: "#8c6c3e"}
	cOrange  = lipgloss.AdaptiveColor{Dark: "#ff9e64", Light: "#b15c00"}
	cRed     = lipgloss.AdaptiveColor{Dark: "#f7768e", Light: "#f52a65"}
)

var (
	sFg      = lipgloss.NewStyle().Foreground(cFg)
	sDim     = lipgloss.NewStyle().Foreground(cDim)
	sFaint   = lipgloss.NewStyle().Foreground(cFaint)
	sBold    = lipgloss.NewStyle().Foreground(cFg).Bold(true)
	sGreen   = lipgloss.NewStyle().Foreground(cGreen)
	sCyan    = lipgloss.NewStyle().Foreground(cCyan)
	sBlue    = lipgloss.NewStyle().Foreground(cBlue)
	sMagenta = lipgloss.NewStyle().Foreground(cMagenta)
	sYellow  = lipgloss.NewStyle().Foreground(cYellow)
	sOrange  = lipgloss.NewStyle().Foreground(cOrange)
	sRed     = lipgloss.NewStyle().Foreground(cRed)

	sSection = lipgloss.NewStyle().Foreground(cBlue).Bold(true)
	sKey     = lipgloss.NewStyle().Foreground(cMagenta).Bold(true)
	sBox     = lipgloss.NewStyle().Border(lipgloss.RoundedBorder()).BorderForeground(cFaint).Padding(0, 1)
)

// badge is a short label on a colored background, e.g. DRY RUN.
func badge(text string, bg lipgloss.TerminalColor) string {
	return lipgloss.NewStyle().Background(bg).Foreground(lipgloss.Color("#1a1b26")).Bold(true).Padding(0, 1).Render(text)
}

// glyph and style for each status. Color only where it means something:
// green good, cyan/yellow changed (yellow when something was replaced),
// red failed, dim for nothing to do.
func statusLook(s result.Status) (string, lipgloss.Style) {
	switch s {
	case result.OK:
		return "✓", sGreen
	case result.Created, result.Seeded:
		return "+", sCyan
	case result.Updated:
		return "●", sCyan
	case result.Relinked, result.Migrated:
		return "↻", sYellow
	case result.Replaced:
		return "⇄", sOrange
	case result.Skipped:
		return "–", sDim
	default:
		return "✗", sRed
	}
}
