// test/proekt-1222.test.js — 22.12, walk of the live paths:
//   - a used-up daily limit of the PDF reader hands over to a model with its own limit;
//   - the Plans page promises only what the app does.
'use strict';

const platform = require('../lib/ai/provider');
const agent = require('../services/statement/agent');
const billing = require('../services/billingService');

describe('statement reader: spare model', () => {
  const env = { ...process.env };
  const http = (n) => Object.assign(new Error(`AI provider request failed (HTTP ${n})`), { code: 'AI_REQUEST_FAILED' });
  let used;
  const answers = (map) => {
    used = [];
    jest.spyOn(platform, 'generate').mockImplementation(async ({ model }) => {
      used.push(model);
      const r = map[model];
      if (typeof r === 'number') throw http(r);
      return { text: r, model };
    });
  };
  beforeEach(() => {
    agent._setRetryDelay(0);
    Object.assign(process.env, { STATEMENT_AI_PROVIDER: 'google', STATEMENT_AI_MODEL: 'gemini-main', STATEMENT_AI_VISION_MODEL: 'gemini-eye' });
    delete process.env.STATEMENT_AI_SPARE_MODEL;
  });
  afterEach(() => { jest.restoreAllMocks(); process.env = { ...env }; });

  test('429 goes straight to the spare model; 503 retries the main one first', async () => {
    answers({ 'gemini-main': 429, 'gemini-3.1-flash-lite': 'ok' });
    expect((await agent._callModel({ source: 'platform' }, [])).text).toBe('ok');
    expect(used).toEqual(['gemini-main', 'gemini-3.1-flash-lite']);
    answers({ 'gemini-main': 503, 'gemini-3.1-flash-lite': 'ok' });
    await agent._callModel({ source: 'platform' }, []);
    expect(used).toEqual(['gemini-main', 'gemini-main', 'gemini-3.1-flash-lite']);
  });
  test('a photo: the strong reader, then the main one, then the spare', async () => {
    answers({ 'gemini-eye': 429, 'gemini-main': 429, 'gemini-3.1-flash-lite': 'ok' });
    await agent._callModel({ source: 'platform' }, [], { vision: true });
    expect(used).toEqual(['gemini-eye', 'gemini-main', 'gemini-3.1-flash-lite']);
  });
  test('everything is busy: plain words with a way out, no HTTP codes', async () => {
    answers({ 'gemini-main': 429, 'gemini-3.1-flash-lite': 503, 'gemini-4-helium': 429 });
    const e = await agent._callModel({ source: 'platform' }, []).catch((x) => x);
    expect(e).toMatchObject({ code: 'STATEMENT_AI_BUSY', status: 503 });
    expect(e.message).toMatch(/CSV/);
    expect(e.message).not.toMatch(/HTTP|429/);
    expect(used).toEqual(['gemini-main', 'gemini-3.1-flash-lite', 'gemini-4-helium', 'gemini-3.1-flash-lite']);
  });
  test('the spare is busy too: the second spare reads the file', async () => {
    answers({ 'gemini-main': 429, 'gemini-3.1-flash-lite': 503, 'gemini-4-helium': 'ok' });
    expect((await agent._callModel({ source: 'platform' }, [])).text).toBe('ok');
  });
  test('a refusal that is not about load is passed on at once', async () => {
    answers({ 'gemini-main': 400 });
    await expect(agent._callModel({ source: 'platform' }, [])).rejects.toThrow('HTTP 400');
    expect(used).toHaveLength(1);
  });
});

describe('plans say what the app does', () => {
  test('every line has a translation key in all three languages', () => {
    const fs = require('fs'); const path = require('path');
    const L = ['en', 'ru', 'uk'].map((l) => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'locales', `${l}.js`), 'utf8'));
    for (const p of billing.getPlans()) {
      expect(p.featureKeys).toHaveLength(p.features.length);
      for (const k of p.featureKeys) for (const src of L) expect(src).toContain(`'billing.f.${k}'`);
    }
    for (const src of L) expect(src).not.toMatch(/'billing\.[^']+': '[^']*(Stripe|demo mode|демо-режим)/i);
  });
});
