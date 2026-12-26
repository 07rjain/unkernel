#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
# The T3OS distro image: vendor/build/distro/t3os.erofs (guest/lib/image.sh),
# Ubuntu 26.04.1 LTS (Resolute Raccoon) arm64 layered with pingdotgg/t3os
# (t3os CLI, t3os-doctor, t3os-space, desktop_mcp.py, agent-shell.sh,
# AGENTS.md, Claude/Codex managed configs, offline guide docs, fonts, Openbox
# theme, tint2 panel, wallpaper), the native X11 desktop stack (Xorg KMS/fbdev,
# Openbox, tint2, feh, xterm, xdotool, ImageMagick, Mesa GL/EGL/VA-API, VNC),
# native arm64 Chromium (from XtraDeb Resolute PPA, no snap), and the
# self-contained T3 Code CLI + web server (t3) in /opt/t3code.
set -euo pipefail

. "$(dirname "$0")/../../lib/env.sh"   # root, build, guest, dl, base_bundle, fetch_verified
. "$guest/lib/stage.sh"                # distro_unpack, install_tree, install_common, install_user, install_readme
. "$guest/lib/image.sh"                # distro_images, distro_out
. "$guest/distro/t3os/pins.sh"         # T3OS_*, T3CODE_*, WLANDR_*, XWS_*
umask 022
here="$guest/distro/t3os"
debian="$guest/distro/debian"

distro_unpack t3os T3OS   # $stage, $T3OS_TARBALL

# Noninteractive debconf (same as Debian).
sed -i '/^Name: debconf\/frontend$/,/^$/ s/^Value: .*/Value: Noninteractive/' "$stage/var/cache/debconf/config.dat"
grep -q '^Value: Noninteractive$' "$stage/var/cache/debconf/config.dat" ||
	{ echo "t3os: could not set debconf/frontend" >&2; exit 1; }

# Hostname and hosts.
echo t3os > "$stage/etc/hostname"
printf '127.0.0.1\tlocalhost\n127.0.1.1\tt3os\n::1\tlocalhost ip6-localhost ip6-loopback\n' > "$stage/etc/hosts"

# Base kw-init, apt, sudoers, prompt, codex shim, docker shim, binfmt, desktop scripts.
[ -L "$stage/sbin" ] && [ ! -e "$stage/usr/sbin/init" ] && [ ! -L "$stage/usr/sbin/init" ] ||
	{ echo "t3os: expected /sbin -> usr/sbin and no /usr/sbin/init" >&2; exit 1; }
install_tree "$here/rootfs" "$stage"
chmod 440 "$stage/etc/sudoers.d/kw-user"
install_common "$stage"
mkdir -p "$stage/etc/apt/keyrings"
cp "$here/xtradeb.asc" "$stage/etc/apt/keyrings/xtradeb.asc"
chmod 644 "$stage/etc/apt/keyrings/xtradeb.asc"

# Hold back the HTTPS XtraDeb source until Pass 1 installs ca-certificates.
xtradeb_src_hold="$distro_out/xtradeb.sources.hold"
mv "$stage/etc/apt/sources.list.d/xtradeb.sources" "$xtradeb_src_hold"

# Wayland and X11 relays (same as Debian).
mkdir -p "$stage/usr/lib/kw"
if [ -n "${KW_WLANDR:-}" ]; then
	[ -f "$KW_WLANDR" ] || { echo "KW_WLANDR=$KW_WLANDR: no such file" >&2; exit 1; }
	cp "$KW_WLANDR" "$stage/usr/lib/kw/wlandr"
else
	fetch_verified "$WLANDR_URL" "$dl/$WLANDR_TARBALL" "$WLANDR_SHA256"
	tar -xzf "$dl/$WLANDR_TARBALL" -O wlandr > "$stage/usr/lib/kw/wlandr"
fi
chmod 755 "$stage/usr/lib/kw/wlandr"

fetch_verified "$XWS_URL" "$dl/$XWS_RPM" "$XWS_SHA256"
python3 -I "$debian/tools/rpmfile.py" "$dl/$XWS_RPM" ./usr/bin/xwayland-satellite > "$stage/usr/lib/kw/xwayland-satellite"
chmod 755 "$stage/usr/lib/kw/xwayland-satellite"

