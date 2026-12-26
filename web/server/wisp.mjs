// SPDX-License-Identifier: MIT
// Copyright (C) 2026 unkernel contributors
// Self-hosted Wisp v1 server (TCP + UDP multiplexed over one WebSocket) for
// standalone deployments (Railway, Fly.io, Render, Docker).
//
// Wire protocol (https://github.com/MercuryWorkshop/wisp-protocol):
//   [type u8][streamId u32 LE][payload]
//   0x01 CONNECT   [streamType u8 (1=TCP, 2=UDP)][port u16 LE][hostname UTF-8]
//   0x02 DATA      bytes (one datagram on UDP)
//   0x03 CONTINUE  [bufferRemaining u32 LE]
//   0x04 CLOSE     [reason u8]
//
// Security defaults:
//   - Origin validation: only accepts WebSocket upgrades whose Origin matches
//     the request Host (or X-Forwarded-Host), or KW_WISP_ALLOWED_ORIGINS.
//   - SSRF protection: resolves hostnames first and blocks loopback, private,
//     link-local, metadata, CGNAT, and multicast addresses unless
//     KW_WISP_ALLOW_PRIVATE=1 (for local loopback tests only).
//   - Abuse protection: blocks SMTP ports (25, 465, 587), caps concurrent
//     streams per client, caps frame payload sizes, and sends periodic pings
//     to keep connections alive through reverse proxies.
import { createHash } from "node:crypto";
import { createSocket as createUdpSocket } from "node:dgram";
import { lookup } from "node:dns/promises";
import { createConnection, isIP } from "node:net";

const PKT_CONNECT = 0x01;
const PKT_DATA = 0x02;
const PKT_CONTINUE = 0x03;
const PKT_CLOSE = 0x04;

const STREAM_TCP = 0x01;
const STREAM_UDP = 0x02;

const CLOSE_UNSPECIFIED = 0x01;
const CLOSE_VOLUNTARY = 0x02;
const CLOSE_NET_ERROR = 0x03;
const CLOSE_INVALID_INFO = 0x41;
const CLOSE_UNREACHABLE = 0x42;
const CLOSE_TIMEOUT = 0x43;
const CLOSE_REFUSED = 0x44;
const CLOSE_BLOCKED = 0x48;

const INITIAL_CREDIT = 128;
const REPLENISH_AT = 64;
const MAX_STREAMS = 128;
const MAX_FRAME_BYTES = 2 * 1024 * 1024;
const MAX_SEND_CHUNK = 32 * 1024;
const CONNECT_TIMEOUT_MS = 15_000;
const UDP_IDLE_MS = 60_000;
const PING_INTERVAL_MS = 25_000;
const BLOCKED_PORTS = new Set([25, 465, 587]);

function encodePacket(type, id, payload) {
	const len = payload ? payload.length : 0;
	const buf = Buffer.allocUnsafe(5 + len);
	buf[0] = type;
	buf.writeUInt32LE(id >>> 0, 1);
	if (payload && len) buf.set(payload, 5);
	return buf;
}

function encodeContinue(id, credit) {
	const payload = Buffer.allocUnsafe(4);
	payload.writeUInt32LE(credit >>> 0, 0);
	return encodePacket(PKT_CONTINUE, id, payload);
}

function encodeClose(id, reason) {
	return encodePacket(PKT_CLOSE, id, Uint8Array.of(reason));
}

function isBlockedIPv4(ip) {
	const parts = ip.split(".").map(Number);
	if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
	const [a, b, c] = parts;
	if (a === 0) return true;                            // 0.0.0.0/8
	if (a === 10) return true;                           // 10.0.0.0/8 (RFC 1918)
	if (a === 100 && b >= 64 && b <= 127) return true;   // 100.64.0.0/10 (CGNAT)
	if (a === 127) return true;                          // 127.0.0.0/8 (loopback)
	if (a === 169 && b === 254) return true;             // 169.254.0.0/16 (link-local / cloud metadata)
	if (a === 172 && b >= 16 && b <= 31) return true;    // 172.16.0.0/12 (RFC 1918)
	if (a === 192 && b === 0 && c === 0) return true;    // 192.0.0.0/24
	if (a === 192 && b === 0 && c === 2) return true;    // 192.0.2.0/24 (TEST-NET-1)
	if (a === 192 && b === 168) return true;             // 192.168.0.0/16 (RFC 1918)
	if (a === 198 && (b === 18 || b === 19)) return true;// 198.18.0.0/15 (benchmark / Wisp fake range)
	if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
	if (a === 203 && b === 0 && c === 113) return true;  // 203.0.113.0/24
	if (a >= 224) return true;                           // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
	return false;
}

