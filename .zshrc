export PATH=$PATH:~/repos/dotfiles/bin
export PATH="$HOME/.local/bin:$PATH"

export REPOS_DIR="$HOME/repos"
export SSH_KEY="$HOME/.ssh/id_ed25519"

# mise (runtime version manager)
if mise_path=$(whence -p mise 2>/dev/null); then
  eval "$("$mise_path" activate zsh)"
else
  echo "warning: mise not found on PATH; skipping activation" >&2
fi

# Aliases
alias c='clear'
alias calc='bc'
alias lg='lazygit'
alias ll='ls -lah'
alias sz="source $HOME/.zshrc"
alias tree="tree -C"

# Aliases for typos
alias gi='git'
alias gt'git'
alias gti='git'
alias nv='nvim'
alias nvi='nvim'
alias tree="tree"

# Prefer bat over cat when available
alias ogcat="command cat"
# unalias first: re-sourcing after this replaced an old `alias cat=...`
# fails with "defining function based on alias" otherwise, since the
# stale alias from the running shell survives a `source` and collides
# with the function definition below.
unalias cat 2>/dev/null
cat() {
  if command -v bat >/dev/null 2>&1; then
    command bat "$@"
  else
    command cat "$@"
  fi
}

# Claude aliases
# TODO: Add a way to switch between personal and work Claude configs
alias claude-personal='CLAUDE_CONFIG_DIR="$HOME/.claude" claude'
alias claude-work='CLAUDE_CONFIG_DIR="$HOME/.claude-work" claude'

# Filesystem shortcuts
alias ..="cd .."
alias ...="cd ../.."
alias ....="cd ../../.."
alias .....="cd ../../../.."
alias ......="cd ../../../../.."
alias cdots="cd $HOME/repos/dotfiles"
alias dots="cd $HOME/repos/dotfiles/ && nvim ./README.md"
alias repos="cd $HOME/repos"

# Workmux
alias wm="workmux"
eval "$(workmux completions zsh)"

# fzf helpers
# (g)it (b)ranch
alias gb="git branch --all | sed "s/^..//" | fzf"
# (g)it (m)erge
alias gm="git branch --all | sed "s/^..//" | fzf | xargs git merge"
# (g)it (c)heckout local branches
alias gco="git branch | sed "s/^..//" | fzf | xargs git switch"
# (g)it (c)heckout (r)emote branches
alias gcr="git branch --all | sed "s/^..//" | fzf | xargs git switch"

# select a repo from the list of your GitHub repos and print the name with owner, e.g. "username/repo-name"
selectRepo() {
  gh repo list --limit 200 --json nameWithOwner,description \
    --jq '.[] | "\(.nameWithOwner)\t\(.description // "")"' |
  fzf --delimiter=$'\t' --with-nth=1,2 --prompt='Repo> ' |
  cut -f1
}

# select a repo from the list of your GitHub repos and clone it
cloneRepo() {
  gh repo list --limit 200 --json nameWithOwner,description \
    --jq '.[] | "\(.nameWithOwner)\t\(.description // "")"' |
  fzf --delimiter=$'\t' --with-nth=1,2 --prompt='Clone repo> ' |
  cut -f1 |
  xargs -r gh repo clone
}

cdRepo() {
  local repo
  repo=$(
    find "$REPOS_DIR" -mindepth 1 -maxdepth 1 -type d |
    xargs -I{} basename {} |
    fzf --prompt='Repo> '
  ) || return

  [ -n "$repo" ] || return
  cd "$REPOS_DIR/$repo" || return
}

# (c)ode (r)eview: wrap tuicr, choosing to save the review to a file or open it directly.
# Extra args are passed through to tuicr. Run `tuicr` itself to skip the prompt.
cr() {
  local repo branch default_file choice file
  repo=$(basename "$(git rev-parse --show-toplevel 2>/dev/null)")
  branch=$(git branch --show-current 2>/dev/null)
  default_file="/tmp/review_${repo:-review}_${branch//\//-}.md"

  echo "Starting code review via tuicr for repo: ${repo:-unknown}, branch: ${branch:-unknown}"
  read "choice?Save review to a file or open directly? [S]ave/[o]pen: "
  case "$choice" in
    o|O) tuicr "$@" ;;
    ""|s|S)
      read "file?File name [$default_file]: "
      file="${file:-$default_file}"
      tuicr --stdout "$@" > "$file" && echo "Review saved to $file"
      ;;
    *) echo "Cancelled" >&2; return 1 ;;
  esac
}

