// public/js/vault/crypto.js — криптография Finman Vault (docs/E2E-ENCRYPTION.md §3).
// Работает в браузере (WebCrypto + hash-wasm argon2id из /vendor/hash-wasm/) и в
// Node 22 (globalThis.crypto.subtle + require('hash-wasm')) — тесты и MCP по согласию.
// Ключи и пароль из этого модуля на сервер не уходят: наружу идут только
// authToken (вместо пароля), обёртки ключа (wrapped_*) и шифротекст сейфа.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(true);
  else root.FMCrypto = factory(false);
})(typeof self !== 'undefined' ? self : this, function (isNode) {
  'use strict';
  const subtle = globalThis.crypto.subtle;
  const te = new TextEncoder();
  const td = new TextDecoder();

  const DEFAULT_PARAMS = { alg: 'argon2id', m: 65536, t: 3, p: 1, len: 32 };
  const MAGIC = te.encode('FMV1');

  function argon2id() {
    if (isNode) return require('hash-wasm').argon2id;
    const hw = globalThis.hashwasm;
    if (!hw || !hw.argon2id) throw new Error('argon2 library not loaded');
    return hw.argon2id;
  }

  // ---- кодеки ---------------------------------------------------------------
  function b64(bytes) {
    let s = '';
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(str) {
    const s = atob(String(str));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function hex(bytes) {
    return Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  function randomBytes(n) {
    const b = new Uint8Array(n);
    globalThis.crypto.getRandomValues(b);
    return b;
  }
  function concat(...parts) {
    const len = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  // ---- вывод ключей -----------------------------------------------------------
  function parseParams(params) {
    let p = params;
    if (typeof p === 'string') { try { p = JSON.parse(p); } catch (_) { p = null; } }
    p = Object.assign({}, DEFAULT_PARAMS, p || {});
    if (p.alg !== 'argon2id') throw new Error('Unsupported KDF ' + p.alg);
    // Нижние границы: сервер не может «ослабить» KDF подменой параметров.
    if (p.m < 19456 || p.t < 2 || p.len !== 32) throw new Error('KDF parameters too weak');
    return p;
  }

  async function deriveMaster(password, saltB64, params) {
    const p = parseParams(params);
    const out = await argon2id()({
      password: String(password),
      salt: unb64(saltB64),
      parallelism: p.p,
      iterations: p.t,
      memorySize: p.m,
      hashLength: p.len,
      outputType: 'binary',
    });
    return new Uint8Array(out);
  }

  async function hkdf(ikm, info, len = 32) {
    const base = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    const bits = await subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode(info) }, base, len * 8);
    return new Uint8Array(bits);
  }

  async function authToken(master) {
    return 'fm1$' + hex(await hkdf(master, 'finman/auth/v1'));
  }
  const kekFromMaster = (master) => hkdf(master, 'finman/kek/v1');
  const kekFromRecovery = (rk) => hkdf(rk, 'finman/recovery/v1');
  const kekFromGrant = (secret) => hkdf(secret, 'finman/grant/v1');

  // ---- AES-256-GCM ------------------------------------------------------------
  async function aesKey(raw, usages = ['encrypt', 'decrypt']) {
    return subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, usages);
  }
  async function seal(keyBytes, plain, aad) {
    const iv = randomBytes(12);
    const key = keyBytes instanceof Uint8Array ? await aesKey(keyBytes) : keyBytes;
    const ct = new Uint8Array(await subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, plain));
    return { iv, ct };
  }
  async function open(keyBytes, iv, ct, aad) {
    const key = keyBytes instanceof Uint8Array ? await aesKey(keyBytes) : keyBytes;
    return new Uint8Array(await subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, ct));
  }

  // Обёртка ключа сейфа: "w1.<iv>.<ct>" (base64).
  async function wrap(kek, vaultKey, aad) {
    const { iv, ct } = await seal(kek, vaultKey, aad);
    return 'w1.' + b64(iv) + '.' + b64(ct);
  }
  async function unwrap(kek, wrapped, aad) {
    const parts = String(wrapped || '').split('.');
    if (parts.length !== 3 || parts[0] !== 'w1') throw new Error('Bad key wrap');
    try {
      return await open(kek, unb64(parts[1]), unb64(parts[2]), aad);
    } catch (_) {
      const e = new Error('Wrong password or key');
      e.code = 'BAD_KEY';
      throw e;
    }
  }
  const wrapAad = (userId, kind) => `finman-wrap:v1:${userId}:${kind}`;
  const blobAad = (userId) => `finman-vault:v1:${userId}`;

  // ---- сжатие (gzip через CompressionStream, есть в браузерах и Node 18+) ------
  async function pipe(bytes, stream) {
    const s = new Blob([bytes]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  const gzip = (b) => pipe(b, new CompressionStream('gzip'));
  const gunzip = (b) => pipe(b, new DecompressionStream('gzip'));

  // Сейф: "FMV1" | iv(12) | AES-GCM(vaultKey, gzip(sqlite bytes)).
  async function encryptVault(vaultKey, sqliteBytes, userId) {
    const { iv, ct } = await seal(vaultKey, await gzip(sqliteBytes), blobAad(userId));
    return concat(MAGIC, iv, ct);
  }
  async function decryptVault(vaultKey, blob, userId) {
    const b = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
    for (let i = 0; i < 4; i++) if (b[i] !== MAGIC[i]) throw new Error('Not a Finman vault');
    const plain = await open(vaultKey, b.subarray(4, 16), b.subarray(16), blobAad(userId));
    return gunzip(plain);
  }

  // Файл (фото чека, 05.12): "FMF1" | iv(12) | AES-GCM(vaultKey, bytes), AAD привязан к
  // пользователю и id файла — подменить фото одного чека другим на сервере нельзя.
  const FILE_MAGIC = new Uint8Array([0x46, 0x4d, 0x46, 0x31]);
  const fileAad = (userId, fileId) => `finman-file:v1:${userId}:${fileId}`;
  async function encryptFile(vaultKey, bytes, userId, fileId) {
    const { iv, ct } = await seal(vaultKey, bytes, fileAad(userId, fileId));
    return concat(FILE_MAGIC, iv, ct);
  }
  async function decryptFile(vaultKey, blob, userId, fileId) {
    const b = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
    for (let i = 0; i < 4; i++) if (b[i] !== FILE_MAGIC[i]) throw new Error('Not a Finman file');
    return open(vaultKey, b.subarray(4, 16), b.subarray(16), fileAad(userId, fileId));
  }

  // Семья (22.12): документ одного участника — "FMD1" | iv(12) | AES-GCM(familyKey, gzip(JSON)).
  // AAD привязан к семье и автору: сервер не может выдать документ одного человека за другого.
  const DOC_MAGIC = te.encode('FMD1');
  const familyDocAad = (spaceId, userId) => `finman-family-doc:v1:${spaceId}:${userId}`;
  const inviteAad = (inviteId) => `finman-family-invite:v1:${inviteId}`;
  const kekFromInvite = (secret) => hkdf(secret, 'finman/family-invite/v1');
  // A new family key for one member: ephemeral ECDH P-256 to their public key -> HKDF -> AES-GCM.
  // "b1.<ephemeral public>.<iv>.<ct>". The private half is stored as pkcs8 wrapped with the vault key.
  const EC = { name: 'ECDH', namedCurve: 'P-256' };
  const boxAad = (spaceId, userId, epoch) => `finman-family-box:v1:${spaceId}:${userId}:${epoch}`;
  const newFamilyPair = async () => new Uint8Array(await subtle.exportKey('pkcs8', (await subtle.generateKey(EC, true, ['deriveBits'])).privateKey));
  async function familyPub(pkcs8) {
    const j = await subtle.exportKey('jwk', await subtle.importKey('pkcs8', pkcs8, EC, true, ['deriveBits']));
    const part = (s) => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
    return b64(concat(new Uint8Array([4]), part(j.x), part(j.y)));
  }
  async function boxKek(privateKey, pubB64) {
    const pub = await subtle.importKey('raw', unb64(pubB64), EC, false, []);
    return hkdf(new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: pub }, privateKey, 256)), 'finman/family-box/v1');
  }
  async function sealFamilyKey(pubB64, familyKey, aad) {
    const eph = await subtle.generateKey(EC, true, ['deriveBits']);
    const w = await wrap(await boxKek(eph.privateKey, pubB64), familyKey, aad);
    return 'b1.' + b64(new Uint8Array(await subtle.exportKey('raw', eph.publicKey))) + w.slice(2);
  }
  async function openFamilyKey(pkcs8, box, aad) {
    const p = String(box || '').split('.');
    if (p.length !== 4 || p[0] !== 'b1') throw new Error('Bad key box');
    const priv = await subtle.importKey('pkcs8', pkcs8, EC, false, ['deriveBits']);
    return unwrap(await boxKek(priv, p[1]), ['w1', p[2], p[3]].join('.'), aad);
  }
  // The password locks the data itself, so the first guesses of any attacker are refused.
  const COMMON = new Set(('password password1 password12 password123 passw0rd p@ssw0rd p@ssword qwertyui qwerty12 qwerty123 qwertyuiop 1q2w3e4r 1qaz2wsx '
    + 'abc12345 abcd1234 a1b2c3d4 iloveyou sunshine princess football baseball superman welcome1 letmein1 admin123 administrator trustno1 whatever changeme '
    + 'starwars computer internet finman123 finmanfinman').split(' '));
  function commonPassword(value) {
    const p = String(value || '').toLowerCase();
    if (COMMON.has(p) || /^(.)\1*$/.test(p) || /^(\d{2,4})\1+$/.test(p)) return true;
    return '01234567890123456789'.includes(p) || '98765432109876543210'.includes(p) || 'abcdefghijklmnopqrstuvwxyz'.includes(p);
  }
  async function sealFamilyDoc(familyKey, obj, spaceId, userId) {
    const { iv, ct } = await seal(familyKey, await gzip(te.encode(JSON.stringify(obj))), familyDocAad(spaceId, userId));
    return concat(DOC_MAGIC, iv, ct);
  }
  async function openFamilyDoc(familyKey, blob, spaceId, userId) {
    const b = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
    for (let i = 0; i < 4; i++) if (b[i] !== DOC_MAGIC[i]) throw new Error('Not a family document');
    return JSON.parse(td.decode(await gunzip(await open(familyKey, b.subarray(4, 16), b.subarray(16), familyDocAad(spaceId, userId)))));
  }

  // ---- ключ восстановления: FM1-XXXX-… (Crockford base32, 256 бит) -------------
  const ALPH = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  function toB32(bytes) {
    let bits = 0, val = 0, out = '';
    for (const x of bytes) {
      val = (val << 8) | x; bits += 8;
      while (bits >= 5) { out += ALPH[(val >>> (bits - 5)) & 31]; bits -= 5; }
    }
    if (bits > 0) out += ALPH[(val << (5 - bits)) & 31];
    return out;
  }
  function fromB32(str) {
    const clean = String(str).toUpperCase().replace(/^FM1-?/, '').replace(/[\s-]/g, '')
      .replace(/[IL]/g, '1').replace(/O/g, '0');
    let bits = 0, val = 0;
    const out = [];
    for (const ch of clean) {
      const i = ALPH.indexOf(ch);
      if (i < 0) throw Object.assign(new Error('Recovery key has a wrong character'), { code: 'BAD_RECOVERY' });
      val = (val << 5) | i; bits += 5;
      if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
    }
    if (out.length !== 32) throw Object.assign(new Error('Recovery key is incomplete'), { code: 'BAD_RECOVERY' });
    return new Uint8Array(out);
  }
  function newRecoveryKey() {
    const bytes = randomBytes(32);
    const s = toB32(bytes);
    return { bytes, text: 'FM1-' + s.match(/.{1,4}/g).join('-') };
  }

  // How this login derives its password. The raw password may leave the browser only when the server
  // clearly says «legacy» (an account from before encryption). A failed request used to count as
  // legacy, so on a 503 the password itself went to /api/auth/login (22.12). Now: two retries, then stop.
  async function loginScheme(identifier, doFetch, waitMs = 500) {
    let status = 0;
    for (let i = 0; i < 3; i += 1) {
      if (i) await new Promise((ok) => setTimeout(ok, waitMs * i));
      try {
        const r = await doFetch('/api/auth/prelogin', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(/@/.test(identifier) ? { email: identifier } : { username: identifier }),
        });
        status = r.ok ? 0 : r.status; // a broken answer with 200 is not «HTTP 200» to the person
        if (r.ok) {
          const pre = await r.json();
          if (pre && (pre.kdf === 'legacy' || (pre.kdf === 'fm1' && pre.salt))) return pre;
        } else if (r.status < 500) break;
      } catch (_) { status = 0; }
    }
    throw Object.assign(new Error('Could not sign in. Please check your connection and try again.'), { code: 'PRELOGIN_FAILED', status });
  }

  return {
    DEFAULT_PARAMS, loginScheme, b64, unb64, hex, randomBytes,
    deriveMaster, hkdf, authToken, kekFromMaster, kekFromRecovery, kekFromGrant,
    wrap, unwrap, wrapAad, blobAad, encryptVault, decryptVault, encryptFile, decryptFile,
    commonPassword, newFamilyPair, familyPub, sealFamilyKey, openFamilyKey, boxAad,
    sealFamilyDoc, openFamilyDoc, inviteAad, kekFromInvite,
    newRecoveryKey, parseRecoveryKey: fromB32, gzip, gunzip,
    newSalt: () => b64(randomBytes(16)),
    newVaultKey: () => randomBytes(32),
  };
});
