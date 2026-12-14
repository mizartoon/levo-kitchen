// Pulls current prices / availability for Levo's breads from the SnappFood
// menu page and writes them into data/prices.json.
//
// MUST be run from a machine whose internet connection has an Iranian IP —
// snappfood.ir refuses connections from everywhere else, including every
// tool this assistant runs with (confirmed: curl, PowerShell, and a real
// Chrome instance all timed out on it). See README.md → "سینک با اسنپ‌فود".
//
// Usage:
//   node build/sync-snappfood.js                    fetch the live page
//   node build/sync-snappfood.js --file=sample.html --dry-run  preview a saved copy
//   node build/sync-snappfood.js --dump              also write build/sync-debug-lines.txt
//   node build/sync-snappfood.js --commit            git add+commit+push if data/prices.json changed
"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const MAP_PATH = path.join(__dirname, "snappfood-map.json");
const PRICES_PATH = path.join(ROOT, "data", "prices.json");
const DEBUG_PATH = path.join(__dirname, "sync-debug-lines.txt");

const SNAPPFOOD_URL =
  "https://superapp.snappfood.ir/confectionery/menu/%D9%84%D9%88%D9%88_%D9%86%D8%A7%D9%86__%D8%A8%DB%8C%DA%A9%D8%B1%DB%8C_%D8%B1%D9%88%D8%B2%D8%A7%D9%86%D9%87_-r-r5nkj1/";

const { extractItems } = require("./parse-snappfood");

async function fetchLive() {
  const res = await fetch(SNAPPFOOD_URL, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "fa-IR,fa;q=0.9,en;q=0.8"
    },
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error("HTTP " + res.status + " از اسنپ‌فود");
  return await res.text();
}

function commitAndPush() {
  const run = (args) => execFileSync("git", args, { cwd: ROOT, stdio: "inherit" });
  run(["commit", "--only", "-m", "sync: به‌روزرسانی قیمت و موجودی از اسنپ‌فود", "--", "data/prices.json"]);
  run(["push"]);
}

async function main() {
  const args = process.argv.slice(2);
  const fileArg = args.find((a) => a.startsWith("--file="));
  const shouldCommit = args.includes("--commit");
  const dump = args.includes("--dump");
  const dryRun = args.includes("--dry-run");
  if (shouldCommit && (fileArg || dryRun)) throw new Error("--commit فقط برای منوی زنده و بدون --dry-run مجاز است.");

  let html;
  if (fileArg) {
    const p = path.resolve(ROOT, fileArg.slice("--file=".length));
    html = fs.readFileSync(p, "utf8");
    console.log("[sync] از فایل محلی خوانده شد: " + p);
  } else {
    console.log("[sync] در حال دریافت صفحه‌ی زنده از اسنپ‌فود...");
    html = await fetchLive();
  }

  const nameMap = JSON.parse(fs.readFileSync(MAP_PATH, "utf8")).map;
  const { found, errors, lines } = extractItems(html, nameMap);

  if (dump) {
    fs.writeFileSync(DEBUG_PATH, lines.join("\n"), "utf8");
    console.log("[sync] " + lines.length + " خط در build/sync-debug-lines.txt ذخیره شد.");
  }

  const allIds = Array.from(new Set(Object.values(nameMap)));
  const missingIds = allIds.filter((id) => !found[id]);
  if (missingIds.length) errors.push("کارت معتبر پیدا نشد: " + missingIds.join(", "));
  if (!allIds.length || errors.length) {
    throw new Error("اطلاعات کامل و قطعی نیست؛ فایل قیمت تغییر نکرد. " + errors.join(" | "));
  }

  const current = JSON.parse(fs.readFileSync(PRICES_PATH, "utf8"));
  const nextItems = Object.assign({}, current.items);
  let changed = false;

  for (const id of Object.keys(found)) {
    const prev = nextItems[id] || { price: null, available: true, stock: null };
    const next = {
      price: found[id].price !== undefined ? found[id].price : prev.price,
      available: found[id].available,
      stock: found[id].stock
    };
    if (JSON.stringify(prev) !== JSON.stringify(next)) changed = true;
    nextItems[id] = next;
  }

  if (dryRun) {
    console.log(JSON.stringify({ changed, previous: current.items, proposed: nextItems }, null, 2));
    return;
  }

  if (!changed) {
    console.log("[sync] چیزی نسبت به دفعه‌ی قبل تغییر نکرده — data/prices.json دست‌نخورده ماند.");
    return;
  }

  const out = { updatedAt: new Date().toISOString(), source: "snappfood", items: nextItems };
  const tempPath = PRICES_PATH + "." + process.pid + ".tmp";
  try {
    fs.writeFileSync(tempPath, JSON.stringify(out, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
    fs.renameSync(tempPath, PRICES_PATH);
  } finally {
    fs.rmSync(tempPath, { force: true });
  }
  console.log("[sync] data/prices.json به‌روزرسانی شد.");

  if (shouldCommit) {
    console.log("[sync] در حال commit و push...");
    commitAndPush();
    console.log("[sync] push شد؛ چند ثانیه‌ی دیگر گیت‌هاب‌پیجز آپدیت می‌شود.");
  }
}

main().catch((err) => {
  console.error("[sync] خطا: " + err.message);
  process.exitCode = 1;
});