# Colorize with grc
if command -v grc &>/dev/null; then
  alias ls='grc ls'
  alias ifconfig='grc ifconfig'
  alias df='grc df'
  alias whois='grc whois'
  alias ping='grc ping'
  alias traceroute='grc traceroute'
  alias ps='grc ps'
  alias nmap='grc nmap'
  alias netstat='grc netstat'
  alias dig='grc dig'
  alias docker='grc docker'
  alias curl='grc curl'
  alias tcpdump='grc tcpdump'
  alias lsof='grc lsof'
  alias du='grc du'
  alias env='grc env'
  alias id='grc id'
  alias stat='grc stat'
  alias uptime='grc uptime'
  alias last='grc last'
fi

# Preferred editor for local and remote sessions
if [[ -n $SSH_CONNECTION ]]; then
  export EDITOR='vim'
else
    export EDITOR='nvim'
fi

# Start ssh-agent if not already running, and add the key if not already
# loaded. Shared across OSes; only the Apple Keychain flag is Mac-specific.
# No-ops cleanly on machines with no local $SSH_KEY (e.g. devbox, which
# relies on agent forwarding instead).
if [ -z "$SSH_AGENT_PID" ] || ! kill -0 "$SSH_AGENT_PID" 2>/dev/null; then
  eval "$(ssh-agent -s)" > /dev/null
fi

if [ -f "$SSH_KEY" ] && ! ssh-add -l 2>/dev/null | grep -q "$(ssh-keygen -lf "$SSH_KEY" | awk '{print $2}')"; then
  if [[ "$OSTYPE" == darwin* ]]; then
    ssh-add --apple-use-keychain "$SSH_KEY" >/dev/null 2>&1
  else
    ssh-add "$SSH_KEY" >/dev/null 2>&1
  fi
fi

# Completion: fzf-tab (fuzzy Tab-completion) + fzf's native Ctrl-R/Ctrl-T/
# Alt-C bindings. Explicit compinit call here rather than relying on
# whatever implicitly triggers it on a given host (Debian's default
# /etc/zsh/zshrc on Linux; an unidentified trigger on macOS, confirmed via
# `compdef` being defined but not traced to a specific line) — calling it
# ourselves is deterministic and harmless if something else already did.
# Must load before zsh-autosuggestions (sourced below via the OS-specific
# case block) — fzf-tab hooks the Tab-completion widget, and a
# widget-wrapping plugin loading first can break that hook.
autoload -Uz compinit && compinit
[ -f "$HOME/.local/share/zsh/plugins/fzf-tab/fzf-tab.plugin.zsh" ] && source "$HOME/.local/share/zsh/plugins/fzf-tab/fzf-tab.plugin.zsh"
command -v fzf >/dev/null 2>&1 && source <(fzf --zsh)

# tokyonight for fzf and lazygit. theme-switch (theme/switch.sh) points these
# state files at the dark or light variant; both tools re-read them on every
# run, so a light/dark switch reaches them without a new shell. Exported only
# when present: fzf and lazygit both fail outright on a missing file.
_tn_state="${XDG_STATE_HOME:-$HOME/.local/state}/tokyonight"
[ -e "$_tn_state/fzf.opts" ] && export FZF_DEFAULT_OPTS_FILE="$_tn_state/fzf.opts"
if [ -e "$_tn_state/lazygit.yml" ]; then
  # LG_CONFIG_FILE replaces lazygit's default config path, so list that too.
  if [ -n "$XDG_CONFIG_HOME" ]; then
    _lg_conf="$XDG_CONFIG_HOME/lazygit/config.yml"
  elif [[ "$OSTYPE" == darwin* ]]; then
    _lg_conf="$HOME/Library/Application Support/lazygit/config.yml"
  else
    _lg_conf="$HOME/.config/lazygit/config.yml"
  fi
  if [ -f "$_lg_conf" ]; then
    export LG_CONFIG_FILE="$_lg_conf,$_tn_state/lazygit.yml"
  else
    export LG_CONFIG_FILE="$_tn_state/lazygit.yml"
  fi
  unset _lg_conf
fi
unset _tn_state

# OS-specific config (see .zshrc.mac / .zshrc.linux)
case "$OSTYPE" in
  darwin*)
    [ -f "$HOME/repos/dotfiles/.zshrc.mac" ] && source "$HOME/repos/dotfiles/.zshrc.mac"
    ;;
  linux*)
    [ -f "$HOME/repos/dotfiles/.zshrc.linux" ] && source "$HOME/repos/dotfiles/.zshrc.linux"
    ;;
esac

# Initialize zoxide.
eval "$(zoxide init zsh --cmd j)"

# LOAD PRIVATE CONFIG
if [ -f "$HOME/.zshrc.private" ]; then
  source "$HOME/.zshrc.private"
fi

# STARSHIP PROMPT
# NOTE: this must be at the end of the file
eval "$(starship init zsh)"
