// test/receipt-link-unit.test.js — lib/receiptLink called directly: how a request body names a
// receipt (link / unlink / leave alone), linking only one's own receipts, the receipt row going
// away with its last transaction, and deleting a receipt. test/receipt-photo.test.js walks the
// same flows over HTTP with photos; this file pins the edge cases of the helpers themselves.
'use strict';

const { makeApp } = require('./helpers/app');

describe('receiptLink.receiptIdOf: what the body asks for', () => {
  let ctx; let receiptIdOf;
  beforeAll(async () => {
    ctx = await makeApp(); // lib/receiptLink requires the database module
    ({ receiptIdOf } = require('../lib/receiptLink'));
  });
  afterAll(async () => { if (ctx) await ctx.close(); });

  test('no body, or no receipt field: leave the link alone (undefined)', () => {
    expect(receiptIdOf(undefined)).toBeUndefined();
    expect(receiptIdOf(null)).toBeUndefined();
    expect(receiptIdOf({})).toBeUndefined();
    expect(receiptIdOf({ amount: 5 })).toBeUndefined();
  });

  test('null, empty string or 0: unlink (null)', () => {
    expect(receiptIdOf({ receiptId: null })).toBeNull();
    expect(receiptIdOf({ receiptId: '' })).toBeNull();
    expect(receiptIdOf({ receiptId: 0 })).toBeNull();
    expect(receiptIdOf({ receipt_id: null })).toBeNull();
  });

  test('a positive id, as a number or a string, in either spelling', () => {
    expect(receiptIdOf({ receiptId: 7 })).toBe(7);
    expect(receiptIdOf({ receiptId: '12' })).toBe(12);
    expect(receiptIdOf({ receipt_id: 3 })).toBe(3);
  });

  test('camelCase wins over snake_case when both are sent', () => {
    expect(receiptIdOf({ receiptId: 5, receipt_id: 9 })).toBe(5);
    expect(receiptIdOf({ receiptId: null, receipt_id: 9 })).toBeNull();
  });

  test('anything else is ignored rather than guessed', () => {
    expect(receiptIdOf({ receiptId: -4 })).toBeUndefined();
    expect(receiptIdOf({ receiptId: 'abc' })).toBeUndefined();
    expect(receiptIdOf({ receiptId: {} })).toBeUndefined();
    expect(receiptIdOf({ receiptId: Number.NaN })).toBeUndefined();
  });
});

