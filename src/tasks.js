/**
 * Scheduled owner tasks: things the bot does by itself at a time the owner chose (all times are UK time).
 * Kept in the owner settings. The runner looks once a minute; a task that was due while the bot was off runs when it
 * comes back if that is within six hours, and is skipped (and noted) if it is later than that.
 */

const globalConfig = require('./globalConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const ZONE = 'Europe/London';
const GRACE_MS = 6 * 3_600_000;
const MAX_TASKS = 20;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** What a task can do. `run(client)` returns a short result line, or throws. */
const TYPES = {
  backup:  { label: 'Send a backup',            desc: 'Sends a full backup to your DMs',                       run: async (client) => { const r = await require('../src/backup').run(client, 'scheduled'); if (!r.ok) throw new Error(r.error); return `Sent (${(r.size / 1048576).toFixed(1)} MB)`; } },
  dbcheck: { label: 'Check the database',       desc: 'Tests the database that is in use and logs how long it took', run: async () => { const b = require('./database').active(); if (!b) throw new Error('The database is not open'); const t0 = Date.now(); await b.one('SELECT 1 AS ok'); const rows = Object.values(await require('./db/migrate').fingerprint(b)).reduce((a, v) => a + v.rows, 0); return `${b.name === 'postgres' ? 'PostgreSQL' : 'File database'} answered in ${Date.now() - t0} ms, ${rows.toLocaleString('en-GB')} rows`; } },
  digest:  { label: 'Send the console digest',  desc: 'Sends the recent console lines to your alert destination', run: async () => { const done = await require('./ownerMonitor').runDigest(); if (done === false) throw new Error('Not sent: Discloud logs or a destination is not set up'); return 'Sent'; } },
  // Made from Announcements > Review > Schedule, so it is not offered in the "Add a task" list. The announcement itself travels with the task.
  announce: { label: 'Post an announcement',     desc: 'Posts an announcement you wrote to the servers you chose', hidden: true, run: async (client, task) => require('./ownerAnnounce').deliverScheduled(client, task.data) },
  restart: { label: 'Restart the bot',          desc: 'A planned restart, for example in the quiet hours',      endsProcess: true, run: async (client) => { const r = await require('./ownerMonitor').requestRestart({ reason: 'Scheduled task', by: 'scheduled task', client }); if (!r.ok) throw new Error(r.error); return 'Restart requested'; } },
};

/** The name to show for one task (an announcement shows its title). */
const labelOf = (task) => task.type === 'announce' && task.data?.title ? `Announcement: ${task.data.title}`.slice(0, 100) : (TYPES[task.type]?.label || task.type);
const all = () => globalConfig.get().tasks || [];
const find = (id) => all().find(t => t.id === id) || null;

// ── UK time ───────────────────────────────────────────────────────────────────

function londonParts(ts) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date(ts)).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, dow: DAYS.indexOf(p.weekday) };
}
const offsetAt = (ts) => { const p = londonParts(ts); return Math.round((Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Math.floor(ts / 60000) * 60000) / 60000); };
/** UK wall-clock time to a real timestamp (handles summer time). */
function londonToUtc(y, m, d, h, mi) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let ts = guess - offsetAt(guess) * 60000;
  ts = guess - offsetAt(ts) * 60000;
  return ts;
}

