// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// The Tailscale option (config.ts ?tailscale=1; Settings, Network): the
// guest joins a tailnet through the SDK's NetSpec.tailscale, a Tailscale node
// on the page's thread in both modes (in worker mode the SDK bridges its
// packets to the worker's NetStack), beside the Wisp network. Its code is a
// chunk of its own: this module imports only its types and the SDK's
// loadTailscale(), which boot.ts runs only when the option is on, before the
// boot, so a chunk that does not load leaves the boot without Tailscale
// instead of failing it.
//
// The secrets are not settings: the node's keys (the SDK's "state" event:
// machine, node and disco private keys and the registration) and an auth
// key typed in Settings live in localStorage TAILSCALE_KEY only, never in
// kw.settings, the URL (Reboot's fallback where localStorage refuses carries
// settings only), the logs, the diagnostics or a suspended session (the
// guest never sees them: the node runs on the page, and a snapshot is the
// guest's memory and devices). Each is kept for the login server it belongs
// to (its origin, config.ts tailscaleServerOrigin(); "" is Tailscale's) and
// given only to that server: a node per server (another server gets a node
// of its own, and the others stay), one auth key for one server. Reboot
// saves a typed auth key only with Tailscale on, for the server chosen then,
// and drops a saved one when Tailscale is off or the server changes; a login
// drops it too. Log out (forgetDevice()) expires the node key at the login
// server where the node runs, and clears that server's node and key.
//
// The URL alone does not turn Tailscale on or change its server
// (config.ts tailscaleAsk): such a load starts no node at all, and the
// status line and a toast offer "Enable and reboot", which names the server
// and asks before it saves the URL's Tailscale settings and reboots.
//
// The login: without an auth key or a saved login, the SDK's "authurl"
// event gives the URL the user must open (http or https only; another is
// ignored and said); Settings shows it as a link, and a toast offers it (its
// button is a click, so the new tab is not blocked; nothing opens it by
// itself). The status events (no polling) drive the store's `tailscale`
// (store.ts TailscaleView).
import { KW } from "./kw.ts";
import { tailscaleServerOrigin, type Config } from "./config.ts";
import { loadTailscale, type KernelHandle, type TailscaleClient, type TailscaleControlState, type TailscaleEvent, type TailscaleSpec, type TailscaleStatus } from "./sdk.ts";
import { ui$, type TailscaleView } from "./store.ts";

/** localStorage: the Tailscale secrets, a JSON object { nodes?: { <server origin>: state }, authKey?: { server, key } } (the top of this file). */
export const TAILSCALE_KEY = "kw.tailscale";

interface Saved {
	/** Per login server (its origin): the SDK's ControlState, the node's private keys and its registration. */
	nodes: Record<string, TailscaleControlState>;
	/** An auth key for the next login, with the login server (origin) it was typed for. */
	authKey?: { server: string; key: string };
}

const PRIVKEY = /^privkey:[0-9a-f]{64}$/i;
/** A ControlState whose keys the SDK accepts (its ControlClient throws on others). */
function validState(x: unknown): x is TailscaleControlState {
	if (!x || typeof x !== "object") return false;
	const s = x as Record<string, unknown>;
	return [s.machineKey, s.nodeKey, s.discoKey].every((k) => typeof k === "string" && PRIVKEY.test(k))
		&& (s.oldNodeKey === undefined || (typeof s.oldNodeKey === "string" && PRIVKEY.test(s.oldNodeKey)));
}

/** The saved secrets (none where they do not parse or localStorage refuses); `invalid`: servers whose node was not valid. */
function readSaved(): Saved & { invalid: string[] } {
	const out: Saved & { invalid: string[] } = { nodes: {}, invalid: [] };
	try {
		const v: unknown = JSON.parse(localStorage.getItem(TAILSCALE_KEY) ?? "{}");
		if (!v || typeof v !== "object") return out;
		const o = v as { nodes?: unknown; authKey?: unknown };
		if (o.nodes && typeof o.nodes === "object") {
			for (const [server, state] of Object.entries(o.nodes as Record<string, unknown>)) {
				if (validState(state)) out.nodes[server] = state;
				else out.invalid.push(server);
			}
		}
		const a = o.authKey as { server?: unknown; key?: unknown } | undefined;
		if (a && typeof a.server === "string" && typeof a.key === "string" && a.key) out.authKey = { server: a.server, key: a.key };
	} catch {}
	return out;
}

