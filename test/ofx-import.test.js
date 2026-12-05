// test/ofx-import.test.js — OFX/QFX parsing at the tree and statement level (parseOfxTree,
// parseOfx): SGML and XML forms, dates, signs, FITID, currencies, descriptions, malformed input.
// previewOfx / fixtures are covered in test/bank-import*.test.js.
const { parseOfxTree, parseOfx } = require('../services/ofxImportService');

// SGML (OFX 1.x) helpers: leaves without closing tags.
const trn = (fields) => `<STMTTRN>\n${Object.entries(fields).map(([k, v]) => `<${k}>${v}\n`).join('')}</STMTTRN>\n`;
const sgml = (trns, { curdef = 'cad', extra = '' } = {}) => `OFXHEADER:100
DATA:OFXSGML
VERSION:102

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0
<SEVERITY>INFO
</STATUS><DTSERVER>20261031120000
<LANGUAGE>ENG
</SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><TRNUID>1
<STMTRS>${curdef != null ? `<CURDEF>${curdef}\n` : ''}<BANKACCTFROM><BANKID>001
<ACCTID>42
<ACCTTYPE>CHECKING
</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261001
<DTEND>20261031235959
${trns}</BANKTRANLIST>
${extra}</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>`;
const one = (fields, opts) => parseOfx(sgml(trn(fields), opts)).rows[0];

describe('parseOfxTree', () => {
  test('SGML: leaves without closing tags become {name, value}, aggregates nest', () => {
    const root = parseOfxTree('OFXHEADER:100\n\n<OFX><STMTTRN><TRNAMT>-45.67\n<NAME>Shop\n</STMTTRN></OFX>');
    expect(root.name).toBe('ROOT');
    const ofx = root.children[0];
    expect(ofx.name).toBe('OFX');
    const st = ofx.children[0];
    expect(st.name).toBe('STMTTRN');
    expect(st.children).toEqual([
      { name: 'TRNAMT', children: null, value: '-45.67' },
      { name: 'NAME', children: null, value: 'Shop' },
    ]);
  });

  test('XML: closing leaf tags, processing instructions and lower-case tags', () => {
    const root = parseOfxTree('<?xml version="1.0"?><?OFX OFXHEADER="200"?><ofx><stmttrn><trnamt>1.00</trnamt><memo></memo></stmttrn></ofx>');
    const st = root.children[0].children[0];
    expect(st.name).toBe('STMTTRN');
    expect(st.children).toEqual([
      { name: 'TRNAMT', children: null, value: '1.00' },
      { name: 'MEMO', children: null, value: '' },
    ]);
  });

  test('everything before <OFX> (the header) is ignored', () => {
    const root = parseOfxTree('<NAME>outside\nOFXHEADER:100\n<OFX><NAME>inside</OFX>');
    expect(root.children).toHaveLength(1);
    expect(root.children[0].children).toEqual([{ name: 'NAME', children: null, value: 'inside' }]);
  });

  test('unknown elements: text after the tag -> leaf; nested tags -> aggregate; empty XML pair -> leaf', () => {
    const root = parseOfxTree('<OFX><FOO><BAR>1</BAR></FOO><BAZ>2</BAZ><EMPTY></EMPTY><QUX>3\n</OFX>');
    expect(root.children[0].children).toEqual([
      { name: 'FOO', children: [{ name: 'BAR', children: null, value: '1' }], value: '' },
      { name: 'BAZ', children: null, value: '2' },
      { name: 'EMPTY', children: null, value: '' },
      { name: 'QUX', children: null, value: '3' },
    ]);
  });

  test('whitespace inside a value collapses; entities decode; out-of-range code points stay literal', () => {
    const root = parseOfxTree('<OFX><NAME>  A&amp;W\n   &#35;12  &lt;x&gt; &#x41;</NAME><MEMO>&#x110000; &bogus;</MEMO></OFX>');
    const [name, memo] = root.children[0].children;
    expect(name.value).toBe('A&W #12 <x> A');
    expect(memo.value).toBe('&#x110000; &bogus;');
  });

  test('a byte-order mark before the header is fine', () => {
    const root = parseOfxTree('\uFEFFOFXHEADER:100\n<OFX><CODE>0\n</OFX>');
    expect(root.children[0].children[0]).toEqual({ name: 'CODE', children: null, value: '0' });
  });

  test('no <OFX> element -> clear error', () => {
    expect(() => parseOfxTree('')).toThrow('Not an OFX file: <OFX> element not found');
    expect(() => parseOfxTree(null)).toThrow(/<OFX> element not found/);
    expect(() => parseOfxTree('Date,Amount\n2026-01-01,5')).toThrow(/<OFX>/);
  });
});

