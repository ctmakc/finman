// test/weekly-1214-csv-es.test.js — Spanish / French bank CSVs (weekly 14.12): a Mexican bank
// export «Fecha, Concepto, Cargo, Abono, Saldo» gave 41 rows and not one amount in First run,
// because the generic mapping knew no Spanish column words.
const csv = require('../services/csvImportService');

describe('Spanish and French column words', () => {
  test('Mexican bank: Fecha / Concepto / Cargo / Abono / Saldo, day-first dates', () => {
    const text = [
      'Fecha,Concepto,Cargo,Abono,Saldo',
      '13/11/2026,OXXO GAS,450.00,,12550.00',
      '15/11/2026,NOMINA EMPRESA,,15000.00,27550.00',
      '20/11/2026,"WALMART SUPERCENTER",1234.50,,26315.50',
    ].join('\n');
    const p = csv.previewCsv(text, {});
    const ok = p.rows.filter((r) => !r.error && !r.skipped);
    expect(ok).toHaveLength(3);
    expect(ok[0]).toMatchObject({ date: '2026-11-13', amount: -450, type: 'expense' });
    expect(ok[1]).toMatchObject({ date: '2026-11-15', amount: 15000, type: 'income' });
    expect(ok[2].description).toMatch(/WALMART/);
  });

  test('Spain: Fecha / Descripción / Importe / Saldo with a signed amount', () => {
    const text = 'Fecha;Descripción;Importe;Saldo\n02/12/2026;MERCADONA;-45,30;954,70\n05/12/2026;TRANSFERENCIA RECIBIDA;200,00;1154,70\n';
    const p = csv.previewCsv(text, {});
    const ok = p.rows.filter((r) => !r.error && !r.skipped);
    expect(ok.map((r) => [r.date, r.amount])).toEqual([['2026-12-02', -45.3], ['2026-12-05', 200]]);
  });

  test('French: Date de l\'opération / Libellé / Débit / Crédit', () => {
    const m = csv.autoMapping(["Date de l'opération", 'Libellé', 'Débit', 'Crédit', 'Solde'], [['01/12/2026', 'CARREFOUR', '12,00', '', '100,00']], true);
    expect(m).toMatchObject({ date: 0, debit: 2, credit: 3, balance: 4 });
    expect(m.description).toEqual([1]);
  });

  test('Spanish month names in dates', () => {
    expect(csv.parseDate('13/dic/2026')).toBe('2026-12-13');
    expect(csv.parseDate('05-ENE-2026')).toBe('2026-01-05');
    expect(csv.parseDate('7 ago 2026')).toBe('2026-08-07');
    expect(csv.parseDate('5 Jan 2026')).toBe('2026-01-05');
  });
});
