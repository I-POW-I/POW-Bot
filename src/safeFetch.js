/**
 * Downloading from an address someone typed in (a feed URL, a picture in a feed) without trusting it.
 *
 * Without these checks a server admin could point a feed at an address inside the host's own network
 * (http://169.254.169.254/, http://localhost:...) and have the answer posted into Discord, or at a huge file to fill the bot's memory.
 *
 *   check(url)              throws UnsafeUrl (its message is fit to show) unless the address is a normal public web address
 *   safeFetch(url, opts)    fetch(), but every address on the way (redirects included) is checked first, and redirects are limited
 *   readBody(res, max)      the response body as a Buffer, stopped as soon as it passes `max` bytes (never read whole first)
 *   fetchBuffer / fetchText the two together
 *
 * One gap remains: the address is looked up once to check it and again by fetch(), so a name that changes its answer in between
 * (DNS rebinding) is not caught. That needs a custom connection and is not worth a new dependency for a bot that only
 * reads public feeds; the checks above stop everything that does not need that trick.
 */

const dns = require('node:dns').promises;
const net = require('node:net');

class UnsafeUrl extends Error { constructor(message) { super(message); this.name = 'UnsafeUrl'; } }

const PORTS = new Set(['', '80', '443', '8080', '8443']);
const BLOCKED_NAMES = /(^|\.)(localhost|local|internal|lan|home|corp|intranet|home\.arpa)$/i;

const blocked = new net.BlockList();
for (const [net4, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(net4, bits, 'ipv4');
for (const [net6, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32], ['64:ff9b::', 96], ['2002::', 16]]) blocked.addSubnet(net6, bits, 'ipv6');

/** True if this IP address is not a public one. */
function isPrivateAddress(ip) {
  const bare = String(ip).replace(/^\[|\]$/g, '').split('%')[0];
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);   // an IPv4 address written as IPv6
  const addr = mapped ? mapped[1] : bare;
  const family = net.isIP(addr);
  if (!family) return true;                                      // not an address at all: never treat as safe
  return blocked.check(addr, family === 4 ? 'ipv4' : 'ipv6');
}

/** The part of check() that needs no network: a readable message, or null if the address looks fine. */
function problemWith(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { return 'That is not a web address. Paste the full URL, starting with https://'; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Only http:// and https:// addresses can be used.';
  if (u.username || u.password) return 'The address cannot contain a username or password.';
  if (!PORTS.has(u.port)) return 'That address uses an unusual port. Only normal web ports are allowed.';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return isPrivateAddress(host) ? 'That address points inside a private network, so it cannot be used.' : null;
  if (BLOCKED_NAMES.test(host) || !host.includes('.')) return 'That address points inside a private network, so it cannot be used.';
  return null;
}

/** Throws UnsafeUrl unless the address is a normal public web address. Returns the parsed URL. */
async function check(raw) {
  const why = problemWith(raw);
  if (why) throw new UnsafeUrl(why);
  const u = new URL(String(raw)), host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return u;
  let found;
  try { found = await dns.lookup(host, { all: true, verbatim: true }); }
  catch { throw new UnsafeUrl(`The address ${host} could not be found.`); }
  if (!found.length || found.some(a => isPrivateAddress(a.address))) throw new UnsafeUrl('That address points inside a private network, so it cannot be used.');
  return u;
}

/** fetch(), checking the address and every redirect. Returns the final Response (body not yet read). */
async function safeFetch(raw, { headers, signal, timeout = 15000, maxRedirects = 5 } = {}) {
  const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
  let url = String(raw);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await check(url);
    const res = await fetch(url, { headers, signal: sig, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      try { await res.body?.cancel(); } catch { /* nothing to cancel */ }
      try { url = new URL(res.headers.get('location'), url).toString(); } catch { throw new UnsafeUrl('The address redirected somewhere that is not a web address.'); }
      continue;
    }
    return res;
  }
  throw new UnsafeUrl('The address redirected too many times.');
}

/** The body as a Buffer. Stops (and throws) as soon as it is bigger than `max` bytes. */
async function readBody(res, max) {
  const declared = Number(res.headers.get('content-length'));
  if (declared > max) { try { await res.body?.cancel(); } catch { /* ignore */ } throw new Error('too large'); }
  if (!res.body) return Buffer.alloc(0);
  const chunks = []; let total = 0;
  for await (const chunk of res.body) {
    total += chunk.length;
    if (total > max) { try { await res.body.cancel(); } catch { /* ignore */ } throw new Error('too large'); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function fetchBuffer(raw, { max = 8 * 1024 * 1024, ...opts } = {}) {
  const res = await safeFetch(raw, opts);
  if (!res.ok) throw Object.assign(new Error(`${new URL(String(raw)).hostname} answered ${res.status}`), { status: res.status });
  return readBody(res, max);
}

module.exports = { UnsafeUrl, check, problemWith, isPrivateAddress, safeFetch, readBody, fetchBuffer };
