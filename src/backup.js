/**
 * Weekly backup, sent to the bot owner's DMs as one zip.
 *
 * Included: the code, package.json and the data folder (database and settings).
 * Left out: .env files (secrets), node_modules (reinstalled from package.json), .git, logs and old backups.
 *
 * Discord limits how big a file can be, so a backup that is too big is made smaller in steps, and says so:
 *   1. the whole application
 *   2. the data on its own (the code is on GitHub)
 *   3. the data without the stored message text (kept 7 days, so it is the biggest and the least needed)
 *   4. the data without message text and without the activity statistics
 * Settings, giveaways, cases, birthdays, snapshots and every other server setup are never left out.
 * If even the smallest does not fit, nothing is sent and the owner is told how big the data is.
 *
 * The zip is written here directly (no extra dependency): files are deflated and listed in the standard ZIP layout.
 * Nothing is read or compressed in one go: the bot keeps answering while a backup is made.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const globalConfig = require('./globalConfig');
const { ownerIds } = require('./permissions');
const { flush } = require('./database');
const { log } = require('./logger');

const deflate = promisify(zlib.deflateRaw);
const tick = () => new Promise(resolve => setImmediate(resolve));   // let the bot do other work between big steps

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data');   // old dated copies of the database in here (see dbTidy) are not backed up
const EVERY_MS = 7 * 86_400_000;
const LIMIT = 9 * 1024 * 1024;   // Discord's default upload limit is 10 MiB
const WARN_AT = 0.6;             // tell the owner when a backup is this full
const SKIP_DIRS = new Set(['node_modules', '.git', 'logs', 'backups']);
const skipFile = (name) => name === '.env' || name.startsWith('.env.') || name.endsWith('.tmp') || name.endsWith('.log') || name === '.DS_Store';

/** What is left out at each step after the data on its own. */
const MESSAGE_TEXT = ['message_store'];
const STATISTICS = ['vc_sessions', 'stream_sessions', 'activity', 'member_events'];

/** Every file under `dir` as { rel, full }. */
async function walk(dir, out = []) {
  for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) await walk(path.join(dir, entry.name), out); }
    else if (entry.isFile() && !skipFile(entry.name) && !(dir === DATA && require('./dbTidy').OLD.test(entry.name))) out.push({ rel: path.relative(ROOT, path.join(dir, entry.name)).split(path.sep).join('/'), full: path.join(dir, entry.name) });
  }
  return out;
}

function dosTime(d) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

/** One file's three pieces of a zip, given its already-compressed bytes. */
function pieces(f, packed, when) {
  const { time, date } = dosTime(when), name = Buffer.from(f.name, 'utf8'), crc = zlib.crc32(f.data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
  local.writeUInt16LE(time, 10); local.writeUInt16LE(date, 12); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(f.data.length, 22); local.writeUInt16LE(name.length, 26);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x0800, 8); entry.writeUInt16LE(8, 10);
  entry.writeUInt16LE(time, 12); entry.writeUInt16LE(date, 14); entry.writeUInt32LE(crc, 16);
  entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(f.data.length, 24); entry.writeUInt16LE(name.length, 28);
  return { local, entry, name, packed };
}

function assemble(parts) {
  const out = [], central = [];
  let offset = 0;
  for (const p of parts) {
    p.entry.writeUInt32LE(offset, 42);
    out.push(p.local, p.name, p.packed);
    central.push(p.entry, p.name);
    offset += p.local.length + p.name.length + p.packed.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(parts.length, 8); end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...out, dir, end]);
}

/** Build a zip from [{ name, data }], all at once. Kept for small zips and for the tests. */
function makeZip(files, when = new Date()) {
  return assemble(files.map(f => pieces(f, zlib.deflateRawSync(f.data), when)));
}

/** The same zip, compressed one file at a time off the main thread. */
async function makeZipAsync(files, when = new Date()) {
  const parts = [];
  for (const f of files) { parts.push(pieces(f, await deflate(f.data), when)); await tick(); }
  return assemble(parts);
}

async function collect(dir) {
  const out = [];
  for (const f of await walk(dir)) { out.push({ name: f.rel, data: await fs.promises.readFile(f.full) }); await tick(); }
  return out;
}

const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

/**
 * The backup as a buffer, made smaller step by step until it fits.
 * Returns { zip, scope, count, leftOut, level } or throws an Error that says what size the data is.
 */
