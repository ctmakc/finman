// test/receipt-photo.test.js — receipt photo in the transaction form (owner 05.12, migration 040).
// Read with consent (nothing stored), attach the receipt, the transaction carries receipt_id,
// one receipt feeds several transactions (split), photos: ciphertext only for vault accounts.
'use strict';

const jwt = require('jsonwebtoken');
const { makeApp } = require('./helpers/app');

const auth = (t) => ({ Authorization: `Bearer ${t}` });
// 1x1 white JPEG
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');

let ctx; let db; let reader; let acc;

beforeAll(async () => {
  ctx = await makeApp();
  db = require('../db/database');
  reader = require('../services/receiptReader');
  const a = await ctx.request.post('/api/accounts').set(auth(ctx.token)).send({ name: 'Visa', currency: 'CAD', balance: 0 });
  expect(a.status).toBe(201);
  acc = a.body.id;
});
afterAll(async () => { jest.restoreAllMocks(); if (ctx) await ctx.close(); });

const READING = {
  engine: 'vision', model: 'test', merchant: 'Walmart', date: '2026-12-03', currency: 'CAD',
  subtotal: 20, tax: 2.6, total: 22.6, category: 'Groceries', ms: 900,
  items: [{ name: 'Bananas', qty: null, price: 2, category: 'Groceries' }, { name: 'Paper towels', qty: 1, price: 18, category: 'Household' }],
};

describe('POST /api/receipts/read', () => {
  test('refused without consent; nothing is read', async () => {
    const spy = jest.spyOn(reader, 'readReceipt');
    const r = await ctx.request.post('/api/receipts/read').set(auth(ctx.token)).attach('file', JPEG, 'r.jpg');
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('RECEIPT_CONSENT');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('with consent: the reading comes back, no receipt row is written', async () => {
    const spy = jest.spyOn(reader, 'readReceipt').mockResolvedValue(READING);
    const before = await db.get('SELECT COUNT(*) AS n FROM receipts');
    const r = await ctx.request.post('/api/receipts/read').set(auth(ctx.token))
      .attach('file', JPEG, 'r.jpg').field('consent', '1').field('categories', JSON.stringify(['Groceries', 'Household'])).field('today', '2026-12-05');
    expect(r.status).toBe(200);
    expect(r.body.reading).toMatchObject({ merchant: 'Walmart', total: 22.6, date: '2026-12-03' });
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ categories: ['Groceries', 'Household'], today: '2026-12-05' }));
    const after = await db.get('SELECT COUNT(*) AS n FROM receipts');
    expect(after.n).toBe(before.n);
    spy.mockRestore();
  });

  test('the browser engine sends /read to the server, keeps /attach local', () => {
    const routes = require('../engine/routes');
    expect(routes.isLocal('POST', '/api/receipts/read')).toBe(false);
    expect(routes.isLocal('POST', '/api/receipts/attach')).toBe(true);
    expect(routes.isLocal('PUT', '/api/vault/files/abcdefghijklmnop')).toBe(false);
  });
});

describe('receiptReader', () => {
  test('normalize: categories only from the person\'s list, total positive, future date dropped', () => {
    const out = reader.normalize({
      merchant: ' Costco  Wholesale ', date: '2099-01-01', total: '-45.10', tax: 5.1, currency: 'cad',
      items: [{ name: 'KS Water', price: 4.99, category: 'groceries' }, { name: 'TPD/1234', price: -2, category: 'Pets' }, { price: 1 }],
      category: 'Groceries',
    }, { categories: ['Groceries', 'Household'], now: new Date('2026-12-05T12:00:00Z') });
    expect(out.merchant).toBe('Costco Wholesale');
    expect(out.date).toBeNull();
    expect(out.total).toBe(45.1);
    expect(out.currency).toBe('CAD');
    expect(out.items).toEqual([
      { name: 'KS Water', qty: null, price: 4.99, category: 'Groceries' },
      { name: 'TPD/1234', qty: null, price: -2, category: null },
    ]);
  });

  test('without the instance AI the photo goes to tesseract; unreadable -> 422 code', async () => {
    const ocr = require('../services/ocrService');
    const spy = jest.spyOn(ocr, 'processImage').mockResolvedValue({ ocr_status: 'failed', items: [] });
    await expect(reader.readReceipt({ buffer: JPEG, mime: 'image/jpeg' })).rejects.toMatchObject({ code: 'RECEIPT_UNREADABLE', status: 422 });
    spy.mockResolvedValue({ ocr_status: 'completed', merchant: 'METRO', total_amount: 12.5, receipt_date: '2026-12-01', currency: 'CAD', items: [{ name: 'Milk', price: 4.5 }] });
    const r = await reader.readReceipt({ buffer: JPEG, mime: 'image/jpeg' });
    expect(r).toMatchObject({ engine: 'tesseract', merchant: 'METRO', total: 12.5, date: '2026-12-01' });
    spy.mockRestore();
  });

  test('not an image -> 415', async () => {
    await expect(reader.readReceipt({ buffer: Buffer.from('%PDF-1.4 hello world'), mime: 'application/pdf' })).rejects.toMatchObject({ status: 415 });
  });
});