/** Saves the secrets (none: removes the key); false where localStorage refuses. */
function writeSaved(s: Saved): boolean {
	try {
		const nodes = Object.keys(s.nodes).length ? { nodes: s.nodes } : {};
		if (nodes.nodes || s.authKey) localStorage.setItem(TAILSCALE_KEY, JSON.stringify({ ...nodes, ...(s.authKey ? { authKey: s.authKey } : {}) }));
		else localStorage.removeItem(TAILSCALE_KEY);
		return true;
	} catch {
		return false;
	}
}

/** Changes the saved secrets; false where localStorage refuses. */
const updateSaved = (f: (s: Saved) => void): boolean => {
	const s = readSaved();
	f(s);
	return writeSaved({ nodes: s.nodes, ...(s.authKey ? { authKey: s.authKey } : {}) });
};

/** A node identity is saved for this login server (?tsserver= value; "" is Tailscale's). */
export const hasSavedNode = (server: string): boolean => !!readSaved().nodes[tailscaleServerOrigin(server)];
/** An auth key is saved for the next login at this login server. */
export const hasSavedAuthKey = (server: string): boolean => readSaved().authKey?.server === tailscaleServerOrigin(server);

/**
 * Reboot (ui.ts), with the Tailscale options it saves: a typed auth key is
 * kept only with Tailscale on, for that login server; a saved one goes when
 * Tailscale is off or another server is chosen.
 */
export function rebootTailscale(o: { on: boolean; server: string; authKey: string }): void {
	const server = tailscaleServerOrigin(o.server);
	updateSaved((s) => {
		if (o.on && o.authKey) s.authKey = { server, key: o.authKey };
		else if (!o.on || s.authKey?.server !== server) delete s.authKey;
	});
}

/** The login server's name as shown: Tailscale, or the host of ?tsserver=. */
export function serverName(server: string): string {
	if (!server) return "Tailscale";
	try {
		return new URL(server).host || server;
	} catch {
		return server;
	}
}

/** The login server (origin) this load's node belongs to: the saved Tailscale settings'. */
let origin = "";
let cfgRef: Config | undefined;

/** The view this load starts with (ui.ts, before anything renders). */
export function initialView(cfg: Config): TailscaleView {
	cfgRef = cfg;
	origin = tailscaleServerOrigin(cfg.tsServer);
	const ask = cfg.tailscaleAsk;
	return {
		state: ask ? "ask" : cfg.tailscale ? "loading" : cfg.tailscaleParam ? "blocked" : "off",
		name: "", addresses: [], relay: "", peers: 0, online: 0,
		server: serverName(cfg.tsServer),
		...(ask ? { askServer: serverName(ask.server) } : {}),
		...(cfg.tailscaleWhy ? { error: cfg.tailscaleWhy } : {}),
		saved: hasSavedNode(cfg.tsServer),
	};
}

const set = (p: Partial<TailscaleView>) => ui$().set((s) => ({ tailscale: { ...s.tailscale, ...p } }));

let client: TailscaleClient | undefined;
/** Log out ran: the node's later "state" events are not saved again. */
let forgotten = false;
let shownAuthURL = "";
let wasLogin = false;

/**
 * The `net.tailscale` spec of this load (with this server's saved node and
 * auth key), once the client's module has loaded; null where the option is
 * off or blocked, or the module did not load (the view and `log` say why:
 * the boot goes on with the Wisp network only).
 */
