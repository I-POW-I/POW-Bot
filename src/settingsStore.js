/**
 * Where the two settings documents live once the bot runs on PostgreSQL:
 *
 *   guild-config   every server's /setup choices (src/guildConfig.js)
 *   global-config  the owner's settings (src/globalConfig.js)
 *
 * On SQLite they stay in their JSON files in data/, exactly as before. On PostgreSQL each document is one row in the `kv` table.
 * It is loaded into memory at startup, so reading a setting is still instant and synchronous. A change is written to the
 * database a moment later (changes in the same second are written together) and always on shutdown.
 */

const SAVE_DELAY_MS = 400;
const RETRY_MS      = 5000;

let backend = null;
let loaded  = false;
const docs  = new Map();
const dirty = new Set();
let timer   = null;
let chain   = Promise.resolve();

/** True when this process is meant to use PostgreSQL (so the documents must come from there, never from the old files). */
function expectsPostgres() {
  if (process.env.POW_TEST_PG) return true;
  try { return !!process.env.DATABASE_URL && require('./database').switched(); } catch { return false; }
}

async function init(b) {
  backend = b; docs.clear(); dirty.clear(); loaded = false;
  if (b.name !== 'sqlite') {
    for (const row of await b.all('SELECT name, value FROM kv')) {
      try { docs.set(row.name, JSON.parse(row.value)); } catch { /* a damaged row is treated as missing */ }
    }
  }
  loaded = true;
}

/** Start using PostgreSQL with these documents (the ones already in memory), after the owner switched. */
function adopt(b, documents) {
  backend = b; docs.clear(); dirty.clear(); loaded = true;
  for (const [key, value] of Object.entries(documents)) docs.set(key, value);
}

/** The saved document, or null when it lives in a file (SQLite). Throws if PostgreSQL is expected but not loaded yet. */
function read(name) {
  if (!loaded) { if (expectsPostgres()) throw new Error(`settings "${name}" were read before the database was ready`); return null; }
  if (backend.name === 'sqlite') return null;
  return docs.get(name) || {};
}

/** Keep a document. Returns false when it should be written to a file instead (SQLite). */
function write(name, data) {
  if (!loaded || backend.name === 'sqlite') return false;
  docs.set(name, data);
  dirty.add(name);
  if (!timer) { timer = setTimeout(() => { timer = null; flush().catch(() => {}); }, SAVE_DELAY_MS); timer.unref?.(); }
  return true;
}

/** Write every changed document now. Resolves when they are saved. */
function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  chain = chain.then(async () => {
    for (const name of [...dirty]) {
      try {
        await backend.run('INSERT INTO kv (name, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', [name, JSON.stringify(docs.get(name)), Date.now()]);
        dirty.delete(name);
      } catch (err) {
        console.error(`[settingsStore] could not save "${name}", will retry:`, err?.message || err);   // not log(): a failing save must not cause more saves
        if (!timer) { timer = setTimeout(() => { timer = null; flush().catch(() => {}); }, RETRY_MS); timer.unref?.(); }
      }
    }
  });
  return chain;
}

const isPostgres = () => !!backend && backend.name !== 'sqlite';

module.exports = { init, adopt, read, write, flush, isPostgres, expectsPostgres, DOCS: ['guild-config', 'global-config'] };
