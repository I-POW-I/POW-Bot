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
 */
const globalConfig = require('./globalConfig');
const { log } = require('./logger');

const TICK_MS = 100;
const MIN_FREEZE_MS = 500;     // anything shorter than this is normal
const KEEP = 30;
const WARMUP_S = 900;          // the first minutes after a restart are busy, so those freezes are marked as such

let timer = null, last = 0;

function record(startedAt, ms) {
  let doing = [], jobs = [];
  try { doing = require('./slowAnswers').answering().map(a => a.what).filter(Boolean).slice(0, 4); } catch { /* optional */ }
  try { jobs = require('./jobs').active(ms + 1000).slice(0, 6); } catch { /* optional */ }
  const entry = { at: startedAt, ms, doing, jobs, startup: process.uptime() < WARMUP_S };
  try { globalConfig.update(s => { s.freezes = [entry, ...(Array.isArray(s.freezes) ? s.freezes : [])].slice(0, KEEP); }); } catch { /* the log is a help, never a risk */ }
  log('WARN', `The bot was frozen for ${(ms / 1000).toFixed(1)} s`, { tag: 'FREEZE', answering: doing.join(', ') || 'nothing', jobs: jobs.join(', ') || 'none', startup: entry.startup });
  return entry;
}

/** Looks at one tick. Exported so a test can drive it without waiting. */
function check(now = Date.now()) {
  const gap = now - last - TICK_MS;
  last = now;
  if (gap >= MIN_FREEZE_MS) return record(now - gap, gap);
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

module.exports = { start, stop, check, list, record, TICK_MS, MIN_FREEZE_MS, KEEP };
