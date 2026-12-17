/**
 * The bot's database, as one set of async functions that work on either storage:
 *
 *   SQLite (sql.js)  the original file, data/pow-bot.db. Used until the owner switches, and as the test backend.
 *   PostgreSQL       the managed database on Discloud (DATABASE_URL, private network). Used once /owner > Database has moved the data.
 */

const path    = require('path');
const fs      = require('fs');
const { log } = require('./logger');
const { duration } = require('./duration');
const dialect = require('./db/dialect');
const schema  = require('./db/schema');
const { withLock } = require('./db/lock');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH  = path.join(DATA_DIR, 'pow-bot.db');
const MARKER   = path.join(DATA_DIR, 'use-postgres');   // written when the owner switches to PostgreSQL, removed if they switch back

let backend = null;       // the backend the bot is using right now
let starting = null;

const switched = () => fs.existsSync(MARKER);

/** Which storage to use: PostgreSQL only if DATABASE_URL is set AND the owner has switched to it; the tests can ask for PGlite. */
function chooseMode() {
  if (process.env.POW_TEST_PG) return 'test-postgres';
  if (process.env.DATABASE_URL && switched()) return 'postgres';
  return 'sqlite';
}

async function openTestPostgres() {
  const { PGlite, types } = require(process.env.POW_TEST_PG);        // path to a PGlite install; tests only
  const lite = new PGlite({ parsers: { [types.NUMERIC]: Number } });   // sums come back as numbers, as with the real driver
  const client = { query: async (text, values) => { const r = await lite.query(text, values); return { rows: r.rows.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v]))), rowCount: r.affectedRows ?? r.rows.length }; }, end: async () => lite.close() };
  return require('./db/pgBackend').create({ client });
}

let testPostgres = null;
/** Tests only: stand in a ready-made client (PGlite) for the real server, for the migration. */
function useTestPostgres(client) { testPostgres = client; }

/** A second, separate connection to PostgreSQL (for the migration while the bot is still running on SQLite). */
function openPostgres() {
  return require('./db/pgBackend').create(testPostgres ? { client: testPostgres } : { url: process.env.DATABASE_URL });
}

async function init() {
  if (backend) return backend.name;
  if (starting) return starting;
  starting = (async () => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const mode = chooseMode();
    try {
      let b;
      if (mode === 'sqlite') b = require('./db/sqliteBackend').create(DB_PATH);
      else if (mode === 'test-postgres') b = await openTestPostgres();
      else b = openPostgres();

      // PostgreSQL: a brief network hiccup at startup must not send the bot to stale data, so retry for a while
      for (let attempt = 1; ; attempt++) {
        try { await b.init(); break; }
        catch (err) {
          if (mode !== 'postgres' || attempt >= 6) throw err;
          log('WARN', 'PostgreSQL is not answering yet, trying again', { tag: 'DATA', attempt, cause: require('./dbCheck').explain(err) });
          await new Promise(r => setTimeout(r, (Number(process.env.POW_DB_RETRY_MS) || 5000) * attempt));
        }
      }
      const ran = await schema.migrate(b);
      backend = b;
      if (mode === 'sqlite') b.flush();
      if (ran.length) log('INFO', `Database layout updated (steps ${ran.join(', ')})`, { tag: 'DATA' });
      try {
        const fixed = await require('./db/migrate').repairCounters(b);
        if (fixed.length) log('WARN', `Moved the id counter forward on ${fixed.join(', ')} (it was behind the saved rows)`, { tag: 'DATA' });
      } catch (err) { log('WARN', 'Could not check the id counters', { tag: 'DATA', err }); }
      try { await require('./settingsStore').init(backend); } catch (err) { log('ERROR', 'Could not load the saved settings', { tag: 'DATA', err }); }
      log('INFO', b.name === 'sqlite' ? 'SQLite database ready (data/pow-bot.db)' : 'PostgreSQL database ready', { tag: 'DATA' });
    } catch (err) {
      backend = null;
      if (mode === 'postgres') { err.fatalDatabase = true; throw err; }   // never fall back to the old file after switching: it would be out of date
      log('ERROR', 'Database init failed, tracking unavailable', { err });
    }
    return backend ? backend.name : null;
  })();
  try { return await starting; } finally { starting = null; }
}

let gate = null;          // while a switch between databases runs, every query waits here for a moment

