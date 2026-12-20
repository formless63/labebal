import { BUILTIN_FONTS } from "@labebal/core";

const VERSION = `v${Date.now().toString(36)}`;
// One static shell serves every screen (app/[[...slug]]), so "/" stands in for all of them offline.
const PRECACHE = ["/", "/manifest.webmanifest", "/pwa/icon-192.png", ...BUILTIN_FONTS.map((f) => `/api/static${f.url}`)];

const SOURCE = String.raw`
const SHELL = "labebal-shell-" + VERSION;
const STATIC = "labebal-static-" + VERSION;
const BINDINGS = "labebal-clients-" + VERSION;
const PRIVATE = "labebal-private-v1-";
const isStatic = (u) =>
  u.pathname.startsWith("/_next/static/") ||
  u.pathname.startsWith("/api/static/") ||
  u.pathname.startsWith("/pwa/") ||
  u.pathname.startsWith("/api/icons/");
const isData = (u) => ["/api/library", "/api/runs", "/api/boards", "/api/assets", "/api/history", "/api/settings"].includes(u.pathname)
  || /^\/api\/assets\/[^/]+$/.test(u.pathname);
const isStation = (url) => new URL(url).pathname.startsWith("/station/");
const binding = (id) => new URL("/.client/" + id, self.location.origin).href;

// Scope survives a worker restart, but a new window must establish its own binding.
async function dataCache(id) {
  if (!id) return;
  const key = await (await caches.open(BINDINGS)).match(binding(id));
  if (key) return caches.open(PRIVATE + await key.text());
}

async function remember(cache, req, res) {
  if (!cache || !res.ok || res.redirected || res.type !== "basic") return;
  const path = new URL(req.url).pathname;
  if (path.startsWith("/api/") && (res.headers.get("content-type") || "").includes("text/html")) return;
  await cache.put(req, res.clone()).catch(() => undefined);
}

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((cache) => Promise.all(PRECACHE.map(async (url) => {
    const req = new Request(new URL(url, self.location.origin));
    try { await remember(cache, req, await fetch(req)); } catch {}
  }))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("labebal-") && !k.startsWith(PRIVATE) && ![SHELL, STATIC, BINDINGS].includes(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("message", (e) => {
  const msg = e.data;
  if (!msg || !e.source || !e.source.id) return;
  if (msg.type === "scope" && typeof msg.scope === "string") {
    e.waitUntil(caches.open(BINDINGS).then((cache) => cache.put(binding(e.source.id), new Response(encodeURIComponent(msg.scope))))
      .then(() => e.ports[0]?.postMessage("ready")));
    return;
  }
  if (msg.type !== "cache-urls" || !Array.isArray(msg.urls)) return;
  e.waitUntil((async () => {
    const assets = await caches.open(STATIC);
    const data = await dataCache(e.source.id);
    for (const url of new Set(msg.urls)) {
      const u = new URL(url, self.location.origin);
      if (u.origin !== self.location.origin) continue;
      const cache = isStatic(u) ? assets : isData(u) ? data : null;
      if (!cache || await cache.match(u)) continue;
      const req = new Request(u);
      try { await remember(cache, req, await fetch(req)); } catch {}
    }
  })());
});

// Only the generic, identity-gated app shell is shared. Never cache proxy identity,
// arbitrary navigations, RSC payloads, counter reservations or write responses.
async function read(req, clientId) {
  const u = new URL(req.url);
  // A worker installed by the regular app can also control a newly opened kiosk tab.
  // Do not consult, populate or fall back to its caches, even for fonts and images.
  if (clientId) {
    const client = await self.clients.get(clientId);
    if (client && isStation(client.url)) return fetch(req, { cache: "no-store" });
  }
  const shell = req.mode === "navigate";
  const asset = isStatic(u);
  const cache = await (shell ? caches.open(SHELL) : asset ? caches.open(STATIC) : dataCache(clientId)).catch(() => undefined);
  if (asset && cache) {
    const hit = await cache.match(req);
    if (hit) return hit;
  }
  try {
    const res = await fetch(req);
    if (!shell) await remember(cache, req, res);
    return res;
  } catch {
    const key = shell ? "/" : req;
    const hit = cache && await cache.match(key, { ignoreVary: true });
    return hit || Response.json({ error: "Unavailable offline" }, { status: 503 });
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin || req.method !== "GET") return;
  if (isStation(req.url) || req.cache === "no-store") return;
  if (req.mode === "navigate" || isStatic(u) || isData(u)) e.respondWith(read(req, e.clientId));
});
`;

export async function GET() {
  const body = `const VERSION = ${JSON.stringify(VERSION)};\nconst PRECACHE = ${JSON.stringify(PRECACHE)};\n${SOURCE}`;
  return new Response(body, {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "no-cache, no-store, must-revalidate",
      "service-worker-allowed": "/",
    },
  });
}
