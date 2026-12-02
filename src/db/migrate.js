/**
 * Copying the bot's data from one database to another (SQLite file <-> PostgreSQL), and checking the copy.
 * Used by /owner > Database. Both sides share the same layout (see schema.js), so a table is copied as it is, including
 * its ids, in batches. The settings documents (server settings, owner settings) are separate and handled by dbMigrate.js.
 */
const { TABLES } = require('./schema');

const BATCH = 500;
const HAS_IDENTITY = new Set(['vc_sessions', 'stream_sessions', 'announcements', 'mod_cases', 'member_events', 'streamer_subscriptions', 'game_subscriptions']);

const n = (v) => Number(v) || 0;

/** Row counts per table, plus a few totals that would differ if anything were missing or changed. */
async function fingerprint(b) {
  const out = {};
  for (const t of TABLES) {
    const r = await b.one(`SELECT COUNT(*) AS n, COALESCE(SUM(${t.sum} % 1000003), 0) AS s, MIN(${t.key[0]}) AS lo, MAX(${t.key[0]}) AS hi FROM ${t.name}`);
    out[t.name] = { rows: n(r?.n), sum: n(r?.s), lo: r?.lo ?? null, hi: r?.hi ?? null };
  }
  return out;
}

/** Compare two fingerprints; returns the list of differences (empty means identical). */
function compare(a, b) {
  const diffs = [];
  for (const t of TABLES) {
    const x = a[t.name], y = b[t.name];
    if (x.rows !== y.rows) diffs.push(`${t.name}: ${x.rows} rows here, ${y.rows} there`);
    else if (x.sum !== y.sum) diffs.push(`${t.name}: the totals in ${t.sum} differ`);
    else if (String(x.lo) !== String(y.lo) || String(x.hi) !== String(y.hi)) diffs.push(`${t.name}: the first or last row differs`);
  }
  return diffs;
}

/** Empty every data table in the destination. */
async function clear(to) {
  for (const t of [...TABLES].reverse()) await to.run(`DELETE FROM ${t.name}`);
}

/** Copy every table. onProgress(tableName, copiedSoFar, total) is called as it goes. */
async function copyAll(from, to, onProgress = () => {}) {
  const copied = {};
  for (const t of TABLES) {
    const total = n((await from.one(`SELECT COUNT(*) AS n FROM ${t.name}`))?.n);
    const cols = t.cols.join(', ');
    const keyList = t.key.join(', ');
    let last = null, done = 0;
    for (;;) {
      let rows;
      if (last) {
        const marks = t.key.map(() => '?').join(', ');
        rows = await from.all(`SELECT ${cols} FROM ${t.name} WHERE (${keyList}) > (${marks}) ORDER BY ${keyList} LIMIT ${BATCH}`, last);
      } else rows = await from.all(`SELECT ${cols} FROM ${t.name} ORDER BY ${keyList} LIMIT ${BATCH}`);
      if (!rows.length) break;
      const one = `(${t.cols.map(() => '?').join(', ')})`;
      await to.run(`INSERT INTO ${t.name} (${cols}) VALUES ${rows.map(() => one).join(', ')}`, rows.flatMap(r => t.cols.map(c => r[c] ?? null)));
      last = t.key.map(k => rows[rows.length - 1][k]);
      done += rows.length; copied[t.name] = done;
      onProgress(t.name, done, total);
      if (rows.length < BATCH) break;
    }
    copied[t.name] = done;
    // a new row must get an id above every copied one
    if (to.name === 'postgres' && HAS_IDENTITY.has(t.name)) {
      await to.run(`SELECT setval(pg_get_serial_sequence('${t.name}', 'id'), COALESCE((SELECT MAX(id) FROM ${t.name}), 1), (SELECT MAX(id) FROM ${t.name}) IS NOT NULL)`);
    }
  }
  return copied;
}

/** Every table as plain JSON (for backups and for taking the data elsewhere). */
async function exportAll(b) {
  const out = { exportedAt: new Date().toISOString(), layout: 'POW-Bot database export', tables: {} };
  for (const t of TABLES) {
    const rows = []; let last = null;
    for (;;) {
      const batch = last
        ? await b.all(`SELECT ${t.cols.join(', ')} FROM ${t.name} WHERE (${t.key.join(', ')}) > (${t.key.map(() => '?').join(', ')}) ORDER BY ${t.key.join(', ')} LIMIT 2000`, last)
        : await b.all(`SELECT ${t.cols.join(', ')} FROM ${t.name} ORDER BY ${t.key.join(', ')} LIMIT 2000`);
      if (!batch.length) break;
      rows.push(...batch); last = t.key.map(k => batch[batch.length - 1][k]);
      if (batch.length < 2000) break;
    }
    out.tables[t.name] = rows;
  }
  return out;
}

/** Put exported rows (see exportAll) into an empty database. Returns the rows written per table. */
async function importTables(to, tables, onProgress = () => {}) {
  const written = {};
  for (const t of TABLES) {
    const rows = Array.isArray(tables?.[t.name]) ? tables[t.name] : [];
    const one = `(${t.cols.map(() => '?').join(', ')})`;
    for (let i = 0; i < rows.length; i += BATCH) {
      const slice = rows.slice(i, i + BATCH);
      await to.run(`INSERT INTO ${t.name} (${t.cols.join(', ')}) VALUES ${slice.map(() => one).join(', ')}`, slice.flatMap(r => t.cols.map(c => r[c] ?? null)));
      onProgress(t.name, Math.min(i + BATCH, rows.length), rows.length);
    }
    written[t.name] = rows.length;
    if (to.name === 'postgres' && HAS_IDENTITY.has(t.name)) {
      await to.run(`SELECT setval(pg_get_serial_sequence('${t.name}', 'id'), COALESCE((SELECT MAX(id) FROM ${t.name}), 1), (SELECT MAX(id) FROM ${t.name}) IS NOT NULL)`);
    }
  }
  return written;
}

module.exports = { fingerprint, compare, clear, copyAll, exportAll, importTables };
