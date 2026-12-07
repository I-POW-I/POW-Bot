/**
 * Database tidy-up: the old copies that moves and restores leave in the data folder, and how big the database is getting.
 * Only files with a dated name are ever offered for deletion. The live database and settings are never touched here.
 */

const fs = require('fs');
const path = require('path');
const database = require('./database');
const globalConfig = require('./globalConfig');
const { audit } = require('./diagnostics');

const DATA = path.join(__dirname, '..', 'data');
const OLD = /\.(before|replaced)-[\w-]+$|^pow-bot\.from-postgres\.db$|^pow-bot\.before-[\w-]+/;
const KEEP_DAYS = 400;
const mb = (n) => n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

/** Old copies in the data folder: [{ name, size }]. */
function leftovers() {
  try { return fs.readdirSync(DATA).filter(n => OLD.test(n)).map(n => ({ name: n, size: fs.statSync(path.join(DATA, n)).size })).sort((a, b) => b.size - a.size); }
  catch { return []; }
}

/** The files that are still in use or are the way back, so the owner can see what is NOT being offered. */
function kept() {
  return ['pow-bot.db', 'guild-config.json', 'global-config.json', 'use-postgres'].filter(n => fs.existsSync(path.join(DATA, n))).map(n => ({ name: n, size: fs.statSync(path.join(DATA, n)).size }));
}

/** Delete the old copies. Returns { deleted, bytes }. */
function removeLeftovers(by) {
  let deleted = 0, bytes = 0;
  for (const f of leftovers()) {
    const full = path.join(DATA, f.name);
    if (path.dirname(full) !== DATA) continue;
    try { fs.rmSync(full, { force: true }); deleted++; bytes += f.size; } catch { /* skipped */ }
  }
  audit({ action: 'Database tidy-up', actor: by, details: `${deleted} old copies, ${mb(bytes)}` });
  return { deleted, bytes };
}

const dayKey = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

/** Once a day: note how big the database is and how many rows it holds. */
async function snapshotDaily() {
  const today = dayKey();
  if (globalConfig.get().dbHistory?.[today]) return false;
  const b = database.active(); if (!b) return false;
  let size = 0, rows = 0;
  try {
    size = b.name === 'postgres' ? Number((await b.one('SELECT pg_database_size(current_database()) AS s'))?.s || 0) : fs.statSync(database.DB_PATH).size;
    rows = Object.values(await require('./db/migrate').fingerprint(b)).reduce((a, v) => a + v.rows, 0);
  } catch { return false; }
  globalConfig.update(s => {
    s.dbHistory = s.dbHistory || {}; s.dbHistory[today] = { size, rows };
    const oldest = dayKey(Date.now() - KEEP_DAYS * 86_400_000);
    for (const k of Object.keys(s.dbHistory)) if (k < oldest) delete s.dbHistory[k];
  });
  return true;
}

/** The last few samples and how much it grew over them. */
function history(n = 8) {
  const h = globalConfig.get().dbHistory || {}, keys = Object.keys(h).sort().slice(-n);
  const list = keys.map(k => ({ day: k, ...h[k] }));
  const first = list[0], last = list[list.length - 1];
  return { list, grew: first && last && first !== last ? { days: list.length - 1, size: last.size - first.size, rows: last.rows - first.rows } : null };
}

module.exports = { leftovers, kept, removeLeftovers, snapshotDaily, history, mb, OLD };
