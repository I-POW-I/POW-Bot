/**
 * PostgreSQL through the `pg` package (a small pool of connections). On Discloud the database is only reachable over the
 * private network (VLAN), with DATABASE_URL set. For the tests an already-open client (PGlite, a real PostgreSQL engine
 * that runs inside Node) can be given instead of a URL.
 */
const { toPg, cleanParams } = require('./dialect');

const RETRYABLE = /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|Connection terminated|57P01|57P02|08006|08003|08001/;

function create({ url, client = null, max = 5 } = {}) {
  let pool = client, lastError = null;

  async function init() {
    if (pool) return;
    const pg = require('pg');
    // bigint and numeric come back as numbers (milliseconds and sums fit easily), not as text
    const types = { getTypeParser: (oid, format) => (oid === 20 || oid === 1700) ? Number : pg.types.getTypeParser(oid, format) };
    pool = new pg.Pool({ connectionString: url, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 30_000, statement_timeout: 20_000, keepAlive: true, types });
    pool.on('error', (err) => { lastError = err; });      // an idle connection dropped: the next query opens a new one
    await pool.query('select 1');                          // fail now, not on the first real query
  }

  async function query(sql, params = []) {
    const text = toPg(sql), values = cleanParams(params);
    try { return await pool.query(text, values); }
    catch (err) {
      if (!RETRYABLE.test(`${err.code} ${err.message}`)) throw err;
      await new Promise(r => setTimeout(r, 500));          // a dropped connection: one more try on a fresh one
      return pool.query(text, values);
    }
  }

  return {
    name: 'postgres',
    init,
    flush() {},
    async run(sql, params) { const r = await query(sql, params); return r.rowCount ?? 0; },
    async one(sql, params) { const r = await query(sql, params); return r.rows[0] || null; },
    async all(sql, params) { return (await query(sql, params)).rows; },
    async exec(sql) { await pool.query(sql); },
    async close() { try { await pool?.end(); } catch { /* already closed */ } pool = null; },
    isOpen: () => !!pool,
    lastError: () => lastError,
  };
}

module.exports = { create };
