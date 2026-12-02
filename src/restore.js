/**
 * Restoring from a backup. Everything is checked before anything is changed:
 *
 *   parse(buffer, name)   read a backup the owner sent (a weekly backup zip, or the Export file from /owner > Database)
 *   plan(parsed)          what is in it, set against what the bot holds now. Reads only
 *   apply(...)            a backup of what the bot holds now goes to the owner first, then the data is replaced.
 *                         If anything goes wrong part way, what was there before is put back.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const database = require('./database');
const settingsStore = require('./settingsStore');
const migrate = require('./db/migrate');
const { TABLES } = require('./db/schema');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const MAX_FILE = 25 * 1024 * 1024, MAX_UNPACKED = 250 * 1024 * 1024;
const LAYOUT = 'POW-Bot database export';
const DATA = path.join(__dirname, '..', 'data');
const DOC_FILES = { 'guild-config': path.join(DATA, 'guild-config.json'), 'global-config': path.join(DATA, 'global-config.json') };

let busy = false;
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

/** The files in a standard zip, as Map(name → Buffer). */
function readZip(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('That is not a zip file.');
  const count = buf.readUInt16LE(end + 10); let at = buf.readUInt32LE(end + 16);
  const out = new Map(); let unpacked = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('The zip is damaged.');
    const method = buf.readUInt16LE(at + 10), packed = buf.readUInt32LE(at + 20), size = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28), extraLen = buf.readUInt16LE(at + 30), commentLen = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
    const name = buf.slice(at + 46, at + 46 + nameLen).toString('utf8');
    at += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    unpacked += size; if (unpacked > MAX_UNPACKED) throw new Error('The zip unpacks to far too much data.');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), raw = buf.slice(start, start + packed);
    out.set(name, method === 0 ? raw : zlib.inflateRawSync(raw));
  }
  return out;
}

/** Rows of a SQLite database file, in the same shape as an export. */
async function exportFromSqlite(buf) {
  const sqliteBackend = require('./db/sqliteBackend'), tmp = path.join(os.tmpdir(), `pow-restore-${Date.now()}.db`);
  fs.writeFileSync(tmp, buf);
  const b = sqliteBackend.create(tmp);
  try { await b.init(); return await migrate.exportAll(b); } finally { try { await b.close(); } catch { /* closed */ } fs.rmSync(tmp, { force: true }); }
}

const json = (buf, what) => { try { return JSON.parse(buf.toString('utf8')); } catch { throw new Error(`${what} could not be read.`); } };

/** → { tables, docs, exportedAt, source } or throws an Error with a message fit to show. */
async function parse(buf, name = '') {
  if (!buf?.length) throw new Error('The file is empty.');
  if (buf.length > MAX_FILE) throw new Error(`The file is ${mb(buf.length)}. Backups over ${mb(MAX_FILE)} cannot be restored this way.`);
  let data, docs = null, source;
  if (buf.readUInt32LE(0) === 0x04034b50 || /\.zip$/i.test(name)) {
    const files = readZip(buf);
    const exp = files.get('data/database-export.json'), db = files.get('data/pow-bot.db');
    if (exp) { data = json(exp, 'The database export in the zip'); source = 'a backup zip (PostgreSQL export)'; }
    else if (db) { data = await exportFromSqlite(db); source = 'a backup zip (file database)'; }
    else throw new Error('There is no database in that zip. A backup zip has data/database-export.json or data/pow-bot.db.');
    docs = {};
    for (const key of Object.keys(DOC_FILES)) { const f = files.get(`data/${key}.json`); if (f) docs[key] = json(f, `${key}.json`); }
  } else {
    let raw = buf; if (buf[0] === 0x1f && buf[1] === 0x8b) raw = zlib.gunzipSync(buf, { maxOutputLength: MAX_UNPACKED });
    data = json(raw, 'The file'); source = 'an Export file'; docs = data.settings || null;
  }
  if (data?.layout !== LAYOUT || typeof data.tables !== 'object') throw new Error('That does not look like a POW-Bot backup or export.');
  const known = new Set(TABLES.map(t => t.name));
  const unknown = Object.keys(data.tables).filter(t => !known.has(t));
  if (unknown.length) throw new Error(`It has tables this version does not know (${unknown.join(', ')}). It may come from a newer bot.`);
  for (const [k, v] of Object.entries(data.tables)) if (!Array.isArray(v)) throw new Error(`The table ${k} is not a list of rows.`);
  if (docs && (typeof docs !== 'object' || (docs['guild-config'] && typeof docs['guild-config'] !== 'object'))) throw new Error('The settings in it are damaged.');
  return { tables: data.tables, docs: docs && Object.keys(docs).length ? docs : null, exportedAt: data.exportedAt || null, source };
}

