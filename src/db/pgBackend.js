/**
 * PostgreSQL through the `pg` package (a small pool of connections). On Discloud the database is only reachable over the
 * private network (VLAN), with DATABASE_URL set. For the tests an already-open client (PGlite, a real PostgreSQL engine
 * that runs inside Node) can be given instead of a URL.
 */
const { toPg, cleanParams } = require('./dialect');

const RETRYABLE = /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|Connection terminated|57P01|57P02|08006|08003|08001/;

function create({ url, client = null, max = 5 } = {}) {
  let pool = client, lastError = null, hourly = null;

  // What the database did since the last summary line, so a slow hour can be read from the console afterwards.
  const fresh = () => ({ since: Date.now(), queries: 0, totalMs: 0, slowestMs: 0, opened: 0, slowestConnectMs: 0, retries: 0, waited: 0, busiest: 0 });
  let stats = fresh(), inFlight = 0;                     // inFlight: queries running or waiting for a connection right now

  // At most one line per 30 seconds for each kind of problem, with a count of the ones left out.
  const lastLine = {}, leftOut = {};
  function warnOnce(kind, message, extra) {
    const now = Date.now();
    if (now - (lastLine[kind] || 0) < 30_000) { leftOut[kind] = (leftOut[kind] || 0) + 1; return; }
    lastLine[kind] = now;
    try { require('../logger').log('WARN', message, { tag: 'DATA', ...extra, ...(leftOut[kind] ? { leftOutSinceLastLine: leftOut[kind] } : {}) }); } catch { /* writing the log never fails a query */ }
    leftOut[kind] = 0;
  }

  function noteConnect(ms) {
    stats.opened++;
    if (ms > stats.slowestConnectMs) stats.slowestConnectMs = ms;
    if (ms >= 300) warnOnce('connect', 'Slow database connection', { ms, connections: pool?.totalCount ?? 'n/a' });
  }

  function summary() {
    const s = stats; stats = fresh();
    try {
      require('../logger').log('INFO', 'Database in the last hour', { tag: 'DATA', queries: s.queries, average: `${s.queries ? Math.round(s.totalMs / s.queries) : 0} ms`, slowest: `${s.slowestMs} ms`,
        busiestPool: `${s.busiest} of ${max}`, waitedForAConnection: s.waited, connectionsOpened: s.opened, slowestConnection: `${s.slowestConnectMs} ms`, retries: s.retries });
    } catch { /* writing the log never fails a query */ }
  }

  async function init() {
    if (pool) return;
    const pg = require('pg');
    // bigint and numeric come back as numbers (milliseconds and sums fit easily), not as text
    const types = { getTypeParser: (oid, format) => (oid === 20 || oid === 1700) ? Number : pg.types.getTypeParser(oid, format) };
    // the same connection as always, only timed: opening one costs the first query after a quiet moment its time
    class TimedClient extends pg.Client {
      connect(cb) {
        const started = Date.now();
        if (cb) return super.connect((err, ...rest) => { if (!err) noteConnect(Date.now() - started); cb(err, ...rest); });
        return super.connect().then((r) => { noteConnect(Date.now() - started); return r; });
      }
    }
    pool = new pg.Pool({ connectionString: url, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 30_000, statement_timeout: 20_000, keepAlive: true, types, Client: TimedClient });
    pool.on('error', (err) => { lastError = err; });      // an idle connection dropped: the next query opens a new one
    await pool.query('select 1');                          // fail now, not on the first real query
    stats = fresh();                                       // the start-up connection is not part of the first hour
    hourly = setInterval(summary, 3_600_000); hourly.unref();
  }

  // A query that takes a second or more is written down with how many others were waiting for a free connection,
  // so a slow database can be told apart from a full pool. At most one line per 30 seconds.
  let lastSlow = 0, slowSkipped = 0;
  function noteSlow(text, ms) {
    if (ms < 1000) return;
    const now = Date.now();
    if (now - lastSlow < 30_000) { slowSkipped++; return; }
    lastSlow = now;
    try {
      require('../logger').log('WARN', 'Slow database query', { tag: 'DATA', ms, waiting: pool?.waitingCount ?? 'n/a', connections: pool?.totalCount ?? 'n/a', query: text.replace(/\s+/g, ' ').slice(0, 90), ...(slowSkipped ? { leftOutSinceLastLine: slowSkipped } : {}) });
    } catch { /* writing the log never fails a query */ }
    slowSkipped = 0;
  }

  async function query(sql, params = []) {
    const text = toPg(sql), values = cleanParams(params), started = Date.now();
    if (inFlight >= max) stats.waited++;                                                          // every connection is busy: this query has to wait for one
    inFlight++; if (Math.min(inFlight, max) > stats.busiest) stats.busiest = Math.min(inFlight, max);
    try { const res = await pool.query(text, values); const ms = Date.now() - started; note(ms); noteSlow(text, ms); return res; }
    catch (err) {
      if (!RETRYABLE.test(`${err.code} ${err.message}`)) throw err;
      stats.retries++;
      warnOnce('retry', 'The database connection dropped, trying once more', { code: err.code || 'none', reason: String(err.message || '').slice(0, 80) });
      await new Promise(r => setTimeout(r, 500));          // a dropped connection: one more try on a fresh one
      return pool.query(text, values);
    } finally { inFlight--; }
  }
  function note(ms) { stats.queries++; stats.totalMs += ms; if (ms > stats.slowestMs) stats.slowestMs = ms; }

  return {
    name: 'postgres',
    init,
    flush() {},
    async run(sql, params) { const r = await query(sql, params); return r.rowCount ?? 0; },
    async one(sql, params) { const r = await query(sql, params); return r.rows[0] || null; },
    async all(sql, params) { return (await query(sql, params)).rows; },
    async exec(sql) { await pool.query(sql); },
    async close() { clearInterval(hourly); try { await pool?.end(); } catch { /* already closed */ } pool = null; },
    isOpen: () => !!pool,
    lastError: () => lastError,
    /** What the bot's own connections are doing now and since the last hourly line (for /owner > Discloud > Database). */
    poolInfo: () => ({ max, open: pool?.totalCount ?? null, idle: pool?.idleCount ?? null, waiting: pool?.waitingCount ?? null, ...stats, average: stats.queries ? Math.round(stats.totalMs / stats.queries) : 0 }),
  };
}

module.exports = { create };