async function build() {
  try { await flush(); } catch { /* the database is saved again below if needed */ }
  const dbm = require('./dbMigrate');
  const steps = [
    { level: 1, label: 'the whole application', root: ROOT, omit: [] },
    { level: 2, label: 'the data folder only (the full backup was over Discord\'s upload limit)', root: DATA, omit: [] },
    { level: 3, label: 'the data only, without the stored message text', root: DATA, omit: MESSAGE_TEXT },
    { level: 4, label: 'the data only, without the stored message text and the activity statistics', root: DATA, omit: [...MESSAGE_TEXT, ...STATISTICS] },
  ];
  let lastSize = 0, lastError = null;
  for (const step of steps) {
    let db = null;
    try { db = await dbm.backupFiles({ omit: step.omit }); }
    catch (err) { lastError = err; log('WARN', 'Backup: the database export failed', { err }); }
    // On PostgreSQL there is no point continuing without the export: the files in data/ are out of date
    if (lastError && require('./database').active()?.name === 'postgres') throw new Error(`The PostgreSQL export failed: ${String(lastError.message || lastError).slice(0, 160)}`);
    const list = await collect(step.root);
    const files = db ? [...list.filter(f => !db.skip.has(f.name)), ...db.files] : list;
    const zip = await makeZipAsync(files);
    lastSize = zip.length;
    if (zip.length <= LIMIT) {
      const leftOut = db?.leftOut || [];
      return { zip, scope: `${step.label}${db && !step.omit.length ? ' and a full export of the database' : ''}`, count: files.length, leftOut, level: step.level };
    }
  }
  throw new Error(`The data is ${mb(lastSize)} even without message text and statistics, over Discord's ${mb(LIMIT)} upload limit. It needs a bigger place to be backed up to.`);
}

const stamp = (d = new Date()) => d.toISOString().slice(0, 10);

const TITLES = { weekly: 'Weekly backup', switch: 'Safety backup before a database change', restore: 'Safety backup before a restore', scheduled: 'Scheduled backup' };

/** Build a backup and send it to every owner. Returns { ok, error?, size?, scope?, leftOut? }. */
async function run(client, reason = 'manual') {
  const owners = ownerIds();
  if (!owners.length) return { ok: false, error: 'No owner is set (OWNER_IDS).' };
  try {
    const { zip, scope, count, leftOut, level } = await build();
    const full = zip.length / LIMIT;
    const notes = [];
    if (leftOut.length) notes.push(`Left out to fit: ${leftOut.join(', ')}. Restoring this backup empties those tables.`);
    if (full >= WARN_AT) notes.push(`This backup is ${Math.round(full * 100)}% of Discord's upload limit. It will stop fitting as the bot grows.`);
    let delivered = 0;
    for (const id of owners) {
      try {
        const user = await client.users.fetch(id);
        await user.send({ content: [`${TITLES[reason] || 'Backup'}: ${scope}, ${count} files, ${mb(zip.length)}. .env is not included.`, ...notes].join('\n'), files: [{ attachment: zip, name: `pow-bot-backup-${stamp()}.zip` }], allowedMentions: { parse: [] } });
        delivered++;
      } catch (err) { log('WARN', 'Could not send the backup to an owner (are DMs open?)', { owner: id, err }); }
    }
    if (!delivered) throw new Error('Discord would not deliver it: check that your DMs are open to this bot.');
    globalConfig.update(s => { s.backup = { lastAt: Date.now(), size: zip.length, scope, error: null, reason, level, leftOut, full: Math.round(full * 100) }; });
    log('INFO', `Backup sent (${reason})`, { size: zip.length, files: count, level });
    return { ok: true, size: zip.length, scope, leftOut };
  } catch (err) {
    globalConfig.update(s => { s.backup = { ...(s.backup || {}), error: err.message, failedAt: Date.now() }; });
    log('WARN', 'Backup failed', { err });
    return { ok: false, error: err.message };
  }
}

/** One check an hour; a backup goes out when the last one is more than a week old. */
function start(client) {
  const check = () => {
    const last = globalConfig.get().backup?.lastAt || 0, failed = globalConfig.get().backup?.failedAt || 0;
    if (Date.now() - last >= EVERY_MS && Date.now() - failed >= 6 * 3_600_000) run(client, 'weekly').catch(() => {});
  };
  setTimeout(check, 5 * 60_000).unref?.();
  setInterval(check, 3_600_000).unref?.();
}

module.exports = { makeZip, makeZipAsync, build, run, start, stamp, EVERY_MS, LIMIT, MESSAGE_TEXT, STATISTICS };
