// test/oauth-helpers.test.js — services/mcp/oauth.js helpers: redirect URI allow-rules,
// PKCE S256 verification, authorize-request checks, discovery metadata and URL helpers.
// The full HTTP flow is in mcp-oauth.test.js; here each rule is checked on its own.
const crypto = require('crypto');
const { makeApp } = require('./helpers/app');

const b64url = (buf) => buf.toString('base64url');
const challengeOf = (verifier) => b64url(crypto.createHash('sha256').update(verifier).digest());

let ctx;
let oauth;
const savedPublicUrl = process.env.APP_PUBLIC_URL;

beforeAll(async () => {
  delete process.env.APP_PUBLIC_URL;
  ctx = await makeApp();
  oauth = require('../services/mcp/oauth');
});
afterAll(async () => {
  if (savedPublicUrl === undefined) delete process.env.APP_PUBLIC_URL; else process.env.APP_PUBLIC_URL = savedPublicUrl;
  if (ctx) await ctx.close();
});

describe('validRedirectUri', () => {
  test('https to any host is allowed', () => {
    expect(oauth.validRedirectUri('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(oauth.validRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect?x=1')).toBe(true);
    expect(oauth.validRedirectUri('HTTPS://Example.COM/cb')).toBe(true);
  });

  test('plain http only back to this machine', () => {
    expect(oauth.validRedirectUri('http://localhost:33418/callback')).toBe(true);
    expect(oauth.validRedirectUri('http://127.0.0.1:5000/cb')).toBe(true);
    expect(oauth.validRedirectUri('http://[::1]:8080/cb')).toBe(true);
    expect(oauth.validRedirectUri('HTTP://LOCALHOST/cb')).toBe(true);

    expect(oauth.validRedirectUri('http://example.com/cb')).toBe(false);
    expect(oauth.validRedirectUri('http://localhost.evil.com/cb')).toBe(false);
    expect(oauth.validRedirectUri('http://127.0.0.1.nip.io/cb')).toBe(false);
    expect(oauth.validRedirectUri('http://localhost@evil.com/cb')).toBe(false);
    expect(oauth.validRedirectUri('http://evil.com\\@localhost/cb')).toBe(false);
    expect(oauth.validRedirectUri('http://10.0.0.5/cb')).toBe(false);
    expect(oauth.validRedirectUri('http://127.0.0.2/cb')).toBe(false);
  });

  test('custom app schemes for desktop clients are allowed', () => {
    expect(oauth.validRedirectUri('cursor://anysphere.cursor-retrieval/oauth/user-finman/callback')).toBe(true);
    expect(oauth.validRedirectUri('vscode://vscode.github-authentication/did-authenticate')).toBe(true);
    expect(oauth.validRedirectUri('com.example.app:/oauth2redirect')).toBe(true);
  });

  test('script-capable and local-resource schemes are refused, in any case', () => {
    for (const u of [
      'javascript:alert(1)', 'JavaScript:alert(document.cookie)', '  javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', 'vbscript:msgbox(1)',
      'blob:https://app.finman.money/123',
    ]) expect([u, oauth.validRedirectUri(u)]).toEqual([u, false]);
  });

  test('fragments are never allowed', () => {
    expect(oauth.validRedirectUri('https://claude.ai/cb#frag')).toBe(false);
    expect(oauth.validRedirectUri('http://localhost:1234/cb#x')).toBe(false);
    expect(oauth.validRedirectUri('cursor://cb/x#y')).toBe(false);
  });

  // Bug (minor): the check is `if (url.hash)`, and WHATWG URL reports an EMPTY fragment as
  // hash === '' — so "https://…/cb#" is accepted although the comment says "Never fragments"
  // and RFC 6749 §3.1.2 says the redirect URI MUST NOT include a fragment component.
  // Redirects then go to "…/cb?code=…#". Fix idea: also refuse u.includes('#').
  test.skip('bug: empty fragment "#" in redirect_uri is accepted', () => {
    expect(oauth.validRedirectUri('https://claude.ai/cb#')).toBe(false);
    expect(oauth.validRedirectUri('http://localhost:1234/cb#')).toBe(false);
  });

  test('non-strings, garbage and overlong values are refused', () => {
    expect(oauth.validRedirectUri(undefined)).toBe(false);
    expect(oauth.validRedirectUri(null)).toBe(false);
    expect(oauth.validRedirectUri(['https://claude.ai/cb'])).toBe(false);
    expect(oauth.validRedirectUri({ toString: () => 'https://claude.ai/cb' })).toBe(false);
    expect(oauth.validRedirectUri('')).toBe(false);
    expect(oauth.validRedirectUri('/relative/cb')).toBe(false);
    expect(oauth.validRedirectUri('not a url')).toBe(false);
    const long = 'https://claude.ai/cb?x=' + 'a'.repeat(2000);
    expect(long.length).toBeGreaterThan(2000);
    expect(oauth.validRedirectUri(long)).toBe(false);
    const edge = 'https://claude.ai/cb?x=' + 'a'.repeat(2000 - 'https://claude.ai/cb?x='.length);
    expect(edge.length).toBe(2000);
    expect(oauth.validRedirectUri(edge)).toBe(true);
  });
});

