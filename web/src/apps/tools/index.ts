// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// The launcher's Tools folder: Git, two editors (Neovim, Zed), tmux, the Go and Rust toolchains and
// Thonny (MicroPython boards on the serial ports) and GTKTerm (a serial terminal on them).
// One file per app in this folder, listed below in the order it shows them.
import { defineGroup } from "../types.ts";
import git from "./git.ts";
import nvim from "./nvim.ts";
import zed from "./zed.ts";
import tmux from "./tmux.ts";
import go from "./go.ts";
import rust from "./rust.ts";
import thonny from "./thonny.ts";
import gtkterm from "./gtkterm.ts";

export default defineGroup({
	id: "tools", title: "Tools", desc: "Git, editors, tmux, compilers and microcontroller boards",
	// Code brackets and a slash.
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15"/></g>' },
	colors: ["#6366f1", "#1e1b4b"],
}, [git, nvim, zed, tmux, go, rust, thonny, gtkterm]);
