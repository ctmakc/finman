// services/receiptReader.js — read one receipt photo for the transaction form (owner 05.12).
//
// readReceipt({ buffer, mime, categories, today }) -> {
//   engine: 'vision' | 'tesseract', merchant, date, currency, subtotal, tax, total,
//   items: [{ name, qty, price, category }], category, ms }
//
// The instance AI (STATEMENT_AI_PROVIDER, Google Gemini — already paid for) reads the photo;
// when it is not configured, busy or returns nothing usable, local tesseract reads it.
// Nothing about the photo is written on the server: the caller only journals that a read
// happened (for the daily cap). `categories` are the person's own category names: the model
// picks one per line from that list so the lines can be spread across categories.
'use strict';

const platform = require('../lib/ai/provider');
const ocr = require('./ocrService');
const money = require('../lib/money');

let logger;
try { logger = require('../lib/logger'); } catch (_) { logger = { info() {}, warn() {}, error() {} }; }

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function sniffMime(buf, given) {
  if (buf && buf.length >= 12) {
    if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  }
  return IMAGE_MIMES.has(given) ? given : null;
}

function visionReady() {
  try {
    const p = process.env.STATEMENT_AI_PROVIDER || undefined;
    return platform.isConfigured(p) && ['google', 'gemini-oauth'].includes(platform.describe(p).provider);
  } catch (_) { return false; }
}

function prompt(categories, today) {
  const cats = (categories || []).filter(Boolean).slice(0, 80);
  return [
    'This is a photo of a purchase receipt (store, restaurant, gas station, online order).',
    'Read it and answer with ONLY one JSON object, no markdown, with these keys:',
    '"merchant": store or business name as printed at the top (short, e.g. "Walmart", "Costco Wholesale"), or null;',
    '"date_printed": the purchase date exactly as printed on the receipt (e.g. "09/08/21"), or null;',
    '"date": the same date as YYYY-MM-DD, or null. US and Canadian receipts print MM/DD/YY; today is ' + today + ', a receipt is never in the future;',
    '"currency": ISO 4217 code (CAD, USD, EUR, UAH...) from symbols, tax names (HST/GST/PST/QST = CAD) or address; null if unknown;',
    '"subtotal": number or null; "tax": total of all tax lines (number) or null; "total": the final amount paid (number) or null;',
    '"items": array of purchased lines {"name": short readable product name, "qty": number or null, "price": the line amount (number, negative for discounts/coupons/instant savings)}.',
    'Do not list subtotal, tax, total, payment, change, card or loyalty lines as items.',
    cats.length
      ? '"category" on each item and at the top level: the best fitting name from this list, exactly as written: ' + JSON.stringify(cats) + '.'
      : '"category" on each item and at the top level: one word such as groceries, household, clothing, electronics, restaurants, fuel, health, other.',
    'Never invent values: use null for anything not visible.',
  ].join('\n');
}

function num(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return money.round(v);
  if (typeof v === 'string' && v.trim()) {
    const n = ocr.parseAmount(v);
    return Number.isFinite(n) ? money.round(n) : null;
  }
  return null;
}

function pickCategory(v, categories) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const s = v.trim();
  if (!categories || !categories.length) return s.slice(0, 60);
  const hit = categories.find((c) => c.toLowerCase() === s.toLowerCase());
  return hit || null;
}

// A model reads the printed date reliably, so an old receipt (shoebox, last year's taxes) keeps
// its date: any real calendar date from 10 years back up to tomorrow (in the person's time).
function calendarDate(y, mo, d, now) {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  const iso = dt.toISOString().slice(0, 10);
  const t = now instanceof Date ? now : new Date();
  const max = new Date(t.getTime() + 36 * 3600 * 1000).toISOString().slice(0, 10);
  const min = `${t.getUTCFullYear() - 10}-01-01`;
  return iso >= min && iso <= max ? iso : null;
}

// "09/08/21", "9-8-2021", "08.09.2021": the first two numbers swap meaning by country. When one of
// them is above 12 the order is clear; otherwise US/Canadian dollars mean MM/DD, anything else DD/MM.
// Year-first dates ("2021/09/08") are YYYY/MM/DD.
function printedDate(raw, currency, now) {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  let m = t.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})\b/);
  if (m) return calendarDate(+m[1], +m[2], +m[3], now);
  m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})\b/);
  if (!m) return null;
  const a = +m[1]; const b = +m[2];
  let y = +m[3];
  if (m[3].length === 2) y += 2000;
  let mo; let d;
  if (a > 12 && b <= 12) { d = a; mo = b; } else if (b > 12 && a <= 12) { mo = a; d = b; } else if (['USD', 'CAD', null].includes(currency || null)) { mo = a; d = b; } else { d = a; mo = b; }
  return calendarDate(y, mo, d, now);
}

function parseJson(text) {
  if (!text) return null;
  let raw = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(raw.slice(a, b + 1)); } catch (_) { return null; }
}

