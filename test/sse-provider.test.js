// test/sse-provider.test.js — lib/ai/provider.js streaming internals: parseSseLine (SSE
// "data:" lines), chunkText (fake streaming for providers that cannot stream) and readLines
// (line splitting over a Node stream: CRLF, split chunks, trailing line, abort, idle, close).
// axios is mocked; streams are in-memory PassThroughs.
const { PassThrough } = require('stream');

jest.mock('axios');

const { _internal } = require('../lib/ai/provider');

const { parseSseLine, chunkText, readLines } = _internal;

describe('parseSseLine', () => {
  test('data lines with JSON payload, with or without the space after the colon', () => {
    expect(parseSseLine('data: {"a":1}')).toEqual({ a: 1 });
    expect(parseSseLine('data:{"a":1}')).toEqual({ a: 1 });
    expect(parseSseLine('data:    {"a":[1,2]}   ')).toEqual({ a: [1, 2] });
    expect(parseSseLine('data: {"text":"line1\\nline2"}')).toEqual({ text: 'line1\nline2' });
    expect(parseSseLine('data: {"candidates":[{"content":{"parts":[{"text":"Привет"}]}}]}').candidates[0].content.parts[0].text).toBe('Привет');
  });

  test('[DONE], empty data, comments and other fields give null', () => {
    for (const line of ['data: [DONE]', 'data:[DONE]', 'data:  [DONE]  ', 'data:', 'data: ', ': keep-alive', ':', 'event: message_start', 'id: 7', 'retry: 1000', '']) {
      expect([line, parseSseLine(line)]).toEqual([line, null]);
    }
  });

  test('field name is case-sensitive and must start the line', () => {
    expect(parseSseLine('DATA: {"a":1}')).toBeNull();
    expect(parseSseLine(' data: {"a":1}')).toBeNull();
    expect(parseSseLine('xdata: {"a":1}')).toBeNull();
  });

  test('invalid JSON is swallowed (null), a half of a JSON object too', () => {
    expect(parseSseLine('data: not json')).toBeNull();
    expect(parseSseLine('data: {"a":')).toBeNull();
    expect(parseSseLine('data: "}')).toBeNull();
  });

  test('JSON scalars are returned as parsed', () => {
    expect(parseSseLine('data: 42')).toBe(42);
    expect(parseSseLine('data: "hi"')).toBe('hi');
    expect(parseSseLine('data: null')).toBeNull();
  });
});

describe('chunkText', () => {
  test('default chunk size is 60 characters', () => {
    const text = 'x'.repeat(130);
    const out = chunkText(text);
    expect(out.map((s) => s.length)).toEqual([60, 60, 10]);
    expect(out.join('')).toBe(text);
  });

  test('custom size, exact multiple, shorter than one chunk', () => {
    expect(chunkText('abcdef', 2)).toEqual(['ab', 'cd', 'ef']);
    expect(chunkText('abc', 10)).toEqual(['abc']);
    expect(chunkText('Привет, мир', 4)).toEqual(['Прив', 'ет, ', 'мир']);
  });

  test('empty, null and undefined give no chunks; numbers are stringified', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText(null)).toEqual([]);
    expect(chunkText(undefined)).toEqual([]);
    expect(chunkText(0)).toEqual(['0']);
    expect(chunkText(12345, 2)).toEqual(['12', '34', '5']);
  });

  test('joining the chunks always restores the text (newlines kept)', () => {
    const text = 'line one\nline two\r\n\n' + 'ü'.repeat(100);
    expect(chunkText(text, 7).join('')).toBe(text);
  });
});

