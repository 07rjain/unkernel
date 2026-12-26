// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// Codex: OpenAI's coding agent CLI, native linux-arm64 build.
import type { TerminalApp } from "../types.ts";

export default {
	id: "codex",
	title: "Codex",
	desc: "OpenAI's coding agent CLI, installed into ~/.local/bin on first use",
	icon: ">_",
	colors: ["#10a37f", "#064e3b"],
	needs: { net: true },
	packages: { t3os: [], debian: [] },
	terminal: "window",
	commands: [
		"command -v codex >/dev/null || { curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh; export PATH=\"$HOME/.local/bin:$PATH\"; }",
		"codex",
	],
} satisfies TerminalApp;
