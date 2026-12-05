// test/tracking-helpers.test.js — pure helpers of services/tracker, services/growthMetrics
// and services/moneyMapService. tracker/moneyMapService import db/database, which opens
// a SQLite file at require time, so DATABASE_PATH points at a throwaway temp file first.
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tracking-helpers-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = path.join(TMP, 'finance.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-fixed';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret-fixed';

const tracker = require('../services/tracker');
const gm = require('../services/growthMetrics');
const mm = require('../services/moneyMapService');

afterAll(async () => {
  // Close the handle db/database opened at require time before removing its directory,
  // otherwise a late SQLITE_IOERR surfaces in whichever test file runs next.
  try { await require('../db/database').closeDatabase(); } catch (_) { /* ignore */ }
  fs.rmSync(TMP, { recursive: true, force: true });
});

const UA = {
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Safari/604.1',
  androidPhone: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
  androidTablet: 'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0 Mobile Safari/537.36',
  winEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0',
  winOpera: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 OPR/105.0',
  winChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
  macFirefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.0; rv:121.0) Gecko/20100101 Firefox/121.0',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0',
  chromeOS: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
};

describe('tracker.deviceFromUa', () => {
  test.each([
    ['iphoneSafari', 'iPhone · Safari · mobile'],
    ['iphoneChrome', 'iPhone · Chrome · mobile'],
    ['ipad', 'iPad · Safari · tablet'],
    ['androidPhone', 'Android · Chrome · mobile'],
    ['androidTablet', 'Android · Chrome · tablet'],
    ['samsung', 'Android · Samsung · mobile'],
    ['winEdge', 'Windows · Edge · desktop'],
    ['winOpera', 'Windows · Opera · desktop'],
    ['winChrome', 'Windows · Chrome · desktop'],
    ['macSafari', 'Mac · Safari · desktop'],
    ['macFirefox', 'Mac · Firefox · desktop'],
    ['linuxFirefox', 'Linux · Firefox · desktop'],
    ['chromeOS', 'ChromeOS · Chrome · desktop'],
  ])('%s -> %s', (key, expected) => {
    expect(tracker.deviceFromUa(UA[key])).toBe(expected);
  });

  test('Edge/Opera are not mistaken for Chrome even though their UA contains Chrome/', () => {
    expect(tracker.deviceFromUa(UA.winEdge)).not.toContain('Chrome');
    expect(tracker.deviceFromUa(UA.winOpera)).not.toContain('Chrome');
  });

  test('unknown agents fall back to "other"; empty UA -> null', () => {
    expect(tracker.deviceFromUa('curl/8.4.0')).toBe('other · other · desktop');
    expect(tracker.deviceFromUa('')).toBeNull();
    expect(tracker.deviceFromUa(null)).toBeNull();
    expect(tracker.deviceFromUa(undefined)).toBeNull();
  });
});

describe('tracker.clientIp', () => {
  test('prefers req.ip and strips the ::ffff: prefix', () => {
    expect(tracker.clientIp({ ip: '::ffff:203.0.113.5', socket: { remoteAddress: '10.0.0.1' } })).toBe('203.0.113.5');
  });

  test('falls back to socket.remoteAddress (trimmed)', () => {
    expect(tracker.clientIp({ socket: { remoteAddress: ' 198.51.100.7 ' } })).toBe('198.51.100.7');
    expect(tracker.clientIp({ ip: '', socket: { remoteAddress: '::1' } })).toBe('::1');
  });

  test('no request / no address -> ""', () => {
    expect(tracker.clientIp(null)).toBe('');
    expect(tracker.clientIp(undefined)).toBe('');
    expect(tracker.clientIp({})).toBe('');
    expect(tracker.clientIp({ socket: {} })).toBe('');
  });
});

describe('test-account detection (tracker.isTestEmail, growthMetrics.isTest)', () => {
  const cases = [
    ['bob@example.test', true],
    ['BOB@EXAMPLE.TEST', true],
    ['qa@sub.domain.test', true],
    ['anna+smoke@gmail.com', true],
    ['anna+smoke-2026@gmail.com', true],
    ['anna+SMOKE@gmail.com', true],
    ['bob@test.com', false], // .test must be the TLD
    ['bob@testing.io', false],
    ['x@a.test.com', false],
    ['smoke@gmail.com', false], // needs the +smoke tag
    ['anna+promo@gmail.com', false],
    ['a.test@gmail.com', false],
    ['', false],
    [null, false],
    [undefined, false],
  ];

  test.each(cases)('tracker.isTestEmail(%p) -> %p', (email, expected) => {
    expect(tracker.isTestEmail(email)).toBe(expected);
  });

  test.each(cases)('growthMetrics.isTest(%p) -> %p (same rule as the tracker)', (email, expected) => {
    expect(gm.isTest(email)).toBe(expected);
  });
});

