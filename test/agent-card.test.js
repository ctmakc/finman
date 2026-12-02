const { makeApp } = require('./helpers/app');
const OWNER = '3BiCeEnz5McF9radTH8GRKh3YHHxEFDgFxLCdHk6wf22TaZ2y6';
describe('agent card', () => {
  let ctx;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(() => { for (const k of ['CONCORDIUM_NETWORK', 'CONCORDIUM_AGENT_ACCOUNT', 'CONCORDIUM_AGENT_ID']) delete process.env[k]; });
  const get = () => ctx.request.get('/.well-known/agent-card.json');
  test('is a 404 when switched off', async () => { expect((await get()).status).toBe(404); });
  test('is a 404 with a broken account', async () => {
    process.env.CONCORDIUM_NETWORK = 'testnet'; process.env.CONCORDIUM_AGENT_ACCOUNT = 'nope';
    expect((await get()).status).toBe(404);
  });
  test('is the same text every time and names the registry', async () => {
    process.env.CONCORDIUM_NETWORK = 'testnet'; process.env.CONCORDIUM_AGENT_ACCOUNT = OWNER; process.env.CONCORDIUM_AGENT_ID = '7';
    const a = await get(); const b = await get();
    expect(a.status).toBe(200); expect(a.text).toBe(b.text);
    expect(a.body.registrations).toEqual([{ agentId: 7, agentRegistry: 'ccd:4221332d34e1694168c2a0c0b3fd0f27:12802.0' }]);
    expect(a.body.capabilities.extensions[0].params.owner.account).toContain(OWNER);
  });
  test('the published file is exactly what the code builds', () => {
    const { build } = require('../services/concordium/agentCard');
    const { FILE, ENV } = require('../scripts/concordium/published-card.cjs');
    expect(require('fs').readFileSync(FILE, 'utf8')).toBe(build(ENV));
  });
});