function isBlockedIPv6(ip) {
	const lower = ip.toLowerCase().split("%")[0];
	if (lower === "::" || lower === "::1") return true;
	const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
	if (mapped) return isBlockedIPv4(mapped[1]);
	const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
	if (mappedHex) {
		const hi = parseInt(mappedHex[1], 16);
		const lo = parseInt(mappedHex[2], 16);
		return isBlockedIPv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
	}
	// Expand leading hextet for prefix checks.
	const first = lower.startsWith(":") ? 0 : parseInt(lower.split(":")[0], 16);
	if (!Number.isFinite(first)) return true;
	if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
	if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
	if ((first & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)
	if (first === 0x0064 && lower.startsWith("64:ff9b:")) return true; // NAT64 well-known prefix
	return false;
}

export function isBlockedIp(ip, family) {
	const fam = family || isIP(ip);
	if (fam === 4) return isBlockedIPv4(ip);
	if (fam === 6) return isBlockedIPv6(ip);
	return true;
}

function isOriginAllowed(req, allowedOrigins) {
	const origin = req.headers.origin;
	if (allowedOrigins.includes("*")) return true;
	if (!origin) return false;
	if (allowedOrigins.includes(origin)) return true;
	let parsed;
	try { parsed = new URL(origin); } catch { return false; }
	const rawHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
	if (!rawHost) return false;
	return parsed.host.toLowerCase() === rawHost;
}

function rejectUpgrade(socket, status, text) {
	socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${text.length + 1}\r\n\r\n${text}\n`);
	socket.destroy();
}

function acceptWebSocket(req, socket, head, onMessage, onClose) {
	const key = req.headers["sec-websocket-key"];
	if (!key || typeof key !== "string") {
		rejectUpgrade(socket, 400, "Bad Request");
		return null;
	}
	const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
	socket.write(
		"HTTP/1.1 101 Switching Protocols\r\n" +
		"Upgrade: websocket\r\n" +
		"Connection: Upgrade\r\n" +
		`Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
	);
	socket.setNoDelay?.(true);

	let buf = head?.length ? Buffer.from(head) : Buffer.alloc(0);
	let frags = [];
	let fragBytes = 0;
	let closed = false;

	const writeFrame = (op, payload) => {
		if (closed || socket.destroyed) return false;
		const n = payload.length;
		const header = n < 126
			? Buffer.from([0x80 | op, n])
			: n < 65536
				? Buffer.from([0x80 | op, 126, n >> 8, n & 255])
				: Buffer.from([0x80 | op, 127, 0, 0, 0, 0, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
		socket.write(header);
		return n ? socket.write(payload) : true;
	};

	const pingTimer = setInterval(() => {
		if (!closed) writeFrame(9, Buffer.alloc(0));
	}, PING_INTERVAL_MS);
	pingTimer.unref?.();

	const finish = () => {
		if (closed) return;
		closed = true;
		clearInterval(pingTimer);
		onClose();
	};

	const ws = {
		send: (payload) => writeFrame(2, payload),
		close: (code = 1000) => {
			if (closed) return;
			writeFrame(8, Buffer.from([code >> 8, code & 255]));
			finish();
			socket.end();
		},
	};

	socket.on("data", (chunk) => {
		buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
		while (buf.length >= 2 && !closed) {
			const b0 = buf[0];
			const b1 = buf[1];
			const fin = (b0 & 0x80) !== 0;
			const op = b0 & 0x0f;
			const masked = (b1 & 0x80) !== 0;
			if (!masked) { ws.close(1002); return; }
			let len = b1 & 0x7f;
			let off = 2;
			if (len === 126) {
				if (buf.length < 4) return;
				len = buf.readUInt16BE(2);
				off = 4;
			} else if (len === 127) {
				if (buf.length < 10) return;
				const hi = buf.readUInt32BE(2);
				const lo = buf.readUInt32BE(6);
				if (hi > 0 || lo > MAX_FRAME_BYTES) { ws.close(1009); return; }
				len = lo;
				off = 10;
			}
			if (len > MAX_FRAME_BYTES) { ws.close(1009); return; }
			if (buf.length < off + 4 + len) return;
			const mask = buf.subarray(off, off + 4);
			const payload = Buffer.from(buf.subarray(off + 4, off + 4 + len));
			for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
			buf = buf.subarray(off + 4 + len);

			if (op === 8) { ws.close(1000); return; }
			if (op === 9) { writeFrame(10, payload); continue; }
			if (op === 10) continue;
			if (op !== 0) {
				frags = [];
				fragBytes = 0;
			}
			fragBytes += payload.length;
			if (fragBytes > MAX_FRAME_BYTES) { ws.close(1009); return; }
			frags.push(payload);
			if (fin) {
				const msg = frags.length === 1 ? frags[0] : Buffer.concat(frags);
				frags = [];
				fragBytes = 0;
				onMessage(msg);
			}
		}
	});
	socket.on("error", finish);
	socket.on("close", finish);
	return ws;
}

function errorCloseReason(err) {
	switch (err?.code) {
		case "ECONNREFUSED": return CLOSE_REFUSED;
		case "ETIMEDOUT": return CLOSE_TIMEOUT;
		case "ENOTFOUND":
		case "EAI_AGAIN":
		case "EHOSTUNREACH":
		case "ENETUNREACH": return CLOSE_UNREACHABLE;
		default: return CLOSE_NET_ERROR;
	}
}

async function resolveTarget(hostname, allowPrivate) {
	const ipFam = isIP(hostname);
	if (ipFam) {
		if (!allowPrivate && isBlockedIp(hostname, ipFam)) return { blocked: true };
		return { address: hostname, family: ipFam };
	}
	const results = await lookup(hostname, { all: true, verbatim: true });
	if (!results.length) return { error: Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }) };
	if (!allowPrivate) {
		for (const r of results) {
			if (isBlockedIp(r.address, r.family)) return { blocked: true };
		}
	}
	// Prefer IPv4 when available because many container hosts lack IPv6 egress.
	const pick = results.find((r) => r.family === 4) || results[0];
	return { address: pick.address, family: pick.family };
}

