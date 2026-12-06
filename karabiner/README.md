# Karabiner-Elements

`karabiner.json` is symlinked to `~/.config/karabiner/karabiner.json` by
`install.sh` (and by Ansible on managed hosts). Karabiner-Elements picks up
changes to that file automatically — no reload step needed, though a rule
that shells out (`shell_command`) may need its target process to hold
Accessibility permission separately (see the ⌘ + Space entry below).

## Keymaps

### ⌘ + Space → Raycast (fallback: Spotlight)

Launches Raycast (`open -a Raycast`) instead of Spotlight. If Raycast isn't
installed, `open -a` fails and the rule falls back to sending a synthetic
`⌘+Space` via `osascript`/System Events, which opens Spotlight. The synthetic
keystroke is posted above Karabiner's input layer, so it isn't re-captured by
this rule (no loop) — but it does mean Spotlight must keep its default
`⌘+Space` binding in System Settings → Keyboard → Keyboard Shortcuts.

The fallback requires Accessibility permission for whatever process actually
runs the `osascript` call (check System Settings → Privacy & Security →
Accessibility if it stops firing after a macOS update or a Karabiner
reinstall — look for an `osascript`/`karabiner_grabber` entry).

### ⌘ + Ctrl + H/J/K/L → arrow keys, Fn combos → text navigation

One rule bundling several related bindings:

- `⌘+Ctrl+H/J/K/L` → left/down/up/right arrow
- `Fn+U` / `Fn+I` → Home / End
- `Fn+F` / `Fn+G` → word left / word right (`⌥+←/→`)
- `Fn+A/S/D/W` → line-wise selection (`⇧+←/↓/↑/→`... `D` is `⇧+→`)
- `Fn+Q/E` → word-wise selection (`⌥⇧+←/→`)
- `Fn+'` → Caps Lock

### ⌘ + ⇧ + X → take a screenshot

**Intent is "take a screenshot," not "open Shottr."** Shottr is the current
tool behind it, triggered via its URL scheme (`open -g 'shottr://grab/area'`,
i.e. Shottr's "Capture Area"; `-g` keeps the launch in the background). Shottr's
own built-in hotkey should be left disabled — this keymap is the single source
of truth for the binding. If Shottr is ever replaced, update this rule's
`shell_command` to whatever the new tool's equivalent trigger is; the key combo
and its meaning should stay the same.

**Requires Shottr → Settings → "Enable URL Scheme (Deep Links)"** (off by
default). Without it, Shottr silently ignores `shottr://` URLs — `open`
still exits 0, so the keymap appears to do nothing.

### Double-tap left ⌘ → message MindChuk

Opens the Messages conversation with MindChuk
(`open 'imessage://+12175713385'`) on two quick taps of the left Command
key alone. Uses Karabiner's standard double-tap pattern (a variable plus a
400ms `to_delayed_action` window); a single tap or a held Command still
works normally as a modifier.

### Double-tap right ⌘ → open ChatGPT

Opens the ChatGPT desktop app (`open -a ChatGPT`) on two quick taps of the
right Command key alone. Same double-tap pattern as the left ⌘ → MindChuk
rule above, mirrored onto `right_command` with its own variable
(`right_command_double_tap`) so the two don't interfere; a single tap or a
held right Command still works normally as a modifier.

### Caps Lock → Control

Device-level `simple_modifications` remap, applied to any keyboard
(`is_keyboard: true`) — not part of `complex_modifications`.

## Not managed here

- `Shift+Cmd+D` (toggle Do Not Disturb) is bound via native macOS Keyboard
Shortcuts (System Settings → Keyboard → Keyboard Shortcuts → Mission
Control), documented in the top-level `README.md`'s Mac Setup section —
deliberately not duplicated in Karabiner.
## Managed outside of Karabiner

- `Cmd + Tab` launches [AltTab](https://alt-tab-macos.netlify.app/), replacing
  the native macOS App Switcher.