# --- official pingdotgg/t3os release layer ------------------------------------
fetch_verified "$T3OS_REPO_URL" "$dl/$T3OS_REPO_TARBALL" "$T3OS_REPO_SHA256"
t3os_src="$distro_out/t3os-src"
rm -rf "$t3os_src"
mkdir -p "$t3os_src"
tar -xzf "$dl/$T3OS_REPO_TARBALL" -C "$t3os_src" --no-same-owner
r="$t3os_src/t3os/stick/root"

# Core t3os binaries, libraries, configs, art, fonts, and themes.
mkdir -p \
	"$stage/usr/local/bin" \
	"$stage/usr/local/lib/t3os" \
	"$stage/usr/local/share/applications" \
	"$stage/usr/local/share/t3os/guide/docs" \
	"$stage/usr/local/share/fonts/t3os" \
	"$stage/usr/local/share/themes/t3os" \
	"$stage/usr/share/glib-2.0/schemas" \
	"$stage/etc/t3os" \
	"$stage/etc/claude-code" \
	"$stage/etc/codex" \
	"$stage/etc/xdg/t3os" \
	"$stage/etc/gtk-3.0" \
	"$stage/etc/gtk-4.0" \
	"$stage/etc/update-motd.d" \
	"$stage/var/lib/t3os"

for f in t3os t3os-space t3os-update-agents; do
	cp "$r/usr/local/bin/$f" "$stage/usr/local/bin/$f"
	chmod 755 "$stage/usr/local/bin/$f"
done
cp "$t3os_src/t3os/bin/t3os-doctor" "$stage/usr/local/bin/t3os-doctor"
chmod 755 "$stage/usr/local/bin/t3os-doctor"

cp -a "$r/usr/local/lib/t3os/." "$stage/usr/local/lib/t3os/"
chmod 755 "$stage/usr/local/lib/t3os/release" "$stage/usr/local/lib/t3os/panel" "$stage/usr/local/lib/t3os/console" "$stage/usr/local/lib/t3os/menu"
chmod 644 "$stage/usr/local/lib/t3os/agent-shell.sh" "$stage/usr/local/lib/t3os/packages.sh" \
	"$stage/usr/local/lib/t3os/desktop_mcp.py" "$stage/usr/local/lib/t3os/clock.py" "$stage/usr/local/lib/t3os/storage.sh"

# Cache the annotated main wallpaper when release/hostname/color match so the
# native desktop starts immediately without re-running ImageMagick every boot.
python3 -I - "$stage/usr/local/lib/t3os/panel" <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
old = '''elif [ "$1" = main ]; then
  # The version and the name of this PC, in the color that stick/desktop.sh got.
  image=$cache/main.png
  color=$(cat "$conf/color" 2>/dev/null)
  release=$(/usr/local/lib/t3os/release 2>/dev/null)
  magick "$art/desktop.png" -gravity north -font "$art/../fonts/t3os/IBMPlexSansCondensed-Medium.ttf" \\
    -undercolor '#26242b' -pointsize 24 -fill white -annotate +0+492 "$release" \\
    -fill "${color:-white}" -annotate +0+534 "$(uname -n)" "png:$image.$$" && mv -f "$image.$$" "$image"'''
new = '''elif [ "$1" = main ]; then
  # The version and the name of this PC, in the color that stick/desktop.sh got.
  image=$cache/main.png
  color=$(cat "$conf/color" 2>/dev/null)
  release=$(/usr/local/lib/t3os/release 2>/dev/null)
  stamp="$release|$(uname -n)|${color:-white}"
  if [ ! -s "$image" ] || [ "$(cat "$cache/main.stamp" 2>/dev/null)" != "$stamp" ]; then
    magick "$art/desktop.png" -gravity north -font "$art/../fonts/t3os/IBMPlexSansCondensed-Medium.ttf" \\
      -undercolor '#26242b' -pointsize 24 -fill white -annotate +0+492 "$release" \\
      -fill "${color:-white}" -annotate +0+534 "$(uname -n)" "png:$image.$$" && mv -f "$image.$$" "$image" &&
      printf '%s\n' "$stamp" > "$cache/main.stamp"
  fi'''
assert old in s, "panel main block changed upstream"
open(p, "w").write(s.replace(old, new, 1))
PY

