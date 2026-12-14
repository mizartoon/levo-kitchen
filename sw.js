/* Levo Kitchen — offline shell.
   Bump CACHE whenever index.html or the icons change. */
const CACHE = "levo-kitchen-v3";

const SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable-512.png",
  "./apple-touch-icon.png",
  "./favicon-32.png",
  "./data/prices.json"
];

// Synced by build/sync-snappfood.js; refreshed on every load when online,
// but must still resolve instantly offline — so it gets its own strategy
// below instead of falling into the generic same-origin cache-first rule.
const PRICES_PATH = "./data/prices.json";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => /^levo-kitchen-v\d+$/.test(k) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function freshPrices(req) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(req, { cache: "no-store", signal: controller.signal });
    if (!res.ok) throw new Error("Cannot refresh prices: " + res.status);
    const data = await res.clone().json();
    if (!data || !data.items || typeof data.items !== "object"
      || Array.isArray(data.items) || !Object.keys(data.items).length
      || !Object.entries(data.items).every(([id, item]) =>
        /^b\d+$/.test(id) && item && Number.isSafeInteger(item.price) && item.price > 0
        && typeof item.available === "boolean"
        && (item.stock === null || (Number.isSafeInteger(item.stock) && item.stock >= 0))
      )) {
      throw new Error("Invalid price feed");
    }
    // A caching failure must not discard an otherwise valid live response.
    try {
      await (await caches.open(CACHE)).put(PRICES_PATH, res.clone());
    } catch (error) {
      console.warn("Could not cache fresh Levo prices", error);
    }
    return res;
  } finally {
    clearTimeout(timeout);
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Live prices: network first with a short timeout, cache as the fallback —
  // freshest number when online, last-known number offline.
  if (url.origin === self.location.origin && url.pathname.endsWith("/data/prices.json")) {
    event.respondWith(
      freshPrices(req).catch(async () =>
        (await (await caches.open(CACHE)).match(PRICES_PATH)) || Response.error()
      )
    );
    return;
  }

  // Navigations: network first so a redeploy is picked up, cache as the fallback.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put("./index.html", copy));
          return res;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // Google Fonts: cache first, refresh in the background.
  if (url.host === "fonts.googleapis.com" || url.host === "fonts.gstatic.com") {
    event.respondWith(
      caches.match(req).then((hit) => {
        const live = fetch(req)
          .then((res) => {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
            return res;
          })
          .catch(() => hit);
        return hit || live;
      })
    );
    return;
  }

  // Same-origin assets: cache first.
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      }))
    );
  }
});
