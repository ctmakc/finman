// test/user-ai-baseurl.test.js — services/userAi/providers.js pure helpers:
// checkBaseUrl (SSRF guard for a person's custom OpenAI-compatible base URL), scrub
// (key redaction in provider error texts), cleanSchema (tool schema subset), publicProviders.
//
// Only literal hosts are used here: checkBaseUrl itself does no DNS, and nothing here
// opens a connection. Note: for an IP-literal host Node's net.connect skips the custom
// `lookup` (guardedLookup), so for literal IPs checkBaseUrl is the ONLY guard.
const providers = require('../services/userAi/providers');

const { checkBaseUrl, scrub, cleanSchema, publicProviders, UserAiError } = providers;

function refused(raw) {
  try { checkBaseUrl(raw); } catch (e) { return e instanceof UserAiError && e.code === 'AI_BAD_URL' ? e.message : `other error: ${e.message}`; }
  return null;
}

describe('checkBaseUrl: accepted public https URLs', () => {
  test('returns the normalised URL without trailing slashes', () => {
    expect(checkBaseUrl('https://api.together.xyz/v1/')).toBe('https://api.together.xyz/v1');
    expect(checkBaseUrl('  https://api.example.com/v1///  ')).toBe('https://api.example.com/v1');
    expect(checkBaseUrl('https://API.Example.COM/v1')).toBe('https://api.example.com/v1');
    expect(checkBaseUrl('https://api.example.com:8443/openai/v1')).toBe('https://api.example.com:8443/openai/v1');
    expect(checkBaseUrl('https://api.example.com')).toBe('https://api.example.com');
  });

  test('public IP literals are allowed', () => {
    expect(checkBaseUrl('https://8.8.8.8/v1')).toBe('https://8.8.8.8/v1');
    expect(checkBaseUrl('https://[2606:4700::1111]/v1')).toBe('https://[2606:4700::1111]/v1');
  });

  test('error object shape', () => {
    let err;
    try { checkBaseUrl('http://api.example.com'); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(UserAiError);
    expect(err.code).toBe('AI_BAD_URL');
    expect(err.status).toBe(400);
  });
});

describe('checkBaseUrl: refused', () => {
  test('not a URL / empty', () => {
    for (const raw of [undefined, null, '', '   ', 'api.openai.com/v1', '//api.openai.com', 'https://']) {
      expect([raw, refused(raw)]).toEqual([raw, expect.stringMatching(/not a valid address|must start with https/)]);
    }
  });

  test('anything other than https', () => {
    for (const raw of ['http://api.openai.com/v1', 'HTTP://api.openai.com', 'ftp://api.openai.com', 'file:///etc/passwd', 'ws://api.example.com', 'javascript:alert(1)', 'data:text/plain,x']) {
      expect([raw, refused(raw)]).toEqual([raw, 'Base URL must start with https://']);
    }
  });

  test('credentials or a fragment in the URL', () => {
    for (const raw of ['https://user:pw@api.example.com/v1', 'https://user@api.example.com', 'https://:pw@api.example.com', 'https://api.example.com/v1#x']) {
      expect([raw, refused(raw)]).toEqual([raw, 'Base URL must not contain a login or #fragment']);
    }
  });

  test('credential trick: the real host after @ is checked', () => {
    // host = 127.0.0.1, "api.openai.com" is only the username
    expect(refused('https://api.openai.com@127.0.0.1/v1')).toMatch(/login/);
  });

  test('localhost names and internal suffixes', () => {
    for (const raw of ['https://localhost/v1', 'https://LOCALHOST:8443', 'https://foo.localhost', 'https://metadata.google.internal/computeMetadata', 'https://printer.local', 'https://a.b.internal']) {
      expect([raw, refused(raw)]).toEqual([raw, 'This address points to a private network']);
    }
  });

  test('private, loopback, link-local, CGNAT, benchmark, multicast IPv4 literals', () => {
    for (const raw of [
      'https://127.0.0.1/v1', 'https://127.255.255.254', 'https://10.0.0.1', 'https://172.16.0.1', 'https://172.31.255.255',
      'https://192.168.1.1:8443', 'https://169.254.169.254/latest/meta-data', 'https://100.64.0.1', 'https://100.127.255.255',
      'https://198.18.0.1', 'https://0.0.0.0', 'https://224.0.0.1', 'https://255.255.255.255',
    ]) expect([raw, refused(raw)]).toEqual([raw, 'This address points to a private network']);
  });

  test('neighbours of private ranges stay public', () => {
    for (const raw of ['https://172.15.255.255', 'https://172.32.0.1', 'https://100.63.255.255', 'https://100.128.0.1', 'https://169.255.0.1', 'https://198.20.0.1', 'https://11.0.0.1', 'https://192.169.0.1']) {
      expect([raw, refused(raw)]).toEqual([raw, null]);
    }
  });

  test('odd IPv4 encodings are normalised by the URL parser and still refused', () => {
    for (const raw of [
      'https://0x7f000001/', // hex
      'https://2130706433/', // decimal
      'https://127.1/', // short form
      'https://0177.0.0.1/', // octal
      'https://0x7f.0.0.1/',
      'https://127.0.0.1./', // trailing dot
      'https://0/', // 0.0.0.0
      'https://0xa9fea9fe/', // 169.254.169.254
      'https://3232235777/', // 192.168.1.1
    ]) expect([raw, refused(raw)]).toEqual([raw, 'This address points to a private network']);
  });

  test('IPv6 loopback, unspecified, ULA, link-local, multicast literals', () => {
    for (const raw of [
      'https://[::1]/v1', 'https://[0:0:0:0:0:0:0:1]/', 'https://[::]/', 'https://[fc00::1]/', 'https://[fd12:3456::1]/',
      'https://[fe80::1]/', 'https://[FE80::abcd]/', 'https://[ff02::1]/',
    ]) expect([raw, refused(raw)]).toEqual([raw, 'This address points to a private network']);
  });

  // Bug: SSRF bypass via IPv4-mapped IPv6 literals. new URL() rewrites
  // "[::ffff:127.0.0.1]" to hostname "[::ffff:7f00:1]" (hex form). privateIp() strips
  // "::ffff:" and calls itself with "7f00:1", which is neither IPv4 nor a private IPv6
  // prefix -> false, so checkBaseUrl lets it through. guardedLookup does not help: Node's
  // net.connect never calls `lookup` for an IP literal, and on Linux a connection to
  // ::ffff:7f00:1 reaches 127.0.0.1 (verified on loopback). Same for ::ffff:a9fe:a9fe
  // (cloud metadata 169.254.169.254) and ::ffff:c0a8:101 (192.168.1.1).
  // services/userAi/providers.js privateIp() / checkBaseUrl().
  test('IPv4-mapped IPv6 literal (https://[::ffff:127.0.0.1]) is refused (was an SSRF bypass)', () => {
    for (const raw of [
      'https://[::ffff:127.0.0.1]/v1',
      'https://[::ffff:7f00:1]/v1',
      'https://[::ffff:169.254.169.254]/latest/meta-data',
      'https://[::ffff:192.168.1.1]/',
      'https://[::ffff:10.0.0.1]/',
    ]) expect([raw, refused(raw)]).toEqual([raw, 'This address points to a private network']);
  });
});

describe('privateIp edge cases not covered by user-ai.test.js', () => {
  test('IPv4 inside IPv6 is judged by the IPv4 it reaches (mapped hex, translated, NAT64, 6to4)', () => {
    for (const ip of ['::ffff:7f00:1', '::ffff:a9fe:a9fe', '::ffff:0:7f00:1', '64:ff9b::a00:1', '2002:c0a8:101::1', '::127.0.0.1', '0:0:0:0:0:ffff:7f00:1'])
      expect([ip, providers.privateIp(ip)]).toEqual([ip, true]);
    for (const ip of ['::ffff:808:808', '64:ff9b::808:808', '2002:808:808::1', '2606:4700:4700::1111', '2a00:1450:4001::200e'])
      expect([ip, providers.privateIp(ip)]).toEqual([ip, false]);
  });
  test('an unparseable address counts as private', () => {
    expect(providers.privateIp('1:2:3:4:5:6:7:8:9')).toBe(true);
    expect(providers.privateIp('zz::1')).toBe(true);
  });
  test('IPv4-mapped dotted form is caught', () => {
    expect(providers.privateIp('::ffff:10.1.2.3')).toBe(true);
    expect(providers.privateIp('::FFFF:192.168.0.1')).toBe(true);
    expect(providers.privateIp('::ffff:8.8.8.8')).toBe(false);
  });
  test('range borders', () => {
    expect(providers.privateIp('172.16.0.0')).toBe(true);
    expect(providers.privateIp('172.15.255.255')).toBe(false);
    expect(providers.privateIp('172.32.0.0')).toBe(false);
    expect(providers.privateIp('223.255.255.255')).toBe(false);
    expect(providers.privateIp('224.0.0.0')).toBe(true);
    expect(providers.privateIp('198.17.0.1')).toBe(false);
    expect(providers.privateIp('198.19.255.255')).toBe(true);
  });
});

describe('scrub', () => {
  test('the exact key is replaced everywhere', () => {
    const key = 'my-custom-key-123456';
    expect(scrub(`Invalid key ${key}; you sent ${key}`, key)).toBe('Invalid key ***; you sent ***');
  });

  test('a key shorter than 6 chars is not used as a pattern (would wreck ordinary words)', () => {
    expect(scrub('error: bad request', 'bad')).toBe('error: bad request');
    expect(scrub('abcde abcdef', 'abcdef')).toBe('abcde ***');
  });

  test('OpenAI/Anthropic-style sk- keys are cut to the first 6 chars after sk-', () => {
    expect(scrub('Incorrect API key provided: sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789.'))
      .toBe('Incorrect API key provided: sk-proj-A….');
    expect(scrub('key sk-ant-api03-ZZZZZZZZZZZZZZZZ rejected')).toBe('key sk-ant-ap… rejected');
  });

  test('Google AIza keys are cut to AIza + 4 chars', () => {
    expect(scrub('API key not valid: AIzaSyD-1234567890abcdefghijklmnopqrstu')).toBe('API key not valid: AIzaSyD-…');
  });

  test('another person\'s key in the message is masked even when a different key is passed', () => {
    const out = scrub('bad: sk-ABCDEFGHIJKLMNOP and AIzaQWERTYUIOPASDF', 'zzzzzzzz');
    expect(out).toBe('bad: sk-ABCDEF… and AIzaQWER…');
    expect(out).not.toMatch(/GHIJKLMNOP|TYUIOPASDF/);
  });

  test('output is capped at 400 chars, null/undefined become empty', () => {
    expect(scrub('x'.repeat(1000))).toHaveLength(400);
    expect(scrub(undefined)).toBe('');
    expect(scrub(null, 'secretkey')).toBe('');
    expect(scrub(12345)).toBe('12345');
  });

  test('the key is removed before the 400-char cut, so a key at the edge does not leak partly', () => {
    const key = 'K'.repeat(40);
    const text = 'y'.repeat(380) + key;
    const out = scrub(text, key);
    expect(out).toBe('y'.repeat(380) + '***');
    expect(out).not.toContain('KKK');
  });
});

describe('cleanSchema', () => {
  test('keeps only the subset every provider accepts, recursively', () => {
    const input = {
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'object',
      additionalProperties: false,
      description: 'Add a transaction',
      required: ['amount'],
      properties: {
        amount: { type: 'number', minimum: 0, maximum: 1e9, exclusiveMinimum: 0, default: 1 },
        kind: { type: 'string', enum: ['income', 'expense'], examples: ['income'] },
        date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', format: 'date' },
        tags: { type: 'array', minItems: 0, maxItems: 5, uniqueItems: true, items: { type: 'string', maxLength: 30 } },
        meta: { type: 'object', additionalProperties: true },
        any: { anyOf: [{ type: 'string' }, { type: 'number' }], description: 'either' },
      },
    };
    expect(cleanSchema(input)).toEqual({
      type: 'object',
      description: 'Add a transaction',
      required: ['amount'],
      properties: {
        amount: { type: 'number', minimum: 0, maximum: 1e9 },
        kind: { type: 'string', enum: ['income', 'expense'] },
        date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        tags: { type: 'array', minItems: 0, maxItems: 5, items: { type: 'string' } },
        meta: { type: 'object', properties: {} },
        any: { description: 'either' },
      },
    });
  });

  test('an object without properties gets an empty properties map (Gemini requires it)', () => {
    expect(cleanSchema({ type: 'object' })).toEqual({ type: 'object', properties: {} });
  });

  test('non-objects pass through unchanged, input is not mutated', () => {
    expect(cleanSchema(undefined)).toBeUndefined();
    expect(cleanSchema(null)).toBeNull();
    expect(cleanSchema('x')).toBe('x');
    const input = { type: 'object', properties: { a: { type: 'string', format: 'email' } }, additionalProperties: false };
    const copy = JSON.parse(JSON.stringify(input));
    cleanSchema(input);
    expect(input).toEqual(copy);
  });
});

describe('publicProviders', () => {
  const list = publicProviders();
  const byId = Object.fromEntries(list.map((p) => [p.id, p]));

  test('one tile per provider, in PROVIDERS order', () => {
    expect(list.map((p) => p.id)).toEqual(Object.keys(providers.PROVIDERS));
    expect(list.map((p) => p.id)).toEqual(['openai', 'anthropic', 'google', 'openrouter', 'deepseek', 'mistral', 'groq', 'xai', 'custom']);
  });

  test('only "custom" asks for a base URL', () => {
    expect(list.filter((p) => p.needsBaseUrl).map((p) => p.id)).toEqual(['custom']);
  });

  test('free tier flags: Gemini, OpenRouter, Groq', () => {
    expect(list.filter((p) => p.free).map((p) => p.id).sort()).toEqual(['google', 'groq', 'openrouter']);
  });

  test('tile fields', () => {
    expect(byId.anthropic).toEqual({
      id: 'anthropic', name: 'Claude (Anthropic)', keyUrl: 'https://console.anthropic.com/settings/keys', needsBaseUrl: false,
      brand: 'Claude', vendor: 'Anthropic', short: 'Cl', keyPlaceholder: 'sk-ant-…', free: false,
    });
    expect(byId.mistral.keyPlaceholder).toBe('');
    expect(byId.custom).toMatchObject({ keyUrl: null, brand: 'Other', vendor: '', short: '+', needsBaseUrl: true });
  });

  test('does not expose internal base URLs', () => {
    for (const p of list) {
      expect(p).not.toHaveProperty('base');
      expect(Object.keys(p).sort()).toEqual(['brand', 'free', 'id', 'keyPlaceholder', 'keyUrl', 'name', 'needsBaseUrl', 'short', 'vendor']);
    }
  });
});
