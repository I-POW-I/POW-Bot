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

/** The files in a standard zip, as Map(name → Buffer). Sizes in the zip's headers are not trusted: every read is bounds-checked and unpacking is capped. */
function readZip(buf) {
  const damaged = () => new Error('The zip is damaged.');
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('That is not a zip file.');
  try {
    const count = buf.readUInt16LE(end + 10); let at = buf.readUInt32LE(end + 16);
    const out = new Map(); let unpacked = 0;
    for (let n = 0; n < count; n++) {
      if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw damaged();
      const method = buf.readUInt16LE(at + 10), packed = buf.readUInt32LE(at + 20), size = buf.readUInt32LE(at + 24);
      const nameLen = buf.readUInt16LE(at + 28), extraLen = buf.readUInt16LE(at + 30), commentLen = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
      const name = buf.slice(at + 46, at + 46 + nameLen).toString('utf8');
      at += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith('/')) continue;
      unpacked += size; if (unpacked > MAX_UNPACKED) throw new Error('The zip unpacks to far too much data.');
      if (local + 30 > buf.length) throw damaged();
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      if (start + packed > buf.length) throw damaged();
      const raw = buf.slice(start, start + packed);
      if (method === 0) out.set(name, raw);
      else if (method === 8) out.set(name, zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, size) }));   // a file that unpacks bigger than its header says is rejected
      else throw damaged();
    }
    return out;
  } catch (err) {
    if (/far too much data|damaged|not a zip/.test(err.message)) throw err;
    throw damaged();
  }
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
    if (exp) { data = json(exp, 'The database export in the zip'); source = 'a backup zip (database export)'; }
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
  const leftOut = Array.isArray(data.leftOut) ? data.leftOut.filter(t => known.has(t)) : [];
  return { tables: data.tables, docs: docs && Object.keys(docs).length ? docs : null, exportedAt: data.exportedAt || null, source, leftOut };
}

