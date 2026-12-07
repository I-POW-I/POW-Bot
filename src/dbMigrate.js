/**
 * Moving the bot between its two storages, started by the owner from /owner > Database:
 *
 *   check()               can PostgreSQL be reached, and what is in it
 *   dryRun()              what a move would copy. Reads only: nothing is written anywhere
 *   testImport()          copy everything into PostgreSQL and compare, without switching (the bot stays on the file)
 *   switchToPostgres()    backup, then hold the bot still for a moment, copy, compare, and only if identical start using PostgreSQL
 *   switchToFile()        the same the other way, so there is always a way back
 *
 * Nothing is ever deleted from the storage being left: the file keeps its copy (and a dated extra copy is made), and
 * PostgreSQL keeps its tables. If anything does not match, the bot stays exactly where it was.
 */
const fs   = require('fs');
const path = require('path');
const database      = require('./database');
const settingsStore = require('./settingsStore');
const migrate       = require('./db/migrate');
const schema        = require('./db/schema');
const sqliteBackend = require('./db/sqliteBackend');
const { audit }     = require('./diagnostics');
const { log }       = require('./logger');

const DATA = path.join(__dirname, '..', 'data');
const DOC_FILES = { 'guild-config': path.join(DATA, 'guild-config.json'), 'global-config': path.join(DATA, 'global-config.json') };

let busy = null;     // what is running now, so two moves can never overlap
let last = null;     // { at, action, ok, lines } of the last one, for the screen

const configured = () => /^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || '');
const stamp = () => new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
const rowsText = (fp) => Object.entries(fp).map(([t, v]) => `${t}: ${v.rows.toLocaleString('en-GB')}`);
const total = (fp) => Object.values(fp).reduce((a, v) => a + v.rows, 0);

function docs() {
  return { 'guild-config': require('./guildConfig')._snapshot(), 'global-config': require('./globalConfig').get() };
}

async function openPg() { const b = database.openPostgres(); await b.init(); return b; }

async function writeDocs(b, documents) {
  for (const [name, value] of Object.entries(documents)) {
    await b.run('INSERT INTO kv (name, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', [name, JSON.stringify(value), Date.now()]);
  }
}

function record(action, ok, lines) { last = { at: Date.now(), action, ok, lines }; return last; }

/** Run one move at a time. */
async function exclusive(name, fn) {
  if (busy) return { ok: false, lines: [`Another step is still running (${busy}). Wait for it to finish.`] };
  busy = name;
  try { return await fn(); }
  catch (err) { log('ERROR', `Database step failed: ${name}`, { tag: 'DATA', err }); return record(name, false, [`It stopped part way: ${require('./dbCheck').explain(err)}`, '-# Nothing was switched. The bot is still using the storage it was using before.']); }
  finally { busy = null; }
}

// ── What the screen shows ─────────────────────────────────────────────────────

async function status() {
  const b = database.active();
  let fp = null, size = null;
  try { fp = b ? await migrate.fingerprint(b) : null; } catch { /* shown as unknown */ }
  try {
    if (b?.name === 'postgres') size = mb(Number((await b.one('SELECT pg_database_size(current_database()) AS s'))?.s || 0));
    else size = mb(fs.statSync(database.DB_PATH).size);
  } catch { /* no file yet */ }
  return { backend: database.name(), configured: configured(), switched: database.switched(), rows: fp ? total(fp) : null, tables: fp ? rowsText(fp) : [], size, busy, last };
}

// ── Check and dry run ─────────────────────────────────────────────────────────

async function check() {
  return exclusive('check', async () => {
    if (!configured()) return record('check', false, ['`DATABASE_URL` is not set. Add it in Discloud (the database page shows the address), then restart the bot.']);
    const started = Date.now(); let pg;
    try { pg = await openPg(); } catch (err) { return record('check', false, [`Could not connect: ${require('./dbCheck').explain(err)}`]); }
    try {
      const v = await pg.one('select version() as v, current_database() as db');
      const lines = [`Connected to **${v.db}** in ${Date.now() - started} ms`, String(v.v).split(' ').slice(0, 2).join(' ')];
      const present = [];
      for (const t of schema.TABLES) { const r = await pg.one('select to_regclass(?) as t', [t.name]); if (r?.t) present.push(t.name); }
      if (!present.length) lines.push('No bot tables there yet: the first test import or switch creates them.');
      else lines.push(`Tables there: ${present.length} of ${schema.TABLES.length}`);
      return record('check', true, lines);
    } finally { await pg.close(); }
  });
}

