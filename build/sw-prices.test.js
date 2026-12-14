"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const code = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");

const data = (price) => ({ items: { b1: { price, available: true, stock: null } } });
const fresh = () => Response.json(data(200000));

function setup(fetch) {
  const events = {};
  const deleted = [];
  let last = Response.json(data(175000));
  vm.runInNewContext(code, {
    self: {
      location: { origin: "https://example.test" },
      addEventListener(name, callback) { events[name] = callback; },
      clients: { claim() {} }
    },
    caches: {
      keys: async () => ["levo-kitchen-v2", "levo-kitchen-v3", "another-app"],
      delete: async (key) => { deleted.push(key); },
      open: async () => ({
        put: async (_, response) => { last = response; },
        match: async () => last.clone()
      })
    },
    fetch, Response, URL, AbortController, setTimeout, clearTimeout
  });

  return {
    request() {
      return new Promise((resolve) => events.fetch({
        request: new Request("https://example.test/kitchen/data/prices.json"),
        respondWith: resolve
      }));
    },
    cached: () => last.clone().json(),
    activate: () => new Promise(resolve => events.activate({ waitUntil: resolve })),
    deleted
  };
}

test("fresh data is saved for offline use", async () => {
  const worker = setup(async (_, options) => {
    assert.equal(options.cache, "no-store");
    return fresh();
  });
  assert.deepEqual(await (await worker.request()).json(), data(200000));
  assert.deepEqual(await worker.cached(), data(200000));
});

test("bad response, malformed feed and offline all preserve the last valid data", async () => {
  for (const fetch of [
    async () => new Response("Not found", { status: 404 }),
    async () => new Response("<html>login</html>"),
    async () => Response.json({ items: { b1: { price: "??" } } }),
    async () => { throw new Error("offline"); }
  ]) {
    const worker = setup(fetch);
    assert.deepEqual(await (await worker.request()).json(), data(175000));
    assert.deepEqual(await worker.cached(), data(175000));
  }
});

test("activating a new version deletes only old Levo caches", async () => {
  const worker = setup(async () => fresh());
  await worker.activate();
  assert.deepEqual(worker.deleted, ["levo-kitchen-v2"]);
});
