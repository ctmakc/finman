// test/geo.test.js — services/geo: IP cleaning, database directory, lookup().
// No network and no real .mmdb: the maxmind Reader is mocked, so we can prove
// that private IPs never reach the database and that records are mapped right.
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockGet = jest.fn();
const mockReader = jest.fn(() => ({ get: mockGet }));
jest.mock('maxmind', () => ({ Reader: function Reader(buf) { return mockReader(buf); } }));

const geo = require('../services/geo');

const ENV_KEYS = ['GEO_DB_DIR', 'DATABASE_PATH'];
let savedEnv;
let tmpDirs = [];

function mkTmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'geo-test-'));
  tmpDirs.push(d);
  return d;
}

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  mockGet.mockReset();
  mockReader.mockClear();
  geo.reset();
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  geo.reset();
});

afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

describe('geo.cleanIp', () => {
  test('strips the IPv4-mapped IPv6 prefix and whitespace', () => {
    expect(geo.cleanIp('::ffff:203.0.113.5')).toBe('203.0.113.5');
    expect(geo.cleanIp('  198.51.100.7  ')).toBe('198.51.100.7');
    expect(geo.cleanIp(' ::ffff:10.0.0.1')).toBe('10.0.0.1');
  });

  test('leaves plain IPv6 alone; empty input -> ""', () => {
    expect(geo.cleanIp('2001:db8::1')).toBe('2001:db8::1');
    expect(geo.cleanIp('::1')).toBe('::1');
    expect(geo.cleanIp('')).toBe('');
    expect(geo.cleanIp(null)).toBe('');
    expect(geo.cleanIp(undefined)).toBe('');
  });
});

describe('geo.geoDir', () => {
  test('GEO_DB_DIR wins', () => {
    process.env.GEO_DB_DIR = '/srv/geo-db';
    process.env.DATABASE_PATH = '/var/lib/finman/finance.db';
    expect(geo.geoDir()).toBe('/srv/geo-db');
  });

  test('otherwise <dir of DATABASE_PATH>/geo, resolved to an absolute path', () => {
    delete process.env.GEO_DB_DIR;
    process.env.DATABASE_PATH = '/var/lib/finman/finance.db';
    expect(geo.geoDir()).toBe('/var/lib/finman/geo');
    process.env.DATABASE_PATH = 'rel/dir/app.db';
    expect(geo.geoDir()).toBe(path.join(process.cwd(), 'rel', 'dir', 'geo'));
  });

  test('default database path ./data/finance.db -> ./data/geo', () => {
    delete process.env.GEO_DB_DIR;
    delete process.env.DATABASE_PATH;
    expect(geo.geoDir()).toBe(path.join(process.cwd(), 'data', 'geo'));
  });
});

describe('geo.lookup without a database', () => {
  test('empty GEO_DB_DIR -> {} for a public IP, nothing thrown, no reader created', () => {
    process.env.GEO_DB_DIR = mkTmp();
    expect(geo.lookup('8.8.8.8')).toEqual({});
    expect(geo.lookup('::ffff:1.1.1.1')).toEqual({});
    expect(mockReader).not.toHaveBeenCalled();
  });

  test('non-existent GEO_DB_DIR -> {}', () => {
    process.env.GEO_DB_DIR = path.join(mkTmp(), 'missing', 'deeper');
    expect(geo.lookup('8.8.8.8')).toEqual({});
  });
});