async function dryRun() {
  return exclusive('dry run', async () => {
    const from = database.active();
    if (!from || from.name !== 'sqlite') return record('dry run', false, ['The bot is already using PostgreSQL. Use "Switch back to the file" to move it the other way.']);
    if (!configured()) return record('dry run', false, ['`DATABASE_URL` is not set, so there is nowhere to copy to yet.']);
    let pg;
    try { pg = await openPg(); } catch (err) { return record('dry run', false, [`Could not connect: ${require('./dbCheck').explain(err)}`]); }
    try {
      const fp = await migrate.fingerprint(from);
      const lines = ['This is only a look. Nothing was written.', `Would copy **${total(fp).toLocaleString('en-GB')}** rows from the file (${mb(fs.statSync(database.DB_PATH).size)}):`, ...rowsText(fp).map(l => `· ${l}`)];
      const d = docs(); lines.push(`Plus the settings of **${Object.keys(d['guild-config']).length}** servers and the owner settings.`);
      const there = await pg.one("select to_regclass('vc_sessions') as t");
      if (there?.t) {
        const dest = await migrate.fingerprint(pg);
        lines.push(total(dest) ? `PostgreSQL already holds ${total(dest).toLocaleString('en-GB')} rows from an earlier test. They would be replaced.` : 'PostgreSQL has the tables and they are empty.');
      } else lines.push('PostgreSQL has no bot tables yet. They would be created.');
      lines.push('The copy takes seconds. During the final switch the bot holds still for that long.');
      return record('dry run', true, lines);
    } finally { await pg.close(); }
  });
}

// ── Test import (no switch) ───────────────────────────────────────────────────

async function testImport(onStep = () => {}) {
  return exclusive('test import', async () => {
    const from = database.active();
    if (!from || from.name !== 'sqlite') return record('test import', false, ['The bot is already using PostgreSQL.']);
    if (!configured()) return record('test import', false, ['`DATABASE_URL` is not set.']);
    let pg; const t0 = Date.now();
    try { pg = await openPg(); } catch (err) { return record('test import', false, [`Could not connect: ${require('./dbCheck').explain(err)}`]); }
    try {
      onStep('Creating the tables');
      await schema.migrate(pg);
      await migrate.clear(pg); await pg.run('DELETE FROM kv');
      onStep('Copying');
      await migrate.copyAll(from, pg, (t, done, all) => onStep(`Copying ${t} (${done.toLocaleString('en-GB')} of ${all.toLocaleString('en-GB')})`));
      await writeDocs(pg, docs());
      onStep('Comparing');
      const diffs = migrate.compare(await migrate.fingerprint(from), await migrate.fingerprint(pg));
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      if (diffs.length) return record('test import', false, [`Copied in ${secs}s, but the comparison found differences. The bot is still on the file, so nothing is lost.`, ...diffs.map(d => `· ${d}`), '-# The bot keeps working while this runs, so a few rows added during the copy can show up here. The real switch holds the bot still, so it does not have this.']);
      return record('test import', true, [`Copied and compared in ${secs}s: every table matches.`, `${total(await migrate.fingerprint(pg)).toLocaleString('en-GB')} rows are in PostgreSQL. The bot is still on the file.`]);
    } finally { await pg.close(); }
  });
}

// ── The switch ────────────────────────────────────────────────────────────────

async function switchToPostgres({ client, by, onStep = () => {} }) {
  return exclusive('switch to PostgreSQL', async () => {
    const from = database.active();
    if (!from || from.name !== 'sqlite') return record('switch', false, ['The bot is already using PostgreSQL.']);
    if (!configured()) return record('switch', false, ['`DATABASE_URL` is not set.']);

    onStep('Sending you a backup first');
    const backup = await require('./backup').run(client, 'switch');
    if (!backup.ok) return record('switch', false, [`Stopped before anything changed: the backup could not be sent (${backup.error}). Open your DMs from this bot and try again.`]);

    let pg; try { pg = await openPg(); } catch (err) { return record('switch', false, [`Stopped before anything changed. Could not connect: ${require('./dbCheck').explain(err)}`]); }
    const t0 = Date.now();
    try {
      await schema.migrate(pg);
      const result = await database.withGate(async () => {
        onStep('Holding the bot still and copying');
        await settingsStore.flush();
        database.flushSync();
        const documents = docs();
        await migrate.clear(pg); await pg.run('DELETE FROM kv');
        await migrate.copyAll(from, pg, (t, done, all) => onStep(`Copying ${t} (${done.toLocaleString('en-GB')} of ${all.toLocaleString('en-GB')})`));
        await writeDocs(pg, documents);

        onStep('Comparing every table');
        const before = await migrate.fingerprint(from), after = await migrate.fingerprint(pg);
        const diffs = migrate.compare(before, after);
        const kv = Number((await pg.one('SELECT COUNT(*) AS n FROM kv'))?.n);
        if (kv !== Object.keys(documents).length) diffs.push(`settings: ${kv} documents there, ${Object.keys(documents).length} here`);
        if (diffs.length) return { ok: false, diffs };

        // keep a dated copy of the file and settings, so going back never depends on anything that happens from here
        const tag = stamp();
        try {
          fs.copyFileSync(database.DB_PATH, path.join(DATA, `pow-bot.before-postgres-${tag}.db`));
          for (const [name, file] of Object.entries(DOC_FILES)) if (fs.existsSync(file)) fs.copyFileSync(file, path.join(DATA, `${name}.before-postgres-${tag}.json`));
        } catch (err) { log('WARN', 'Could not keep an extra copy of the file before switching', { tag: 'DATA', err }); }

        fs.writeFileSync(database.MARKER, `${new Date().toISOString()}\n`);
        const old = database.swapBackend(pg);
        settingsStore.adopt(pg, documents);
        try { old.flush(); await old.close(); } catch { /* the file is already saved */ }
        return { ok: true, fp: after };
      });
      if (!result.ok) { await pg.close(); return record('switch', false, ['The copy did not match, so the bot is still on the file and nothing changed.', ...result.diffs.map(d => `· ${d}`)]); }

      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      audit({ action: 'Database moved to PostgreSQL', actor: by, details: `${total(result.fp).toLocaleString('en-GB')} rows in ${secs}s` });
      log('INFO', 'The bot is now using PostgreSQL', { tag: 'DATA', rows: total(result.fp), seconds: secs });
      return record('switch', true, [`The bot is now using PostgreSQL. ${total(result.fp).toLocaleString('en-GB')} rows and every server's settings were copied and compared in ${secs}s.`, 'The old file was kept, plus a dated copy, in case you ever want to go back.']);
    } catch (err) {
      try { await pg.close(); } catch { /* closed */ }
      throw err;
    }
  });
}

