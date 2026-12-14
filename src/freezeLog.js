/**
 * Freeze log.
 *
 * A freeze is a moment when the bot's code could not run at all, so nothing was answered, not even a click. Discord gives
 * 3 seconds to answer, so a freeze of a second or two is what turns into "This interaction failed" for whoever pressed a
 * button right then.
 *
 * A timer that should fire every 100 ms is watched. When it fires much later than that, the gap is a freeze. For each one
 * this writes down when it started, how long it lasted, what the bot was in the middle of answering, and which background
 * jobs were running or had just started, so the cause can be worked out from the list instead of guessed.
 * The last 30 are kept in the owner settings (they survive a restart) and shown in /owner > Health.
 * The console gets a line at once only for a freeze of 3 seconds or more. Shorter ones are counted and written as one summary
 * line every 10 minutes, with the jobs that were running most often, so a freeze every minute does not fill the log.
 */
const globalConfig = require('./globalConfig');
const { log } = require('./logger');

const TICK_MS = 100;
const MIN_FREEZE_MS = 500;     // anything shorter than this is normal
const KEEP = 30;
const WARMUP_S = 900;          // the first minutes after a restart are busy, so those freezes are marked as such

const LOUD_MS = 3000;          // a freeze this long is written to the console straight away
const SUMMARY_MS = 10 * 60_000; // shorter ones are counted and written as one line every 10 minutes

let timer = null, last = 0;
const blank = () => ({ n: 0, longest: 0, since: 0, startup: 0, jobs: {} });
let tally = blank();

/** The short freezes since the last summary, as one console line. Returns what it wrote, or null when there is nothing due. */
function flush(now = Date.now(), force = false) {
  if (!tally.n || (!force && now - tally.since < SUMMARY_MS)) return null;
  const t = tally; tally = blank();
  const minutes = Math.max(1, Math.round((now - t.since) / 60_000));
  const top = Object.entries(t.jobs).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, n]) => `${name} (${n})`).join(', ') || 'none';
  log('WARN', `The bot froze ${t.n} time${t.n === 1 ? '' : 's'} in ${minutes} minute${minutes === 1 ? '' : 's'}, the longest for ${(t.longest / 1000).toFixed(1)} s`,
    { tag: 'FREEZE', jobsRunning: top, duringStartup: `${t.startup} of ${t.n}` });
  return { n: t.n, longestMs: t.longest, jobs: top, startup: t.startup, minutes };
}

function record(startedAt, ms) {
  let doing = [], jobs = [];
  try { doing = require('./slowAnswers').answering().map(a => a.what).filter(Boolean).slice(0, 4); } catch { /* optional */ }
  try { jobs = require('./jobs').active(ms + 1000).slice(0, 6); } catch { /* optional */ }
  const entry = { at: startedAt, ms, doing, jobs, startup: process.uptime() < WARMUP_S };
  try { globalConfig.update(s => { s.freezes = [entry, ...(Array.isArray(s.freezes) ? s.freezes : [])].slice(0, KEEP); }); } catch { /* the log is a help, never a risk */ }
  if (ms >= LOUD_MS) log('WARN', `The bot was frozen for ${(ms / 1000).toFixed(1)} s`, { tag: 'FREEZE', answering: doing.join(', ') || 'nothing', jobs: jobs.join(', ') || 'none', startup: entry.startup });
  else {
    if (!tally.n) tally.since = Date.now();
    tally.n++; tally.longest = Math.max(tally.longest, ms); if (entry.startup) tally.startup++;
    for (const name of jobs) tally.jobs[name] = (tally.jobs[name] || 0) + 1;
  }
  return entry;
}

/** Looks at one tick. Exported so a test can drive it without waiting. */
function check(now = Date.now()) {
  const gap = now - last - TICK_MS;
  last = now;
  if (gap >= MIN_FREEZE_MS) return record(now - gap, gap);
  flush(now);
  return null;
}

function start() {
  if (timer) return;
  last = Date.now();
  timer = setInterval(() => check(), TICK_MS);
  timer.unref?.();
}
const stop = () => { clearInterval(timer); timer = null; };

/** The saved freezes, newest first. */
const list = () => (globalConfig.get().freezes || []).slice();

module.exports = { start, stop, check, list, record, flush, TICK_MS, MIN_FREEZE_MS, KEEP, LOUD_MS, SUMMARY_MS };