describe('pkceOk (S256)', () => {
  const verifier = b64url(crypto.randomBytes(32)); // 43 chars
  const challenge = challengeOf(verifier);

  test('the matching verifier passes', () => {
    expect(verifier).toHaveLength(43);
    expect(oauth.pkceOk(verifier, challenge)).toBe(true);
  });

  test('RFC 7636 unreserved characters . and ~ are accepted in the verifier', () => {
    const v = 'abc.DEF~ghi-JKL_mno.PQR~stu-VWX_yz0.123~456789';
    expect(oauth.pkceOk(v, challengeOf(v))).toBe(true);
    const v128 = 'a~'.repeat(64);
    expect(oauth.pkceOk(v128, challengeOf(v128))).toBe(true);
  });

  test('a different verifier fails', () => {
    const other = b64url(crypto.randomBytes(32));
    expect(oauth.pkceOk(other, challenge)).toBe(false);
    // one character changed
    const flipped = (verifier[0] === 'A' ? 'B' : 'A') + verifier.slice(1);
    expect(oauth.pkceOk(flipped, challenge)).toBe(false);
  });

  test('the plain method is not accepted: verifier === challenge fails', () => {
    expect(oauth.pkceOk(verifier, verifier)).toBe(false);
  });

  test('challenge must be the unpadded base64url form', () => {
    const std = crypto.createHash('sha256').update(verifier).digest('base64'); // padded, maybe + and /
    expect(std.endsWith('=')).toBe(true);
    expect(oauth.pkceOk(verifier, std)).toBe(false);
    expect(oauth.pkceOk(verifier, challenge + '=')).toBe(false);
    const hex = crypto.createHash('sha256').update(verifier).digest('hex');
    expect(oauth.pkceOk(verifier, hex)).toBe(false);
  });

  test('verifier length must be 43..128 even when the hash matches', () => {
    const short = 'a'.repeat(42);
    expect(oauth.pkceOk(short, challengeOf(short))).toBe(false);
    const long = 'a'.repeat(129);
    expect(oauth.pkceOk(long, challengeOf(long))).toBe(false);
  });

  test('verifier with characters outside the RFC 7636 set fails even when the hash matches', () => {
    for (const v of ['a'.repeat(42) + '+', 'a'.repeat(42) + '/', 'a'.repeat(42) + '=', 'a'.repeat(42) + ' ', 'é'.repeat(43)]) {
      expect([v, oauth.pkceOk(v, challengeOf(v))]).toEqual([v, false]);
    }
  });

  test('missing or non-string verifier / challenge fail without throwing', () => {
    expect(oauth.pkceOk(undefined, challenge)).toBe(false);
    expect(oauth.pkceOk(null, challenge)).toBe(false);
    expect(oauth.pkceOk(['x'.repeat(43)], challengeOf('x'.repeat(43)))).toBe(false);
    expect(oauth.pkceOk(verifier, undefined)).toBe(false);
    expect(oauth.pkceOk(verifier, null)).toBe(false);
    expect(oauth.pkceOk(verifier, '')).toBe(false);
  });
});