export function createWispHandler(options = {}) {
	const allowPrivate = options.allowPrivate ?? process.env.KW_WISP_ALLOW_PRIVATE === "1";
	const allowedOrigins = options.allowedOrigins ??
		(process.env.KW_WISP_ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);

	return function handleWispUpgrade(req, socket, head) {
		if (!isOriginAllowed(req, allowedOrigins)) {
			rejectUpgrade(socket, 403, "Forbidden");
			return;
		}

		const streams = new Map();
		let wsClosed = false;

		const cleanupStream = (id) => {
			const st = streams.get(id);
			if (!st) return;
			streams.delete(id);
			st.closed = true;
			if (st.timer) clearTimeout(st.timer);
			if (st.sock) {
				try { st.sock.destroy?.(); } catch {}
				try { st.sock.close?.(); } catch {}
				st.sock = null;
			}
			st.pending.length = 0;
		};

		const closeAll = () => {
			wsClosed = true;
			for (const id of [...streams.keys()]) cleanupStream(id);
		};

		const ws = acceptWebSocket(req, socket, head, (msg) => {
			if (msg.length < 5) return;
			const type = msg[0];
			const id = msg.readUInt32LE(1);

			if (type === PKT_CONNECT) {
				if (id === 0 || msg.length < 9 || streams.has(id)) {
					ws.send(encodeClose(id, CLOSE_INVALID_INFO));
					return;
				}
				if (streams.size >= MAX_STREAMS) {
					ws.send(encodeClose(id, CLOSE_BLOCKED));
					return;
				}
				const streamType = msg[5];
				const port = msg.readUInt16LE(6);
				const host = msg.subarray(8).toString("utf8").trim();
				if ((streamType !== STREAM_TCP && streamType !== STREAM_UDP) || port < 1 || port > 65535 || !host || host.length > 255) {
					ws.send(encodeClose(id, CLOSE_INVALID_INFO));
					return;
				}
				if (BLOCKED_PORTS.has(port)) {
					ws.send(encodeClose(id, CLOSE_BLOCKED));
					return;
				}

				const st = {
					kind: streamType,
					closed: false,
					ready: false,
					sock: null,
					target: null,
					pending: [],
					credit: INITIAL_CREDIT,
					waitingDrain: false,
					timer: null,
				};
				streams.set(id, st);

				const sendCloseAndCleanup = (reason) => {
					if (st.closed) return;
					cleanupStream(id);
					if (!wsClosed) ws.send(encodeClose(id, reason));
				};

				const writeTcpData = (chunk) => {
					if (st.closed || !st.sock) return;
					st.credit = Math.max(0, st.credit - 1);
					const ok = st.sock.write(chunk);
					if (!ok) {
						st.waitingDrain = true;
					} else if (st.credit <= REPLENISH_AT && !st.waitingDrain) {
						st.credit = INITIAL_CREDIT;
						if (!wsClosed) ws.send(encodeContinue(id, INITIAL_CREDIT));
					}
				};

				const resetUdpIdle = () => {
					if (st.timer) clearTimeout(st.timer);
					st.timer = setTimeout(() => sendCloseAndCleanup(CLOSE_VOLUNTARY), UDP_IDLE_MS);
					st.timer.unref?.();
				};

				const sendUdpData = (chunk) => {
					if (st.closed || !st.sock || !st.target) return;
					resetUdpIdle();
					st.sock.send(chunk, port, st.target.address);
				};

				resolveTarget(host, allowPrivate).then((res) => {
					if (st.closed || wsClosed) return;
					if (res.blocked) return sendCloseAndCleanup(CLOSE_BLOCKED);
					if (res.error) return sendCloseAndCleanup(errorCloseReason(res.error));

					st.target = res;
					if (streamType === STREAM_TCP) {
						const sock = createConnection({ host: res.address, port, family: res.family });
						st.sock = sock;
						sock.setNoDelay(true);
						st.timer = setTimeout(() => sendCloseAndCleanup(CLOSE_TIMEOUT), CONNECT_TIMEOUT_MS);
						st.timer.unref?.();

						sock.on("connect", () => {
							if (st.timer) { clearTimeout(st.timer); st.timer = null; }
							if (st.closed || wsClosed) { sock.destroy(); return; }
							st.ready = true;
							const queued = st.pending.splice(0);
							for (const q of queued) writeTcpData(q);
						});
						sock.on("data", (data) => {
							if (st.closed || wsClosed) return;
							for (let o = 0; o < data.length; o += MAX_SEND_CHUNK) {
								ws.send(encodePacket(PKT_DATA, id, data.subarray(o, Math.min(data.length, o + MAX_SEND_CHUNK))));
							}
						});
						sock.on("drain", () => {
							if (st.closed || wsClosed) return;
							st.waitingDrain = false;
							st.credit = INITIAL_CREDIT;
							ws.send(encodeContinue(id, INITIAL_CREDIT));
						});
						sock.on("end", () => sendCloseAndCleanup(CLOSE_VOLUNTARY));
						sock.on("error", (err) => sendCloseAndCleanup(errorCloseReason(err)));
						sock.on("close", () => { if (!st.closed) sendCloseAndCleanup(CLOSE_VOLUNTARY); });
					} else {
						const udp = createUdpSocket(res.family === 6 ? "udp6" : "udp4");
						st.sock = udp;
						udp.on("message", (data) => {
							if (st.closed || wsClosed) return;
							resetUdpIdle();
							ws.send(encodePacket(PKT_DATA, id, data));
						});
						udp.on("error", (err) => sendCloseAndCleanup(errorCloseReason(err)));
						udp.bind(0, () => {
							if (st.closed || wsClosed) { try { udp.close(); } catch {} return; }
							st.ready = true;
							resetUdpIdle();
							const queued = st.pending.splice(0);
							for (const q of queued) sendUdpData(q);
						});
					}
				}, (err) => sendCloseAndCleanup(errorCloseReason(err)));

				st.write = (chunk) => {
					if (st.closed) return;
					if (!st.ready) {
						if (st.pending.length < INITIAL_CREDIT) st.pending.push(chunk);
						return;
					}
					if (streamType === STREAM_TCP) writeTcpData(chunk);
					else sendUdpData(chunk);
				};
				return;
			}

			if (type === PKT_DATA) {
				const st = streams.get(id);
				if (!st || st.closed) return;
				st.write(msg.subarray(5));
				return;
			}

			if (type === PKT_CLOSE) {
				cleanupStream(id);
			}
		}, closeAll);

		if (ws) ws.send(encodeContinue(0, INITIAL_CREDIT));
	};
}