/** Hold every query while fn() runs (used for the final copy when switching, so nothing is written half way). */
async function withGate(fn) {
  if (gate) throw new Error('A database switch is already running');
  let release; gate = new Promise(r => { release = r; });
  try { return await fn(); } finally { gate = null; release(); }
}

/** Make another backend the active one. Returns the old one. Used by the switch in dbMigrate.js. */
function swapBackend(next) { const old = backend; backend = next; return old; }

/** How big the stored data is, in words: the file's size, or the size of the PostgreSQL database. */
async function sizeText() {
  try {
    const bytes = backend?.name === 'postgres' ? Number((await backend.one('SELECT pg_database_size(current_database()) AS s'))?.s || 0) : fs.statSync(DB_PATH).size;
    return bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  } catch { return 'n/a'; }
}

/** Live numbers from the PostgreSQL server and the bot's own connections, for /owner > Discloud > Database. null when the bot is not on PostgreSQL. */
async function liveNumbers() {
  if (backend?.name !== 'postgres') return null;
  const out = { version: null, connections: null, max: null, cache: null, pool: backend.poolInfo?.() || null };
  try {
    const r = await backend.one(`SELECT version() AS v,
      (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()) AS connections,
      current_setting('max_connections')::int AS max,
      (SELECT round(100.0 * blks_hit / NULLIF(blks_hit + blks_read, 0), 1) FROM pg_stat_database WHERE datname = current_database()) AS cache`);
    if (r) Object.assign(out, { version: String(r.v).split(' ').slice(0, 2).join(' '), connections: Number(r.connections), max: Number(r.max), cache: r.cache == null ? null : Number(r.cache) });
  } catch { /* the page still shows what it has */ }
  return out;
}

const name = () => backend?.name || null;
const active = () => backend;

/** Write pending changes to disk (SQLite) and pending settings. Safe to call at any time; await it on shutdown. */
async function flush() {
  try { await require('./settingsStore').flush(); } catch { /* best effort */ }
  try { backend?.flush(); } catch { /* best effort */ }
}
const flushSync = () => { try { backend?.flush(); } catch { /* best effort */ } };
process.on('exit', flushSync);

async function run(sql, params = []) {
  if (gate) await gate;
  if (!backend) return 0;
  try { return await backend.run(sql, params); }
  catch (err) { log('ERROR', 'DB run failed', { err, sql: sql.slice(0, 80) }); return 0; }
}

async function selectOne(sql, params = []) {
  if (gate) await gate;
  if (!backend) return null;
  try { return await backend.one(sql, params); }
  catch (err) { log('ERROR', 'DB selectOne failed', { err, sql: sql.slice(0, 80) }); return null; }
}

async function selectAll(sql, params = []) {
  if (gate) await gate;
  if (!backend) return [];
  try { return await backend.all(sql, params); }
  catch (err) { log('ERROR', 'DB selectAll failed', { err, sql: sql.slice(0, 80) }); return []; }
}

/** SQL for the calendar day (UTC) of a millisecond column, in whichever dialect is running. */
const dayOf = (column) => dialect.dayOf(backend?.name === 'sqlite' || !backend ? 'sqlite' : 'postgres', column);

//
// A "streak" is the number of consecutive days (ending today, or yesterday if the
// person hasn't been in voice yet today) on which they spent time in voice.
//
// Previously a day only counted if a *finished* session had *started* on it, so
// the streak reset to 0 for anyone whose call ran past midnight, who stayed in
// voice for more than a day, or who was still in a call that began yesterday.
// Now every day a session overlaps counts, and a session that is still open counts
// up to today — but only if the person really is in voice right now.
//
// Day boundaries use UTC by default; set STREAK_TIMEZONE (e.g. Europe/London) in
// .env to roll the day over at local midnight instead.

const MAX_SESSION_DAYS     = 400;  // sanity cap for one finished session
const MAX_LIVE_OPEN_DAYS   = 14;   // an open session credits at most the last 14 days up to today

let dayFormatter = null;

function getDayFormatter() {
  if (dayFormatter) return dayFormatter;
  const make = (timeZone) => new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const tz = process.env.STREAK_TIMEZONE || 'UTC';
  try {
    dayFormatter = make(tz);
  } catch {
    log('WARN', `Invalid STREAK_TIMEZONE "${tz}" — falling back to UTC`);
    dayFormatter = make('UTC');
  }
  return dayFormatter;
}

