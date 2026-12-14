"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { spawnSync } = require("node:child_process");
const { extractItems } = require("./parse-snappfood");
const liveMap = require("./snappfood-map.json").map;
const plain = "نان لوف خمیر ترش";
const rye = "نان لوف خمیر ترش روگن";
const baguette = "نان باگت فرانسوی";
const card = (title, text) => `<article><h2>${title}</h2><p>${text}</p></article>`;

test("exact titles distinguish rye and plain bread", () => {
  const { found, errors } = extractItems(card(rye, "۱۹۵٬۰۰۰ تومان") + card(plain, "۱۷۵٬۰۰۰ تومان"), liveMap);
  assert.deepEqual(errors, []);
  assert.equal(found.b2.price, 195000);
  assert.equal(found.b1.price, 175000);
});
test("sold-out and prices cannot leak from adjacent cards", () => {
  const { found, errors } = extractItems(card(plain, "۱۷۵٬۰۰۰ تومان") +
    card(baguette, "موجود نیست") + card(rye, ""), liveMap);
  assert.equal(found.b1.available, true);
  assert.equal(found.b6.available, false);
  assert.equal(found.b6.price, undefined);
  assert.equal(found.b2, undefined);
  assert.equal(errors.length, 1);
});
test("unknown longer title does not match the plain loaf", () => {
  assert.equal(extractItems(card(plain + " آزمایشی", "۱۷۵٬۰۰۰ تومان"), liveMap).found.b1, undefined);
});
test("accepts Arabic digits and explicitly marked div cards, ignores hidden and crossed-out prices", () => {
  const h = `<div data-product-id="1"><h2>${plain}</h2><del>٢٠٠٬٠٠٠ تومان</del><b hidden>0 تومان</b><p>١٧٥٬٠٠٠ تومان</p></div>`;
  assert.equal(extractItems(h, liveMap).found.b1.price, 175000);
});
test("refuses conflicting duplicate cards and unbounded product text", () => {
  assert.equal(extractItems(card(plain, "۱۷۵٬۰۰۰ تومان") + card(plain, "۱۸۵٬۰۰۰ تومان"), liveMap).errors.length, 1);
  assert.equal(extractItems(`<div><h2>${plain}</h2><p>۱۷۵٬۰۰۰ تومان</p></div>`, liveMap).found.b1, undefined);
});
test("CLI protects price data on incomplete dry and fixture-publish attempts", (t) => {
  const root = mkdtempSync(join(tmpdir(), "levo-sync-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "build"));
  mkdirSync(join(root, "data"));
  for (const f of ["sync-snappfood.js", "parse-snappfood.js"]) copyFileSync(join(__dirname, f), join(root, "build", f));
  const pricePath = join(root, "data", "prices.json");
  const original = JSON.stringify({ items: { b1: { price: 180000, available: true, stock: null }, b2: { price: 190000, available: true, stock: null } } });
  writeFileSync(pricePath, original);
  writeFileSync(join(root, "build", "snappfood-map.json"), JSON.stringify({ map: { [plain]: "b1", [rye]: "b2" } }));
  const file = join(root, "sample.html");
  const cli = (...args) => spawnSync(process.execPath, ["build/sync-snappfood.js", "--file=sample.html", ...args], { cwd: root, encoding: "utf8" });
  writeFileSync(file, card(plain, "۱۷۵٬۰۰۰ تومان"));
  assert.equal(cli().status, 1);
  assert.equal(readFileSync(pricePath, "utf8"), original);
  writeFileSync(file, card(plain, "۱۷۵٬۰۰۰ تومان") + card(rye, "ناموجود"));
  const dry = cli("--dry-run");
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /175000/);
  assert.equal(readFileSync(pricePath, "utf8"), original);
  assert.equal(cli("--commit").status, 1);
  assert.equal(readFileSync(pricePath, "utf8"), original);
  assert.equal(cli().status, 0);
  const items = JSON.parse(readFileSync(pricePath, "utf8")).items;
  assert.equal(items.b1.price, 175000);
  assert.deepEqual(items.b2, { price: 190000, available: false, stock: null });
});