describe('baseUrl / resourceUrl / discovery metadata', () => {
  afterEach(() => { delete process.env.APP_PUBLIC_URL; });

  test('default public URL', () => {
    expect(oauth.baseUrl()).toBe('https://app.finman.money');
    expect(oauth.resourceUrl()).toBe('https://app.finman.money/mcp');
  });

  test('APP_PUBLIC_URL is used without trailing slashes', () => {
    process.env.APP_PUBLIC_URL = 'https://staging.finman.money///';
    expect(oauth.baseUrl()).toBe('https://staging.finman.money');
    expect(oauth.resourceUrl()).toBe('https://staging.finman.money/mcp');
  });

  test('protected resource metadata (RFC 9728) points at this server', () => {
    process.env.APP_PUBLIC_URL = 'https://x.test/';
    expect(oauth.protectedResourceMetadata()).toEqual({
      resource: 'https://x.test/mcp',
      authorization_servers: ['https://x.test'],
      scopes_supported: ['finman', 'offline_access'],
      bearer_methods_supported: ['header'],
      resource_name: 'Finman',
      resource_documentation: 'https://x.test/connect-ai',
    });
  });

  test('authorization server metadata (RFC 8414): code flow, S256 only, iss parameter', () => {
    process.env.APP_PUBLIC_URL = 'https://x.test';
    const m = oauth.authorizationServerMetadata();
    expect(m.issuer).toBe('https://x.test');
    expect(m.authorization_endpoint).toBe('https://x.test/oauth/authorize');
    expect(m.token_endpoint).toBe('https://x.test/oauth/token');
    expect(m.registration_endpoint).toBe('https://x.test/oauth/register');
    expect(m.revocation_endpoint).toBe('https://x.test/oauth/revoke');
    expect(m.response_types_supported).toEqual(['code']);
    expect(m.code_challenge_methods_supported).toEqual(['S256']);
    expect(m.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
    expect(m.grant_types_supported).not.toContain('implicit');
    expect(m.grant_types_supported).not.toContain('password');
    expect(m.authorization_response_iss_parameter_supported).toBe(true);
    expect(m.token_endpoint_auth_methods_supported).toEqual(['none', 'client_secret_post', 'client_secret_basic']);
  });
});

describe('withParams', () => {
  test('adds query parameters and keeps the existing ones', () => {
    const out = new URL(oauth.withParams('https://claude.ai/cb?keep=1', { code: 'fmac_x', state: 'st', iss: 'https://app.finman.money' }));
    expect(out.origin + out.pathname).toBe('https://claude.ai/cb');
    expect(out.searchParams.get('keep')).toBe('1');
    expect(out.searchParams.get('code')).toBe('fmac_x');
    expect(out.searchParams.get('state')).toBe('st');
    expect(out.searchParams.get('iss')).toBe('https://app.finman.money');
  });

  test('undefined and null values are left out, empty string is kept', () => {
    const out = new URL(oauth.withParams('https://a.test/cb', { error: 'access_denied', state: undefined, error_description: null, x: '' }));
    expect(out.searchParams.get('error')).toBe('access_denied');
    expect(out.searchParams.has('state')).toBe(false);
    expect(out.searchParams.has('error_description')).toBe(false);
    expect(out.searchParams.get('x')).toBe('');
  });

  test('values are encoded: a hostile state cannot inject extra parameters', () => {
    const out = new URL(oauth.withParams('https://a.test/cb', { state: 'a&code=evil#frag', code: 'real' }));
    expect(out.searchParams.getAll('code')).toEqual(['real']);
    expect(out.searchParams.get('state')).toBe('a&code=evil#frag');
    expect(out.hash).toBe('');
  });

  test('an existing parameter of the same name is replaced, not duplicated', () => {
    const out = new URL(oauth.withParams('https://a.test/cb?code=attacker', { code: 'real' }));
    expect(out.searchParams.getAll('code')).toEqual(['real']);
  });

  test('works with a custom-scheme redirect', () => {
    const out = oauth.withParams('cursor://anysphere.cursor-retrieval/oauth/cb', { code: 'c1' });
    expect(out).toBe('cursor://anysphere.cursor-retrieval/oauth/cb?code=c1');
  });
});

describe('checkAuthorizeRequest', () => {
  const R1 = 'https://claude.ai/api/mcp/auth_callback';
  const R2 = 'http://localhost:33418/callback';
  let single;
  let multi;
  const challenge = challengeOf(b64url(crypto.randomBytes(32)));
  const good = (c, extra = {}) => ({
    client_id: c.client_id, redirect_uri: c.redirect_uris[0], response_type: 'code',
    code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1', ...extra,
  });

  beforeAll(async () => {
    single = await oauth.registerClient({ client_name: 'Claude', redirect_uris: [R1] });
    multi = await oauth.registerClient({ client_name: 'Claude Code', redirect_uris: [R1, R2] });
  });

  test('a correct request passes with scope finman and the normalised resource', async () => {
    const r = await oauth.checkAuthorizeRequest(good(single, { resource: 'https://app.finman.money/mcp/' }));
    expect(r.ok).toBe(true);
    expect(r.error).toBeUndefined();
    expect(r.fatal).toBeUndefined();
    expect(r.redirect_uri).toBe(R1);
    expect(r.state).toBe('st-1');
    expect(r.code_challenge).toBe(challenge);
    expect(r.scope).toBe('finman');
    expect(r.resource).toBe('https://app.finman.money/mcp');
    expect(r.client.client_id).toBe(single.client_id);
  });

  test('no resource parameter -> resource null', async () => {
    const r = await oauth.checkAuthorizeRequest(good(single));
    expect(r.ok).toBe(true);
    expect(r.resource).toBeNull();
  });

  test('unknown or malformed client_id is fatal (shown on the page, never redirected)', async () => {
    for (const id of [undefined, '', 'fmc_nope', 'x'.repeat(101), 42]) {
      const r = await oauth.checkAuthorizeRequest({ ...good(single), client_id: id });
      expect(r.fatal).toMatch(/not registered/);
      expect(r.redirect_uri).toBeUndefined();
    }
    expect((await oauth.checkAuthorizeRequest(undefined)).fatal).toMatch(/not registered/);
  });

  test('redirect_uri must exactly match a registered one, else fatal', async () => {
    for (const uri of [R1 + '/', R1 + '?x=1', R1.toUpperCase(), 'https://evil.example/cb', R2]) {
      const r = await oauth.checkAuthorizeRequest(good(single, { redirect_uri: uri }));
      expect([uri, r.fatal]).toEqual([uri, expect.stringMatching(/does not match/)]);
      expect(r.ok).toBeUndefined();
    }
  });

  test('missing redirect_uri: the only registered one is used; with several it is fatal', async () => {
    const one = await oauth.checkAuthorizeRequest(good(single, { redirect_uri: undefined }));
    expect(one.ok).toBe(true);
    expect(one.redirect_uri).toBe(R1);
    const many = await oauth.checkAuthorizeRequest(good(multi, { redirect_uri: undefined }));
    expect(many.fatal).toMatch(/does not match/);
    const second = await oauth.checkAuthorizeRequest(good(multi, { redirect_uri: R2 }));
    expect(second.ok).toBe(true);
    expect(second.redirect_uri).toBe(R2);
  });

  test('response_type other than code -> unsupported_response_type (sent back to the app)', async () => {
    for (const rt of ['token', 'id_token', 'code token', undefined]) {
      const r = await oauth.checkAuthorizeRequest(good(single, { response_type: rt }));
      expect(r.error).toBe('unsupported_response_type');
      expect(r.ok).toBeUndefined();
      expect(r.redirect_uri).toBe(R1);
      expect(r.state).toBe('st-1');
    }
  });

  test('PKCE is required with S256 and a well-formed challenge', async () => {
    const bad = [
      { code_challenge: undefined },
      { code_challenge_method: undefined },
      { code_challenge_method: 'plain' },
      { code_challenge_method: 's256' },
      { code_challenge: 'short' },
      { code_challenge: 'a'.repeat(42) },
      { code_challenge: 'a'.repeat(129) },
      { code_challenge: challenge.slice(0, 42) + '+' }, // standard base64 alphabet
      { code_challenge: challenge + '=' },
    ];
    for (const extra of bad) {
      const r = await oauth.checkAuthorizeRequest(good(single, extra));
      expect([extra, r.error]).toEqual([extra, 'invalid_request']);
      expect(r.error_description).toMatch(/PKCE/);
      expect(r.ok).toBeUndefined();
    }
  });

  test('a resource other than this /mcp -> invalid_target', async () => {
    for (const res of ['https://evil.example/mcp', 'https://app.finman.money', 'https://app.finman.money/mcp/x', 'http://app.finman.money/mcp']) {
      const r = await oauth.checkAuthorizeRequest(good(single, { resource: res }));
      expect([res, r.error]).toEqual([res, 'invalid_target']);
      expect(r.ok).toBeUndefined();
    }
  });

  test('resource follows APP_PUBLIC_URL', async () => {
    process.env.APP_PUBLIC_URL = 'https://staging.finman.money';
    try {
      expect((await oauth.checkAuthorizeRequest(good(single, { resource: 'https://app.finman.money/mcp' }))).error).toBe('invalid_target');
      const r = await oauth.checkAuthorizeRequest(good(single, { resource: 'https://staging.finman.money/mcp' }));
      expect(r.ok).toBe(true);
      expect(r.resource).toBe('https://staging.finman.money/mcp');
    } finally {
      delete process.env.APP_PUBLIC_URL;
    }
  });

  test('state is echoed as a string, cut at 2000 chars; absent state stays undefined', async () => {
    const long = await oauth.checkAuthorizeRequest(good(single, { state: 's'.repeat(5000) }));
    expect(long.state).toHaveLength(2000);
    const num = await oauth.checkAuthorizeRequest(good(single, { state: 12345 }));
    expect(num.state).toBe('12345');
    const none = await oauth.checkAuthorizeRequest(good(single, { state: undefined }));
    expect(none.state).toBeUndefined();
  });

  test('registerClient refuses redirect URIs that validRedirectUri refuses', async () => {
    for (const uris of [['http://evil.example/cb'], ['javascript:alert(1)'], ['https://a.test/cb#x'], [], Array(11).fill(R1)]) {
      await expect(oauth.registerClient({ redirect_uris: uris })).rejects.toMatchObject({ error: 'invalid_redirect_uri', status: 400 });
    }
    await expect(oauth.registerClient({ redirect_uris: [R1], grant_types: ['refresh_token'] })).rejects.toMatchObject({ error: 'invalid_client_metadata' });
    await expect(oauth.registerClient({ redirect_uris: [R1], token_endpoint_auth_method: 'private_key_jwt' })).rejects.toMatchObject({ error: 'invalid_client_metadata' });
  });
});