describe('growthMetrics.sourceClass', () => {
  test.each([
    [{ utm_source: 'chatgpt.com' }, 'chatgpt'],
    [{ referrer: 'https://chat.openai.com/' }, 'chatgpt'],
    [{ referrer: 'https://www.perplexity.ai/' }, 'other_ai'],
    [{ site_referrer: 'https://claude.ai/' }, 'other_ai'],
    [{ source: 'gemini' }, 'other_ai'],
    [{ referrer: 'https://copilot.microsoft.com' }, 'other_ai'],
    [{ referrer: 'https://www.google.com/' }, 'google'],
    [{ utm_source: 'GOOGLE' }, 'google'],
    [{ referrer: 'https://www.bing.com/' }, 'other_search'],
    [{ referrer: 'https://duckduckgo.com/' }, 'other_search'],
    [{ referrer: 'https://search.yahoo.com/' }, 'other_search'],
    [{ site_referrer: 'https://finman.money/' }, 'site_no_referrer'],
    [{ utm_source: 'newsletter' }, 'direct_app'],
    [{}, 'direct_app'],
    [null, 'direct_app'],
    [undefined, 'direct_app'],
  ])('%p -> %s', (att, expected) => {
    expect(gm.sourceClass(att)).toBe(expected);
  });

  test('AI assistants take priority over search engines when several fields are set', () => {
    expect(gm.sourceClass({ utm_source: 'google', referrer: 'https://chatgpt.com/' })).toBe('chatgpt');
    // gemini.google.com is an AI assistant, not Google search.
    expect(gm.sourceClass({ referrer: 'https://gemini.google.com/' })).toBe('other_ai');
    // A site visitor who came from Google is counted as google, not "site, no referrer".
    expect(gm.sourceClass({ utm_source: 'finman.money', site_referrer: 'https://www.google.ca/' })).toBe('google');
  });
});

describe('growthMetrics.weekOf (ISO week starting Monday)', () => {
  test.each([
    ['2026-12-05', '2026-11-30'], // Saturday
    ['2026-12-06', '2026-11-30'], // Sunday belongs to the previous Monday
    ['2026-12-07', '2026-12-07'], // Monday is its own week start
    ['2026-12-07T23:59:00Z', '2026-12-07'], // timestamps use the date part only
    ['2026-12-07 08:00:00', '2026-12-07'], // SQLite DATETIME format
    ['2026-01-01', '2025-12-29'], // crosses a year boundary
    ['2027-01-03', '2026-12-28'],
    ['2024-03-01', '2024-02-26'], // leap February
  ])('weekOf(%s) -> %s', (input, expected) => {
    expect(gm.weekOf(input)).toBe(expected);
  });

  test('always returns a Monday', () => {
    for (let i = 0; i < 14; i += 1) {
      const d = new Date(Date.UTC(2026, 10, 20 + i)).toISOString().slice(0, 10);
      expect(new Date(gm.weekOf(d) + 'T00:00:00Z').getUTCDay()).toBe(1);
    }
  });
});

describe('moneyMapService.isOwnerPay', () => {
  test.each([
    'Owner Pay', "  owner's draw ", 'OWNER SALARY', 'salary to owner', 'Dividends', 'dividend', 'Draw',
    'Дивиденды', 'ЗАРПЛАТА СОБСТВЕННИКУ', 'вывод собственнику', 'Дивіденди', 'Виплата власнику',
  ])('%p counts as the owner paying themself', (cat) => {
    expect(mm.isOwnerPay(cat)).toBe(true);
  });

  test.each(['Salary', 'owner', 'draws', 'Payroll', 'Groceries', '', null, undefined])('%p is not owner pay', (cat) => {
    expect(mm.isOwnerPay(cat)).toBe(false);
  });
});

describe('moneyMapService.isUncategorised', () => {
  test.each([
    '', null, undefined, '   ', 'Other', '  UNCATEGORIZED ', 'Uncategorised',
    'Прочее', 'ІНШЕ', 'Без категории', 'без категорії',
  ])('%p is uncategorised', (cat) => {
    expect(mm.isUncategorised(cat)).toBe(true);
  });

  test.each(['Groceries', 'Others', 'Other income', 'Продукты'])('%p is a real category', (cat) => {
    expect(mm.isUncategorised(cat)).toBe(false);
  });
});
