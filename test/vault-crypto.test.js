/** @jest-environment node */
const C = require('../public/js/vault/crypto');

describe('Finman Vault crypto', () => {
  jest.setTimeout(30000);
  test('password → master → authToken/KEK; wrap/unwrap; wrong password fails', async () => {
    const salt = C.newSalt();
    const m1 = await C.deriveMaster('correct horse', salt, C.DEFAULT_PARAMS);
    const m2 = await C.deriveMaster('correct horse', salt, C.DEFAULT_PARAMS);
    expect(C.hex(m1)).toBe(C.hex(m2));
    const tok = await C.authToken(m1);
    expect(tok).toMatch(/^fm1\$[0-9a-f]{64}$/);
    const vk = C.newVaultKey();
    const kek = await C.kekFromMaster(m1);
    expect(C.hex(kek)).not.toBe(tok.slice(4));
    const w = await C.wrap(kek, vk, C.wrapAad(7, 'pw'));
    expect(C.hex(await C.unwrap(kek, w, C.wrapAad(7, 'pw')))).toBe(C.hex(vk));
    const bad = await C.kekFromMaster(await C.deriveMaster('wrong', salt, C.DEFAULT_PARAMS));
    await expect(C.unwrap(bad, w, C.wrapAad(7, 'pw'))).rejects.toMatchObject({ code: 'BAD_KEY' });
    // обёртка привязана к пользователю
    await expect(C.unwrap(kek, w, C.wrapAad(8, 'pw'))).rejects.toMatchObject({ code: 'BAD_KEY' });
  });
  test('login scheme: a failed request never turns into «send the raw password»', async () => {
    const answer = (status, body) => ({ ok: status < 300, status, json: async () => body });
    const run = (list) => { let n = 0; const f = jest.fn(async () => { const x = list[Math.min(n++, list.length - 1)]; if (x instanceof Error) throw x; return x; }); return [f, C.loginScheme('a@b.c', f, 0)]; };
    for (const bad of [answer(503), answer(500), new TypeError('Failed to fetch'), answer(200, {}), answer(200, { kdf: 'fm1' })]) {
      const [f, p] = run([bad]);
      await expect(p).rejects.toMatchObject({ code: 'PRELOGIN_FAILED' });
      expect(f).toHaveBeenCalledTimes(3);
    }
    const [once, limited] = run([answer(429)]);
    await expect(limited).rejects.toMatchObject({ code: 'PRELOGIN_FAILED', status: 429 });
    expect(once).toHaveBeenCalledTimes(1);
    expect(await run([answer(503), answer(200, { kdf: 'fm1', salt: 's', params: {} })])[1]).toMatchObject({ kdf: 'fm1' });
    expect(await run([answer(200, { kdf: 'legacy', salt: null })])[1]).toMatchObject({ kdf: 'legacy' });
  });
  test('recovery key text roundtrip and unwrap', async () => {
    const rk = C.newRecoveryKey();
    expect(rk.text).toMatch(/^FM1-([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/);
    const parsed = C.parseRecoveryKey(rk.text.toLowerCase().replace(/-/g, ' '));
    expect(C.hex(parsed)).toBe(C.hex(rk.bytes));
    const vk = C.newVaultKey();
    const w = await C.wrap(await C.kekFromRecovery(rk.bytes), vk, C.wrapAad(1, 'rc'));
    const back = await C.unwrap(await C.kekFromRecovery(parsed), w, C.wrapAad(1, 'rc'));
    expect(C.hex(back)).toBe(C.hex(vk));
    expect(() => C.parseRecoveryKey('FM1-ABCD')).toThrow();
  });
  test('vault blob encrypt/decrypt, tamper detection, no plaintext inside', async () => {
    const vk = C.newVaultKey();
    const plain = new TextEncoder().encode('SQLite format 3\0 Groceries 123.45 '.repeat(200));
    const blob = await C.encryptVault(vk, plain, 5);
    expect(Buffer.from(blob).toString('latin1')).not.toMatch(/Groceries|SQLite/);
    expect(Buffer.from(await C.decryptVault(vk, blob, 5)).equals(Buffer.from(plain))).toBe(true);
    const t = blob.slice(); t[40] ^= 1;
    await expect(C.decryptVault(vk, t, 5)).rejects.toThrow();
    await expect(C.decryptVault(vk, blob, 6)).rejects.toThrow();
  });
  test('weak KDF params from server are refused', async () => {
    await expect(C.deriveMaster('x', C.newSalt(), { alg: 'argon2id', m: 8, t: 1, p: 1, len: 32 })).rejects.toThrow(/weak/);
  });
});

test('passwords everybody tries first are refused, ordinary ones are not', () => {
  const { commonPassword } = require('../public/js/vault/crypto');
  for (const p of ['password', 'Password', 'aaaaaaaa', '12345678', '87654321', '12121212', 'qwerty123', 'abcdefgh']) expect([p, commonPassword(p)]).toEqual([p, true]);
  for (const p of ['correct horse', 'Pw-17979-x9', 'mypassword7', '19840617', 'kotik-na-okne']) expect([p, commonPassword(p)]).toEqual([p, false]);
});