/** What a restore would do, as lines for the owner. Reads only. */
async function plan(parsed) {
  const now = await migrate.fingerprint(database.active());
  const lines = [`**From:** ${parsed.source}${parsed.exportedAt ? `, made <t:${Math.floor(Date.parse(parsed.exportedAt) / 1000)}:f>` : ''}`, '', '**Rows: the backup, and what the bot holds now**'];
  let inBackup = 0, inLive = 0;
  for (const t of TABLES) { const a = (parsed.tables[t.name] || []).length, b = now[t.name].rows; inBackup += a; inLive += b; lines.push(`· ${t.name}: ${a.toLocaleString('en-GB')} → ${b.toLocaleString('en-GB')} now${a < b ? ' (the backup has fewer)' : ''}`); }
  const servers = parsed.docs?.['guild-config'] ? Object.keys(parsed.docs['guild-config']).length : null;
  lines.push('', parsed.docs ? `**Settings:** ${servers ?? 0} servers and the owner settings come back too.` : '**Settings:** this file has none, so the current settings stay as they are.');
  if (parsed.leftOut?.length) lines.push('', `**Left out of this backup to fit Discord's size limit:** ${parsed.leftOut.join(', ')}. Restoring empties ${parsed.leftOut.length === 1 ? 'that table' : 'those tables'}.`);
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

// ── One server only ───────────────────────────────────────────────────────────

/**
 * Restoring one server from a backup leaves every other server as it is. The tables that belong to a server are found from the
 * table list itself, so a table added later is covered without anyone remembering to add it here. Two tables have no server column
 * of their own and follow their parent: giveaway entries (the giveaway) and suggestion votes (the suggestion).
 */
const CHILDREN = [{ name: 'giveaway_entries', parent: 'giveaways', fk: 'giveaway_id' }, { name: 'suggestion_votes', parent: 'suggestions', fk: 'suggestion_id' }];
const guildTables = () => TABLES.filter(t => t.cols.includes('guild_id')).map(t => t.name);
const tableDef = (name) => TABLES.find(t => t.name === name);

/** The backup's rows for one server, by table. A table the backup left out is not in the result, so the live rows there are kept. */
function rowsFor(parsed, guildId) {
  const id = String(guildId), out = {};
  for (const t of guildTables()) { if ((parsed.leftOut || []).includes(t) || !Array.isArray(parsed.tables[t])) continue; out[t] = parsed.tables[t].filter(r => String(r.guild_id) === id); }
  for (const c of CHILDREN) {
    if ((parsed.leftOut || []).includes(c.name) || !Array.isArray(parsed.tables[c.name]) || !out[c.parent]) continue;
    const ids = new Set(out[c.parent].map(r => String(r.id)));
    out[c.name] = parsed.tables[c.name].filter(r => ids.has(String(r[c.fk])));
  }
  return out;
}

/** The servers a backup holds something for, busiest first: [{ id, rows, settings }]. */
function serversIn(parsed) {
  const seen = new Map();
  for (const t of guildTables()) for (const r of parsed.tables[t] || []) { const g = String(r.guild_id); seen.set(g, (seen.get(g) || 0) + 1); }
  for (const g of Object.keys(parsed.docs?.['guild-config'] || {})) if (!seen.has(g)) seen.set(g, 0);
  return [...seen].map(([id, rows]) => ({ id, rows, settings: !!parsed.docs?.['guild-config']?.[id] })).sort((a, b) => b.rows - a.rows);
}

const liveWhere = (t) => CHILDREN.find(c => c.name === t) ? `${CHILDREN.find(c => c.name === t).fk} IN (SELECT id FROM ${CHILDREN.find(c => c.name === t).parent} WHERE guild_id = ?)` : 'guild_id = ?';
async function liveCount(b, table, guildId) { return Number((await b.one(`SELECT COUNT(*) AS n FROM ${table} WHERE ${liveWhere(table)}`, [guildId]))?.n || 0); }
async function liveRows(b, table, guildId) { return b.all(`SELECT ${tableDef(table).cols.join(', ')} FROM ${table} WHERE ${liveWhere(table)}`, [guildId]); }

/** What restoring one server would do. Reads only. */
async function planGuild(parsed, guildId) {
  const b = database.active(), want = rowsFor(parsed, guildId), lines = [], names = [...guildTables(), ...CHILDREN.map(c => c.name)];
  for (const t of names) {
    if (!(t in want)) { if ((parsed.leftOut || []).includes(t)) lines.push(`· ${t}: left out of this backup, so what is there now stays`); continue; }
    const now = await liveCount(b, t, guildId);
    if (want[t].length || now) lines.push(`· ${t}: ${want[t].length.toLocaleString('en-GB')} → ${now.toLocaleString('en-GB')} now${want[t].length < now ? ' (the backup has fewer)' : ''}`);
  }
  const doc = parsed.docs?.['guild-config']?.[guildId];
  lines.push('', doc ? '**Settings:** this server\'s saved settings come back too. What is happening right now (join date, a lockdown, who holds a lock) is kept as it is.' : '**Settings:** the backup has none for this server, so its current settings stay.');
  return { lines, rows: Object.values(want).reduce((a, r) => a + r.length, 0), hasSettings: !!doc };
}

/** Rows in the backup whose id is already used by a different server's row. Restoring them would overwrite or clash with that server. */
async function clashes(b, want, guildId) {
  const found = [];
  for (const [t, rows] of Object.entries(want)) {
    if (!tableDef(t).key.every(k => k === 'id') || !rows.length) continue;
    const ids = rows.map(r => r.id).filter(v => v !== null && v !== undefined);
    for (let i = 0; i < ids.length; i += 400) {
      const slice = ids.slice(i, i + 400), mark = slice.map(() => '?').join(', ');
      const hit = await b.all(`SELECT id FROM ${t} WHERE id IN (${mark}) AND guild_id <> ?`, [...slice, guildId]);
      if (hit.length) { found.push(`${t} (${hit.length})`); break; }
    }
  }
  return found;
}

/** Put one server back from a backup. Everything else is left as it is. Returns { ok, lines }. */
async function applyGuild({ client, by, parsed, guildId, onStep = () => {} }) {
  const id = String(guildId);
  if (busy) return { ok: false, lines: ['A restore is already running.'] };
  if (require('./dbMigrate').isBusy()) return { ok: false, lines: ['A database move is running. Wait for it to finish.'] };
  if (!/^\d{15,25}$/.test(id)) return { ok: false, lines: ['That is not a server ID.'] };
  if (!client?.guilds?.cache?.has(id)) return { ok: false, lines: ['The bot is not in that server. A server it has left is cleaned up on purpose, so restoring it would only be deleted again.'] };
  busy = true;
  try {
    const want = rowsFor(parsed, id), doc = parsed.docs?.['guild-config']?.[id] || null;
    if (!Object.values(want).some(r => r.length) && !doc) return { ok: false, lines: ['That backup holds nothing for this server.'] };
    const b = database.active();
    const clash = await clashes(b, want, id);
    if (clash.length) return { ok: false, lines: [`Stopped before anything changed: some rows in the backup use ids that belong to another server now (${clash.join(', ')}). Restoring only this server would overwrite them, so use a full restore instead.`] };

    onStep('Sending you a backup of what the bot holds now');
    const safety = await require('./backup').run(client, 'restore');
    if (!safety.ok) return { ok: false, lines: [`Stopped before anything changed: the safety backup could not be sent (${safety.error}).`] };

    const guildConfig = require('./guildConfig'), { RUNTIME_KEYS } = require('./serverSettings');
    const t0 = Date.now();
    const result = await database.withGate(async () => {
      onStep('Holding the bot still');
      await settingsStore.flush();
      const before = {}; for (const t of Object.keys(want)) before[t] = await liveRows(b, t, id);
      const configBefore = guildConfig.getGuildConfig(id), hadConfig = Object.keys(configBefore).length > 0;
      const putBack = async () => {
        for (const c of CHILDREN) if (c.name in want) await b.run(`DELETE FROM ${c.name} WHERE ${liveWhere(c.name)}`, [id]);   // children first: they are found through their parent
        for (const t of Object.keys(want)) { if (CHILDREN.some(c => c.name === t)) continue; await b.run(`DELETE FROM ${t} WHERE guild_id = ?`, [id]); }
        await migrate.importTables(b, before);
        guildConfig.deleteGuildConfig(id); if (hadConfig) guildConfig.setGuildConfig(id, configBefore);
        await settingsStore.flush();
      };
      try {
        onStep('Replacing this server\'s data');
        for (const c of CHILDREN) if (c.name in want) await b.run(`DELETE FROM ${c.name} WHERE ${liveWhere(c.name)}`, [id]);
        for (const t of [...Object.keys(want)].filter(t => !CHILDREN.some(c => c.name === t)).reverse()) await b.run(`DELETE FROM ${t} WHERE guild_id = ?`, [id]);
        await migrate.importTables(b, want, (t, done, all) => onStep(`Writing ${t} (${done.toLocaleString('en-GB')} of ${all.toLocaleString('en-GB')})`));
        onStep('Checking every table');
        const wrong = [];
        for (const t of Object.keys(want)) { const n = await liveCount(b, t, id); if (n !== want[t].length) wrong.push(`${t}: ${n} written, ${want[t].length} expected`); }
        if (wrong.length) throw new Error(`The check found differences: ${wrong.join('; ')}`);
        if (doc) {
          const kept = Object.fromEntries(RUNTIME_KEYS.filter(k => k in configBefore).map(k => [k, configBefore[k]]));
          guildConfig.deleteGuildConfig(id); guildConfig.setGuildConfig(id, { ...doc, ...kept });
          await settingsStore.flush();
        }
        try { await migrate.repairCounters(b); } catch (err) { log('WARN', 'Could not move the id counters after a restore', { tag: 'DATA', err }); }
        return { ok: true };
      } catch (err) {
        log('ERROR', 'Restore of one server failed, putting its previous data back', { tag: 'DATA', err });
        try { await putBack(); } catch (undo) { log('ERROR', 'Could not put the previous data back', { tag: 'DATA', err: undo }); return { ok: false, error: err.message, undoFailed: true }; }
        return { ok: false, error: err.message };
      }
    });
    if (!result.ok) return { ok: false, lines: [`The restore did not complete: ${result.error}`, result.undoFailed ? '**Putting the old data back also failed.** The safety backup in your DMs holds it.' : 'The previous data was put back, so nothing changed.'] };
    const secs = ((Date.now() - t0) / 1000).toFixed(1), name = client.guilds.cache.get(id)?.name || id;
    audit({ action: 'Restored one server from a backup', actor: by, details: `${name}, ${secs}s, ${parsed.source}` });
    log('INFO', 'Restored one server from a backup', { tag: 'DATA', guild: name, seconds: secs });
    return { ok: true, lines: [`**${name}** restored in ${secs}s and every table checked. Other servers were not touched.`, 'The data from before is in your DMs as a backup.', '-# Messages the bot posted in that server are not part of a backup, so panels and prompts may need to be posted again from /setup.'] };
  } finally { busy = false; }
}

module.exports = { parse, plan, apply, serversIn, planGuild, applyGuild, rowsFor, guildTables, readZip, isBusy: () => busy, MAX_FILE };
