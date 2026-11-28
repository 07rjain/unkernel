// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// Tailscale's panel (#tb-ts-panel), opened by the top bar's Tailscale item
// (TopBar.tsx #tb-ts), on the bar's popover (ControlCenter.tsx BarPopover:
// placement, Esc, a press elsewhere, Tab and the arrows through its buttons;
// a sheet under sm). Top to bottom:
// - the header: Tailscale's mark (its shape says the state), "Tailscale"
//   and the state as a pill (its word, in the state's tone);
// - what the state means (tailscale.ts tailscaleLine()), or once connected
//   a label/value grid: IPv4, IPv6, Name, Tailnet, Home relay, Peers, Login
//   server; while a login waits, its link. Values are selectable text (the
//   panel is select-none otherwise), mono, truncated with the whole value as
//   their title; the addresses, the name, the tailnet and the login link each
//   have a copy button (#tb-ts-copy-<key>) that keeps the panel open, shows a
//   check for a moment and says "Copied …" to assistive tech;
// - the last error control or DERP reported, if any;
// - the footer: Settings… (#tb-ts-settings: Settings, Network, at the
//   Tailscale section) on the left; on the right Log out… (#tb-ts-logout,
//   quiet and red: it asks first, tailscale.ts forgetDevice()) while
//   logged in, and the state's action as the primary button, which a
//   keyboard open focuses: Log in… (#tb-ts-login), Ignore and Enable and
//   reboot… (#tb-ts-ignore, #tb-ts-accept) for a link's settings, Set up
//   Tailscale… while off, Network settings… without the network.
// Server-supplied strings are text nodes. Nothing of the Tailscale client
// loads for it (types and tailscale.ts only).
import { useEffect, useRef, useState } from "react";
import { KW } from "../kw.ts";
import { useStore, type TailscaleView } from "../store.ts";
import { openSection } from "../sysapps.ts";
import { acceptTailscaleLink, forgetDevice, ignoreTailscaleLink, openLogin, tailscaleKind, tailscaleLine, type TailscaleKind } from "../tailscale.ts";
import { BarPopover, Sep, type PopoverProps } from "./ControlCenter.tsx";
import { CheckIcon, CopyIcon, TailscaleMark } from "./icons.tsx";

/** Wide enough for "Home relay" and a DERP region's name, or an IPv6 address, on one line. */
const TS_W = 380;

/** The state as the pill says it (with the kind: its tone; the mark's shape says it too). */
function pill(v: TailscaleView, unset: boolean, noNet: boolean): { word: string; kind: TailscaleKind } {
	if (noNet) return { word: "Unavailable", kind: "off" };
	if (unset) return { word: "Off", kind: "off" };
	const kind = tailscaleKind(v);
	const word = ({
		running: "Connected", "needs-login": "Needs login", "needs-machine-auth": "Waiting for approval", ask: "Link asks to enable",
		failed: "Not started", blocked: "Off this boot", off: "Off", stopped: "Stopped", "logged-out": "Logged out",
	} as Partial<Record<TailscaleView["state"], string>>)[v.state] ?? (kind === "error" ? "Cannot reach server" : "Connecting");
	return { word, kind };
}
const TONE: Record<TailscaleKind, string> = {
	ok: "text-ok border-ok/40", pending: "text-muted border-white/15", attention: "text-warn border-warn/45", error: "text-err border-err/45", off: "text-faint border-white/12",
};

/**
 * Puts `text` on the clipboard from the click: the Clipboard API, else (no
 * secure context) a hidden text area and execCommand("copy"), as Copy
 * diagnostics falls back to. False where neither works.
 */
async function copyText(text: string): Promise<boolean> {
	if (navigator.clipboard?.writeText && isSecureContext) return navigator.clipboard.writeText(text).then(() => true, () => false);
	const prev = document.activeElement as HTMLElement | null;
	const ta = document.createElement("textarea");
	ta.value = text;
	ta.setAttribute("readonly", "");
	ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
	document.body.append(ta);
	ta.select();
	let ok = false;
	try { ok = document.execCommand("copy"); } catch {}
	ta.remove();
	prev?.focus({ preventScroll: true });
	return ok;
}

interface Row { key: string; label: string; value: string; copy?: boolean }
/** A row's name in "Copy …" and "Copied …" (IPv4 and IPv6 as written, the others in lower case). */
const said = (r: Row) => (r.label.startsWith("IPv") ? r.label : r.label.toLowerCase());

/** The rows the state has (none before it is connected, but a waiting login's link). */
function rows(v: TailscaleView): Row[] {
	if (v.state === "needs-login" && v.authURL) return [{ key: "login", label: "Login link", value: v.authURL, copy: true }];
	if (v.state !== "running") return [];
	const v4 = v.addresses.filter((a) => !a.includes(":")), v6 = v.addresses.filter((a) => a.includes(":"));
	const tailnet = v.name.includes(".") ? v.name.slice(v.name.indexOf(".") + 1) : "";
	return ([
		...v4.map((a, i) => ({ key: i ? `ipv4-${i}` : "ipv4", label: "IPv4", value: a, copy: true })),
		...v6.map((a, i) => ({ key: i ? `ipv6-${i}` : "ipv6", label: "IPv6", value: a, copy: true })),
		{ key: "name", label: "Name", value: v.name, copy: true },
		{ key: "tailnet", label: "Tailnet", value: tailnet, copy: true },
		{ key: "relay", label: "Home relay", value: v.relay },
		{ key: "peers", label: "Peers", value: `${v.peers} (${v.online} online)` },
		{ key: "server", label: "Login server", value: v.server },
	] as Row[]).filter((r) => r.value);
}