/** Calendar-day index (days since epoch) of a timestamp, in the streak timezone. */
function dayNumber(ms) {
  const parts = {};
  for (const p of getDayFormatter().formatToParts(ms)) parts[p.type] = p.value;
  return Math.floor(Date.UTC(+parts.year, +parts.month - 1, +parts.day) / 86400000);
}

/** Is this user connected to a voice channel in this guild right now? */
function isInVoiceNow(userId, guildId) {
  try {
    const guild = require('./client').guilds.cache.get(guildId);
    return !!guild?.voiceStates?.cache.get(userId)?.channelId;
  } catch {
    return false;
  }
}

/** Every calendar day (as a day number) on which this person was in voice, from all their sessions. */
async function activeDays(userId, guildId) {
  const rows = await selectAll(
    'SELECT joined_at, left_at FROM vc_sessions WHERE user_id = ? AND guild_id = ? AND COALESCE(summary, 0) = 0',
    [userId, guildId]
  );
  const days = new Set();
  if (rows.length === 0) return days;

  const now = Date.now();

  // Only the newest unfinished row can be a real, current session. Older unfinished
  // rows are leftovers from a crash/restart and must not be stretched up to today.
  let newestOpen = -1;
  for (const r of rows) if (r.left_at == null && r.joined_at > newestOpen) newestOpen = r.joined_at;
  const liveNow = newestOpen >= 0 && isInVoiceNow(userId, guildId);

  for (const r of rows) {
    let end   = r.left_at;
    let first = dayNumber(r.joined_at);

    if (end == null) {
      if (!(liveNow && r.joined_at === newestOpen)) continue;  // stale leftover — ignore
      end   = now;
      first = Math.max(first, dayNumber(now) - MAX_LIVE_OPEN_DAYS);
    }

    const last = Math.min(dayNumber(Math.max(end, r.joined_at)), first + MAX_SESSION_DAYS);
    for (let d = first; d <= last; d++) days.add(d);
  }
  return days;
}

/** Current streak, and the longest one ever with the days it ran between (day numbers). */
async function streakInfo(userId, guildId) {
  const days = await activeDays(userId, guildId);
  const today = dayNumber(Date.now());
  let cursor = days.has(today) ? today : today - 1, current = 0;
  while (days.has(cursor)) { current++; cursor--; }
  let longest = 0, from = null, to = null, run = 0, start = null, prev = null;
  for (const d of [...days].sort((a, b) => a - b)) {
    if (prev !== null && d === prev + 1) run++; else { run = 1; start = d; }
    if (run > longest) { longest = run; from = start; to = d; }
    prev = d;
  }
  return { current, longest, from, to, daysActive: days.size };
}

const formatMs = (ms) => duration(ms);

async function startSession(userId, guildId, channelId, channelName) {
  // one at a time per member, so a leave can never be read before the join it belongs to has been saved
  return withLock(`vc:${guildId}:${userId}`, async () => {
    await run(
      'INSERT INTO vc_sessions (user_id, guild_id, channel_id, channel_name, joined_at) VALUES (?, ?, ?, ?, ?)',
      [userId, guildId, channelId, channelName, Date.now()]
    );
  });
}

async function endSession(userId, guildId) {
  // one at a time per member, so a leave can never be read before the join it belongs to has been saved
  return withLock(`vc:${guildId}:${userId}`, async () => {
    const now  = Date.now();
    const open = await selectOne(
      'SELECT id, joined_at, channel_id FROM vc_sessions WHERE user_id = ? AND guild_id = ? AND left_at IS NULL ORDER BY joined_at DESC LIMIT 1',
      [userId, guildId]
    );
    if (!open) return;
    await run('UPDATE vc_sessions SET left_at = ?, duration_ms = ? - joined_at WHERE id = ?', [now, now, open.id]);
    require('./levels').onVoice(guildId, userId, now - Number(open.joined_at), open.channel_id).catch(err => log('WARN', 'Voice xp failed', { err }));   // xp for the time in voice, if the server uses levels
  });
}

async function getOpenSession(userId, guildId) {
  return await selectOne(
    'SELECT id, joined_at, channel_id, channel_name FROM vc_sessions WHERE user_id = ? AND guild_id = ? AND left_at IS NULL ORDER BY joined_at DESC LIMIT 1',
    [userId, guildId]
  );
}

