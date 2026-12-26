# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
# Prompt for T3OS on unkernel: ends with "⇒ " (matching unkernel's console
# prompt detector) and shows the t3os badge and current directory.

export LANG=${LANG:-C.UTF-8}
PS1='\[\033[38;5;214m\]t3os\[\033[0m\] \[\033[36m\]\w \[\033[35m\]⇒\[\033[0m\] '
