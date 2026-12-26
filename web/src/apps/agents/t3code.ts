// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// T3 Code: Theo / Ping Labs' coding agent UI and server, running natively
// inside the guest on port 3773 and opened in the browser's Preview window.
// Pre-installed at /usr/local/bin/t3 on T3OS (installed from t3.codes on
// first run on Debian).
import type { TerminalApp } from "../types.ts";

const START_SH = `#!/bin/sh
set -e
mkdir -p "$HOME/Code" "$HOME/.t3/userdata"
[ -e "$HOME/.t3/userdata/settings.json" ] || printf '{"keepAwakeWhileAgentsWork":false}\\n' > "$HOME/.t3/userdata/settings.json"
if ! command -v t3 >/dev/null 2>&1; then
	echo "Installing T3 Code (linux-arm64) from https://t3.codes/install.sh ..."
	curl -fsSL https://t3.codes/install.sh | sh
	export PATH="$HOME/.local/bin:$PATH"
fi
echo "Starting T3 Code server on http://127.0.0.1:3773 (first run runs SQLite migrations)..."
if curl -s -o /dev/null --max-time 1 http://127.0.0.1:3773/ 2>/dev/null; then
	echo "T3 Code server is already running on http://127.0.0.1:3773."
	[ -r /tmp/t3code.log ] && cat /tmp/t3code.log
	exec tail -f /tmp/t3code.log
fi
cd "$HOME/Code"
exec t3 serve --port 3773 --host 127.0.0.1 --no-browser
`;

export default {
	id: "t3code",
	title: "T3 Code",
	desc: "T3 Code server & web UI running inside T3OS, opened in the browser preview",
	// Official t3os / T3 glyph from pingdotgg/t3os (MIT).
	icon: {
		svg: '<path d="M22.4 43.9Q20 43.9 18.1 43.3Q16.2 42.8 15.1 41.4Q14 40.1 14 37.8V30.3H9.8V26H14.1L15.1 20.6H20.6V26H28V30.3H20.6V37Q20.6 38.1 21.1 38.6Q21.6 39.1 22.4 39.2Q23.3 39.4 24.1 39.4Q25.1 39.4 26.1 39.2Q27.2 39.1 28.3 38.9V43.2Q26.7 43.6 25.3 43.7Q24 43.9 22.4 43.9ZM41.9 43.9Q38.1 43.9 35.4 42.9Q32.7 42 31.1 40.3Q29.5 38.6 29 36.6L34.9 35.3Q35.3 36.1 36 36.9Q36.6 37.8 38.1 38.3Q39.6 38.8 42.3 38.8Q45.5 38.8 46.8 38.2Q48.2 37.6 48.2 36.2Q48.2 35.1 47.2 34.5Q46.3 33.8 43.9 33.8H37.3V28.9H43.9Q45.5 28.9 46.3 28.6Q47.1 28.2 47.3 27.7Q47.6 27.2 47.6 26.6Q47.6 25.5 46.4 24.8Q45.1 24.1 42.1 24.1Q39.4 24.1 38 24.6Q36.6 25.1 36 25.9Q35.3 26.7 35 27.5L29 26.3Q29.6 24.2 31.2 22.5Q32.7 20.9 35.4 19.9Q38.1 19 42 19Q46.1 19 48.8 19.9Q51.5 20.8 52.9 22.3Q54.3 23.9 54.3 25.8Q54.3 28 52.9 29.2Q51.5 30.5 49.4 31.1V31.2Q50.9 31.5 52.2 32.2Q53.4 32.9 54.2 34Q54.9 35.1 54.9 36.7Q54.9 38.8 53.5 40.4Q52.1 42 49.2 43Q46.3 43.9 41.9 43.9Z"/>',
		viewBox: "0 0 64 64",
	},
	colors: ["#9c3495", "#4c1749"],
	packages: { t3os: [], debian: [] },
	files: {
		"start.sh": { content: START_SH, mode: 0o755 },
	},
	commands: ["./start.sh"],
	ports: [3773],
} satisfies TerminalApp;
