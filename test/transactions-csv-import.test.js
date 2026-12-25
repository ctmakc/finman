/**
 * @jest-environment jsdom
 */
// test/transactions-csv-import.test.js — the legacy Transactions-page CSV
// import (public/js/transactions.js) must send multipart without forcing a
// JSON Content-Type, and /api/transactions/import must accept that upload.

const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.join(__dirname, '..');

function loadImporter() {
  const src = fs.readFileSync(path.join(PROJECT_ROOT, 'public', 'js', 'transactions.js'), 'utf8');
  // The page script is a plain global script; evaluate it and hand back the function.
  // eslint-disable-next-line no-new-func
  return new Function(`${src}\n;return importTransactionsFromCSV;`)();
}

describe('importTransactionsFromCSV (Transactions page)', () => {
  beforeEach(() => {
    localStorage.setItem('token', 'tok-123');
    global.t = (k) => k;
    global.showNotification = jest.fn();
    // fetchWithAuth forces application/json; it must not be used for multipart.
    global.fetchWithAuth = jest.fn(async () => {
      throw new Error('fetchWithAuth must not be used for FormData');
    });
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, count: 2 }) }));
  });

  test('posts the FormData with only the Authorization header', async () => {
    const importTransactionsFromCSV = loadImporter();
    const form = new FormData();
    form.append('accountId', '1');
    const result = await importTransactionsFromCSV(form);
    expect(result).toEqual({ success: true, count: 2 });
    expect(global.fetchWithAuth).not.toHaveBeenCalled();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe('/api/transactions/import');
    expect(opts.body).toBe(form);
    expect(opts.headers).toEqual({ Authorization: 'Bearer tok-123' });
    expect(Object.keys(opts.headers).map((h) => h.toLowerCase())).not.toContain('content-type');
  });
});

describe('showImportTransactionsModal (the upload form)', () => {
  const load = () => {
    const src = fs.readFileSync(path.join(PROJECT_ROOT, 'public', 'js', 'transactions.js'), 'utf8');
    // eslint-disable-next-line no-new-func
    return new Function(`${src}\n;return showImportTransactionsModal;`)();
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));

  test('opens, sends the file once and says how many rows were already in the account', async () => {
    document.body.innerHTML = '';
    localStorage.setItem('token', 'tok-123');
    global.t = (k, v) => (v ? `${k} ${JSON.stringify(v)}` : k);
    global.escapeHtml = (v) => String(v);
    global.formatCurrency = (v) => String(v);
    global.appState = { accounts: [{ id: 7, name: 'Chequing', balance: 0, currency: 'CAD' }], currentPage: 'other', filters: {} };
    global.UI = { busy: (_form, fn) => Promise.resolve(fn()) };
    global.showNotification = jest.fn();
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, count: 0, skipped: 5 }) }));

    load()();
    document.getElementById('import-modal-account').value = '7';
    const input = document.getElementById('import-modal-file');
    Object.defineProperty(input, 'files', { value: [new File(['Date,Amount\n'], 'bank.csv', { type: 'text/csv' })] });
    const ev = new Event('submit', { cancelable: true });
    document.getElementById('import-modal-form').dispatchEvent(ev);
    await settle();

    expect(ev.defaultPrevented).toBe(true); // otherwise the browser reloads the page and nothing is sent
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.showNotification).toHaveBeenCalledWith('transactions.importedSkipped {"count":0,"skipped":5}', 'success');
  });
});