describe('parseOfx: statement and account', () => {
  test('SGML bank statement: account, currency, ledger balance, period', () => {
    const p = parseOfx(sgml(trn({ TRNTYPE: 'DEBIT', DTPOSTED: '20261005', TRNAMT: '-1', NAME: 'X' }), {
      extra: '<LEDGERBAL><BALAMT>1,234.50\n<DTASOF>20261031120000[-5:EST]\n</LEDGERBAL>\n',
    }));
    expect(p.version).toBe('1');
    expect(p.accounts).toEqual([{
      accountId: '42', bankId: '001', accountType: 'CHECKING', currency: 'CAD',
      balance: 1234.5, balanceDate: '2026-10-31', dateStart: '2026-10-01', dateEnd: '2026-10-31',
    }]);
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0].accountId).toBe('42');
  });

  test('XML credit-card statement without ACCTTYPE is CREDITCARD; missing balance stays null', () => {
    const xml = '<?xml version="1.0"?><?OFX OFXHEADER="200" VERSION="220"?><OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS>'
      + '<CURDEF>USD</CURDEF><CCACCTFROM><ACCTID>9999</ACCTID></CCACCTFROM><BANKTRANLIST></BANKTRANLIST>'
      + '</CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>';
    const p = parseOfx(xml);
    expect(p.version).toBe('2');
    expect(p.accounts[0]).toMatchObject({ accountId: '9999', bankId: null, accountType: 'CREDITCARD', currency: 'USD', balance: null, balanceDate: null });
    expect(p.rows).toEqual([]);
  });

  test('missing CURDEF -> currency null on the account and the rows', () => {
    const p = parseOfx(sgml(trn({ TRNTYPE: 'DEBIT', DTPOSTED: '20261005', TRNAMT: '-1' }), { curdef: null }));
    expect(p.accounts[0].currency).toBeNull();
    expect(p.rows[0].currency).toBeNull();
  });

  test('two statements in one file keep their own account ids and a running row index', () => {
    const body = `OFXHEADER:100\n<OFX><BANKMSGSRSV1>
<STMTTRNRS><STMTRS><CURDEF>CAD\n<BANKACCTFROM><ACCTID>111\n</BANKACCTFROM><BANKTRANLIST>${trn({ TRNTYPE: 'DEBIT', DTPOSTED: '20261001', TRNAMT: '-1' })}</BANKTRANLIST></STMTRS></STMTTRNRS>
<STMTTRNRS><STMTRS><CURDEF>USD\n<BANKACCTFROM><ACCTID>222\n</BANKACCTFROM><BANKTRANLIST>${trn({ TRNTYPE: 'DEBIT', DTPOSTED: '20261002', TRNAMT: '-2' })}</BANKTRANLIST></STMTRS></STMTTRNRS>
</BANKMSGSRSV1></OFX>`;
    const p = parseOfx(body);
    expect(p.accounts.map((a) => [a.accountId, a.currency])).toEqual([['111', 'CAD'], ['222', 'USD']]);
    expect(p.rows.map((r) => [r.index, r.accountId, r.currency, r.amount])).toEqual([[1, '111', 'CAD', -1], [2, '222', 'USD', -2]]);
  });

  test('no STMTRS/CCSTMTRS -> error', () => {
    expect(() => parseOfx('<OFX><SIGNONMSGSRSV1></SIGNONMSGSRSV1></OFX>')).toThrow(/STMTRS\/CCSTMTRS/);
  });
});

