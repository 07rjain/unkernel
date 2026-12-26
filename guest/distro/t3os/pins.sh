# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
# Pinned inputs of the T3OS image (build.sh), sourced: Ubuntu 26.04.1 LTS
# (Resolute Raccoon) arm64 base rootfs, the official pingdotgg/t3os release
# archive, the self-contained T3 Code linux-arm64 CLI/server release, and the
# Wayland/X11 relays (same pins as Debian).
T3OS_VERSION=0.0.5
T3OS_UBUNTU_VERSION=26.04.1
T3OS_TARBALL_NAME="ubuntu-base-$T3OS_UBUNTU_VERSION-base-arm64.tar.gz"
T3OS_URL="https://cdimage.ubuntu.com/ubuntu-base/releases/26.04/release/$T3OS_TARBALL_NAME"
T3OS_SHA256=5a1906794ced63a71a8119c3f211ef5f0bbe0a243001b4bbd41fdf80c5b219fd

# Official pingdotgg/t3os release archive (MIT license): t3os CLI, t3os-doctor,
# t3os-space, desktop_mcp.py, agent-shell.sh, AGENTS.md, Claude/Codex managed
# configs, offline guide docs, fonts, Openbox theme and wallpaper.
T3OS_REPO_TARBALL="t3os-$T3OS_VERSION.tar.gz"
T3OS_REPO_URL="https://github.com/pingdotgg/t3os/releases/download/v$T3OS_VERSION/t3os.tar.gz"
T3OS_REPO_SHA256=b1839fe3c3b81ff05a6fe3ca9fa9ba6bb0966370eedc96070e14d7038e7a0978

# Official pingdotgg/t3code self-contained linux-arm64 CLI + web server.
T3CODE_VERSION=0.1.17
T3CODE_TARBALL="t3-$T3CODE_VERSION-linux-arm64.tar.gz"
T3CODE_URL="https://github.com/pingdotgg/t3code/releases/download/v$T3CODE_VERSION/$T3CODE_TARBALL"
T3CODE_SHA256=16e3f22dcad0a3263d8c8908961ab085a7ccdfcbc69abd9400f262a7def0f931

# Wayland and X11 relays (same pins as guest/distro/debian/pins.sh).
WLANDR_VERSION=v0.1.0-261125-0023837
WLANDR_TARBALL="wlandr-link-$WLANDR_VERSION-linux-arm64.tar.gz"
WLANDR_URL="https://github.com/pithings/wland/releases/download/$WLANDR_VERSION/wlandr-link-linux-arm64.tar.gz"
WLANDR_SHA256=135b4cc69996a9ee443ceda8b7122c2d9ede9101ef38c8db61a94775636baadd

XWS_VERSION=0.8.3-1.fc43
XWS_RPM="xwayland-satellite-$XWS_VERSION.aarch64.rpm"
XWS_URL="https://kojipkgs.fedoraproject.org/packages/xwayland-satellite/0.8.3/1.fc43/aarch64/$XWS_RPM"
XWS_SHA256=0ddf1e8d5071d54d3edc407a5d9f855a784625c46b6ba7a74f8062f8ac7cf0ea