cp -a "$r/usr/local/share/t3os/." "$stage/usr/local/share/t3os/"
cp -a "$r/usr/local/share/fonts/t3os/." "$stage/usr/local/share/fonts/t3os/"
cp -a "$r/usr/local/share/themes/t3os/." "$stage/usr/local/share/themes/t3os/"
cp "$r/usr/local/share/applications/t3os-chrome.desktop" "$stage/usr/local/share/applications/t3os-chrome.desktop"
cp "$r/usr/share/glib-2.0/schemas/90_t3os.gschema.override" "$stage/usr/share/glib-2.0/schemas/90_t3os.gschema.override"
cp -a "$r/etc/xdg/t3os/." "$stage/etc/xdg/t3os/"
# Point the Openbox root menu at our wrapper that includes T3 Code + Chromium + Terminal + Doctor + t3os-space.
sed -i 's|execute="t3os-space menu"|execute="/usr/local/lib/t3os/menu"|' "$stage/etc/xdg/t3os/openbox-menu.xml"

cp "$r/etc/gtk-3.0/settings.ini" "$stage/etc/gtk-3.0/settings.ini"
cp "$r/etc/gtk-4.0/settings.ini" "$stage/etc/gtk-4.0/settings.ini"
cp "$r/etc/update-motd.d/01-t3os" "$stage/etc/update-motd.d/01-t3os"
chmod 755 "$stage/etc/update-motd.d/01-t3os"

# Offline guide copy for `t3os guide`.
for f in VERSION README.md UPDATING.md; do
	cp "$t3os_src/t3os/$f" "$stage/usr/local/share/t3os/guide/$f"
done
cp -a "$t3os_src/t3os/docs/." "$stage/usr/local/share/t3os/guide/docs/"

# Managed agent configs and manifest (/etc/t3os/AGENTS.md).
cp "$r/etc/t3os/AGENTS.md" "$stage/etc/t3os/AGENTS.md"
cat >> "$stage/etc/t3os/AGENTS.md" <<'EOF'

## Running on unkernel (WebAssembly Linux 7.3, arm64)

- This T3OS environment runs Ubuntu 26.04.1 LTS (arm64) with the native T3OS X11 desktop (Xorg + Openbox + tint2 + ARM64 Chromium) on unkernel's Linux 7.3 WebAssembly kernel directly in the browser or Node.js.
- T3 Code (`t3`) is pre-installed at `/usr/local/bin/t3`. Start it with `t3 serve --port 3773 --host 127.0.0.1 --no-browser` and open it via Chromium or the host Browser Preview.
- Changes persist across reloads when a browser data disk (OPFS / IndexedDB) is attached.
- `claude`, `codex`, `opencode`, `node`, `bun`, and `uv` install their native linux-arm64 builds on first use.
EOF
cp "$r/etc/claude-code/managed-settings.json" "$stage/etc/claude-code/managed-settings.json"
ln -sfn /etc/t3os/AGENTS.md "$stage/etc/claude-code/CLAUDE.md"
cp "$r/etc/codex/hooks.json" "$stage/etc/codex/hooks.json"
python3 -I - "$stage/etc/t3os/AGENTS.md" "$stage/etc/codex/managed_config.toml" <<'PY'
import json, sys
manifest = open(sys.argv[1]).read()
open(sys.argv[2], "w").write(
    "# Written by unkernel t3os build from /etc/t3os/AGENTS.md. Applies to every\n"
    "# Codex session on this box, on top of ~/.codex/config.toml.\n"
    f"developer_instructions = {json.dumps(manifest)}\n\n"
    "[features]\nshell_snapshot = false\n\n"
    "[shell_environment_policy.set]\n"
    'BASH_ENV = "/usr/local/lib/t3os/agent-shell.sh"\nT3OS_AGENT = "codex"\n'
)
PY

cat > "$stage/etc/t3os/settings" <<'EOF'
T3OS_USER=user
T3OS_HOSTNAME=t3os
T3OS_HOSTNAME_PREFIX=t3os
T3CODE_CHANNEL=stable
T3OS_INSTALL_PING=0
T3OS_LOCK_PASSWORD=1
EOF

# Seed /var/lib/t3os/history.jsonl from the release VERSION so `t3os info` and
# `/usr/local/lib/t3os/release` report the real release version and commit.
python3 -I - "$t3os_src/t3os/VERSION" "$stage/var/lib/t3os/history.jsonl" <<'PY'
import json, sys
kv = dict(line.split("=", 1) for line in open(sys.argv[1]).read().splitlines() if "=" in line)
entry = {
    "time": "2026-12-25T00:00:00Z",
    "kind": "installed",
    "version": kv["version"],
    "stage": kv["stage"],
    "commit": kv["commit"],
    "modified": False,
}
open(sys.argv[2], "w").write(json.dumps(entry) + "\n")
PY
rm -rf "$t3os_src"

