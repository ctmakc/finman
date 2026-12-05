// test/vault-helpers.test.js — pure helpers around Finman Vault and friends:
//   services/vault.js        isAuthToken, isWrap, isSalt, normalizeParams (KDF floor), fakeSalt
//   services/appHandoff.js   isValidNonce, hashNonce
//   services/mcp/vaultGrant.js  withSecret / secretOf, isLocalTool
//   services/mcp/pdfDrop.js  seal (AES-256-GCM blob format), blobOf (id check + expiry)
// The modules open the database on require, so a fresh temp DB from makeApp() is used.
const crypto = require('crypto');
const { makeApp } = require('./helpers/app');

let ctx;
let vault;
let handoff;
let vaultGrant;
let pdfDrop;
let config;
const savedPublicUrl = process.env.APP_PUBLIC_URL;

beforeAll(async () => {
  delete process.env.APP_PUBLIC_URL; // pdfDrop links use the default public URL
  ctx = await makeApp();
  vault = require('../services/vault');
  handoff = require('../services/appHandoff');
  vaultGrant = require('../services/mcp/vaultGrant');
  pdfDrop = require('../services/mcp/pdfDrop');
  config = require('../config/config');
});
afterAll(async () => {
  if (savedPublicUrl !== undefined) process.env.APP_PUBLIC_URL = savedPublicUrl;
  if (ctx) await ctx.close();
});

const HEX64 = 'a'.repeat(32) + '0123456789abcdef'.repeat(2);

describe('vault.isAuthToken', () => {
  test('fm1$ + 64 lowercase hex', () => {
    expect(vault.isAuthToken('fm1$' + HEX64)).toBe(true);
  });
  test('anything else is refused', () => {
    for (const s of [
      'fm1$' + HEX64.toUpperCase(), 'fm1$' + HEX64.slice(1), 'fm1$' + HEX64 + '0', 'fm2$' + HEX64, 'FM1$' + HEX64,
      HEX64, 'fm1$' + 'g'.repeat(64), ' fm1$' + HEX64, 'fm1$' + HEX64 + '\n', '', null, undefined, 42, ['fm1$' + HEX64],
    ]) expect([s, vault.isAuthToken(s)]).toEqual([s, false]);
  });
});

describe('vault.isWrap', () => {
  const iv = Buffer.alloc(12, 7).toString('base64'); // 16 chars
  const ct = Buffer.alloc(48, 9).toString('base64'); // 64 chars
  test('w1.<iv>.<ct> in base64 or base64url', () => {
    expect(vault.isWrap(`w1.${iv}.${ct}`)).toBe(true);
    expect(vault.isWrap(`w1.${Buffer.alloc(12, 250).toString('base64url')}.${Buffer.alloc(48, 251).toString('base64url')}`)).toBe(true);
  });
  test('length limits on both parts', () => {
    expect(vault.isWrap(`w1.${'A'.repeat(8)}.${'B'.repeat(16)}`)).toBe(true);
    expect(vault.isWrap(`w1.${'A'.repeat(7)}.${ct}`)).toBe(false);
    expect(vault.isWrap(`w1.${'A'.repeat(65)}.${ct}`)).toBe(false);
    expect(vault.isWrap(`w1.${iv}.${'B'.repeat(15)}`)).toBe(false);
    expect(vault.isWrap(`w1.${iv}.${'B'.repeat(256)}`)).toBe(true);
    expect(vault.isWrap(`w1.${iv}.${'B'.repeat(257)}`)).toBe(false);
  });
  test('wrong version, separators or characters', () => {
    for (const s of [`w2.${iv}.${ct}`, `${iv}.${ct}`, `w1.${iv}`, `w1.${iv}.${ct}.x`, `w1.${iv}.${ct.slice(0, 20)}!${ct.slice(21)}`, `w1.${iv}.${ct} `, `w1:${iv}:${ct}`, null, 1]) {
      expect([s, vault.isWrap(s)]).toEqual([s, false]);
    }
  });
});