export async function tailscaleSpec(cfg: Config, log: (m: string) => void): Promise<TailscaleSpec | null> {
	const ts = cfg.tailscale;
	if (!ts) return null;
	try {
		await loadTailscale();
	} catch (e) {
		const why = `its module did not load (${(e as Error)?.message ?? e})`;
		log(`[host] tailscale: left out: ${why}`);
		set({ state: "failed", error: why });
		return null;
	}
	const saved = readSaved();
	if (saved.invalid.includes(origin)) log("[host] tailscale: the saved node's keys are not valid: this boot makes a new node");
	const state = saved.nodes[origin];
	const authKey = saved.authKey?.server === origin ? saved.authKey.key : undefined;
	// Logged in already: the auth key is not needed (and is not kept).
	const loggedIn = !!state?.authorized;
	if (loggedIn && authKey) updateSaved((s) => { delete s.authKey; });
	return { ...ts, ...(state ? { state } : {}), ...(!loggedIn && authKey ? { authKey } : {}) };
}

/** A login URL the page may link to and open: http or https only (`new URL`), else null. */
export function loginURL(url: string): string | null {
	try {
		const u = new URL(url);
		return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
	} catch {
		return null;
	}
}
const BAD_LOGIN = "the login server sent a login link that is not an http(s) URL: ignored";

/** createKernel's onTailscale: saves the node's state, offers the login, shows the status. */
export function onTailscaleEvent(e: TailscaleEvent): void {
	if (e.type === "state") {
		if (forgotten) return;
		updateSaved((s) => {
			s.nodes[origin] = e.state;
			// Logged in: the auth key has done its job.
			if (e.state.authorized && s.authKey?.server === origin) delete s.authKey;
		});
		set({ saved: true });
	} else if (e.type === "authurl") {
		const url = loginURL(e.url);
		if (!url) {
			set({ authURL: undefined, error: BAD_LOGIN });
			return;
		}
		set({ authURL: url });
		if (url === shownAuthURL) return;
		shownAuthURL = url;
		wasLogin = true;
		// A toast with a button: the click is the user gesture a new tab needs.
		KW.ui?.toast("Tailscale: log in to add this device to your tailnet", { action: "Log in", run: () => openLogin(url), ms: 30000 });
	} else showStatus(e.status);
}

/** Opens the login URL in a new tab (from a click: Settings' link, or the toast's button); http(s) only. */
export function openLogin(url: string): void {
	const u = loginURL(url);
	if (u) window.open(u, "_blank", "noopener,noreferrer");
}

function showStatus(st: TailscaleStatus): void {
	if (forgotten && st.state !== "stopped" && st.state !== "logged-out") return;
	const region = st.homeDERP ? client?.netmap?.derpMap?.Regions[String(st.homeDERP)] : undefined;
	const waiting = st.state === "needs-login" || st.state === "starting";
	const link = waiting ? (st.authURL !== undefined ? loginURL(st.authURL) : ui$().get().tailscale.authURL ?? null) : null;
	set({
		state: st.state,
		authURL: link ?? undefined,
		name: st.name,
		addresses: st.addresses,
		relay: region ? region.RegionName || region.RegionCode : st.homeDERP ? `region ${st.homeDERP}` : "",
		peers: st.peers.length,
		online: st.peers.filter((p) => p.online).length,
		error: st.error ?? (waiting && st.authURL !== undefined && !link ? BAD_LOGIN : undefined),
	});
	if (st.state === "running" && wasLogin) {
		wasLogin = false;
		KW.ui?.toast(`Tailscale: logged in${st.name ? ` as ${st.name}` : ""}`);
	}
}

/** Once the kernel runs (boot.ts): its node (vm.tailscale), for its status and Log out; or the URL's Tailscale settings to offer. */
export function attachTailscale(vm: KernelHandle, cfg: Config): void {
	if (cfg.tailscaleAsk) {
		KW.ui?.toast(`This link asks to turn on Tailscale with ${serverName(cfg.tailscaleAsk.server)}: off this boot`, { action: "Enable and reboot", run: () => void acceptTailscaleLink(), ms: 30000 });
		return;
	}
	if (!cfg.tailscale || ui$().get().tailscale.state === "failed") return;
	client = vm.tailscale;
	if (!client) {
		set({ state: "failed", error: "the SDK started no Tailscale node" });
		return;
	}
	showStatus(client.status());
}

