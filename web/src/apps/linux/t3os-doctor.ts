// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// T3OS Doctor: inspect the T3OS environment, tools, and health checks.
import type { TerminalApp } from "../types.ts";

export default {
	id: "t3os-doctor",
	title: "T3OS Doctor",
	desc: "Run t3os info and t3os doctor diagnostics on this T3OS machine",
	icon: {
		svg: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 2L4 5v6c0 5.25 3.4 10.1 8 11 4.6-.9 8-5.75 8-11V5l-8-3zm-1 13l-3-3 1.4-1.4L11 12.2l4.6-4.6L17 9l-6 6z"/>',
	},
	colors: ["#762671", "#2e1065"],
	packages: { t3os: [] },
	terminal: "window",
	commands: ["t3os info", "echo", "t3os doctor || true"],
} satisfies TerminalApp;
