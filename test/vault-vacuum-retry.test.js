// test/vault-vacuum-retry.test.js — a purge is finished even when the database is busy the first time.
'use strict';
jest.mock('../db/database', () => ({ get: jest.fn(), run: jest.fn(async () => ({})), query: jest.fn() }));
const db = require('../db/database');
const vault = require('../services/vault');

afterEach(() => { vault._resetVacuum(); jest.useRealTimers(); });

test('a vacuum that met a locked table runs again by itself, then stops', async () => {
  jest.useFakeTimers();
  db.query.mockRejectedValueOnce(new Error('SQLITE_LOCKED: database table is locked')).mockResolvedValue([]);
  expect(vault.scheduleVacuum()).toBe(true);
  await jest.advanceTimersByTimeAsync(31000);
  expect(db.query).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(61000);
  expect(db.query).toHaveBeenCalledTimes(2);
  await jest.advanceTimersByTimeAsync(30 * 60 * 1000);
  expect(db.query).toHaveBeenCalledTimes(2);
});