describe('parseOfx: transactions', () => {
  test('date with time and zone keeps the bank-local calendar day', () => {
    expect(one({ TRNTYPE: 'POS', DTPOSTED: '20261005235959.000[-5:EST]', TRNAMT: '-4.50', NAME: 'Cafe' }).date).toBe('2026-10-05');
    expect(one({ TRNTYPE: 'POS', DTPOSTED: '20261231000000[+9:JST]', TRNAMT: '-4.50', NAME: 'Cafe' }).date).toBe('2026-12-31');
  });

  test('signed TRNAMT decides income/expense; FITID becomes externalId', () => {
    const out = one({ TRNTYPE: 'POS', DTPOSTED: '20261005', TRNAMT: '-45.67', FITID: 'F-1', NAME: 'Grocer' });
    expect(out).toMatchObject({ amount: -45.67, type: 'expense', externalId: 'F-1', trnType: 'POS', currency: 'CAD', error: null });
    expect(out.fingerprint).toMatch(/^[0-9a-f]{20}$/);
    const inc = one({ TRNTYPE: 'OTHER', DTPOSTED: '20261005', TRNAMT: '+20', NAME: 'Gift' });
    expect(inc).toMatchObject({ amount: 20, type: 'income', externalId: null });
  });

  test('DEBIT is always negative, CREDIT always positive', () => {
    expect(one({ TRNTYPE: 'DEBIT', DTPOSTED: '20261005', TRNAMT: '10.00' }).amount).toBe(-10);
    expect(one({ TRNTYPE: 'debit', DTPOSTED: '20261005', TRNAMT: '-10.00' }).amount).toBe(-10);
    const credit = one({ TRNTYPE: 'CREDIT', DTPOSTED: '20261005', TRNAMT: '-100.00', NAME: 'Refund' });
    expect(credit).toMatchObject({ amount: 100, type: 'income', trnType: 'CREDIT' });
  });

  test('comma decimal and thousands separators are understood; amounts round to cents', () => {
    expect(one({ TRNTYPE: 'POS', DTPOSTED: '20261005', TRNAMT: '-45,67' }).amount).toBe(-45.67);
    expect(one({ TRNTYPE: 'POS', DTPOSTED: '20261005', TRNAMT: '1,234.56' }).amount).toBe(1234.56);
    expect(one({ TRNTYPE: 'POS', DTPOSTED: '20261005', TRNAMT: '0.105' }).amount).toBe(0.11);
  });

  test('bad or missing date/amount -> row error, the rest of the file still parses', () => {
    const p = parseOfx(sgml([
      trn({ TRNTYPE: 'DEBIT', DTPOSTED: '20261399', TRNAMT: '1' }),
      trn({ TRNTYPE: 'DEBIT', DTPOSTED: '20260230', TRNAMT: '1' }),
      trn({ TRNTYPE: 'DEBIT', TRNAMT: '1' }),
      trn({ TRNTYPE: 'DEBIT', DTPOSTED: '20261007', TRNAMT: 'abc' }),
      trn({ TRNTYPE: 'DEBIT', DTPOSTED: '20261007' }),
      trn({ TRNTYPE: 'DEBIT', DTPOSTED: '20261008', TRNAMT: '-5', NAME: 'OK' }),
    ].join('')));
    expect(p.rows.map((r) => r.error)).toEqual([
      'Unrecognised date "20261399"',
      'Unrecognised date "20260230"',
      'Missing DTPOSTED',
      'Unrecognised amount "abc"',
      'Missing TRNAMT',
      null,
    ]);
    expect(p.rows[0].date).toBeUndefined();
    expect(p.rows[0].raw).toMatchObject({ TRNTYPE: 'DEBIT', DTPOSTED: '20261399', TRNAMT: '1', FITID: null });
    expect(p.rows[5]).toMatchObject({ date: '2026-10-08', amount: -5, description: 'OK' });
  });

  test('description: NAME · MEMO; memo repeating the name is dropped; a longer memo replaces the name', () => {
    expect(one({ TRNTYPE: 'POS', DTPOSTED: '20261005', TRNAMT: '-1', NAME: 'METRO #123', MEMO: 'Groceries' }).description).toBe('METRO #123 · Groceries');
    expect(one({ TRNTYPE: 'POS', DTPOSTED: '20261005', TRNAMT: '-1', NAME: 'A&amp;W #12', MEMO: 'a&amp;w' }).description).toBe('A&W #12');
    expect(one({ TRNTYPE: 'POS', DTPOSTED: '20261005', TRNAMT: '-1', NAME: 'Coffee', MEMO: 'Coffee shop downtown' }).description).toBe('Coffee shop downtown');
    expect(one({ TRNTYPE: 'POS', DTPOSTED: '20261005', TRNAMT: '-1' }).description).toBe('Transaction');
  });

  test('cheque number is appended to the description', () => {
    expect(one({ TRNTYPE: 'CHECK', DTPOSTED: '20261005', TRNAMT: '-120', CHECKNUM: '101', NAME: 'Cheque' }).description).toBe('Cheque · cheque 101');
  });

  test('TRNTYPE maps to a category; otherwise the description decides', () => {
    expect(one({ TRNTYPE: 'INT', DTPOSTED: '20261005', TRNAMT: '0.5', NAME: 'Interest' }).category).toBe('Investments');
    expect(one({ TRNTYPE: 'SRVCHG', DTPOSTED: '20261005', TRNAMT: '-4', NAME: 'Fee' }).category).toBe('Bank Fees');
    expect(one({ TRNTYPE: 'ATM', DTPOSTED: '20261005', TRNAMT: '-40', NAME: 'ATM' }).category).toBe('Cash');
    expect(one({ TRNTYPE: 'DIRECTDEP', DTPOSTED: '20261005', TRNAMT: '2450', NAME: 'ACME' }).category).toBe('Salary');
    expect(one({ TRNTYPE: 'XFER', DTPOSTED: '20261005', TRNAMT: '-20', NAME: 'To savings' }).category).toBe('Transfer');
  });

  test('XML: PAYEE/NAME is used when NAME is absent; <CURRENCY> switches the row currency, <ORIGCURRENCY> does not', () => {
    const xml = '<?xml version="1.0"?><OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>USD</CURDEF>'
      + '<CCACCTFROM><ACCTID>9999</ACCTID></CCACCTFROM><BANKTRANLIST>'
      + '<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261101</DTPOSTED><TRNAMT>12.00</TRNAMT><FITID>X1</FITID>'
      + '<PAYEE><NAME>Payee Inc</NAME><CITY>Ottawa</CITY></PAYEE><MEMO></MEMO>'
      + '<CURRENCY><CURRATE>1.35</CURRATE><CURSYM>cad</CURSYM></CURRENCY></STMTTRN>'
      + '<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261102</DTPOSTED><TRNAMT>-3.00</TRNAMT><NAME>Shop</NAME>'
      + '<ORIGCURRENCY><CURRATE>1.1</CURRATE><CURSYM>EUR</CURSYM></ORIGCURRENCY><CUSTOMTAG>hello</CUSTOMTAG></STMTTRN>'
      + '</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>';
    const { rows } = parseOfx(xml);
    expect(rows[0]).toMatchObject({ description: 'Payee Inc', amount: -12, currency: 'CAD', externalId: 'X1' });
    expect(rows[1]).toMatchObject({ description: 'Shop', amount: -3, currency: 'USD', externalId: null });
  });

  test('same date, amount and text -> same fingerprint regardless of FITID; case/space-insensitive text', () => {
    const p = parseOfx(sgml([
      trn({ TRNTYPE: 'POS', DTPOSTED: '20261005', TRNAMT: '-3.50', FITID: 'A', NAME: 'Tim Hortons' }),
      trn({ TRNTYPE: 'POS', DTPOSTED: '20261005090000', TRNAMT: '-3.5', FITID: 'B', NAME: 'TIM   HORTONS' }),
      trn({ TRNTYPE: 'POS', DTPOSTED: '20261006', TRNAMT: '-3.50', FITID: 'C', NAME: 'Tim Hortons' }),
    ].join('')));
    const [a, b, c] = p.rows;
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.externalId).not.toBe(b.externalId);
    expect(c.fingerprint).not.toBe(a.fingerprint);
  });
});