/** What a restore would do, as lines for the owner. Reads only. */
async function plan(parsed) {
  const now = await migrate.fingerprint(database.active());
  const lines = [`**From:** ${parsed.source}${parsed.exportedAt ? `, made <t:${Math.floor(Date.parse(parsed.exportedAt) / 1000)}:f>` : ''}`, '', '**Rows: the backup, and what the bot holds now**'];
  let inBackup = 0, inLive = 0;
  for (const t of TABLES) { const a = (parsed.tables[t.name] || []).length, b = now[t.name].rows; inBackup += a; inLive += b; lines.push(`· ${t.name}: ${a.toLocaleString('en-GB')} → ${b.toLocaleString('en-GB')} now${a < b ? ' (the backup has fewer)' : ''}`); }
  const servers = parsed.docs?.['guild-config'] ? Object.keys(parsed.docs['guild-config']).length : null;
  lines.push('', parsed.docs ? `**Settings:** ${servers ?? 0} servers and the owner settings come back too.` : '**Settings:** this file has none, so the current settings stay as they are.');
  const newer = inLive > inBackup;
  return { lines, inBackup, inLive, newer };
}

function applyDocs(docs) {
  for (const [name, doc] of Object.entries(docs || {})) {
    if (!(name in DOC_FILES)) continue;
    if (settingsStore.isPostgres()) settingsStore.write(name, doc); else fs.writeFileSync(DOC_FILES[name], JSON.stringify(doc, null, 2), 'utf8');
  }
  require('./guildConfig')._reset(); require('./globalConfig')._reset();
}
const currentDocs = () => ({ 'guild-config': JSON.parse(JSON.stringify(require('./guildConfig')._snapshot())), 'global-config': JSON.parse(JSON.stringify(require('./globalConfig').get())) });

/** Replace the data. Returns { ok, lines }. */
async function apply({ client, by, parsed, onStep = () => {} }) {
  if (busy) return { ok: false, lines: ['A restore is already running.'] };
  if (require('./dbMigrate').isBusy()) return { ok: false, lines: ['A database move is running. Wait for it to finish.'] };
  busy = true;
  try {
    onStep('Sending you a backup of what the bot holds now');
    const safety = await require('./backup').run(client, 'restore');
    if (!safety.ok) return { ok: false, lines: [`Stopped before anything changed: the safety backup could not be sent (${safety.error}).`] };

    const t0 = Date.now(), b = database.active();
    const result = await database.withGate(async () => {
      onStep('Holding the bot still');
      await settingsStore.flush();
      const before = await migrate.exportAll(b), beforeDocs = currentDocs();
      try {
        onStep('Replacing the data');
        await migrate.clear(b);
        await migrate.importTables(b, parsed.tables, (t, done, all) => onStep(`Writing ${t} (${done.toLocaleString('en-GB')} of ${all.toLocaleString('en-GB')})`));
        onStep('Checking every table');
        const fp = await migrate.fingerprint(b), wrong = TABLES.filter(t => fp[t.name].rows !== (parsed.tables[t.name] || []).length).map(t => `${t.name}: ${fp[t.name].rows} written, ${(parsed.tables[t.name] || []).length} expected`);
        if (wrong.length) throw new Error(`The check found differences: ${wrong.join('; ')}`);
        if (parsed.docs) { applyDocs(parsed.docs); await settingsStore.flush(); }
        return { ok: true };
      } catch (err) {
        log('ERROR', 'Restore failed, putting the previous data back', { tag: 'DATA', err });
        try { await migrate.clear(b); await migrate.importTables(b, before.tables); applyDocs(beforeDocs); await settingsStore.flush(); }
        catch (undo) { log('ERROR', 'Could not put the previous data back', { tag: 'DATA', err: undo }); return { ok: false, error: err.message, undoFailed: true }; }
        return { ok: false, error: err.message };
      }
    });
    if (!result.ok) return { ok: false, lines: [`The restore did not complete: ${result.error}`, result.undoFailed ? '**Putting the old data back also failed.** The safety backup in your DMs holds it.' : 'The previous data was put back, so nothing changed.'] };
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    audit({ action: 'Restored from a backup', actor: by, details: `${secs}s, ${parsed.source}` });
    log('INFO', 'Restored from a backup', { tag: 'DATA', seconds: secs });
    return { ok: true, lines: [`Restored in ${secs}s and every table checked.`, `The data from before is in your DMs as a backup.`, '-# Restarting the bot makes sure everything reads the restored data fresh.'] };
  } finally { busy = false; }
}

module.exports = { parse, plan, apply, readZip, isBusy: () => busy, MAX_FILE };