describe('receiptLink: link, release, delete', () => {
  let ctx; let db; let rl; let uid; let other; let acc; let otherAcc;
  const newTx = (user, account, rid = null) => db.run(
    `INSERT INTO transactions (user_id, account_id, date, description, amount, type, receipt_id) VALUES (?, ?, '2026-12-01', 'Costco', -10, 'expense', ?)`,
    [user, account, rid]
  ).then((r) => r.id);
  const newReceipt = (user, fileId = null) => db.run(
    `INSERT INTO receipts (user_id, merchant, total_amount, file_id) VALUES (?, 'Costco', 10, ?)`,
    [user, fileId]
  ).then((r) => r.id);
  const receiptRow = (id) => db.get('SELECT * FROM receipts WHERE id = ?', [id]);
  const txReceipt = async (id) => (await db.get('SELECT receipt_id FROM transactions WHERE id = ?', [id])).receipt_id;

  beforeAll(async () => {
    ctx = await makeApp();
    db = require('../db/database');
    rl = require('../lib/receiptLink');
    uid = ctx.userId;
    other = (await db.run(`INSERT INTO users (username, email, password, full_name) VALUES ('o', 'o@example.test', 'x', 'O')`)).id;
    acc = (await db.run(`INSERT INTO accounts (user_id, name, currency, balance) VALUES (?, 'a', 'CAD', 0)`, [uid])).id;
    otherAcc = (await db.run(`INSERT INTO accounts (user_id, name, currency, balance) VALUES (?, 'b', 'CAD', 0)`, [other])).id;
  });
  afterAll(async () => { if (ctx) await ctx.close(); });

  test('undefined does nothing; null unlinks', async () => {
    const r = await newReceipt(uid);
    const t = await newTx(uid, acc, r);
    expect(await rl.linkReceipt(uid, t, undefined)).toBeUndefined();
    expect(await txReceipt(t)).toBe(r);
    expect(await rl.linkReceipt(uid, t, null)).toBeNull();
    expect(await txReceipt(t)).toBeNull();
  });

  test('linking marks the receipt processed and remembers the first transaction only', async () => {
    const r = await newReceipt(uid);
    const t1 = await newTx(uid, acc);
    const t2 = await newTx(uid, acc);
    expect(await rl.linkReceipt(uid, t1, r)).toBe(r);
    expect(await receiptRow(r)).toMatchObject({ transaction_id: t1, is_processed: 1 });
    expect(await rl.linkReceipt(uid, t2, r)).toBe(r);
    expect(await txReceipt(t2)).toBe(r);
    expect((await receiptRow(r)).transaction_id).toBe(t1);
  });

  test('another person\'s receipt cannot be linked: 404 RECEIPT_NOT_FOUND, nothing changes', async () => {
    const theirs = await newReceipt(other);
    const t = await newTx(uid, acc);
    await expect(rl.linkReceipt(uid, t, theirs)).rejects.toMatchObject({ status: 404, code: 'RECEIPT_NOT_FOUND' });
    expect(await txReceipt(t)).toBeNull();
    expect((await receiptRow(theirs)).transaction_id).toBeNull();
  });

  test('linking never touches another person\'s transaction', async () => {
    const mine = await newReceipt(uid);
    const theirTx = await newTx(other, otherAcc);
    await rl.linkReceipt(uid, theirTx, mine);
    expect(await txReceipt(theirTx)).toBeNull();
  });

  test('release: kept while a transaction still points at it; goes with the last one, photo id back', async () => {
    const r = await newReceipt(uid, 'file-abc');
    const t1 = await newTx(uid, acc, r);
    const t2 = await newTx(uid, acc, r);
    await db.run('DELETE FROM transactions WHERE id = ?', [t1]);
    expect(await rl.releaseReceipt(uid, r)).toBeNull();
    expect(await receiptRow(r)).toBeTruthy();
    await db.run('DELETE FROM transactions WHERE id = ?', [t2]);
    expect(await rl.releaseReceipt(uid, String(r))).toBe('file-abc');
    expect(await receiptRow(r)).toBeUndefined();
  });

  test('release: a receipt without a photo goes and returns null; bad ids and others\' receipts are left alone', async () => {
    const r = await newReceipt(uid);
    expect(await rl.releaseReceipt(uid, r)).toBeNull();
    expect(await receiptRow(r)).toBeUndefined();

    for (const bad of [null, undefined, '', 0, -1, 'abc']) {
      expect(await rl.releaseReceipt(uid, bad)).toBeNull();
    }
    const theirs = await newReceipt(other, 'their-file');
    expect(await rl.releaseReceipt(uid, theirs)).toBeNull();
    expect(await receiptRow(theirs)).toBeTruthy();
  });

  test('delete: the receipt goes, its transactions stay unlinked, the photo id comes back', async () => {
    const r = await newReceipt(uid, 'file-del');
    const t1 = await newTx(uid, acc, r);
    const t2 = await newTx(uid, acc, r);
    expect(await rl.deleteReceipt(uid, r)).toEqual({ deleted: true, file_id: 'file-del' });
    expect(await receiptRow(r)).toBeUndefined();
    expect(await txReceipt(t1)).toBeNull();
    expect(await txReceipt(t2)).toBeNull();
    expect(await db.get('SELECT id FROM transactions WHERE id = ?', [t1])).toBeTruthy();
  });

  test('delete: someone else\'s receipt or a missing one is not deleted', async () => {
    const theirs = await newReceipt(other, 'their-photo');
    const theirTx = await newTx(other, otherAcc, theirs);
    expect(await rl.deleteReceipt(uid, theirs)).toEqual({ deleted: false, file_id: null });
    expect(await receiptRow(theirs)).toBeTruthy();
    expect(await txReceipt(theirTx)).toBe(theirs);
    expect(await rl.deleteReceipt(uid, 999999)).toEqual({ deleted: false, file_id: null });
  });
});