/** The latest moment at or before `now` when this task was due, or null (a one-off in the future). */
function lastSlot(task, now = Date.now()) {
  const s = task.schedule;
  if (s.kind === 'once') return s.at <= now ? s.at : null;
  const n = londonParts(now);
  let slot = londonToUtc(n.y, n.m, n.d, s.hour, s.minute);
  if (s.kind === 'weekly') { const back = (n.dow - s.dow + 7) % 7; slot = londonToUtc(n.y, n.m, n.d - back, s.hour, s.minute); if (slot > now) slot = londonToUtc(n.y, n.m, n.d - back - 7, s.hour, s.minute); }
  else if (slot > now) slot = londonToUtc(n.y, n.m, n.d - 1, s.hour, s.minute);
  return slot;
}
/** When it runs next. */
function nextRun(task, now = Date.now()) {
  const s = task.schedule;
  if (!task.enabled) return null;
  if (s.kind === 'once') return s.at > now && !task.lastRun ? s.at : null;
  const step = s.kind === 'weekly' ? 7 : 1, last = lastSlot(task, now), p = londonParts(last);
  let next = londonToUtc(p.y, p.m, p.d + step, s.hour, s.minute);
  if (last + 60_000 > now && !(task.lastRun && task.lastRun >= last)) next = last;
  return next;
}
const two = (n) => String(n).padStart(2, '0');
function describe(task) {
  const s = task.schedule;
  if (s.kind === 'once') { const p = londonParts(s.at); return `Once, ${two(p.d)}/${two(p.m)}/${p.y} at ${two(p.h)}:${two(p.mi)}`; }
  return `${s.kind === 'weekly' ? `Every ${DAYS[s.dow]}` : 'Every day'} at ${two(s.hour)}:${two(s.minute)}`;
}

// ── Input from the owner ──────────────────────────────────────────────────────

function parseTime(text) { const m = String(text).trim().match(/^(\d{1,2})[:.](\d{2})$/); if (!m || +m[1] > 23 || +m[2] > 59) return null; return { hour: +m[1], minute: +m[2] }; }
function parseDay(text) { const i = DAYS.findIndex(d => d.toLowerCase() === String(text).trim().slice(0, 3).toLowerCase()); return i < 0 ? null : i; }
function parseDate(text) {
  const t = String(text).trim(); let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/), y, mo, d;
  if (m) [y, mo, d] = [+m[1], +m[2], +m[3]]; else if ((m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) [d, mo, y] = [+m[1], +m[2], +m[3]]; else return null;
  const check = new Date(Date.UTC(y, mo - 1, d)); return check.getUTCMonth() === mo - 1 && check.getUTCDate() === d ? { y, m: mo, d } : null;
}

/** Make a task from what the owner typed. Returns { ok, task } or { ok: false, error }. */
function create({ type, kind, time, day, date, by, data }) {
  if (!TYPES[type]) return { ok: false, error: 'That task type does not exist.' };
  if (type === 'announce' && !data?.style) return { ok: false, error: 'An announcement task is made from Announcements, not from here.' };
  if (all().length >= MAX_TASKS) return { ok: false, error: `There is room for ${MAX_TASKS} tasks. Delete one first.` };
  const t = parseTime(time); if (!t) return { ok: false, error: 'The time should look like 03:30 (24-hour, UK time).' };
  let schedule;
  if (kind === 'once') {
    const d = parseDate(date); if (!d) return { ok: false, error: 'The date should look like 2026-12-25 or 25/12/2026.' };
    schedule = { kind, at: londonToUtc(d.y, d.m, d.d, t.hour, t.minute) };
    if (schedule.at <= Date.now()) return { ok: false, error: 'That time has already passed.' };
  } else if (kind === 'weekly') {
    const dow = parseDay(day); if (dow === null) return { ok: false, error: 'The day should be Mon, Tue, Wed, Thu, Fri, Sat or Sun.' };
    schedule = { kind, dow, ...t };
  } else schedule = { kind: 'daily', ...t };
  const task = { id: Math.random().toString(36).slice(2, 8), type, schedule, enabled: true, createdAt: Date.now(), lastRun: null, lastResult: null, ...(data ? { data } : {}) };
  globalConfig.update(s => { s.tasks = [...(s.tasks || []), task]; });
  audit({ action: 'Scheduled task added', actor: by, details: `${labelOf(task)}: ${describe(task)}` });
  return { ok: true, task };
}
const remove = (id, by) => { const t = find(id); if (!t) return false; globalConfig.update(s => { s.tasks = (s.tasks || []).filter(x => x.id !== id); }); audit({ action: 'Scheduled task deleted', actor: by, details: labelOf(t) }); return true; };
const setEnabled = (id, on, by) => { const t = find(id); if (!t) return false; globalConfig.update(s => { const x = s.tasks.find(y => y.id === id); x.enabled = !!on; }); audit({ action: `Scheduled task ${on ? 'resumed' : 'paused'}`, actor: by, details: labelOf(t) }); return true; };