# --- Baked Ubuntu 26.04 arm64 packages + native T3OS desktop + ARM64 Chromium -
# Split into four small build-VM passes (with remounted tmpfs + gzipped delta tar)
# so peak tmpfs stays well under 500 MiB inside the 2 GiB build VM.
T3OS_BASE_PACKAGES="curl wget ca-certificates unzip procps less vim-tiny xz-utils zstd iproute2 htop tmux sudo libatomic1 dbus-daemon dbus-x11 libxcb-cursor0 libfontconfig1 git jq ripgrep fd-find python3 python-is-python3 sqlite3 file bc time rsync openssh-client pkg-config make"
T3OS_XORG_PACKAGES="xserver-xorg-core xserver-xorg-input-evdev xserver-xorg-video-fbdev x11-xserver-utils x11-utils xauth libgl1-mesa-dri libglx-mesa0 libegl1 libegl-mesa0 libva2 libva-drm2"
T3OS_DESKTOP_PACKAGES="openbox tint2 feh xterm xdotool imagemagick libglib2.0-bin libgtk-3-0t64 xdg-utils fonts-liberation2 fonts-dejavu-core fonts-dejavu-mono fonts-noto-core fonts-noto-mono tigervnc-standalone-server tigervnc-tools tigervnc-viewer"
T3OS_BROWSER_PACKAGES="chromium"