describe('readLines', () => {
  function collect(stream, opts) {
    const lines = [];
    const p = readLines(stream, (l) => lines.push(l), opts);
    return { lines, p };
  }

  test('splits on \\n, strips \\r, skips empty lines, joins lines split across chunks', async () => {
    const s = new PassThrough();
    const { lines, p } = collect(s);
    s.write('data: {"a"');
    s.write(':1}\r\n\r\n: keep-alive\n');
    s.write(Buffer.from('data: [DONE]\r'));
    s.write('\n');
    s.end();
    await p;
    expect(lines).toEqual(['data: {"a":1}', ': keep-alive', 'data: [DONE]']);
  });

  test('several lines in one chunk, NDJSON', async () => {
    const s = new PassThrough();
    const { lines, p } = collect(s);
    s.end('{"a":1}\n{"b":2}\n{"c":3}\n');
    await p;
    expect(lines).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });

  test('a trailing line without newline is delivered at end (with \\r stripped)', async () => {
    const s = new PassThrough();
    const { lines, p } = collect(s);
    s.write('first\n');
    s.end('data: {"last":true}\r');
    await p;
    expect(lines).toEqual(['first', 'data: {"last":true}']);
  });

  test('a whitespace-only tail is not delivered', async () => {
    const s = new PassThrough();
    const { lines, p } = collect(s);
    s.end('only\n   ');
    await p;
    expect(lines).toEqual(['only']);
  });

  test('a chunk boundary between whole Cyrillic characters is fine', async () => {
    const s = new PassThrough();
    const { lines, p } = collect(s);
    s.write('data: {"t":"При');
    s.write('вет"}\n');
    s.end();
    await p;
    expect(lines.map(parseSseLine)).toEqual([{ t: 'Привет' }]);
  });

  // Bug: readLines decodes every chunk on its own (d.toString('utf8')), so a multi-byte
  // UTF-8 character split across two network chunks turns into U+FFFD replacement chars.
  // Russian/emoji text streamed from a provider gets garbled whenever a TCP packet boundary
  // falls inside a character. Fix: use a StringDecoder (or stream.setEncoding('utf8')).
  // lib/ai/provider.js readLines(), the stream.on('data') handler.
  test.skip('bug: a UTF-8 character split across two chunks is garbled', async () => {
    const s = new PassThrough();
    const { lines, p } = collect(s);
    const bytes = Buffer.from('data: {"t":"Привет 👋"}\n', 'utf8');
    const cut = bytes.indexOf(Buffer.from('р')) + 1; // inside the 2-byte "р"
    s.write(bytes.subarray(0, cut));
    s.write(bytes.subarray(cut));
    s.end();
    await p;
    expect(lines).toEqual(['data: {"t":"Привет 👋"}']);
  });

  test('an exception in onLine rejects and destroys the stream', async () => {
    const s = new PassThrough();
    const p = readLines(s, () => { throw new Error('boom'); });
    s.write('x\n');
    await expect(p).rejects.toThrow('boom');
    expect(s.destroyed).toBe(true);
  });

  test('a stream error rejects', async () => {
    const s = new PassThrough();
    const p = readLines(s, () => {});
    s.destroy(new Error('ECONNRESET-ish'));
    await expect(p).rejects.toThrow('ECONNRESET-ish');
  });

  test('closed without end (socket reset) rejects instead of hanging', async () => {
    const s = new PassThrough();
    const { lines, p } = collect(s);
    s.write('partial\n');
    s.write('half a li');
    await new Promise((r) => setImmediate(r));
    s.destroy();
    await expect(p).rejects.toThrow('stream closed before end');
    expect(lines).toEqual(['partial']); // the half line is not delivered
  });

  test('an already aborted signal rejects at once with ERR_CANCELED', async () => {
    const s = new PassThrough();
    const ac = new AbortController();
    ac.abort();
    const p = readLines(s, () => {}, { signal: ac.signal });
    await expect(p).rejects.toMatchObject({ code: 'ERR_CANCELED' });
    expect(s.destroyed).toBe(true);
  });

  test('abort mid-stream rejects, later data is ignored', async () => {
    const s = new PassThrough();
    const ac = new AbortController();
    const { lines, p } = collect(s, { signal: ac.signal });
    s.write('one\n');
    await new Promise((r) => setImmediate(r));
    ac.abort();
    await expect(p).rejects.toMatchObject({ code: 'ERR_CANCELED', message: 'stream aborted' });
    expect(lines).toEqual(['one']);
    expect(s.destroyed).toBe(true);
  });

  test('idle timeout: no bytes for idleMs -> ECONNABORTED', async () => {
    const s = new PassThrough();
    const { lines, p } = collect(s, { idleMs: 40 });
    s.write('early\n');
    await expect(p).rejects.toMatchObject({ code: 'ECONNABORTED', message: 'stream idle for 40ms' });
    expect(lines).toEqual(['early']);
    expect(s.destroyed).toBe(true);
  });

  test('idle timer is re-armed by each chunk: a slow but steady stream finishes', async () => {
    const s = new PassThrough();
    const { lines, p } = collect(s, { idleMs: 80 });
    for (let i = 0; i < 4; i += 1) {
      s.write(`l${i}\n`);
      await new Promise((r) => setTimeout(r, 40)); // total 160ms > idleMs, each gap < idleMs
    }
    s.end();
    await p;
    expect(lines).toEqual(['l0', 'l1', 'l2', 'l3']);
  });

  test('end-to-end with parseSseLine: an OpenAI-style stream', async () => {
    const s = new PassThrough();
    const payloads = [];
    const p = readLines(s, (l) => { const v = parseSseLine(l); if (v) payloads.push(v); });
    s.write(': OPENROUTER PROCESSING\n\n');
    s.write('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\n');
    s.write('data: [DONE]\n\n');
    s.end();
    await p;
    expect(payloads.map((x) => x.choices[0].delta.content).join('')).toBe('Hello');
  });
});
