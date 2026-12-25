// test/mcp-oauth-refresh-race.test.js — helpers copied from test/mcp-oauth.test.js. MCP connector: OAuth 2.1 (discovery, DCR, PKCE, rotation,
// revocation, password change), the /mcp JSON-RPC endpoint and the invoice tools
// (numbering from the counter, tax from the template, partial payments, drafts-only
// delete, signed PDF links) and isolation between accounts.
const crypto = require('crypto');
const { makeApp } = require('./helpers/app');
const presets = require('../services/invoice/presets');

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) { if (err) reject(err); else resolve({ id: this.lastID, changes: this.changes }); });
  });
}
async function makeUser(ctx, username) {
  const jwt = require('jsonwebtoken');
  const config = require('../config/config');
  const ins = await dbRun(ctx.db, 'INSERT INTO users (username,email,password,full_name) VALUES (?,?,?,?)', [username, `${username}@example.com`, 'x', username]);
  return { id: ins.id, token: jwt.sign({ id: ins.id, tv: 0 }, config.jwtSecret, { expiresIn: '1h' }) };
}
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const b64url = (buf) => buf.toString('base64url');
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

async function register(ctx, extra = {}) {
  const r = await ctx.request.post('/oauth/register').send({ client_name: 'Claude', redirect_uris: [REDIRECT], ...extra });
  expect(r.status).toBe(201);
  return r.body;
}

// Full flow: register -> consent (Allow) -> code -> tokens.
async function connect(ctx, userToken, client) {
  const c = client || await register(ctx);
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const params = { response_type: 'code', client_id: c.client_id, redirect_uri: REDIRECT, code_challenge: challenge,
    code_challenge_method: 'S256', state: 'st-1', scope: 'finman', resource: 'https://app.finman.money/mcp' };
  const d = await ctx.request.post('/api/oauth/authorize/decision').set(auth(userToken)).send({ params, approve: true });
  expect(d.status).toBe(200);
  const url = new URL(d.body.redirect);
  expect(url.origin + url.pathname).toBe(REDIRECT);
  expect(url.searchParams.get('state')).toBe('st-1');
  const code = url.searchParams.get('code');
  const t = await ctx.request.post('/oauth/token').type('form').send({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: c.client_id, code_verifier: verifier });
  expect(t.status).toBe(200);
  return { client: c, tokens: t.body, code, verifier };
}


describe('MCP OAuth: a refresh token works once, even in parallel', () => {
  let ctx;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { if (ctx) await ctx.close(); });

  test('two parallel refreshes with one token: exactly one new pair, and it works', async () => {
    const user = await makeUser(ctx, 'race_refresh');
    const { client, tokens } = await connect(ctx, user.token);
    const send = () => ctx.request.post('/oauth/token').type('form')
      .send({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id });
    const results = await Promise.all([send(), send(), send()]);
    const ok = results.filter((r) => r.status === 200);
    expect(ok).toHaveLength(1);
    results.filter((r) => r.status !== 200).forEach((r) => expect(r.status).toBe(400));
    // The winner's pair is alive: its refresh token rotates again.
    const again = await ctx.request.post('/oauth/token').type('form')
      .send({ grant_type: 'refresh_token', refresh_token: ok[0].body.refresh_token, client_id: client.client_id });
    expect(again.status).toBe(200);
  });
});
