// public/js/xlsx-csv.js — an Excel .xlsx file becomes a CSV in the browser, before the import.
//
// weekly 21.12: #155 (the most active new person of the week: 5 days, 98 edits, 29 budgets)
// dropped an Excel file twice and got «save it as CSV»; the import never accepted .xlsx.
// An .xlsx is a zip of XML parts. This reads the first sheet with the browser's own
// DecompressionStream, so no library and nothing leaves the device: the CSV then goes
// through the usual import (the encrypted engine or the server) like any bank CSV.
// Dates stored as Excel serial numbers come out as YYYY-MM-DD; other cells as written.
// Old .xls, Numbers and .ods stay unsupported (the import says to save them as CSV).
(function (root) {
  'use strict';

  var ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function unxml(s) {
    return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, function (m, e) {
      if (e[0] === '#') {
        var code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        try { return String.fromCodePoint(code); } catch (_) { return ''; }
      }
      return ENT[e.toLowerCase()] || m;
    });
  }
  function attr(tag, name) {
    var m = new RegExp('\\s' + name + '="([^"]*)"').exec(tag);
    return m ? unxml(m[1]) : null;
  }

  // ---------- zip ----------
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

  function zipEntries(bytes) {
    var end = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (u32(bytes, i) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) throw new Error('not a zip');
    var count = u16(bytes, end + 10);
    var off = u32(bytes, end + 16);
    var out = {};
    var dec = new TextDecoder('utf-8');
    for (var n = 0; n < count; n++) {
      if (u32(bytes, off) !== 0x02014b50) throw new Error('bad zip directory');
      var method = u16(bytes, off + 10);
      var size = u32(bytes, off + 20);
      var nameLen = u16(bytes, off + 28);
      var extraLen = u16(bytes, off + 30);
      var commentLen = u16(bytes, off + 32);
      var local = u32(bytes, off + 42);
      var name = dec.decode(bytes.subarray(off + 46, off + 46 + nameLen));
      out[name] = { method: method, size: size, local: local };
      off += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  }

  async function inflateRaw(data) {
    if (typeof DecompressionStream !== 'function') throw new Error('no DecompressionStream');
    var stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function readPart(bytes, entries, name) {
    var e = entries[name];
    if (!e) return null;
    var o = e.local;
    if (u32(bytes, o) !== 0x04034b50) throw new Error('bad zip entry');
    var start = o + 30 + u16(bytes, o + 26) + u16(bytes, o + 28);
    var raw = bytes.subarray(start, start + e.size);
    var plain = e.method === 0 ? raw : e.method === 8 ? await inflateRaw(raw) : null;
    if (!plain) throw new Error('zip method ' + e.method);
    return new TextDecoder('utf-8').decode(plain);
  }

  // ---------- workbook ----------
  var DATE_IDS = { 14: 1, 15: 1, 16: 1, 17: 1, 18: 1, 19: 1, 20: 1, 21: 1, 22: 1, 45: 1, 46: 1, 47: 1 };
  function isDateFormat(code) {
    var c = String(code || '').replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
    return /[dy]/i.test(c) || (/m/i.test(c) && /[hs]/i.test(c));
  }

  function dateStyles(stylesXml) {
    var custom = {};
    var nf = /<numFmt\b[^>]*>/g;
    var m;
    while ((m = nf.exec(stylesXml || ''))) custom[attr(m[0], 'numFmtId')] = attr(m[0], 'formatCode');
    var xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml || '');
    var list = [];
    if (xfs) {
      var re = /<xf\b[^>]*>/g;
      while ((m = re.exec(xfs[1]))) {
        var id = parseInt(attr(m[0], 'numFmtId') || '0', 10);
        list.push(!!DATE_IDS[id] || (custom[id] != null && isDateFormat(custom[id])));
      }
    }
    return list;
  }

  function sharedStrings(xml) {
    var out = [];
    var re = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    var m;
    while ((m = re.exec(xml || ''))) {
      // Phonetic runs (<rPh>) are hints, not text.
      var body = m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
      var t = '';
      var tr = /<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g;
      var x;
      while ((x = tr.exec(body))) t += unxml(x[1] || '');
      out.push(t);
    }
    return out;
  }

  function colIndex(ref) {
    var letters = /^[A-Z]+/.exec(String(ref || '').toUpperCase());
    if (!letters) return -1;
    var n = 0;
    for (var i = 0; i < letters[0].length; i++) n = n * 26 + (letters[0].charCodeAt(i) - 64);
    return n - 1;
  }

  function serialToIso(v, base1904) {
    var days = Math.floor(Number(v) + 1e-9);
    var ms = Date.UTC(base1904 ? 1904 : 1899, base1904 ? 0 : 11, base1904 ? 1 : 30) + days * 86400000;
    return new Date(ms).toISOString().slice(0, 10);
  }

  function plainNumber(v) {
    var n = Number(v);
    if (!isFinite(n)) return String(v);
    return String(Number(n.toFixed(10)));
  }

  function sheetRows(xml, strings, dates, base1904) {
    var rows = [];
    var rr = /<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g;
    var m;
    while ((m = rr.exec(xml || ''))) {
      var r = attr(m[0].slice(0, m[0].indexOf('>') + 1), 'r');
      var at = r ? parseInt(r, 10) - 1 : rows.length;
      var cells = [];
      var cr = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      var c;
      var next = 0;
      while ((c = cr.exec(m[1] || ''))) {
        var head = '<c' + c[1] + '>';
        var ref = attr(head, 'r');
        var idx = ref ? colIndex(ref) : next;
        next = idx + 1;
        var type = attr(head, 't') || 'n';
        var style = parseInt(attr(head, 's') || '0', 10);
        var inner = c[2] || '';
        var vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
        var v = vm ? unxml(vm[1]) : '';
        var out = '';
        if (type === 's') out = strings[parseInt(v, 10)] || '';
        else if (type === 'inlineStr') {
          var t = '';
          var tr = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
          var x;
          while ((x = tr.exec(inner))) t += unxml(x[1]);
          out = t;
        } else if (type === 'b') out = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : v;
        else if (type === 'str' || type === 'e') out = v;
        else if (v !== '') out = dates[style] ? serialToIso(v, base1904) : plainNumber(v);
        if (idx >= 0 && idx < 200) cells[idx] = out;
      }
      for (var k = 0; k < cells.length; k++) if (cells[k] === undefined) cells[k] = '';
      if (at >= 0 && at < 100000) rows[at] = cells;
    }
    for (var j = 0; j < rows.length; j++) if (!rows[j]) rows[j] = [];
    return rows;
  }

  function toCsv(rows) {
    var list = rows.slice();
    var blank = function (r) { return !r.some(function (x) { return String(x).trim() !== ''; }); };
    while (list.length && blank(list[list.length - 1])) list.pop();
    var width = list.reduce(function (w, r) { return Math.max(w, r.length); }, 0);
    return list.map(function (r) {
      var line = [];
      for (var i = 0; i < width; i++) {
        var s = r[i] == null ? '' : String(r[i]);
        line.push(/[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
      }
      return line.join(',');
    }).join('\r\n');
  }

  function firstSheetPath(workbookXml, relsXml) {
    var sheet = /<sheet\b[^>]*>/.exec(workbookXml || '');
    var rid = sheet ? (attr(sheet[0], 'r:id') || attr(sheet[0], 'id')) : null;
    if (rid && relsXml) {
      var re = /<Relationship\b[^>]*>/g;
      var m;
      while ((m = re.exec(relsXml))) {
        if (attr(m[0], 'Id') === rid) {
          var target = attr(m[0], 'Target') || '';
          if (target[0] === '/') return target.slice(1);
          return 'xl/' + target.replace(/^\.\//, '');
        }
      }
    }
    return null;
  }

  // bytes (Uint8Array of an .xlsx) -> { csv, rows }
  async function xlsxToCsv(bytes) {
    var entries = zipEntries(bytes);
    var workbook = await readPart(bytes, entries, 'xl/workbook.xml');
    if (!workbook) throw new Error('no workbook');
    var rels = await readPart(bytes, entries, 'xl/_rels/workbook.xml.rels');
    var path = firstSheetPath(workbook, rels);
    if (!path || !entries[path]) path = Object.keys(entries).filter(function (k) { return /^xl\/worksheets\/[^/]+\.xml$/.test(k); }).sort()[0];
    if (!path) throw new Error('no sheet');
    var strings = sharedStrings(await readPart(bytes, entries, 'xl/sharedStrings.xml'));
    var dates = dateStyles(await readPart(bytes, entries, 'xl/styles.xml'));
    var base1904 = /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(workbook);
    var rows = sheetRows(await readPart(bytes, entries, path), strings, dates, base1904);
    var csv = toCsv(rows);
    return { csv: csv, rows: csv ? csv.split('\r\n').length : 0 };
  }

  function isXlsx(file) {
    return !!file && /\.xlsx$/i.test(file.name || '');
  }

  // File (.xlsx) -> File (.csv) for the import; any other file comes back as it is.
  // An .xlsx that cannot be read comes back as it is too: the import then explains it.
  async function prepareImportFile(file) {
    if (!isXlsx(file) || typeof File !== 'function') return file;
    try {
      var out = await xlsxToCsv(new Uint8Array(await file.arrayBuffer()));
      if (!out.csv) return file;
      try {
        if (root.FMTrack && typeof root.FMTrack.act === 'function') root.FMTrack.act('spreadsheet_converted', { ext: 'xlsx', rows: out.rows });
      } catch (_) { /* analytics never breaks the import */ }
      return new File([out.csv], String(file.name).replace(/\.xlsx$/i, '.csv'), { type: 'text/csv' });
    } catch (_) {
      return file;
    }
  }

  var api = { xlsxToCsv: xlsxToCsv, prepareImportFile: prepareImportFile, isXlsx: isXlsx, _serialToIso: serialToIso, _isDateFormat: isDateFormat };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FMSheet = api;
})(typeof window !== 'undefined' ? window : globalThis);