describe('vault.isSalt', () => {
  test('16 bytes in standard base64, with or without padding', () => {
    const s = crypto.randomBytes(16).toString('base64');
    expect(s).toHaveLength(24);
    expect(vault.isSalt(s)).toBe(true);
    expect(vault.isSalt(s.replace(/==$/, ''))).toBe(true);
  });
  test('other lengths and alphabets are refused', () => {
    for (const s of [
      crypto.randomBytes(15).toString('base64'), crypto.randomBytes(17).toString('base64'), crypto.randomBytes(32).toString('base64'),
      'A'.repeat(21), 'A'.repeat(23), 'A'.repeat(22) + '=', '-'.repeat(22), '_'.repeat(22), 'A'.repeat(22) + '==\n', '', null, {},
    ]) expect([s, vault.isSalt(s)]).toEqual([s, false]);
  });
});

describe('vault.normalizeParams (nobody may weaken the KDF)', () => {
  const ok = { alg: 'argon2id', m: 65536, t: 3, p: 1, len: 32 };

  test('canonical JSON from an object or a JSON string; extra keys dropped, numeric strings coerced', () => {
    expect(vault.normalizeParams(ok)).toBe('{"alg":"argon2id","m":65536,"t":3,"p":1,"len":32}');
    expect(vault.normalizeParams(JSON.stringify({ len: 32, p: 1, t: 3, m: 65536, alg: 'argon2id' }))).toBe(vault.DEFAULT_PARAMS_JSON);
    expect(vault.normalizeParams({ ...ok, m: '65536', salt: 'x', evil: true })).toBe(vault.DEFAULT_PARAMS_JSON);
  });

  test('the floor and ceiling are inclusive', () => {
    expect(JSON.parse(vault.normalizeParams({ ...ok, m: 19456, t: 2, p: 1 }))).toEqual({ ...ok, m: 19456, t: 2, p: 1 });
    expect(JSON.parse(vault.normalizeParams({ ...ok, m: 1048576, t: 20, p: 16 }))).toEqual({ ...ok, m: 1048576, t: 20, p: 16 });
  });

  test('weaker or absurd parameters are refused', () => {
    for (const bad of [
      { ...ok, alg: 'argon2i' }, { ...ok, alg: 'pbkdf2' }, { ...ok, alg: undefined },
      { ...ok, m: 19455 }, { ...ok, m: 1048577 }, { ...ok, t: 1 }, { ...ok, t: 21 }, { ...ok, p: 0 }, { ...ok, p: 17 },
      { ...ok, len: 16 }, { ...ok, len: 64 }, { ...ok, m: 65536.5 }, { ...ok, t: '3x' }, { ...ok, m: null }, { ...ok, t: Infinity },
    ]) expect([bad, vault.normalizeParams(bad)]).toEqual([bad, null]);
  });

  test('non-objects and broken JSON are refused', () => {
    for (const bad of [null, undefined, '', '{', 'null', '42', 42, true]) expect([bad, vault.normalizeParams(bad)]).toEqual([bad, null]);
  });

  test('DEFAULT_PARAMS pass their own check and are frozen', () => {
    expect(vault.normalizeParams(vault.DEFAULT_PARAMS)).toBe(vault.DEFAULT_PARAMS_JSON);
    expect(Object.isFrozen(vault.DEFAULT_PARAMS)).toBe(true);
  });
});

