// SPDX-License-Identifier: MIT
// Copyright (C) 2026 unkernel contributors
// Native T3OS X11 Desktop (Xorg + Openbox + tint2 + official T3OS wallpaper +
// ARM64 Chromium): launches /usr/local/bin/t3os-desktop on /dev/dri/card0 (or
// /dev/fb0 fallback) and displays it fullscreen.
import type { TerminalApp } from "../types.ts";

export default {
	id: "t3os-desktop",
	title: "T3OS Desktop",
	desc: "Start the native T3OS X11 desktop (Openbox + tint2 + ARM64 Chromium)",
	icon: {
		svg: '<rect x="3" y="4" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 14h18M8 21h8M12 18v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
	},
	colors: ["#e07a9f", "#35323b"],
	needs: { display: true },
	packages: { t3os: [] },
	commands: ["/usr/local/bin/t3os-desktop && echo 'Native T3OS desktop is running on :0 (press Ctrl-A d or click Display in the Dock).'"],
} satisfies TerminalApp;