describe('geo.lookup with a (mocked) database', () => {
  function dirWith(files) {
    const d = mkTmp();
    for (const f of files) fs.writeFileSync(path.join(d, f), 'fake-mmdb');
    process.env.GEO_DB_DIR = d;
    return d;
  }

  test('private, loopback, link-local and ::ffff:-mapped private IPs return {} without a DB query', () => {
    dirWith(['dbip-country-lite.mmdb']);
    mockGet.mockReturnValue({ country: { iso_code: 'CA', names: { en: 'Canada' } } });
    const privateIps = [
      '10.1.2.3', '127.0.0.1', '192.168.0.10', '172.16.0.1', '172.20.5.5', '172.31.255.255',
      '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'FE80::abcd',
      '::ffff:127.0.0.1', '::ffff:192.168.1.1', '::ffff:10.0.0.7',
    ];
    for (const ip of privateIps) expect(geo.lookup(ip)).toEqual({});
    expect(mockGet).not.toHaveBeenCalled();
  });

  test('172.15.x and 172.32.x are public (outside 172.16/12) and are looked up', () => {
    dirWith(['dbip-country-lite.mmdb']);
    mockGet.mockReturnValue({ country: { iso_code: 'US', names: { en: 'United States' } } });
    expect(geo.lookup('172.15.0.1')).toEqual({ country: 'US', countryName: 'United States' });
    expect(geo.lookup('172.32.0.1')).toEqual({ country: 'US', countryName: 'United States' });
    expect(mockGet).toHaveBeenCalledWith('172.15.0.1');
    expect(mockGet).toHaveBeenCalledWith('172.32.0.1');
  });

  test('empty / missing IP -> {} without touching the DB', () => {
    dirWith(['dbip-country-lite.mmdb']);
    expect(geo.lookup('')).toEqual({});
    expect(geo.lookup(null)).toEqual({});
    expect(geo.lookup('   ')).toEqual({});
    expect(mockGet).not.toHaveBeenCalled();
  });

  test('maps a city record to { country, countryName, city, region }; ::ffff: prefix is stripped before the query', () => {
    dirWith(['dbip-city-lite.mmdb', 'dbip-country-lite.mmdb']);
    mockGet.mockReturnValue({
      country: { iso_code: 'CA', names: { en: 'Canada', fr: 'Canada' } },
      city: { names: { en: 'Ottawa' } },
      subdivisions: [{ names: { en: 'Ontario' } }],
    });
    expect(geo.lookup('::ffff:203.0.113.9')).toEqual({
      country: 'CA', countryName: 'Canada', city: 'Ottawa', region: 'Ontario',
    });
    expect(mockGet).toHaveBeenCalledWith('203.0.113.9');
  });

  test('country-only record -> no city/region keys', () => {
    dirWith(['dbip-country-lite.mmdb']);
    mockGet.mockReturnValue({ country: { iso_code: 'UA', names: { en: 'Ukraine' } } });
    expect(geo.lookup('203.0.113.10')).toEqual({ country: 'UA', countryName: 'Ukraine' });
  });

  test('unknown IP (reader returns null) or a reader that throws -> {}', () => {
    dirWith(['dbip-country-lite.mmdb']);
    mockGet.mockReturnValueOnce(null);
    expect(geo.lookup('203.0.113.11')).toEqual({});
    mockGet.mockImplementationOnce(() => { throw new Error('bad ip'); });
    expect(geo.lookup('not-an-ip')).toEqual({});
  });

  test('readers are loaded once and cached until reset()', () => {
    dirWith(['dbip-country-lite.mmdb']);
    mockGet.mockReturnValue(null);
    geo.lookup('203.0.113.1');
    geo.lookup('203.0.113.2');
    expect(mockReader).toHaveBeenCalledTimes(1);

    // Switching to an empty directory has no effect until reset().
    process.env.GEO_DB_DIR = mkTmp();
    mockGet.mockReturnValue({ country: { iso_code: 'CA', names: { en: 'Canada' } } });
    expect(geo.lookup('203.0.113.3')).toEqual({ country: 'CA', countryName: 'Canada' });
    geo.reset();
    expect(geo.lookup('203.0.113.3')).toEqual({});
  });

  test('a database file that fails to open is treated as absent', () => {
    dirWith(['dbip-country-lite.mmdb']);
    mockReader.mockImplementationOnce(() => { throw new Error('corrupt mmdb'); });
    expect(geo.lookup('203.0.113.4')).toEqual({});
    expect(mockGet).not.toHaveBeenCalled();
  });
});
