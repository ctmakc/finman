// test/net-guard.test.js — lib/netGuard: addresses a person types in (their own bank API, their own
// AI server) must never make our server call itself or its private network.
// Pure functions, no database, no network.
'use strict';

const { privateIp, privateHost, publicHttpsUrl } = require('../lib/netGuard');

describe('netGuard.privateIp: IPv4 ranges', () => {
  test.each([
    ['0.0.0.0', 'this network'],
    ['10.1.2.3', '10/8'],
    ['127.0.0.1', 'loopback'],
    ['127.255.255.254', 'loopback, top of the range'],
    ['100.64.0.1', 'carrier-grade NAT 100.64/10, bottom'],
    ['100.127.255.255', 'carrier-grade NAT 100.64/10, top'],
    ['169.254.169.254', 'link-local (cloud metadata)'],
    ['172.16.0.1', '172.16/12, bottom'],
    ['172.31.255.255', '172.16/12, top'],
    ['192.168.1.1', '192.168/16'],
    ['198.18.0.1', 'benchmark 198.18/15, first half'],
    ['198.19.255.255', 'benchmark 198.18/15, second half'],
    ['224.0.0.1', 'multicast'],
    ['240.0.0.1', 'reserved 240/4'],
    ['255.255.255.255', 'broadcast'],
  ])('%s is refused (%s)', (ip) => {
    expect(privateIp(ip)).toBe(true);
  });

  test.each([
    ['8.8.8.8'],
    ['1.1.1.1'],
    ['100.63.255.255'], // just below CGNAT
    ['100.128.0.1'], // just above CGNAT
    ['172.15.255.255'], // just below 172.16/12
    ['172.32.0.1'], // just above 172.16/12
    ['192.169.0.1'],
    ['198.17.255.255'],
    ['198.20.0.1'],
    ['223.255.255.255'], // last unicast /8 before multicast
  ])('%s is a public address', (ip) => {
    expect(privateIp(ip)).toBe(false);
  });
});

describe('netGuard.privateIp: IPv6 and IPv4 carried inside IPv6', () => {
  test.each([
    ['::', 'unspecified'],
    ['::1', 'loopback'],
    ['::127.0.0.1', 'IPv4-compatible loopback'],
    ['::ffff:127.0.0.1', 'IPv4-mapped, dotted'],
    ['::ffff:7f00:1', 'IPv4-mapped, hex (how new URL() writes it)'],
    ['::ffff:0:10.0.0.1', 'IPv4-translated'],
    ['64:ff9b::a9fe:a9fe', 'NAT64 to 169.254.169.254'],
    ['2002:c0a8:0101::1', '6to4 of 192.168.1.1'],
    ['fc00::1', 'unique local fc00::/7'],
    ['fd12:3456::1', 'unique local fd00::/8'],
    ['fe80::1', 'link-local'],
    ['fe80::1%eth0', 'link-local with a zone id'],
    ['febf::1', 'link-local, top of fe80::/10'],
    ['fec0::1', 'old site-local'],
    ['ff02::1', 'multicast'],
    ['FE80::1', 'upper-case hex'],
  ])('%s is refused (%s)', (ip) => {
    expect(privateIp(ip)).toBe(true);
  });

  test.each([
    ['2001:4860:4860::8888', 'Google DNS'],
    ['2606:4700:4700::1111', 'Cloudflare DNS'],
    ['::ffff:8.8.8.8', 'IPv4-mapped public'],
    ['64:ff9b::808:808', 'NAT64 to 8.8.8.8'],
    ['2002:0808:0808::1', '6to4 of 8.8.8.8'],
    ['fbff::1', 'just below fc00::/7'],
  ])('%s is public (%s)', (ip) => {
    expect(privateIp(ip)).toBe(false);
  });

  test.each([
    ['not-an-ip'],
    [''],
    ['1:2:3:4:5:6:7:8:9'], // nine groups
    ['1::2::3'], // two "::"
    ['12345::1'], // group longer than 4 hex digits
    ['::ffff:999.1.1.1'], // the carried IPv4 is not an address
    ['gggg::1'],
  ])('unparseable %p is refused rather than guessed', (ip) => {
    expect(privateIp(ip)).toBe(true);
  });
});

