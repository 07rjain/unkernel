#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
# The T3OS distro image: vendor/build/distro/t3os.erofs (guest/lib/image.sh),
# Ubuntu 26.04.1 LTS (Resolute Raccoon) arm64 layered with pingdotgg/t3os
# (t3os CLI, t3os-doctor, t3os-space, desktop_mcp.py, agent-shell.sh,
# AGENTS.md, Claude/Codex managed configs, offline guide docs, fonts/theme)
# and the self-contained T3 Code CLI + web server (t3) in /opt/t3code.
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

# Base kw-init, apt, sudoers, prompt, codex shim, docker shim, binfmt.
[ -L "$stage/sbin" ] && [ ! -e "$stage/usr/sbin/init" ] && [ ! -L "$stage/usr/sbin/init" ] ||
	{ echo "t3os: expected /sbin -> usr/sbin and no /usr/sbin/init" >&2; exit 1; }
install_tree "$here/rootfs" "$stage"
chmod 440 "$stage/etc/sudoers.d/kw-user"
install_common "$stage"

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
	"$stage/usr/local/share/t3os/guide/docs" \
	"$stage/usr/local/share/fonts/t3os" \
	"$stage/usr/local/share/themes/t3os" \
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
chmod 755 "$stage/usr/local/lib/t3os/release" "$stage/usr/local/lib/t3os/panel" "$stage/usr/local/lib/t3os/console"
chmod 644 "$stage/usr/local/lib/t3os/agent-shell.sh" "$stage/usr/local/lib/t3os/packages.sh" \
	"$stage/usr/local/lib/t3os/desktop_mcp.py" "$stage/usr/local/lib/t3os/clock.py" "$stage/usr/local/lib/t3os/storage.sh"

cp -a "$r/usr/local/share/t3os/." "$stage/usr/local/share/t3os/"
cp -a "$r/usr/local/share/fonts/t3os/." "$stage/usr/local/share/fonts/t3os/"
cp -a "$r/usr/local/share/themes/t3os/." "$stage/usr/local/share/themes/t3os/"
cp -a "$r/etc/xdg/t3os/." "$stage/etc/xdg/t3os/"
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

- This T3OS environment runs Ubuntu 26.04.1 LTS (arm64) on unkernel's Linux 7.3 WebAssembly kernel directly in the browser or Node.js.
- T3 Code (`t3`) is pre-installed at `/usr/local/bin/t3`. Start it with `t3 serve --port 3773 --host 127.0.0.1 --no-browser` and open it in the browser preview.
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

# --- Baked Ubuntu 26.04 arm64 packages + apt cache ----------------------------
T3OS_PACKAGES="curl wget ca-certificates unzip procps less vim-tiny xz-utils zstd iproute2 htop tmux sudo libatomic1 dbus-daemon libxcb-cursor0 libfontconfig1 git jq ripgrep fd-find python3 python-is-python3 sqlite3 file bc time rsync openssh-client pkg-config make"

mktree_opts=(--keep-mtime var/lib/apt/lists)
kernel="$base_bundle"
gen=t3os-aptgen
genimage() { (KW_DISTRO_FORMATS=erofs KW_EROFS_COMPRESS=none KW_DISTRO_HINT=0 distro_images "$gen" "$stage" "$T3OS_TARBALL" "t3os-$T3OS_VERSION" "${mktree_opts[@]}") >/dev/null; }
if [ ! -f "$kernel" ] || ! command -v node >/dev/null; then
	echo "t3os: WARNING: no $kernel or no node: skipping baked packages and apt cache" >&2
else
	# Keep policy-rc.d during build-time apt install so services don't start inside build VM.
	printf '#!/bin/sh\nexit 101\n' > "$stage/usr/sbin/policy-rc.d"
	chmod 755 "$stage/usr/sbin/policy-rc.d"
	echo "t3os: installing $T3OS_PACKAGES inside build VM" >&2
	genimage
	u=/run/kw-lower/kw/tmp/upper
	node "$guest/tools/vm-run.ts" "$kernel" "$distro_out/$gen.erofs" --net --mem 2048 --timeout 1200 \
		--get /tmp/kw-pkgs.tar="$distro_out/$gen.pkgs.tar" --get /tmp/kw-gone="$distro_out/$gen.gone" "
		set -e
		[ -d $u ]
		touch /tmp/kw-stamp
		apt-get update -q > /tmp/kw-log 2>&1 || { cat /tmp/kw-log; exit 1; }
		apt-get install -y -q --no-install-recommends $T3OS_PACKAGES >> /tmp/kw-log 2>&1 || { cat /tmp/kw-log; exit 1; }
		[ \"\$(dpkg-query -W -f '\${db:Status-Abbrev}\n' $T3OS_PACKAGES | sort -u)\" = 'ii ' ]
		update-rc.d sudo disable >> /tmp/kw-log 2>&1 || true
		apt-cache gencaches >> /tmp/kw-log 2>&1 || { cat /tmp/kw-log; exit 1; }
		cd $u
		find . -mindepth 1 -cnewer /tmp/kw-stamp -type c | sort > /tmp/kw-gone
		find . -mindepth 1 -cnewer /tmp/kw-stamp ! -type c ! -path './var/log/*' \\
			! -path ./var/cache/ldconfig/aux-cache ! -path ./var/lib/dbus/machine-id \\
			! -path './var/cache/apt/archives*' ! -path './var/cache/apt/pkgcache.bin' ! -path './tmp/*' | sort > /tmp/kw-list
		tar -cf /tmp/kw-pkgs.tar --no-recursion --numeric-owner -T /tmp/kw-list" ||
		{ echo "t3os: installing packages in the image failed" >&2; exit 1; }
	while read -r p; do rm -rf "${stage:?}/${p#./}"; done < "$distro_out/$gen.gone"
	tar -xpf "$distro_out/$gen.pkgs.tar" -C "$stage" --no-same-owner
	rm -f "$stage/usr/sbin/policy-rc.d"
	rm -f "$distro_out/$gen".{erofs,tar,id,pkgs.tar,gone}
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
	install_user "$stage" /bin/bash sudo audio video input users
	mkdir -p "$stage/home/user/Code" "$stage/home/user/.t3/userdata"
	printf '{"keepAwakeWhileAgentsWork":false}\n' > "$stage/home/user/.t3/userdata/settings.json"
	chmod 600 "$stage/home/user/.t3/userdata/settings.json"
	install_readme "$stage" t3os NAME="T3OS (Ubuntu 26.04)" USERLAND="Ubuntu 26.04.1 LTS, t3os 0.0.5, T3 Code" PKG="apt install" \
		MIRROR="Ubuntu's" AUTO=KW_AUTO_APT DISTRO=t3os REPO=https://github.com/pingdotgg/t3os
fi

# Warm set: apt, t3os CLI, and python3 startup files (not /opt/t3code which is large
# and streams lazily on first `t3` run).
KW_WARM_SCRIPT='apt-cache policy bash >/dev/null; dpkg -l >/dev/null; t3os info >/dev/null 2>&1 || true'
KW_WARM_EXCLUDE='var/lib/apt/lists/* var/cache/apt/*.bin opt/t3code/*'
KW_WARM_FILES='usr/lib/apt/methods/http usr/bin/dpkg-deb usr/bin/dpkg-split'
distro_images t3os "$stage" "$T3OS_TARBALL" "t3os-$T3OS_VERSION" "${mktree_opts[@]}" "${user_owner[@]}"
