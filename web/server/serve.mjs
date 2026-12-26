// SPDX-License-Identifier: MIT
// Copyright (C) 2026 unkernel contributors
// Production server for standalone deployments (Railway, Fly.io, Render, Docker):
// serves the built Nitro web app (web/.output/server/index.mjs, including Range
// + ETag + COOP/COEP for /distros/*.erofs), a /healthz endpoint, and the
// embedded same-origin Wisp v1 WebSocket proxy at /wisp/ on a single port.
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { createServer as createNetServer } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { createWispHandler } from "./wisp.mjs";

const publicHost = process.env.HOST || "0.0.0.0";
const publicPort = Number(process.env.PORT || 3000);
const nitroEntry = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.output/server/index.mjs");

function findFreePort() {
	return new Promise((resolve, reject) => {
		const s = createNetServer();
		s.once("error", reject);
		s.listen(0, "127.0.0.1", () => {
			const addr = s.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			s.close(() => resolve(port));
		});
	});
}

function waitForNitro(port, timeoutMs = 15_000) {
	const deadline = Date.now() + timeoutMs;
	return new Promise((resolve, reject) => {
		const probe = () => {
			const req = httpRequest({ hostname: "127.0.0.1", port, path: "/", method: "HEAD" }, (res) => {
				res.resume();
				resolve();
			});
			req.on("error", () => {
				if (Date.now() >= deadline) return reject(new Error(`Nitro did not start on 127.0.0.1:${port}`));
				setTimeout(probe, 50);
			});
			req.end();
		};
		probe();
	});
}

const nitroPort = Number(process.env.NITRO_INTERNAL_PORT) || await findFreePort();
process.env.NITRO_HOST = "127.0.0.1";
process.env.NITRO_PORT = String(nitroPort);
process.env.HOST = "127.0.0.1";
process.env.PORT = String(nitroPort);

let nitroReady = false;
await import(pathToFileURL(nitroEntry).href);
await waitForNitro(nitroPort);
nitroReady = true;

const handleWispUpgrade = createWispHandler();

const server = createHttpServer((req, res) => {
	const urlPath = (req.url || "/").split("?")[0];
	if (urlPath === "/healthz") {
		res.writeHead(nitroReady ? 200 : 503, {
			"content-type": "text/plain; charset=utf-8",
			"cache-control": "no-store",
		});
		res.end(nitroReady ? "ok\n" : "starting\n");
		return;
	}

	const proxyReq = httpRequest(
		{
			hostname: "127.0.0.1",
			port: nitroPort,
			method: req.method,
			path: req.url,
			headers: req.headers,
		},
		(proxyRes) => {
			res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
			proxyRes.pipe(res);
		},
	);
	proxyReq.on("error", () => {
		if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
		res.end("Bad Gateway\n");
	});
	req.on("aborted", () => proxyReq.destroy());
	req.pipe(proxyReq);
});

server.on("upgrade", (req, socket, head) => {
	const urlPath = (req.url || "/").split("?")[0];
	if (urlPath === "/wisp" || urlPath === "/wisp/") {
		handleWispUpgrade(req, socket, head);
		return;
	}
	socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
	socket.destroy();
});

server.listen(publicPort, publicHost, () => {
	console.log(`[t3os-server] listening on http://${publicHost}:${publicPort}/ (Nitro on 127.0.0.1:${nitroPort}, Wisp on /wisp/)`);
});

const shutdown = () => {
	server.close(() => process.exit(0));
	setTimeout(() => process.exit(0), 3000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