describe('vault.fakeSalt (unknown login gets a stable salt)', () => {
  test('HMAC-SHA256(jwtSecret, "finman-prelogin:" + trimmed lowercase login), first 16 bytes, base64', () => {
    const want = crypto.createHmac('sha256', String(config.jwtSecret)).update('finman-prelogin:ghost@example.com').digest().subarray(0, 16).toString('base64');
    expect(vault.fakeSalt('ghost@example.com')).toBe(want);
  });
  test('looks like a real salt and is stable across case and spaces', () => {
    const s = vault.fakeSalt('Ghost@Example.com');
    expect(vault.isSalt(s)).toBe(true);
    expect(vault.fakeSalt('  ghost@example.COM ')).toBe(s);
    expect(vault.fakeSalt('ghost@example.com')).toBe(s);
  });
  test('different logins give different salts; empty input does not throw', () => {
    expect(vault.fakeSalt('a@example.com')).not.toBe(vault.fakeSalt('b@example.com'));
    expect(vault.isSalt(vault.fakeSalt(undefined))).toBe(true);
    expect(vault.fakeSalt(undefined)).toBe(vault.fakeSalt(''));
  });
});

describe('appHandoff.isValidNonce / hashNonce', () => {
  test('exactly 64 lowercase hex chars', () => {
    expect(handoff.isValidNonce(crypto.randomBytes(32).toString('hex'))).toBe(true);
    for (const s of [HEX64.toUpperCase(), HEX64.slice(1), HEX64 + 'a', 'z' + HEX64.slice(1), HEX64 + '\n', '', null, undefined, 123, [HEX64]]) {
      expect([s, handoff.isValidNonce(s)]).toEqual([s, false]);
    }
  });
  test('hashNonce is sha256 hex (FIPS 180 "abc" vector)', () => {
    expect(handoff.hashNonce('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const h = handoff.hashNonce(HEX64);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toBe(HEX64);
  });
});

describe('vaultGrant.withSecret / secretOf (grant secret rides inside the OAuth token)', () => {
  const secret = crypto.randomBytes(32).toString('base64url'); // 43 chars
  test('round trip', () => {
    expect(secret).toHaveLength(43);
    const tok = vaultGrant.withSecret('finman_oat_abc', secret);
    expect(tok).toBe(`finman_oat_abc.v.${secret}`);
    expect(vaultGrant.secretOf(tok)).toBe(secret);
  });
  test('no secret -> token unchanged, secretOf null', () => {
    expect(vaultGrant.withSecret('finman_oat_abc', undefined)).toBe('finman_oat_abc');
    expect(vaultGrant.withSecret('finman_oat_abc', '')).toBe('finman_oat_abc');
    expect(vaultGrant.secretOf('finman_oat_abc')).toBeNull();
    expect(vaultGrant.secretOf(undefined)).toBeNull();
    expect(vaultGrant.secretOf('')).toBeNull();
  });
  test('the LAST ".v." separates the secret', () => {
    expect(vaultGrant.secretOf(`a.v.b.v.${secret}`)).toBe(secret);
  });
  test('a suffix that is not a 43-char base64url secret is ignored', () => {
    for (const bad of [secret.slice(1), secret + 'A', secret.slice(0, 42) + '+', secret.slice(0, 42) + '=', `${secret}.x`]) {
      expect([bad, vaultGrant.secretOf(`finman_oat_abc.v.${bad}`)]).toEqual([bad, null]);
    }
  });
});

describe('vaultGrant.isLocalTool', () => {
  test('vault data tools run in the engine', () => {
    for (const n of ['list_accounts', 'list_transactions', 'add_transaction', 'delete_transaction', 'create_invoice', 'get_invoice_pdf', 'record_payment']) {
      expect([n, vaultGrant.isLocalTool(n)]).toEqual([n, true]);
    }
  });
  test('unknown names are not local', () => {
    for (const n of ['drop_database', '', undefined, 'LIST_ACCOUNTS', 'list_accounts ']) expect([n, vaultGrant.isLocalTool(n)]).toEqual([n, false]);
  });
});

describe('pdfDrop.seal / blobOf', () => {
  // payload = u16 name length | name | pdf; blob = "FMP1" | iv(12) | ciphertext | tag(16), AAD = "FMP1"
  function open(key, blob) {
    expect(blob.subarray(0, 4).toString()).toBe('FMP1');
    const iv = blob.subarray(4, 16);
    const tag = blob.subarray(blob.length - 16);
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAAD(Buffer.from('FMP1'));
    d.setAuthTag(tag);
    const plain = Buffer.concat([d.update(blob.subarray(16, blob.length - 16)), d.final()]);
    const n = plain.readUInt16BE(0);
    return { name: plain.subarray(2, 2 + n).toString('utf8'), pdf: plain.subarray(2 + n) };
  }
  const key = crypto.randomBytes(32);
  const pdf = Buffer.from('%PDF-1.7\n%test\n');

  test('format and round trip, unicode file name', () => {
    const blob = pdfDrop.seal(key, 'Счёт №7.pdf', pdf);
    const name = Buffer.from('Счёт №7.pdf');
    expect(blob.length).toBe(4 + 12 + (2 + name.length + pdf.length) + 16);
    expect(open(key, blob)).toEqual({ name: 'Счёт №7.pdf', pdf });
  });

  test('the plaintext is not in the blob, and every seal uses a fresh IV', () => {
    const a = pdfDrop.seal(key, 'invoice-secret-name.pdf', pdf);
    const b = pdfDrop.seal(key, 'invoice-secret-name.pdf', pdf);
    expect(a.includes(Buffer.from('invoice-secret-name'))).toBe(false);
    expect(a.includes(Buffer.from('%PDF'))).toBe(false);
    expect(a.subarray(4, 16).equals(b.subarray(4, 16))).toBe(false);
  });

  test('default name, 120-char cap', () => {
    expect(open(key, pdfDrop.seal(key, undefined, pdf)).name).toBe('invoice.pdf');
    expect(open(key, pdfDrop.seal(key, 'n'.repeat(500), pdf)).name).toBe('n'.repeat(120));
  });

  test('a wrong key or a flipped byte fails authentication', () => {
    const blob = pdfDrop.seal(key, 'a.pdf', pdf);
    expect(() => open(crypto.randomBytes(32), blob)).toThrow();
    const t = Buffer.from(blob); t[20] ^= 1;
    expect(() => open(key, t)).toThrow();
  });

  test('a key of the wrong size is refused', () => {
    expect(() => pdfDrop.seal(crypto.randomBytes(16), 'a.pdf', pdf)).toThrow();
  });

  test('blobOf: malformed ids are rejected before the database', async () => {
    for (const id of [undefined, '', 'short', 'a'.repeat(21), 'a'.repeat(41), "aaaaaaaaaaaaaaaaaaaaaa' OR 1=1 --", '../../../../etc/passwd/xx', 'a'.repeat(22) + '.']) {
      expect([id, await pdfDrop.blobOf(id)]).toEqual([id, null]);
    }
  });

  test('blobOf: create -> stored ciphertext opens with the key from the #fragment; unknown and expired ids give null', async () => {
    const link = await pdfDrop.create(ctx.userId, { buffer: pdf, filename: 'INV-7.pdf' });
    const m = link.match(/^https:\/\/app\.finman\.money\/p\/([A-Za-z0-9_-]{24})#([A-Za-z0-9_-]{43})$/);
    expect(m).not.toBeNull();
    const blob = await pdfDrop.blobOf(m[1]);
    expect(Buffer.isBuffer(blob)).toBe(true);
    expect(open(Buffer.from(m[2], 'base64url'), blob)).toEqual({ name: 'INV-7.pdf', pdf });

    expect(await pdfDrop.blobOf('A'.repeat(24))).toBeNull();

    const db = require('../db/database');
    await db.run("UPDATE mcp_pdf_drops SET expires_at = datetime('now', '-1 minute') WHERE id = ?", [m[1]]);
    expect(await pdfDrop.blobOf(m[1])).toBeNull();
  });
});
