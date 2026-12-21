// test/weekly-1221-xlsx.test.js — an Excel .xlsx file is read in the browser and imported as a
// CSV (weekly 21.12). #155, the most active new person of the week, dropped an Excel file twice
// and got «save it as CSV». The reader is public/js/xlsx-csv.js; here a real .xlsx is built with
// zlib (deflate, as Excel writes it) and goes through the same CSV import as any bank file.
const sheet = require('../public/js/xlsx-csv');
const csv = require('../services/csvImportService');

const { bankXlsx } = require('./helpers/xlsx');

describe('Excel .xlsx → CSV in the browser (public/js/xlsx-csv.js)', () => {
  test('first sheet by the workbook, shared and inline strings, dates, numbers, quoting', async () => {
    const out = await sheet.xlsxToCsv(bankXlsx());
    expect(out.csv.split('\r\n')).toEqual([
      'Date,Description,Amount',
      '2025-12-14,GROCERY MART & CO,-84.5',
      '2025-12-15,"PAYROLL, ACME",2650',
      ',,',
      '2025-12-19,Coffee <to go>,-4.1',
      ',"Coffee ""Bean""",-1',
    ]);
    expect(out.rows).toBe(6);
  });

  test('the 1904 date system and a sheet stored under another name', async () => {
    const out = await sheet.xlsxToCsv(bankXlsx({ date1904: true, sheetPath: 'worksheets/data.xml' }));
    expect(out.csv.split('\r\n')[1]).toBe('2025-12-14,GROCERY MART & CO,-84.5');
  });

  test('the CSV goes through the usual import: three dated rows with amounts', async () => {
    const out = await sheet.xlsxToCsv(bankXlsx());
    const p = csv.previewCsv(out.csv, {});
    const ok = p.rows.filter((r) => !r.error && !r.skipped);
    expect(ok.map((r) => [r.date, r.amount])).toEqual([['2025-12-14', -84.5], ['2025-12-15', 2650], ['2025-12-19', -4.1]]);
  });

  test('date formats: built-in and custom ones are dates, money and text formats are not', () => {
    expect(sheet._isDateFormat('dd/mm/yyyy;@')).toBe(true);
    expect(sheet._isDateFormat('[$-409]mmm d, yyyy')).toBe(true);
    expect(sheet._isDateFormat('#,##0.00 "dr"')).toBe(false);
    expect(sheet._isDateFormat('[Red]#,##0.00')).toBe(false);
    expect(sheet._serialToIso(45658)).toBe('2025-01-01');
  });

  test('prepareImportFile: .xlsx becomes a .csv File, anything else or a broken file is left as it is', async () => {
    const x = new File([bankXlsx()], 'Statement Dec.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const f = await sheet.prepareImportFile(x);
    expect(f.name).toBe('Statement Dec.csv');
    expect(f.type).toMatch(/^text\/csv/);
    expect((await f.text()).split('\r\n')[0]).toBe('Date,Description,Amount');
    const c = new File(['a,b'], 'x.csv');
    expect(await sheet.prepareImportFile(c)).toBe(c);
    const broken = new File([new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3])], 'bad.xlsx');
    expect(await sheet.prepareImportFile(broken)).toBe(broken);
  });
});