function normalize(obj, { categories, now }) {
  if (!obj || typeof obj !== 'object') return null;
  const items = Array.isArray(obj.items) ? obj.items
    .filter((it) => it && typeof it === 'object' && typeof it.name === 'string' && it.name.trim())
    .slice(0, 200)
    .map((it) => ({
      name: it.name.trim().replace(/\s{2,}/g, ' ').slice(0, 120),
      qty: num(it.qty),
      price: num(it.price),
      category: pickCategory(it.category, categories),
    })) : [];
  let currency = null;
  if (typeof obj.currency === 'string' && /^[a-z]{3}$/i.test(obj.currency.trim())) currency = obj.currency.trim().toUpperCase();
  // The printed date decides the day/month order, not the model (it flipped 09/08/21 to August once).
  let date = printedDate(obj.date_printed, currency, now);
  if (!date && typeof obj.date === 'string') {
    const m = obj.date.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    date = m ? calendarDate(+m[1], +m[2], +m[3], now) : ocr.detectDate(obj.date, now);
  }
  const merchant = typeof obj.merchant === 'string' && obj.merchant.trim() ? obj.merchant.trim().replace(/\s{2,}/g, ' ').slice(0, 80) : null;
  let total = num(obj.total);
  if (total !== null) total = Math.abs(total);
  return {
    merchant, date, currency,
    subtotal: num(obj.subtotal), tax: num(obj.tax), total,
    items,
    category: pickCategory(obj.category, categories),
  };
}

async function readWithVision(buffer, mime, ctx) {
  const p = process.env.STATEMENT_AI_PROVIDER || undefined;
  // The light model reads a receipt in ~2 s (the stronger vision model took ~50 s on the same
  // Walmart photo with the same answer); the stronger one is the second try.
  const first = process.env.RECEIPT_AI_MODEL || process.env.STATEMENT_AI_MODEL || undefined;
  const strong = process.env.STATEMENT_AI_VISION_MODEL || undefined;
  const models = strong && strong !== first ? [first, strong] : [first];
  const parts = [{ text: prompt(ctx.categories, ctx.today) }, { mime, data: buffer.toString('base64') }];
  for (const model of models) {
    try {
      const r = await platform.generate({ parts, json: true, maxTokens: 8192, provider: p, model, timeout: 60000 });
      const out = normalize(parseJson(r && r.text), ctx);
      if (out && (out.total !== null || out.merchant)) return { ...out, engine: 'vision', model: (r && r.model) || model || null };
      logger.warn({ model }, 'Receipt read: model answer had no total or merchant');
    } catch (e) {
      logger.warn({ model, err: e && e.message }, 'Receipt read: model failed');
    }
  }
  return null;
}

async function readWithTesseract(buffer, ctx) {
  const r = await ocr.processImage(buffer, { vision: false, now: ctx.now });
  if (!r || r.ocr_status !== 'completed') return null;
  const total = r.total_amount === null || r.total_amount === undefined ? null : Math.abs(r.total_amount);
  // Plain OCR also turns card numbers, ids and payment lines into «items»: keep lines priced
  // below the total and drop payment / count lines.
  const items = (r.items || [])
    .map((it) => ({ name: String(it.name || '').slice(0, 120), qty: null, price: num(it.price), category: null }))
    .filter((it) => it.price !== null && Math.abs(it.price) < (total || 100000) && !/\b(visa|master|debit|tend|change|ref|aid|terminal|items sold|id)\b|#/i.test(it.name));
  return {
    engine: 'tesseract', model: null,
    merchant: r.merchant || null, date: r.receipt_date || null, currency: r.currency || null,
    subtotal: null, tax: null, total,
    items, category: null,
  };
}

async function readReceipt({ buffer, mime, categories, today, now = new Date() } = {}) {
  const t0 = Date.now();
  const type = sniffMime(buffer, mime);
  if (!type) {
    const e = new Error('Only JPEG, PNG or WEBP photos can be read');
    e.code = 'RECEIPT_NOT_IMAGE'; e.status = 415; throw e;
  }
  const cats = Array.isArray(categories) ? categories.map((c) => String(c || '').trim().slice(0, 60)).filter(Boolean) : [];
  const ctx = { categories: cats, today: today || new Date().toISOString().slice(0, 10), now };
  let out = null;
  if (visionReady()) out = await readWithVision(buffer, type, ctx);
  if (!out) out = await readWithTesseract(buffer, ctx);
  if (!out) {
    const e = new Error('Could not read the receipt. Fill in the fields yourself; the photo will still be attached.');
    e.code = 'RECEIPT_UNREADABLE'; e.status = 422; throw e;
  }
  if (!out.category) {
    const guess = ocr.categorizeReceipt([out.merchant || '', ...out.items.map((i) => i.name)].join('\n'));
    out.category = cats.length ? pickCategory(guess, cats) : guess;
  }
  return { ...out, ms: Date.now() - t0 };
}

module.exports = { readReceipt, normalize, parseJson, prompt, visionReady, sniffMime, printedDate };