describe('attach + transaction', () => {
  let receiptId; let fileId;

  test('legacy account: the plain photo is stored and read back', async () => {
    fileId = 'f_' + 'a'.repeat(20);
    const put = await ctx.request.put(`/api/vault/files/${fileId}`).set(auth(ctx.token)).set('Content-Type', 'application/octet-stream').send(JPEG);
    expect(put.status).toBe(201);
    expect(put.body).toMatchObject({ encrypted: false, size: JPEG.length });
    const get = await ctx.request.get(`/api/vault/files/${fileId}`).set(auth(ctx.token)).buffer(true).parse((res, cb) => { const b = []; res.on('data', (c) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))); });
    expect(get.status).toBe(200);
    expect(Buffer.compare(get.body, JPEG)).toBe(0);
  });

  test('attach saves the receipt row with lines, tax and thumbnail', async () => {
    const r = await ctx.request.post('/api/receipts/attach').set(auth(ctx.token)).send({
      file_id: fileId, thumb: 'data:image/jpeg;base64,' + JPEG.toString('base64'), merchant: 'Walmart', supplier: 'Walmart',
      total_amount: 22.6, tax_amount: 2.6, subtotal: 20, currency: 'cad', receipt_date: '2026-12-03', category: 'Groceries',
      items: READING.items, ocr_engine: 'vision',
    });
    expect(r.status).toBe(201);
    receiptId = r.body.id;
    const row = await db.get('SELECT * FROM receipts WHERE id = ?', [receiptId]);
    expect(row).toMatchObject({ file_id: fileId, merchant: 'Walmart', supplier: 'Walmart', tax_amount: 2.6, subtotal: 20, currency: 'CAD', ocr_engine: 'vision', receipt_date: '2026-12-03' });
    expect(JSON.parse(row.items)).toHaveLength(2);
  });

  test('attach without a photo is refused; a bad file id is refused', async () => {
    expect((await ctx.request.post('/api/receipts/attach').set(auth(ctx.token)).send({ merchant: 'X' })).status).toBe(400);
    expect((await ctx.request.post('/api/receipts/attach').set(auth(ctx.token)).send({ file_id: '../etc' })).status).toBe(400);
  });

  test('the transaction keeps receipt_id; the corrected amount is saved', async () => {
    const c = await ctx.request.post('/api/transactions').set(auth(ctx.token)).send({
      accountId: acc, type: 'expense', amount: -21.6, date: '2026-12-03', category: 'Groceries', description: 'Walmart', receiptId,
    });
    expect(c.status).toBe(201);
    expect(c.body.receipt_id).toBe(receiptId);
    const g = await ctx.request.get(`/api/transactions/${c.body.id}`).set(auth(ctx.token));
    const tx = g.body.data || g.body;
    expect(tx.receipt_id).toBe(receiptId);
    expect(Number(tx.amount)).toBe(-21.6);
    const row = await db.get('SELECT transaction_id, is_processed FROM receipts WHERE id = ?', [receiptId]);
    expect(row.transaction_id).toBe(c.body.id);
    expect(row.is_processed).toBe(1);
    const list = await ctx.request.get('/api/transactions').set(auth(ctx.token));
    const arr = Array.isArray(list.body) ? list.body : (list.body.data || list.body.transactions);
    expect(arr.find((t) => t.id === c.body.id).receipt_id).toBe(receiptId);
  });

  test('split: a second transaction on the same receipt keeps the first link on the receipt row', async () => {
    const first = (await db.get('SELECT transaction_id FROM receipts WHERE id = ?', [receiptId])).transaction_id;
    const c = await ctx.request.post('/api/transactions').set(auth(ctx.token)).send({
      accountId: acc, type: 'expense', amount: -1, date: '2026-12-03', category: 'Household', description: 'Walmart', receiptId,
    });
    expect(c.status).toBe(201);
    expect(c.body.receipt_id).toBe(receiptId);
    expect((await db.get('SELECT transaction_id FROM receipts WHERE id = ?', [receiptId])).transaction_id).toBe(first);
    const n = await db.get('SELECT COUNT(*) AS n FROM transactions WHERE receipt_id = ?', [receiptId]);
    expect(n.n).toBe(2);
  });

  test('attach a receipt to an existing transaction, detach with null, foreign receipt -> 404', async () => {
    const c = await ctx.request.post('/api/transactions').set(auth(ctx.token)).send({ accountId: acc, type: 'expense', amount: -5, date: '2026-12-04', description: 'Bank row' });
    const u = await ctx.request.put(`/api/transactions/${c.body.id}`).set(auth(ctx.token)).send({ receiptId });
    expect(u.status).toBe(200);
    expect(u.body.receipt_id).toBe(receiptId);
    const d = await ctx.request.put(`/api/transactions/${c.body.id}`).set(auth(ctx.token)).send({ receiptId: null });
    expect(d.body.receipt_id).toBeNull();
    const other = await db.run('INSERT INTO users (username, email, password) VALUES (?, ?, ?)', ['rcpt_o', 'rcpt_o@example.com', 'x']);
    const foreign = await db.run("INSERT INTO receipts (user_id, merchant) VALUES (?, 'Other')", [other.id]);
    const f = await ctx.request.put(`/api/transactions/${c.body.id}`).set(auth(ctx.token)).send({ receiptId: foreign.id });
    expect(f.status).toBe(404);
  });
});