mktree_opts=(--keep-mtime var/lib/apt/lists)
kernel="$base_bundle"
gen=t3os-aptgen
genimage() { (KW_DISTRO_FORMATS=erofs KW_EROFS_COMPRESS=none KW_DISTRO_HINT=0 distro_images "$gen" "$stage" "$T3OS_TARBALL" "t3os-$T3OS_VERSION" "${mktree_opts[@]}") >/dev/null; }
run_apt_pass() {
	local label="$1" pkgs="$2" post="$3"
	echo "t3os: $label" >&2
	genimage
	u=/run/kw-lower/kw/tmp/upper
	node "$guest/tools/vm-run.ts" "$kernel" "$distro_out/$gen.erofs" --net --mem 2048 --timeout 1800 \
		--get /tmp/kw-pkgs.tar.gz="$distro_out/$gen.pkgs.tar.gz" --get /tmp/kw-gone="$distro_out/$gen.gone" "
		set -e
		[ -d $u ]
		mount -o remount,size=1600M /run/kw-lower/kw/tmp 2>/dev/null || true
		mount -o remount,size=1600M /tmp 2>/dev/null || true
		touch /tmp/kw-stamp
		export DEBIAN_FRONTEND=noninteractive
		apt-get update -q > /tmp/kw-log 2>&1 || { cat /tmp/kw-log; exit 1; }
		apt-get install -y -q --no-install-recommends -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold $pkgs >> /tmp/kw-log 2>&1 || { cat /tmp/kw-log; exit 1; }
		[ \"\$(dpkg-query -W -f '\${db:Status-Abbrev}\n' $pkgs | sort -u)\" = 'ii ' ]
		apt-get clean
		$post
		cd $u
		find . -mindepth 1 -cnewer /tmp/kw-stamp -type c | sort > /tmp/kw-gone
		find . -mindepth 1 -cnewer /tmp/kw-stamp ! -type c ! -path './var/log/*' \\
			! -path ./var/cache/ldconfig/aux-cache ! -path ./var/lib/dbus/machine-id \\
			! -path './var/cache/apt/archives*' ! -path './var/cache/apt/pkgcache.bin' ! -path './tmp/*' | sort > /tmp/kw-list
		tar -czf /tmp/kw-pkgs.tar.gz --no-recursion --numeric-owner -T /tmp/kw-list" ||
		{ echo "t3os: $label failed" >&2; exit 1; }
	while read -r p; do rm -rf "${stage:?}/${p#./}"; done < "$distro_out/$gen.gone"
	tar -xzpf "$distro_out/$gen.pkgs.tar.gz" -C "$stage" --no-same-owner
	rm -f "$distro_out/$gen".{erofs,tar,id,pkgs.tar.gz,gone}
}

if [ ! -f "$kernel" ] || ! command -v node >/dev/null; then
	echo "t3os: WARNING: no $kernel or no node: skipping baked packages and apt cache" >&2
	mv "$xtradeb_src_hold" "$stage/etc/apt/sources.list.d/xtradeb.sources"
else
	# Keep policy-rc.d during build-time apt install so services don't start inside build VM.
	printf '#!/bin/sh\nexit 101\n' > "$stage/usr/sbin/policy-rc.d"
	chmod 755 "$stage/usr/sbin/policy-rc.d"

	run_apt_pass "pass 1/4 (base CLI + ca-certificates)" \
		"$T3OS_BASE_PACKAGES" \
		'update-rc.d sudo disable >> /tmp/kw-log 2>&1 || true'

	run_apt_pass "pass 2/4 (Xorg KMS/fbdev + Mesa GL/EGL/VA-API)" \
		"$T3OS_XORG_PACKAGES" \
		''

	run_apt_pass "pass 3/4 (Openbox + tint2 + feh + xterm + ImageMagick + TigerVNC)" \
		"$T3OS_DESKTOP_PACKAGES" \
		''

	# Now ca-certificates is installed; enable XtraDeb Resolute PPA for native arm64 Chromium.
	mv "$xtradeb_src_hold" "$stage/etc/apt/sources.list.d/xtradeb.sources"

	run_apt_pass "pass 4/4 (ARM64 Chromium + Openbox/GTK/font/wallpaper setup)" \
		"$T3OS_BROWSER_PACKAGES" \
		'
		# Exact official t3os-desktop-setup Openbox config transform.
		sed -e "s|<name>Clearlooks</name>|<name>t3os</name>|" \
			-e "s|<titleLayout>.*</titleLayout>|<titleLayout>LIMC</titleLayout>|" \
			-e "s|<name>sans</name>|<name>IBM Plex Sans Condensed Medium</name>|" \
			-e "s|<size>[89]</size>|<size>11</size>|" \
			-e "s|<weight>bold</weight>|<weight>normal</weight>|" \
			-e "s|<animateIconify>yes|<animateIconify>no|" \
			-e "s|<number>4</number>|<number>1</number>|" \
			-e "s|<file>menu.xml</file>|<file>/etc/xdg/t3os/openbox-menu.xml</file>|" \
			-e "s|</keyboard>|<keybind key=\"W-a\"><action name=\"ShowMenu\"><menu>root-menu</menu><position><x>0</x><y>-28</y></position></action></keybind></keyboard>|" \
			-e "s|</applications>|<application name=\"*t3code*\" title=\"T3 Code*\"><maximized>yes</maximized></application></applications>|" \
			/etc/xdg/openbox/rc.xml > /etc/xdg/t3os/openbox-rc.xml
		glib-compile-schemas /usr/share/glib-2.0/schemas >> /tmp/kw-log 2>&1 || true
		fc-cache -f >> /tmp/kw-log 2>&1 || true
		# Pre-render the default main wallpaper cache so panel main launches instantaneously.
		release=$(/usr/local/lib/t3os/release 2>/dev/null || echo "t3os")
		mkdir -p /etc/skel/.cache/t3os
		magick /usr/local/share/t3os/desktop.png -gravity north \
			-font /usr/local/share/fonts/t3os/IBMPlexSansCondensed-Medium.ttf \
			-undercolor "#26242b" -pointsize 24 -fill white -annotate +0+492 "$release" \
			-fill white -annotate +0+534 "t3os" png:/etc/skel/.cache/t3os/main.png >> /tmp/kw-log 2>&1 || true
		printf "%s\n" "$release|t3os|white" > /etc/skel/.cache/t3os/main.stamp
		apt-cache gencaches >> /tmp/kw-log 2>&1 || { cat /tmp/kw-log; exit 1; }
		'

	rm -f "$stage/usr/sbin/policy-rc.d"
	ln -sfn /usr/bin/fdfind "$stage/usr/local/bin/fd"
fi

# --- T3 Code CLI + Web Server (/opt/t3code) -----------------------------------
fetch_verified "$T3CODE_URL" "$dl/$T3CODE_TARBALL" "$T3CODE_SHA256"
rm -rf "$stage/opt/t3code"
mkdir -p "$stage/opt/t3code"
tar -xzf "$dl/$T3CODE_TARBALL" -C "$stage/opt/t3code" --strip-components=1 --no-same-owner
chmod -R u+rwX,go+rX "$stage/opt/t3code"
chmod 755 "$stage/opt/t3code/t3"
ln -sfn /opt/t3code/t3 "$stage/usr/local/bin/t3"

# --- User account, bashrc, and home setup -------------------------------------
grep -q '^input:' "$stage/etc/group" || {
	gid=$(awk -F: '{ used[$3] = 1 } END { for (g = 101; g < 1000; g++) if (!used[g]) { print g; exit } }' "$stage/etc/group")
	[ -n "$gid" ] || { echo "t3os: no free system gid for input group" >&2; exit 1; }
	echo "input:x:$gid:" >> "$stage/etc/group"
	echo "input:!::" >> "$stage/etc/gshadow"
}
grep -q '^render:' "$stage/etc/group" || {
	gid=$(awk -F: '{ used[$3] = 1 } END { for (g = 101; g < 1000; g++) if (!used[g]) { print g; exit } }' "$stage/etc/group")
	[ -n "$gid" ] || { echo "t3os: no free system gid for render group" >&2; exit 1; }
	echo "render:x:$gid:" >> "$stage/etc/group"
	echo "render:!::" >> "$stage/etc/gshadow"
}
python3 -I - "$stage/etc/skel/.bashrc" <<'EOF'
import sys
f = sys.argv[1]
lines = open(f).read().split("\n")
ps1 = ["    PS1='${debian_chroot:+($debian_chroot)}\\[\\033[01;32m\\]\\u@\\h\\[\\033[00m\\]:\\[\\033[01;34m\\]\\w\\[\\033[00m\\]\\$ '",
       "    PS1='${debian_chroot:+($debian_chroot)}\\u@\\h:\\w\\$ '"]
for l in ps1:
    if lines.count(l) != 1:
        sys.exit(f"t3os: {f}: expected the line {l!r} once (upstream changed it?)")
lines = ["    :  # unkernel: the prompt is /etc/profile.d/kw-prompt.sh's" if l in ps1 else l for l in lines]
open(f, "w").write("\n".join(lines))
EOF
printf '\n%s\n%s\n' '# unkernel: the kw profile files in interactive shells that are not login shells too' \
	'[ -r /usr/lib/kw/shrc ] && . /usr/lib/kw/shrc' >> "$stage/etc/bash.bashrc"

if [ -e "$stage/usr/bin/sudo" ] || [ -L "$stage/usr/bin/sudo" ]; then
	install_user "$stage" /bin/bash sudo audio video render input users
	mkdir -p "$stage/home/user/Code" "$stage/home/user/.t3/userdata"
	printf '{"keepAwakeWhileAgentsWork":false}\n' > "$stage/home/user/.t3/userdata/settings.json"
	chmod 600 "$stage/home/user/.t3/userdata/settings.json"
	install_readme "$stage" t3os NAME="T3OS (Ubuntu 26.04)" USERLAND="Ubuntu 26.04.1 LTS, t3os 0.0.5, Openbox/tint2, Chromium, T3 Code" PKG="apt install" \
		MIRROR="Ubuntu's" AUTO=KW_AUTO_APT DISTRO=t3os REPO=https://github.com/pingdotgg/t3os
fi

# Warm set: apt, t3os CLI, and native X11/Openbox/tint2 desktop startup files
# (exclude Chromium and /opt/t3code so they stream lazily over HTTP Range on demand).
KW_WARM_SCRIPT='apt-cache policy bash >/dev/null; dpkg -l >/dev/null; t3os info >/dev/null 2>&1 || true; openbox --version >/dev/null 2>&1 || true; tint2 --version >/dev/null 2>&1 || true; feh --version >/dev/null 2>&1 || true; xterm -version >/dev/null 2>&1 || true'
KW_WARM_EXCLUDE='var/lib/apt/lists/* var/cache/apt/*.bin opt/t3code/* usr/lib/chromium/*'
KW_WARM_FILES='usr/lib/apt/methods/http usr/bin/dpkg-deb usr/bin/dpkg-split usr/bin/Xorg usr/bin/openbox usr/bin/tint2 usr/bin/feh usr/bin/xterm'
distro_images t3os "$stage" "$T3OS_TARBALL" "t3os-$T3OS_VERSION" "${mktree_opts[@]}" "${user_owner[@]}"
