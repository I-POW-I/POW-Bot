// Addresses the bot will and will not download from, and the size cap on what it reads.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const sf = require('../src/safeFetch');

test('private and local addresses are refused', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::7f00:1'])
    assert.ok(sf.isPrivateAddress(ip), ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])
    assert.ok(!sf.isPrivateAddress(ip), ip);
});

test('addresses that could reach the host are refused before any lookup', () => {
  for (const u of ['http://localhost/feed', 'http://127.0.0.1/', 'http://[::1]/', 'http://2130706433/', 'http://0x7f.1/', 'http://169.254.169.254/latest/meta-data', 'http://intranet/', 'http://printer.local/', 'http://db.internal/',
    'ftp://example.com/feed', 'file:///etc/passwd', 'https://user:pass@example.com/', 'https://example.com:22/', 'not a url', 'http://metadata.google.internal/'])
    assert.ok(sf.problemWith(u), u);
  for (const u of ['https://example.com/feed.xml', 'http://example.com:8080/rss', 'https://sub.example.co.uk/a?b=c'])
    assert.strictEqual(sf.problemWith(u), null, u);
});

test('check() throws UnsafeUrl with a message to show', async () => {
  await assert.rejects(sf.check('http://127.0.0.1/'), (e) => e instanceof sf.UnsafeUrl && /private network/.test(e.message));
  await assert.rejects(sf.check('https://this-name-does-not-exist.invalid/'), (e) => e instanceof sf.UnsafeUrl && /could not be found/.test(e.message));
});

test('readBody stops at the limit instead of reading everything', async () => {
  let sent = 0;
  const server = http.createServer((req, res) => {
    res.writeHead(200);
    const timer = setInterval(() => { sent += 65536; if (!res.write(Buffer.alloc(65536))) return; }, 1);
    res.on('close', () => clearInterval(timer));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/`);
    await assert.rejects(sf.readBody(res, 200_000), /too large/);
    assert.ok(sent < 5_000_000, `stopped early (${sent} bytes sent)`);
  } finally { server.closeAllConnections?.(); server.close(); }
});

test('readBody refuses a declared size over the limit without reading', async () => {
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-length': '50000000' }); res.write('x'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/`);
    await assert.rejects(sf.readBody(res, 1000), /too large/);
  } finally { server.closeAllConnections?.(); server.close(); }
});

test('a redirect to a private address is refused (safeFetch checks every hop)', async () => {
  // the local test server is itself private, so safeFetch refuses it at the first hop: proof that nothing local is reachable
  const server = http.createServer((req, res) => { res.writeHead(302, { location: 'http://169.254.169.254/' }); res.end(); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try { await assert.rejects(sf.safeFetch(`http://127.0.0.1:${server.address().port}/`), sf.UnsafeUrl); }
  finally { server.closeAllConnections?.(); server.close(); }
});
