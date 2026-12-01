/**
 * SQLite through sql.js (pure JavaScript, no native build). The whole database lives in memory and is written to
 * data/pow-bot.db in one go: batched, to a temporary file first and then renamed, so a crash cannot leave half a file.
 * This is the bot's original storage. It stays as the fallback and for the tests.
 */
const path = require('path');
const fs   = require('fs');
const { log } = require('../logger');
const { cleanParams } = require('./dialect');

const SAVE_DELAY_MS = 15000;   // saving writes the whole database out in one go, which briefly holds everything up: do it less often

function create(file) {
  const DB_PATH = file || path.join(__dirname, '..', '..', 'data', 'pow-bot.db');
  let db = null, saveTimer = null, dirty = false;

  async function init() {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const SQL = await require('sql.js')();
    db = fs.existsSync(DB_PATH) ? new SQL.Database(fs.readFileSync(DB_PATH)) : new SQL.Database();
  }

  function save() {
    if (!db) return;
    dirty = true;
    if (saveTimer) return;
    saveTimer = setTimeout(flush, SAVE_DELAY_MS);
    saveTimer.unref?.();
  }

  /** Write pending changes to disk now (synchronous, so it also works while the process is exiting). */
  function flush() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (!db || !dirty) return;
    dirty = false;
    try {
      const tmp = DB_PATH + '.tmp';
      fs.writeFileSync(tmp, Buffer.from(db.export()));
      fs.renameSync(tmp, DB_PATH);
    } catch (err) {
      dirty = true;   // try again on the next write / shutdown
      log('ERROR', 'DB save failed', { err });
    }
  }

  function withStatement(sql, fn) {
    const stmt = db.prepare(sql);
    try { return fn(stmt); } finally { stmt.free(); }   // always: a failed query used to leak its statement
  }

  return {
    name: 'sqlite',
    path: DB_PATH,
    init,
    flush,
    async run(sql, params = []) { const n = withStatement(sql, s => { s.run(cleanParams(params)); return db.getRowsModified(); }); save(); return n; },
    async one(sql, params = []) { return withStatement(sql, s => { s.bind(cleanParams(params)); return s.step() ? s.getAsObject() : null; }); },
    async all(sql, params = []) { return withStatement(sql, s => { s.bind(cleanParams(params)); const rows = []; while (s.step()) rows.push(s.getAsObject()); return rows; }); },
    async exec(sql) { db.run(sql); save(); },
    async close() { flush(); },
    isOpen: () => !!db,
  };
}

module.exports = { create };
