// lib/netGuard.js — addresses a person types in (their own bank API, their own AI server).
// Our server must never be talked into calling itself or its private network, so the host
// is refused when it is, or carries, a private or loopback address.
'use strict';

const net = require('net');

function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const g = v6Groups(ip);
  if (!g) return true; // not a parseable address: refuse rather than guess
  const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  // IPv4 carried inside IPv6: ::a.b.c.d (compatible, also :: and ::1), ::ffff:a.b.c.d (mapped,
  // new URL() writes it as hex ::ffff:7f00:1), ::ffff:0:a.b.c.d (translated), 64:ff9b::/96
  // (NAT64) and 2002::/16 (6to4). Each one is judged by the IPv4 address it reaches.
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0 || g[5] === 0xffff)) return privateIp(v4(g[6], g[7]));
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) return privateIp(v4(g[6], g[7]));
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return privateIp(v4(g[6], g[7]));
  if (g[0] === 0x2002) return privateIp(v4(g[1], g[2]));
  return (g[0] & 0xfe00) === 0xfc00 // fc00::/7 unique local
    || (g[0] & 0xffc0) === 0xfe80 // fe80::/10 link-local
    || (g[0] & 0xffc0) === 0xfec0 // fec0::/10 old site-local
    || (g[0] & 0xff00) === 0xff00; // ff00::/8 multicast
}
// '::ffff:7f00:1' -> [0,0,0,0,0,0xffff,0x7f00,1]; null when the text is not an IPv6 address.
function v6Groups(ip) {
  let s = String(ip).toLowerCase().split('%')[0];
  const dotted = s.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted) {
    if (!net.isIPv4(dotted[2])) return null;
    const [a, b, c, d] = dotted[2].split('.').map(Number);
    s = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0) return null;
  const parts = [...head, ...Array(fill).fill('0'), ...tail];
  if (parts.length !== 8 || !parts.every((x) => /^[0-9a-f]{1,4}$/.test(x))) return null;
  return parts.map((x) => parseInt(x, 16));
}
// Host part of a URL: names that only exist inside a network, and private address literals.
function privateHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  return !host || host === 'localhost' || /\.(localhost|internal|local)$/.test(host) || (net.isIP(host) !== 0 && privateIp(host));
}

// -> normalised https address, or null when it must not be stored or called.
function publicHttpsUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch (_) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || privateHost(u.hostname)) return null;
  // Only the path loses its trailing slash: in "?path=/" or "#/" it is part of the value.
  return u.origin + u.pathname.replace(/\/+$/, '') + u.search + u.hash;
}

module.exports = { privateIp, privateHost, publicHttpsUrl };