describe('netGuard.privateHost: host names', () => {
  test.each([
    ['localhost'],
    ['LOCALHOST'],
    ['localhost.'], // trailing dot is the same name
    ['localhost...'],
    ['api.localhost'],
    ['db.internal'],
    ['printer.local'],
    ['[::1]'], // URL hostnames keep the brackets
    ['[::ffff:7f00:1]'],
    ['10.0.0.1'],
    [''],
    [null],
    [undefined],
  ])('%p is refused', (host) => {
    expect(privateHost(host)).toBe(true);
  });

  test.each([
    ['example.com'],
    ['example.com.'],
    ['api.bank.example'],
    ['localhost.example.com'], // "localhost" only as the whole name or the last label
    ['internal.example.com'],
    ['8.8.8.8'],
    ['[2001:4860:4860::8888]'],
  ])('%p is allowed', (host) => {
    expect(privateHost(host)).toBe(false);
  });
});

describe('netGuard.publicHttpsUrl: what may be stored and called', () => {
  test('a public https address comes back normalised, trailing slashes gone', () => {
    expect(publicHttpsUrl('https://api.example.com/')).toBe('https://api.example.com');
    expect(publicHttpsUrl('https://api.example.com/v1///')).toBe('https://api.example.com/v1');
    expect(publicHttpsUrl('  https://Example.COM/path/  ')).toBe('https://example.com/path');
    expect(publicHttpsUrl('https://example.com:443/')).toBe('https://example.com');
    expect(publicHttpsUrl('https://example.com:8443/api')).toBe('https://example.com:8443/api');
    expect(publicHttpsUrl('https://[2001:4860:4860::8888]/')).toBe('https://[2001:4860:4860::8888]');
  });

  test.each([
    ['http://api.example.com', 'plain http'],
    ['ftp://example.com', 'another scheme'],
    ['https://user:pw@api.example.com', 'credentials in the address'],
    ['https://user@api.example.com', 'user name in the address'],
    ['https://localhost:8443/x', 'localhost'],
    ['https://127.0.0.1/', 'loopback literal'],
    ['https://2130706433/', 'loopback as one decimal number'],
    ['https://0x7f.0.0.1/', 'loopback in hex'],
    ['https://0177.0.0.1/', 'loopback in octal'],
    ['https://[::1]/', 'IPv6 loopback'],
    ['https://[::ffff:127.0.0.1]/', 'IPv4-mapped loopback'],
    ['https://169.254.169.254/latest/meta-data', 'cloud metadata'],
    ['https://[fe80::1]/', 'IPv6 link-local'],
    ['https://foo.internal./', 'internal name with a trailing dot'],
    ['not a url', 'not an address'],
    ['', 'empty'],
    [null, 'null'],
    [undefined, 'undefined'],
  ])('%p is refused (%s)', (raw) => {
    expect(publicHttpsUrl(raw)).toBeNull();
  });

  // The trailing-slash trim used to run over the whole address, query and fragment included,
  // so «https://bank.example/api?path=/» was saved as «…?path=». Only the path's slash goes.
  test('a slash at the end of the query string is part of the value and must stay', () => {
    expect(publicHttpsUrl('https://bank.example/api?path=/')).toBe('https://bank.example/api?path=/');
    expect(publicHttpsUrl('https://bank.example/app#/')).toBe('https://bank.example/app#/');
    expect(publicHttpsUrl('https://bank.example/api/?path=/')).toBe('https://bank.example/api?path=/');
  });

  test('the stored address points at the host that was checked, and a second pass changes nothing', () => {
    for (const raw of ['https://bank.example?x=/', 'https://bank.example//#/', 'https://bank.example\\@127.0.0.1/', 'https://bank.example/@localhost/?a=//', 'https://bank.example.:8443/?q=/']) {
      const out = publicHttpsUrl(raw);
      expect(new URL(out).host).toBe(new URL(raw).host);
      expect(publicHttpsUrl(out)).toBe(out);
    }
    for (const raw of ['https://127.0.0.1/?path=/', 'https://localhost/#/', 'https://[::1]/a/?b=/', 'https://bank.example@10.0.0.1/?x=/']) {
      expect(publicHttpsUrl(raw)).toBeNull();
    }
  });
});