// ── Running ───────────────────────────────────────────────────────────────────

let running = false;
async function runTask(id, client, how = 'on schedule', now = Date.now()) {
  const t = find(id); if (!t || !TYPES[t.type]) return { ok: false, text: 'That task does not exist.' };
  let ok = true, text;
  // A task that ends the process must be written down as done BEFORE it runs: once the host restarts the bot, nothing after it runs,
  // so the record would be missing and the same task would count as due again as soon as the bot is back.
  if (TYPES[t.type].endsProcess) {
    globalConfig.update(s => { const x = s.tasks.find(y => y.id === id); if (x) { x.lastRun = now; x.lastResult = { ok: true, text: 'Restart requested', how }; if (x.schedule.kind === 'once') x.enabled = false; } });
    try { await require('./database').flush(); } catch { /* the restart request flushes again */ }
  }
  try { text = await TYPES[t.type].run(client, t); } catch (err) { ok = false; text = String(err?.message || err).slice(0, 200); log('WARN', `Scheduled task failed: ${labelOf(t)}`, { tag: 'OWNER', err }); }
  globalConfig.update(s => { const x = s.tasks.find(y => y.id === id); if (x) { x.lastRun = now; x.lastResult = { ok, text, how }; if (x.schedule.kind === 'once') x.enabled = false; } });
  log(ok ? 'INFO' : 'WARN', `Scheduled task (${how}): ${labelOf(t)}: ${text}`, { tag: 'OWNER' });
  return { ok, text };
}

/** One look at the clock. Runs what is due. Exposed for tests. */
async function tick(client, now = Date.now()) {
  if (running) return [];
  running = true; const ran = [];
  try {
    for (const t of [...all()]) {
      if (!t.enabled || !TYPES[t.type]) continue;
      const slot = lastSlot(t, now);
      if (slot === null || (t.lastRun && t.lastRun >= slot)) continue;
      if (now - slot > GRACE_MS) {                       // missed while the bot was off: note it and move on
        globalConfig.update(s => { const x = s.tasks.find(y => y.id === t.id); x.lastRun = now; x.lastResult = { ok: false, text: 'Skipped: the bot was off at that time', how: 'on schedule' }; if (x.schedule.kind === 'once') x.enabled = false; });
        continue;
      }
      ran.push([t.id, await runTask(t.id, client, 'on schedule', now)]);
    }
  } finally { running = false; }
  return ran;
}

/** A temporary block that has run out is removed and written down. */
function liftBlocks() {
  try { for (const l of globalConfig.pruneBlocks()) audit({ action: l.kind === 'user' ? 'User block ended' : 'Server block ended', details: l.id }); }
  catch (err) { log('WARN', 'Could not clear finished blocks', { tag: 'OWNER', err }); }
}

let timer = null;
function start(client) {
  if (timer) return;
  timer = setInterval(() => { liftBlocks(); tick(client).catch(err => log('WARN', 'Scheduled tasks check failed', { tag: 'OWNER', err })); require('./dbTidy').snapshotDaily().catch(() => {}); }, 60_000);
  timer.unref?.();
}
const stop = () => { clearInterval(timer); timer = null; };

module.exports = { liftBlocks, labelOf, TYPES, DAYS, MAX_TASKS, all, find, create, remove, setEnabled, runTask, tick, start, stop, describe, nextRun, lastSlot, londonToUtc, londonParts, parseTime, parseDay, parseDate };
