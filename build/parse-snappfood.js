"use strict";

// Conservative HTML extraction: only explicit card containers are eligible.
// Unknown or ambiguous markup must be checked against a saved, rendered menu.
const CARD_TAG = /^(article|li)$/;
const VOID_TAG = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;
const OMIT_TAG = /^(script|style|template|noscript|del|s|strike)$/;

function normalize(value) {
  return String(value)
    .replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (original, entity) => {
      const n = entity[0].toLowerCase() === "x" ? parseInt(entity.slice(1), 16) : Number(entity);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : original;
    })
    .replace(/&(?:nbsp|zwnj|lrm|rlm);/gi, " ")
    .replace(/[\u200c\u200d]/g, " ")
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[۰-۹٠-٩]/g, d => String(d.charCodeAt(0) & 0xf))
    .replace(/\s+/g, " ").trim();
}

function extractItems(html, nameMap) {
  const aliases = new Map();
  for (const [name, id] of Object.entries(nameMap)) {
    const key = normalize(name);
    if (aliases.has(key) && aliases.get(key) !== id) throw new Error("نام تکراری در نگاشت: " + name);
    aliases.set(key, id);
  }

  const root = { tag: "", parts: [], omit: false };
  const stack = [root];
  const cards = [];
  const tokens = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?[a-z][\w:-]*(?:"[^"]*"|'[^']*'|[^'"<>])*?>|[^<]+/gi;

  for (const [token] of html.matchAll(tokens)) {
    const parent = stack.at(-1);
    if (/^<!--|^<(?:script|style)\b/i.test(token)) continue;
    if (token[0] !== "<") {
      if (!parent.omit) parent.parts.push(token);
      continue;
    }
    const match = token.match(/^<(\/?)([\w:-]+)/);
    if (!match) continue;
    const [, end, raw] = match;
    const tag = raw.toLowerCase();
    if (end) {
      const idx = stack.findLastIndex(node => node.tag === tag);
      if (idx < 1) continue;
      // Do not treat malformed/unclosed candidate elements as trusted cards.
      const node = stack[idx];
      if (idx === stack.length - 1) {
        if (node.card && !node.omit) cards.push(node);
        else if (!node.omit) stack[idx - 1].parts.push(node);
      }
      stack.length = idx;
    } else if (!VOID_TAG.test(tag) && !/\/\s*>$/.test(token)) {
      const attributes = token.slice(match[0].length, -1);
      const card = CARD_TAG.test(tag)
        || /\sdata-product-id\s*=/i.test(attributes)
        || /\sdata-testid\s*=\s*(?:"(?:product|menu-item|food)-card"|'(?:product|menu-item|food)-card')/i.test(attributes);
      stack.push({ tag, card, omit: parent.omit || OMIT_TAG.test(tag)
        || /\s(?:hidden(?:\s|=|$)|aria-hidden\s*=\s*["']true["'])/i.test(attributes), parts: [] });
    }
  }

  function flatten(node, ids) {
    const text = normalize(node.parts.map(p => typeof p === "string" ? p : flatten(p, ids)).join(" "));
    if (aliases.has(text)) ids.add(aliases.get(text));
    return text;
  }

  const found = Object.create(null);
  const errors = [];
  const lines = [];
  for (const card of cards) {
    const ids = new Set();
    const text = flatten(card, ids);
    lines.push(text);
    if (!ids.size) continue;
    if (ids.size !== 1) {
      errors.push("چند نام محصول در یک کارت: " + [...ids].join(", "));
      continue;
    }
    const [id] = ids;
    const prices = [...new Set([...text.matchAll(/(?:^|[^\d.,٬٫+-])(\d[\d,٬]*)\s*تومان/g)]
      .map(m => Number(m[1].replace(/[,٬]/g, ""))))];
    const soldOut = /ناموجود|تمام\s*شد|موجود\s*نیست/.test(text);
    const stockText = text.match(/موجودی\s*[:：]?\s*(\d{1,3})(?!\d)/);
    const stock = stockText ? Number(stockText[1]) : null;
    const available = !soldOut && stock !== 0;
    if (prices.length > 1 || prices.some(p => !Number.isSafeInteger(p) || p <= 0)
      || (available && prices.length !== 1) || (soldOut && stock > 0)) {
      errors.push("قیمت یا موجودی مبهم: " + id);
      continue;
    }
    const item = { price: prices[0], available, stock };
    if (found[id] && JSON.stringify(found[id]) !== JSON.stringify(item)) {
      errors.push("کارت‌های تکراری ناسازگار: " + id);
      continue;
    }
    found[id] = item;
  }
  return { found, errors, lines };
}

module.exports = { extractItems };
