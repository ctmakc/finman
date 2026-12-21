// test/helpers/xlsx.js — builds a small bank .xlsx the way Excel writes it (deflated zip of XML
// parts), for test/weekly-1221-xlsx.test.js and test/e2e/weekly-1221.cjs.
'use strict';
const zlib = require('zlib');

// Minimal zip writer: local headers + central directory, deflated or stored.
function zip(files) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text, store] of files) {
    const raw = Buffer.from(text, 'utf8');
    const data = store ? raw : zlib.deflateRawSync(raw);
    const nameBuf = Buffer.from(name, 'utf8');
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(store ? 0 : 8, 8);
    h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22);
    h.writeUInt16LE(nameBuf.length, 26);
    locals.push(h, nameBuf, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(store ? 0 : 8, 10);
    c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(nameBuf.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

function bankXlsx({ date1904 = false, sheetPath = 'worksheets/sheet1.xml' } = {}) {
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<workbookPr${date1904 ? ' date1904="1"' : ''}/><sheets><sheet name="Transactions" sheetId="1" r:id="rId1"/><sheet name="Other" sheetId="2" r:id="rId2"/></sheets></workbook>`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${sheetPath}"/>
</Relationships>`;
  const styles = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy;@"/></numFmts>
<cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/><xf numFmtId="4"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>`;
  const strings = `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="6" uniqueCount="6">
<si><t>Date</t></si><si><t>Description</t></si><si><t>Amount</t></si>
<si><r><t>GROCERY </t></r><r><rPr><b/></rPr><t xml:space="preserve">MART &amp; CO</t></r><rPh><t>ignored</t></rPh></si>
<si><t>PAYROLL, ACME</t></si><si><t>Coffee "Bean"</t></si></sst>`;
  // 46005 = 2025-12-14 in the 1900 system; style 1 = built-in date, style 3 = custom dd/mm/yyyy.
  const base = date1904 ? 1462 : 0;
  const ws = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="3" width="12"/></cols><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
<row r="2"><c r="A2" s="1"><v>${46005 - base}</v></c><c r="B2" t="s"><v>3</v></c><c r="C2" s="2"><v>-84.5</v></c></row>
<row r="3"><c r="A3" s="3"><v>${46006 - base}</v></c><c r="B3" t="s"><v>4</v></c><c r="C3"><v>2650</v></c></row>
<row r="5"><c r="A5" s="1"><v>${46010 - base}.5</v></c><c r="B5" t="inlineStr"><is><t>Coffee &lt;to go&gt;</t></is></c><c r="C5"><v>-4.1000000000000005</v></c></row>
<row r="6"><c r="B6" t="s"><v>5</v></c><c r="C6"><v>-1</v></c></row>
<row r="7"/><row r="8"><c r="A8"/></row>
</sheetData></worksheet>`;
  return zip([
    ['[Content_Types].xml', '<Types/>', true],
    ['xl/workbook.xml', workbook],
    ['xl/_rels/workbook.xml.rels', rels],
    ['xl/styles.xml', styles],
    ['xl/sharedStrings.xml', strings],
    [`xl/${sheetPath}`, ws],
    ['xl/worksheets/sheet2.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>WRONG SHEET</t></is></c></row></sheetData></worksheet>'],
  ]);
}

module.exports = { zip, bankXlsx };
