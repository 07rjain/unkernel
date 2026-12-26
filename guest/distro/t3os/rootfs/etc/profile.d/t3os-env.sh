# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
# T3OS shell environment: agent tool directories on PATH, agent-shell.sh
# display hook, and T3OS release line on interactive login shells.

export PATH="$HOME/.local/bin:$HOME/.local/share/vite-plus/bin:$HOME/.local/share/pnpm/bin:$HOME/.bun/bin:$HOME/.opencode/bin:$HOME/.vite-plus/bin:$PATH"
[ -n "${BASH_VERSION:-}" ] && [ -r /usr/local/lib/t3os/agent-shell.sh ] && . /usr/local/lib/t3os/agent-shell.sh
case $- in *i*)
	if [ -z "${_T3OS_BANNER_SHOWN:-}" ] && [ -x /usr/local/lib/t3os/release ]; then
		_T3OS_BANNER_SHOWN=1
		_rel=$(/usr/local/lib/t3os/release 2>/dev/null)
		[ -n "$_rel" ] && printf '\033[1;33mt3os\033[0m %s · \033[90mcommands: t3, t3os info, t3os doctor, claude, codex\033[0m\n' "$_rel"
		unset _rel
	fi
;; esac
