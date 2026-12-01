/**
 * Database connection test.
 *
 * Runs once at startup when the DATABASE_URL variable is set. It connects, reads the PostgreSQL version and the
 * database name, and logs one DATA line. It does not create, read or change any of the bot's data.
 * The address and password are never logged: only the plain-English reason and the error code are.
 */
const { log } = require('./logger');

// What the common failures mean, in the order a person would check them
function explain(err) {
  const code = err?.code || '';
  const text = String(err?.message || '');
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'The database host name was not found. Turn on the private network (VLAN) for this app in Discloud, then rebuild it';
  if (code === 'ECONNREFUSED') return 'The database refused the connection. Check the host and port in DATABASE_URL, and that the database is online';
  if (code === 'ETIMEDOUT' || /timeout|timed out/i.test(text)) return 'The connection timed out. The app and the database may be on different clusters, or the private network is off';
  if (code === '28P01' || code === '28000') return 'The database rejected the user name or password in DATABASE_URL';
  if (code === '3D000') return 'The database name in DATABASE_URL does not exist';
  if (/SSL/i.test(text)) return 'The database and the bot disagree about SSL. Add or remove ?sslmode=disable in DATABASE_URL';
  if (/Invalid URL|connection string/i.test(text)) return 'DATABASE_URL is not a valid address. Copy it again from the database page in Discloud';
  return 'The connection failed for a reason the bot does not recognise';
}

async function run() {
  const url = process.env.DATABASE_URL;
  if (!url) return;                                   // no database set up: say nothing
  if (!/^postgres(ql)?:\/\//i.test(url)) { log('WARN', 'PostgreSQL connection failed', { tag: 'DATA', cause: explain({ message: 'Invalid URL' }), code: 'none' }); return; }
  let Client;
  try { ({ Client } = require('pg')); }
  catch { log('WARN', 'PostgreSQL test skipped: the pg package is not installed', { tag: 'DATA' }); return; }

  const started = Date.now();
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 30000, query_timeout: 15000 });
  client.on('error', () => {});
  try {
    await client.connect();
    const { rows } = await client.query('select version() as v, current_database() as db');
    const version = String(rows[0].v).split(' ').slice(0, 2).join(' ');
    log('INFO', 'PostgreSQL connection ok', { tag: 'DATA', version, database: rows[0].db, ms: Date.now() - started });
  } catch (err) {
    log('WARN', 'PostgreSQL connection failed', { tag: 'DATA', cause: explain(err), code: err?.code || 'none' });
  } finally {
    try { await client.end(); } catch { /* already closed */ }
  }
}

module.exports = { run, explain };
