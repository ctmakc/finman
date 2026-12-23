// test/regression-custom-bank-url.test.js — custom bank apiUrl was checked
// with new URL() only, which accepts javascript:, data:, file: and addresses inside
// our own network (the SSRF class of holes once anything on the server calls it).

const { makeApp } = require('./helpers/app');

describe('custom banks: only a public https address', () => {
  let ctx;
  let h;
  beforeAll(async () => {
    ctx = await makeApp();
    h = { Authorization: `Bearer ${ctx.token}` };
  });
  afterAll(async () => ctx && ctx.close());

  test.each([['javascript:alert(1)'], ['data:text/html,<b>x</b>'], ['file:///etc/passwd'], ['ftp://bank.example'], ['not a url'],
    ['http://api.bank.example'], ['https://localhost/api'], ['https://127.0.0.1:3000'], ['https://169.254.169.254/latest/meta-data/'], ['https://10.0.0.5'],
    ['https://192.168.1.1'], ['https://2130706433/'], ['https://0x7f.1/'], ['https://[::1]/'], ['https://[::ffff:127.0.0.1]/'], ['https://db.internal/'], ['https://localhost./'],
    ['https://user:pass@bank.example']])(
    'POST rejects %s',
    async (apiUrl) => {
      const res = await ctx.request.post('/api/bank-api/custom-banks').set(h).send({ name: `B ${apiUrl}`, country: 'ca', apiUrl });
      expect(res.status).toBe(400);
    }
  );

  test('https URL is accepted; PUT applies the same rule', async () => {
    const created = await ctx.request
      .post('/api/bank-api/custom-banks')
      .set(h)
      .send({ name: 'Good Bank', country: 'ca', apiUrl: 'https://api.bank.example/v1' });
    expect(created.status).toBe(201);
    const id = created.body.bank.id;
    const bad = await ctx.request.put(`/api/bank-api/custom-banks/${id}`).set(h).send({ apiUrl: 'javascript:alert(1)' });
    expect(bad.status).toBe(400);
    const inside = await ctx.request.put(`/api/bank-api/custom-banks/${id}`).set(h).send({ apiUrl: 'http://localhost:9999/api' });
    expect(inside.status).toBe(400);
    const good = await ctx.request.put(`/api/bank-api/custom-banks/${id}`).set(h).send({ apiUrl: ' https://api2.bank.example/v2/ ' });
    expect(good.status).toBe(200);
    expect(good.body.bank.apiUrl).toBe('https://api2.bank.example/v2');
    const renamed = await ctx.request.put(`/api/bank-api/custom-banks/${id}`).set(h).send({ name: 'Best Bank' });
    expect(renamed.body.bank).toMatchObject({ name: 'Best Bank', apiUrl: 'https://api2.bank.example/v2' });
  });
});
