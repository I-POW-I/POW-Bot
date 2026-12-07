// Backup zip: what is written can be read back, and a damaged or lying zip is refused cleanly.
const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';
const backup = require('../src/backup');
const restore = require('../src/restore');

const sample = [
  { name: 'data/a.json', data: Buffer.from(JSON.stringify({ hello: 'wörld ✓' })) },
  { name: 'src/big.txt', data: Buffer.from('x'.repeat(300_000)) },
  { name: 'empty.txt', data: Buffer.alloc(0) },
];

test('sync and async zips read back identically', async () => {
  for (const zip of [backup.makeZip(sample), await backup.makeZipAsync(sample)]) {
    const files = restore.readZip(zip);
    assert.deepStrictEqual([...files.keys()], sample.map(f => f.name));
    for (const f of sample) assert.ok(files.get(f.name).equals(f.data), f.name);
  }
});

test('a file that is not a zip is refused', () => {
  assert.throws(() => restore.readZip(Buffer.from('this is not a zip file at all, just text')), /not a zip/);
});

test('a cut-off zip says it is damaged', () => {
  const zip = backup.makeZip(sample);
  assert.throws(() => restore.readZip(zip.subarray(0, 80)), /not a zip|damaged/);
});

test('a header that points outside the file says it is damaged', () => {
  const zip = Buffer.from(backup.makeZip(sample));
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const dir = zip.readUInt32LE(end + 16);
  zip.writeUInt32LE(0xfffffff0, dir + 42);   // the first file's offset
  assert.throws(() => restore.readZip(zip), /damaged/);
});

test('a file that unpacks larger than its header says is refused', () => {
  const zip = Buffer.from(backup.makeZip([{ name: 'bomb.txt', data: Buffer.from('a'.repeat(1_000_000)) }]));
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const dir = zip.readUInt32LE(end + 16);
  zip.writeUInt32LE(100, dir + 24);   // claims 100 bytes
  assert.throws(() => restore.readZip(zip), /damaged/);
});

test('parse keeps the list of left-out tables from a backup', async () => {
  const exp = { exportedAt: new Date().toISOString(), layout: 'POW-Bot database export', leftOut: ['message_store', 'not_a_table'], tables: {} };
  const zip = backup.makeZip([{ name: 'data/database-export.json', data: Buffer.from(JSON.stringify(exp)) }]);
  const parsed = await restore.parse(zip, 'x.zip');
  assert.deepStrictEqual(parsed.leftOut, ['message_store']);
});
