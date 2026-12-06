// lib/receiptLink.js — attach a receipt to a transaction (owner 05.12: «the receipt stays attached
// to the transaction»). One receipt may feed several transactions (its lines spread across
// categories); receipts.transaction_id keeps the first one for the older Receipts page.
// Runs on the server for legacy accounts and inside the browser engine for vault accounts.
'use strict';

const { get, run } = require('../db/database');

function receiptIdOf(body) {
  if (!body) return undefined;
  const v = body.receiptId !== undefined ? body.receiptId : body.receipt_id;
  if (v === undefined) return undefined;
  if (v === null || v === '' || v === 0) return null;
  const n = parseInt(v, 10);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

// receiptId: number -> link, null -> unlink. Returns the linked id (or null), or throws 404.
async function linkReceipt(userId, txId, receiptId) {
  if (receiptId === undefined) return undefined;
  if (receiptId === null) {
    await run('UPDATE transactions SET receipt_id = NULL WHERE id = ? AND user_id = ?', [txId, userId]);
    return null;
  }
  const r = await get('SELECT id, transaction_id FROM receipts WHERE id = ? AND user_id = ?', [receiptId, userId]);
  if (!r) {
    const e = new Error('Receipt not found');
    e.status = 404; e.code = 'RECEIPT_NOT_FOUND';
    throw e;
  }
  await run('UPDATE transactions SET receipt_id = ? WHERE id = ? AND user_id = ?', [receiptId, txId, userId]);
  if (!r.transaction_id) {
    await run('UPDATE receipts SET transaction_id = ?, is_processed = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?', [txId, receiptId, userId]);
  }
  return receiptId;
}

// After a transaction is deleted: when no transaction points at the receipt any more, the receipt
// row goes too, and its photo id comes back so the browser deletes the photo on the server
// (DELETE /api/vault/files/:id — the server cannot see the vault, so it cannot know on its own).
async function releaseReceipt(userId, receiptId) {
  const rid = parseInt(receiptId, 10);
  if (!Number.isInteger(rid) || rid <= 0) return null;
  const still = await get('SELECT 1 AS x FROM transactions WHERE receipt_id = ? AND user_id = ? LIMIT 1', [rid, userId]);
  if (still) return null;
  const r = await get('SELECT file_id FROM receipts WHERE id = ? AND user_id = ?', [rid, userId]);
  if (!r) return null;
  await run('DELETE FROM receipts WHERE id = ? AND user_id = ?', [rid, userId]);
  return r.file_id || null;
}

// Deleting a receipt (Receipts page): its transactions stay, unlinked; -> its photo id.
async function deleteReceipt(userId, receiptId) {
  const r = await get('SELECT id, file_id FROM receipts WHERE id = ? AND user_id = ?', [receiptId, userId]);
  if (!r) return { deleted: false, file_id: null };
  await run('UPDATE transactions SET receipt_id = NULL WHERE receipt_id = ? AND user_id = ?', [r.id, userId]);
  await run('DELETE FROM receipts WHERE id = ? AND user_id = ?', [r.id, userId]);
  return { deleted: true, file_id: r.file_id || null };
}

module.exports = { linkReceipt, receiptIdOf, releaseReceipt, deleteReceipt };