async function switchToFile({ client, by, onStep = () => {} }) {
  return exclusive('switch back to the file', async () => {
    const from = database.active();
    if (!from || from.name !== 'postgres') return record('switch back', false, ['The bot is already using the file.']);

    onStep('Sending you a backup first');
    const backup = await require('./backup').run(client, 'switch');
    if (!backup.ok) return record('switch back', false, [`Stopped before anything changed: the backup could not be sent (${backup.error}).`]);

    const t0 = Date.now(), tag = stamp(), tmpFile = path.join(DATA, 'pow-bot.from-postgres.db');
    try { fs.rmSync(tmpFile, { force: true }); } catch { /* none */ }
    const result = await database.withGate(async () => {
      onStep('Holding the bot still and copying');
      await settingsStore.flush();
      const documents = docs();
      const tmp = sqliteBackend.create(tmpFile); await tmp.init(); await schema.migrate(tmp);
      await migrate.copyAll(from, tmp, (t, done, all) => onStep(`Copying ${t} (${done.toLocaleString('en-GB')} of ${all.toLocaleString('en-GB')})`));
      onStep('Comparing every table');
      const diffs = migrate.compare(await migrate.fingerprint(from), await migrate.fingerprint(tmp));
      if (diffs.length) { await tmp.close(); fs.rmSync(tmpFile, { force: true }); return { ok: false, diffs }; }
      await tmp.close();                                                    // writes the file

      // put the new file and the settings files in place; whatever was there is kept under a dated name
      if (fs.existsSync(database.DB_PATH)) fs.renameSync(database.DB_PATH, `${database.DB_PATH}.replaced-${tag}`);
      fs.renameSync(tmpFile, database.DB_PATH);
      for (const [name, file] of Object.entries(DOC_FILES)) {
        if (fs.existsSync(file)) fs.renameSync(file, `${file}.replaced-${tag}`);
        fs.writeFileSync(file, JSON.stringify(documents[name], null, 2), 'utf8');
      }
      fs.rmSync(database.MARKER, { force: true });

      const next = sqliteBackend.create(database.DB_PATH); await next.init();
      const old = database.swapBackend(next);
      await settingsStore.init(next);
      try { await old.close(); } catch { /* closed */ }
      return { ok: true };
    });
    if (!result.ok) return record('switch back', false, ['The copy did not match, so the bot is still on PostgreSQL and nothing changed.', ...result.diffs.map(d => `· ${d}`)]);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    audit({ action: 'Database moved back to the file', actor: by, details: `${secs}s` });
    log('INFO', 'The bot is now using the file database again', { tag: 'DATA', seconds: secs });
    return record('switch back', true, [`The bot is back on the file database (${secs}s). PostgreSQL still holds its copy, untouched.`, 'The file that was there before is kept next to it with a dated name.']);
  });
}

/** Extra files for the weekly backup when the data lives in PostgreSQL (the files on disk are then out of date). */
/**
 * The database part of a backup as files. On PostgreSQL the files in data/ are out of date, so this is always used there.
 * On the file database it is only used when tables have to be left out (`omit`), because the file itself cannot be trimmed.
 * Returns null when the plain files in data/ are already the right thing to back up.
 */
async function backupFiles({ omit = [] } = {}) {
  const b = database.active();
  if (!b) return null;
  if (b.name !== 'postgres' && !omit.length) return null;
  await settingsStore.flush();
  const exported = await migrate.exportAll(b, { omit });
  const d = docs();
  return {
    leftOut: exported.leftOut || [],
    skip: new Set(['data/pow-bot.db', 'data/guild-config.json', 'data/global-config.json']),
    files: [
      { name: 'data/database-export.json', data: Buffer.from(JSON.stringify(exported)) },
      { name: 'data/guild-config.json', data: Buffer.from(JSON.stringify(d['guild-config'], null, 2)) },
      { name: 'data/global-config.json', data: Buffer.from(JSON.stringify(d['global-config'], null, 2)) },
    ],
  };
}

module.exports = { status, check, dryRun, testImport, switchToPostgres, switchToFile, backupFiles, configured, isBusy: () => busy };