/**
 * "Enable and reboot" (the toast, Settings): asks, naming the login server,
 * then sets the Tailscale options to the URL's and reboots, which saves them.
 */
export async function acceptTailscaleLink(): Promise<void> {
	const ask = cfgRef?.tailscaleAsk;
	const ui = KW.ui;
	if (!ask || !ui) return;
	if (!await ui.ask({
		title: "tailscale",
		msg: `Turn on Tailscale with the login server ${serverName(ask.server)} and reboot? The guest joins the tailnet you log in to there, whose members and access rules can then reach the guest's servers. The running system and its unsaved state are lost.`,
		url: ask.server || undefined,
		ok: "Enable and reboot", danger: true,
	})) return;
	ui.setOption("tailscale", ask.settings.tailscale === "1" ? "on" : "off");
	ui.setOption("tsserver", ask.settings.tsserver ?? "");
	ui.setOption("tsserverkey", ask.settings.tsserverkey ?? "");
	if (ask.settings.tshost !== undefined) ui.setOption("tshost", ask.settings.tshost);
	ui.reboot();
}

/** Ignore the link's Tailscale settings (Settings): the prompt goes; this load stays on the saved settings. */
export function ignoreTailscaleLink(): void {
	const cfg = cfgRef;
	if (!cfg) return;
	set(cfg.tailscaleParam ? { state: "blocked", askServer: undefined, error: "the link's Tailscale settings were ignored; Reboot starts it with the saved ones" } : { state: "off", askServer: undefined });
	KW.ui?.toastHide();
}

/** What a TailscaleView's state says, as the status line starts. */
export function tailscaleLine(v: TailscaleView): string {
	switch (v.state) {
		case "off": return "Off this boot.";
		case "blocked": return `Off this boot: ${v.error ?? "it cannot start"}.`;
		case "ask": return `Off this boot: the page's link asks to turn on Tailscale with the login server ${v.askServer ?? "?"}. Joining a tailnet lets its members reach the guest's servers, so it is not applied without you.`;
		case "failed": return `Not started: ${v.error ?? "unknown error"}. The guest's network works without it.`;
		case "loading": case "idle": case "starting": case "connecting":
			return v.error && v.state !== "loading" ? `Cannot reach ${v.server} yet; trying again…` : `Connecting to ${v.server}…`;
		case "needs-login": return "Needs login: open the link and log in to add this device to your tailnet.";
		case "needs-machine-auth": return "Logged in; waiting for an admin to approve this device.";
		case "running": return "Connected.";
		case "stopped": return "Stopped.";
		case "logged-out": return "Logged out: this device's keys are forgotten. Reboot to log in again.";
	}
}

/** Once running: the facts Settings and the top bar's item list (no secrets; server-supplied strings, shown as text). */
export function tailscaleFacts(v: TailscaleView): [string, string][] {
	if (v.state !== "running") return [];
	const tailnet = v.name.includes(".") ? v.name.slice(v.name.indexOf(".") + 1) : "";
	return ([
		["Address", v.addresses.join(", ")], ["Name", v.name], ["Tailnet", tailnet], ["Home relay", v.relay], ["Peers", `${v.peers} (${v.online} online)`], ["Login server", v.server],
	] as [string, string][]).filter(([, x]) => x);
}

/**
 * How the top bar's item draws a state (TopBar.tsx TailscaleItem): "ok"
 * connected; "pending" starting or connecting; "attention" needs login,
 * waiting for approval, or a link asks to turn it on; "error" not started or
 * cannot reach its login server; "off" off this boot, stopped, logged out.
 */
export type TailscaleKind = "ok" | "pending" | "attention" | "error" | "off";
export function tailscaleKind(v: TailscaleView): TailscaleKind {
	switch (v.state) {
		case "running": return "ok";
		case "needs-login": case "needs-machine-auth": case "ask": return "attention";
		case "failed": return "error";
		case "loading": case "idle": case "starting": case "connecting": return v.error && v.state !== "loading" ? "error" : "pending";
		default: return "off";
	}
}