async function getUserStats(userId, guildId) {
  const base = await selectOne(
    `SELECT COUNT(CASE WHEN summary = 1 THEN NULL ELSE 1 END) AS session_count, COALESCE(SUM(duration_ms),0) AS total_ms,
            COALESCE(AVG(CASE WHEN summary = 1 THEN NULL ELSE duration_ms END),0) AS avg_ms,
            COALESCE(MAX(CASE WHEN summary = 1 THEN NULL ELSE duration_ms END),0) AS longest_session_ms,
            MAX(CASE WHEN summary = 1 THEN NULL ELSE left_at END) AS last_seen
     FROM vc_sessions WHERE user_id = ? AND guild_id = ? AND duration_ms IS NOT NULL`,
    [userId, guildId]
  ) || { session_count: 0, total_ms: 0, avg_ms: 0, longest_session_ms: 0, last_seen: null };

  const top = await selectOne(
    `SELECT MAX(channel_name) AS channel_name, SUM(duration_ms) AS total_ms FROM vc_sessions
     WHERE user_id = ? AND guild_id = ? AND duration_ms IS NOT NULL
     GROUP BY channel_id ORDER BY total_ms DESC LIMIT 1`,
    [userId, guildId]
  );

  const info = await streakInfo(userId, guildId);
  const busiest = await selectOne(
    `SELECT ${dayOf('joined_at')} AS day, SUM(duration_ms) AS ms FROM vc_sessions
     WHERE user_id = ? AND guild_id = ? AND COALESCE(summary, 0) = 0 AND duration_ms IS NOT NULL GROUP BY day ORDER BY ms DESC, day ASC LIMIT 1`,
    [userId, guildId]
  );
  const stream = await selectOne(
    'SELECT COALESCE(SUM(duration_ms), 0) AS total_ms, COALESCE(MAX(duration_ms), 0) AS longest_ms, COALESCE(SUM(shared_ms), 0) AS shared_ms, COUNT(*) AS n FROM stream_sessions WHERE user_id = ? AND guild_id = ? AND duration_ms IS NOT NULL',
    [userId, guildId]
  ) || { total_ms: 0, longest_ms: 0, shared_ms: 0, n: 0 };
  return {
    ...base, top_channel: top?.channel_name || null, top_channel_ms: top?.total_ms || 0,
    streak: info.current, longest_streak: info.longest, longest_streak_from: info.from, longest_streak_to: info.to, days_active: info.daysActive,
    busiest_day: busiest?.day || null, busiest_day_ms: Number(busiest?.ms || 0),
    stream_ms: Number(stream.total_ms), stream_longest_ms: Number(stream.longest_ms), stream_shared_ms: Number(stream.shared_ms), stream_count: Number(stream.n),
  };
}

async function startStreamSession(userId, guildId) {
  // one at a time per member, so a leave can never be read before the join it belongs to has been saved
  return withLock(`st:${guildId}:${userId}`, async () => {
    await run(
      'INSERT INTO stream_sessions (user_id, guild_id, joined_at) VALUES (?, ?, ?)',
      [userId, guildId, Date.now()]
    );
  });
}

/** `sharedMs` is how long of the stream someone else was in the call (src/streamShare.js). */
async function endStreamSession(userId, guildId, sharedMs = 0) {
  // one at a time per member, so a leave can never be read before the join it belongs to has been saved
  return withLock(`st:${guildId}:${userId}`, async () => {
    const now  = Date.now();
    const open = await selectOne(
      'SELECT id FROM stream_sessions WHERE user_id = ? AND guild_id = ? AND left_at IS NULL ORDER BY joined_at DESC LIMIT 1',
      [userId, guildId]
    );
    if (!open) return;
    await run('UPDATE stream_sessions SET left_at = ?, duration_ms = ? - joined_at, shared_ms = ? WHERE id = ?', [now, now, Math.max(0, Math.round(sharedMs)), open.id]);
  });
}

module.exports = {
  init, flush, flushSync, run, selectOne, selectAll, dayOf, name, active, openPostgres, switched, MARKER, sizeText, liveNumbers, withGate, swapBackend, useTestPostgres,
  startSession, endSession, getOpenSession,
  getUserStats, formatMs, streakInfo, DB_PATH,
  startStreamSession, endStreamSession,
};
