// test/sanitize.test.js — lib/sanitize: anti-XSS escaping, control characters, file names.
const { escapeHtml, stripUnsafe, sanitizeFilename, toStr } = require('../lib/sanitize');

describe('lib/sanitize toStr', () => {
  test('null/undefined -> empty string, other values -> String()', () => {
    expect(toStr(null)).toBe('');
    expect(toStr(undefined)).toBe('');
    expect(toStr('abc')).toBe('abc');
    expect(toStr(0)).toBe('0');
    expect(toStr(12.5)).toBe('12.5');
    expect(toStr(false)).toBe('false');
    expect(toStr({})).toBe('[object Object]');
    expect(toStr(['a', 'b'])).toBe('a,b');
  });
});

describe('lib/sanitize escapeHtml', () => {
  test('escapes every HTML-sensitive character from the entity map', () => {
    expect(escapeHtml('&<>"\'/`=')).toBe('&amp;&lt;&gt;&quot;&#39;&#x2F;&#x60;&#x3D;');
  });

  test('neutralises a classic attribute-injection XSS payload', () => {
    const out = escapeHtml('<img src=x onerror="alert(1)">');
    expect(out).toBe('&lt;img src&#x3D;x onerror&#x3D;&quot;alert(1)&quot;&gt;');
    expect(out).not.toMatch(/[<>"=]/);
  });

  test('script tag cannot be closed or reopened after escaping', () => {
    const out = escapeHtml('</script><script>steal(document.cookie)</script>');
    expect(out).not.toContain('<');
    expect(out).not.toContain('/');
    expect(out).toBe('&lt;&#x2F;script&gt;&lt;script&gt;steal(document.cookie)&lt;&#x2F;script&gt;');
  });

  test('plain text and non-ASCII text pass through unchanged', () => {
    expect(escapeHtml('Groceries 42.50 CAD')).toBe('Groceries 42.50 CAD');
    expect(escapeHtml('Продукты — кофе ☕')).toBe('Продукты — кофе ☕');
  });

  test('is total: non-strings are stringified, null/undefined/"" -> ""', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml('')).toBe('');
    expect(escapeHtml(0)).toBe('0');
    expect(escapeHtml(false)).toBe('false');
  });

  test('applying twice double-escapes (documented: call once at the output boundary)', () => {
    expect(escapeHtml(escapeHtml('<'))).toBe('&amp;lt;');
  });
});

describe('lib/sanitize stripUnsafe', () => {
  test('tab/CR/LF become a single space; C0, DEL and C1 controls are removed; edges trimmed', () => {
    const input = '  a\u0000b\tc\r\nd\u007f\u0085e\u001b  ';
    expect(stripUnsafe(input)).toBe('ab c de');
  });

  test('log-injection: a forged second log line collapses onto one line', () => {
    const out = stripUnsafe('login ok\nuser=admin level=ERROR');
    expect(out).toBe('login ok user=admin level=ERROR');
    expect(out).not.toMatch(/[\r\n]/);
  });

  test('keeps printable Unicode (Cyrillic, emoji, NBSP-free text)', () => {
    expect(stripUnsafe('Зарплата за ноябрь 💰')).toBe('Зарплата за ноябрь 💰');
  });

  test('maxLength truncates only when it is a non-negative integer', () => {
    expect(stripUnsafe('abcdef', { maxLength: 3 })).toBe('abc');
    expect(stripUnsafe('abc', { maxLength: 0 })).toBe('');
    expect(stripUnsafe('abc', { maxLength: 10 })).toBe('abc');
    // Non-integer / negative limits are ignored.
    expect(stripUnsafe('abcdef', { maxLength: 2.5 })).toBe('abcdef');
    expect(stripUnsafe('abcdef', { maxLength: -1 })).toBe('abcdef');
    expect(stripUnsafe('abcdef', { maxLength: '3' })).toBe('abcdef');
  });

  test('truncation happens after trimming (leading spaces do not eat the budget)', () => {
    expect(stripUnsafe('     hello world', { maxLength: 5 })).toBe('hello');
  });

  test('does not HTML-escape (separate responsibility)', () => {
    expect(stripUnsafe('<b>x</b>')).toBe('<b>x</b>');
  });

  test('null/undefined -> "", numbers are stringified', () => {
    expect(stripUnsafe(null)).toBe('');
    expect(stripUnsafe(undefined)).toBe('');
    expect(stripUnsafe(42)).toBe('42');
    expect(stripUnsafe('\u0000\u0001')).toBe('');
  });
});

describe('lib/sanitize sanitizeFilename', () => {
  test('path traversal keeps only the last segment', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('/var/data/finance.db')).toBe('finance.db');
    expect(sanitizeFilename('C:\\Windows\\..\\evil.exe')).toBe('evil.exe');
    expect(sanitizeFilename('a/b\\c//d.csv')).toBe('d.csv');
  });

  test('a trailing separator leaves no file name at all', () => {
    expect(sanitizeFilename('uploads/')).toBe('');
    expect(sanitizeFilename('..')).toBe('');
    expect(sanitizeFilename('../')).toBe('');
  });

  test('leading dots are stripped (no hidden or ".." names)', () => {
    expect(sanitizeFilename('...hidden')).toBe('hidden');
    expect(sanitizeFilename('.env')).toBe('env');
  });

  test('runs of dots collapse to one', () => {
    expect(sanitizeFilename('a..b...pdf')).toBe('a.b.pdf');
  });

  test('characters outside [A-Za-z0-9_.- ] become "_" (one per run)', () => {
    expect(sanitizeFilename('my  file<>:|?*.pdf')).toBe('my  file_.pdf');
    expect(sanitizeFilename('report;rm -rf.csv')).toBe('report_rm -rf.csv');
  });

  test('control characters and newlines are removed before splitting', () => {
    expect(sanitizeFilename('statement\u0000.pdf')).toBe('statement.pdf');
    expect(sanitizeFilename('  bank\nexport.csv  ')).toBe('bank export.csv');
  });

  test('ordinary names are kept as-is', () => {
    expect(sanitizeFilename('Statement_2026-11.pdf')).toBe('Statement_2026-11.pdf');
  });

  test('result never contains a path separator or starts with a dot', () => {
    const nasty = ['../../../a', '..\\..\\b', '/.c', '....//d', 'e/../../.f', '\u0000/../g'];
    for (const n of nasty) {
      const out = sanitizeFilename(n);
      expect(out).not.toMatch(/[\\/]/);
      expect(out.startsWith('.')).toBe(false);
    }
  });

  test('null/undefined -> ""', () => {
    expect(sanitizeFilename(null)).toBe('');
    expect(sanitizeFilename(undefined)).toBe('');
  });
});