export function TailscalePanel(props: PopoverProps) {
	const v = useStore((s) => s.tailscale);
	const cfg = KW.config;
	const unset = !cfg.tailscaleParam && v.state === "off";
	const noNet = !cfg.net && v.state !== "ask";
	const p = pill(v, unset, noNet);
	const list = noNet || unset ? [] : rows(v);
	const [copied, setCopied] = useState<Row | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);
	const copy = async (r: Row) => {
		if (!await copyText(r.value)) {
			KW.ui?.toast(`Could not copy the ${said(r)}: the clipboard is not available here; select the text instead`);
			return;
		}
		setCopied(r);
		clearTimeout(timer.current);
		timer.current = setTimeout(() => setCopied(null), 1500);
	};
	const text = noNet ? "The guest's network is off this boot. Turn it on in Settings, Network, then turn on Tailscale there."
		: unset ? "With Tailscale the guest joins your tailnet: it reaches the tailnet's devices, and they reach it. Turn it on in Settings, Network; it applies when you reboot."
		: v.state === "running" ? null : tailscaleLine(v);
	const loggedIn = !noNet && (v.state === "running" || v.state === "connecting" || v.state === "needs-machine-auth");
	const settings = () => { openSection("network"); requestAnimationFrame(() => document.getElementById("opt-tailscale")?.closest("form")?.scrollIntoView({ block: "nearest" })); };
	const url = v.authURL;
	return (
		<BarPopover id="tb-ts-panel" label="Tailscale" width={TS_W} {...props}>
			{(pick) => (
				<>
					<div className="flex min-w-0 items-center gap-2 px-3 pt-2 pb-2">
						<TailscaleMark kind={p.kind} size={14} className={p.kind === "off" ? "text-faint" : "text-fg"} />
						<span className="font-sans text-[12px] text-fg">Tailscale</span>
						<span id="tb-ts-state" data-kind={p.kind} className={`ml-auto flex-none rounded-full border px-2 py-px font-sans text-[11px] ${TONE[p.kind]}`}>{p.word}</span>
					</div>
					{text && <p className="px-3 pb-2 font-sans text-[11.5px] leading-snug text-muted select-text">{text}</p>}
					{list.length > 0 && (
						<dl className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-3 pb-1.5">
							{list.map((r) => (
								<div key={r.key} className="contents">
									<dt className="py-0.5 font-sans text-[11px] whitespace-nowrap text-faint">{r.label}</dt>
									<dd className="min-w-0 truncate py-0.5 text-[11.5px] text-fg select-text" title={r.value}>{r.value}</dd>
									<dd className="flex justify-end">
										{r.copy && (
											<button id={`tb-ts-copy-${r.key}`} type="button" title={`Copy the ${said(r)}`}
												aria-label={copied?.key === r.key ? `Copied ${said(r)}` : `Copy ${said(r)}`} onClick={() => void copy(r)}
												className={`grid size-6 place-items-center rounded-md transition-colors hover:bg-white/10 hover:text-fg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/50 pointer-coarse:size-8 ${copied?.key === r.key ? "text-ok" : "text-faint"}`}>
												{copied?.key === r.key ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
											</button>
										)}
									</dd>
								</div>
							))}
						</dl>
					)}
					{v.error && !noNet && !unset && v.state !== "failed" && v.state !== "blocked" && (
						<p className="px-3 pb-2 font-sans text-[11px] leading-snug break-words text-warn select-text">{v.error}</p>
					)}
					<span role="status" aria-live="polite" className="sr-only">{copied ? `Copied ${said(copied)}` : ""}</span>
					<Sep />
					<div className="flex flex-wrap items-center gap-2 px-3 pt-1.5 pb-2 font-sans">
						{!noNet && !unset && <button id="tb-ts-settings" type="button" className="btn btn-sm" onClick={() => pick({ label: "Settings", run: settings })}>Settings…</button>}
						<span className="flex-1" />
						{loggedIn && <button id="tb-ts-logout" type="button" className="btn btn-sm text-err" onClick={() => pick({ label: "Log out", run: () => void forgetDevice() })}>Log out…</button>}
						{v.state === "needs-login" && url && <button id="tb-ts-login" type="button" data-autofocus="" className="btn btn-sm btn-primary" onClick={() => pick({ label: "Log in", run: () => openLogin(url) })}>Log in…</button>}
						{v.state === "ask" && <>
							<button id="tb-ts-ignore" type="button" className="btn btn-sm" onClick={() => pick({ label: "Ignore", run: ignoreTailscaleLink })}>Ignore</button>
							<button id="tb-ts-accept" type="button" data-autofocus="" className="btn btn-sm btn-primary" onClick={() => pick({ label: "Enable and reboot", run: () => void acceptTailscaleLink() })}>Enable and reboot…</button>
						</>}
						{(unset || noNet) && <button id="tb-ts-settings" type="button" data-autofocus="" className="btn btn-sm btn-primary" onClick={() => pick({ label: "Settings", run: settings })}>{noNet ? "Network settings…" : "Set up Tailscale…"}</button>}
					</div>
				</>
			)}
		</BarPopover>
	);
}