/** The item's short state, for its tooltip and accessible name. */
export function tailscaleShort(v: TailscaleView): string {
	switch (v.state) {
		case "running": return `connected${v.addresses[0] ? `, ${v.addresses[0]}` : ""}`;
		case "needs-login": return "needs login";
		case "needs-machine-auth": return "waiting for approval";
		case "ask": return `a link asks to turn it on (${v.askServer ?? "?"})`;
		case "failed": return "not started";
		case "blocked": case "off": return "off this boot";
		case "stopped": return "stopped";
		case "logged-out": return "logged out";
		default: return tailscaleKind(v) === "error" ? `cannot reach ${v.server}` : "connecting";
	}
}

/** The Environment row (boot.ts): what the node is doing, for System and Copy diagnostics (no secrets). */
export function tailscaleCheck(v: TailscaleView): { r: "pass" | "warn" | "info" | "fail"; value: string; note: string } {
	const where = `login server ${v.server}`;
	switch (v.state) {
		case "running": return { r: "pass", value: `${v.addresses[0] ?? "running"}`, note: `${v.name}; home relay ${v.relay || "?"}; ${v.peers} peers (${v.online} online); ${where}` };
		case "failed": return { r: "fail", value: "not started", note: v.error ?? "" };
		case "blocked": return { r: "warn", value: "off this boot", note: v.error ?? "" };
		case "ask": return { r: "warn", value: "off this boot", note: `the page's URL asks to turn it on with login server ${v.askServer ?? "?"}; not applied without the user (Settings, Network)` };
		case "needs-login": return { r: "info", value: "needs login", note: `the link is in Settings, Network; ${where}` };
		case "needs-machine-auth": return { r: "info", value: "waiting for approval", note: `an admin must approve this device; ${where}` };
		default: return { r: v.error ? "warn" : "info", value: v.state, note: `${where}${v.error ? `; ${v.error}` : ""}` };
	}
}

/**
 * Log out (Settings): asks, then expires the node key at the login server
 * where the node is logged in (logout()), or just stops it, and clears that
 * server's saved node and auth key. Without a node this load, forgets the
 * one saved for the saved settings' server.
 */
export async function forgetDevice(): Promise<void> {
	const ui = KW.ui!;
	const st = client?.status().state;
	const live = !!client && st !== "stopped" && st !== "logged-out";
	const loggedIn = live && (st === "running" || st === "connecting" || st === "needs-machine-auth");
	if (!await ui.ask({
		title: "tailscale",
		msg: loggedIn
			? "Log out of the tailnet and forget this device's Tailscale keys? The guest loses its tailnet addresses until you reboot and log in again."
			: `Forget this device's saved Tailscale keys for ${ui$().get().tailscale.server}? ${live ? "This boot's node stops; the" : "The"} next boot with Tailscale logs in as a new device.`,
		ok: loggedIn ? "Log out" : "Forget", danger: true,
	})) return;
	forgotten = true;
	let why = "";
	if (live) {
		try {
			if (loggedIn) await Promise.race([client!.logout(), new Promise((_, no) => setTimeout(() => no(new Error("no answer in 10 s")), 10000))]);
			else await client!.close();
		} catch (e) {
			why = (e as Error)?.message ?? String(e);
			await client!.close().catch(() => {});
		}
	}
	updateSaved((s) => {
		delete s.nodes[origin];
		if (s.authKey?.server === origin) delete s.authKey;
	});
	set({ saved: false, authURL: undefined, ...(live ? { state: "logged-out", name: "", addresses: [], relay: "", peers: 0, online: 0 } : {}) });
	ui.toast(why ? `Forgotten in this browser, but the login server was not told (${why}): remove the device in its admin console`
		: loggedIn ? "Logged out of Tailscale: this device's keys are forgotten" : "This device's Tailscale keys are forgotten");
}