describe('/api/vault/files for a vault account', () => {
  let tok; let uid;
  beforeAll(async () => {
    const config = require('../config/config');
    const r = await db.run('INSERT INTO users (username, email, password) VALUES (?, ?, ?)', ['rcpt_v', 'rcpt_v@example.com', 'x']);
    uid = r.id;
    tok = jwt.sign({ id: uid, tv: 0 }, config.jwtSecret, { expiresIn: '1h' });
    await db.run('INSERT INTO user_vaults (user_id, version, blob, size) VALUES (?, 1, ?, 4)', [uid, Buffer.from('FMV1')]);
  });

  test('a plain photo is refused; ciphertext is kept and only its owner reads it', async () => {
    const plain = await ctx.request.put('/api/vault/files/' + 'b'.repeat(24)).set(auth(tok)).set('Content-Type', 'application/octet-stream').send(JPEG);
    expect(plain.status).toBe(400);
    expect(plain.body.code).toBe('NOT_ENCRYPTED');
    const C = require('../public/js/vault/crypto.js');
    const key = C.newVaultKey();
    const id = 'c'.repeat(24);
    const sealed = Buffer.from(await C.encryptFile(key, new Uint8Array(JPEG), uid, id));
    const put = await ctx.request.put('/api/vault/files/' + id).set(auth(tok)).set('Content-Type', 'application/octet-stream').send(sealed);
    expect(put.status).toBe(201);
    expect(put.body.encrypted).toBe(true);
    const row = await db.get('SELECT blob FROM user_files WHERE id = ?', [id]);
    expect(Buffer.from(row.blob).includes(JPEG.subarray(0, 16))).toBe(false);
    const back = Buffer.from(await C.decryptFile(key, new Uint8Array(row.blob), uid, id));
    expect(Buffer.compare(back, JPEG)).toBe(0);
    // Someone else: not found; and cannot overwrite the id.
    expect((await ctx.request.get('/api/vault/files/' + id).set(auth(ctx.token))).status).toBe(404);
    const over = await ctx.request.put('/api/vault/files/' + id).set(auth(ctx.token)).set('Content-Type', 'application/octet-stream').send(JPEG);
    expect(over.status).toBe(409);
  });

  test('account deletion removes the photos', async () => {
    const { deleteUserData } = require('../services/accountDeletion');
    await deleteUserData(uid);
    const n = await db.get('SELECT COUNT(*) AS n FROM user_files WHERE user_id = ?', [uid]);
    expect(n.n).toBe(0);
  });
});
