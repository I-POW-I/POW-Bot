/**
 * Repeating background jobs.
 *
 * Every job that used to start with its own setInterval began at boot, so the ones that run every minute all fired in the
 * same second, once a minute, forever. This starts each job a few seconds apart instead, and keeps a note of when each one
 * ran and for how long, so a freeze can be matched to the job that ran just before it (see freezeLog.js).
 *
 * jobs.every('autoposts', 60_000, () => runDue(client))   behaves like setInterval, except:
 *   - the first run is `ms` plus the job's own offset after the call (never earlier than before),
 *   - an error in the job is logged and never stops the timer,
 *   - the handle has unref() and stop(), like a timer.
 */
const { log } = require('./logger');

// Seconds added to the first run. Jobs that repeat every 30 s to 10 min get a different second each, so they do not line up.
const OFFSETS = {
  tasks: 3, roleTimers: 9, autoposts: 15, serverEvents: 21, tickets: 27, applications: 33, raid: 39, giveaways: 12, verification: 45,
  statChannels: 24, birthdays: 36, staffDigest: 48, applicationReminders: 51, expiry: 57,
  livePanel: 6, streamersKick: 18, streamersTwitch: 30, streamersYoutube: 42, hostStats: 1,
};
const spread = (name) => {
  if (OFFSETS[name] !== undefined) return OFFSETS[name];
  let h = 0; for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) % 60;
  return h;
};

const stats = new Map();     // name -> { runs, lastAt, lastMs, maxMs, running }

function note(name) {
  let s = stats.get(name);
  if (!s) { s = { runs: 0, lastAt: 0, lastMs: 0, maxMs: 0, running: 0 }; stats.set(name, s); }
  return s;
}

async function runOnce(name, fn) {
  const s = note(name), t = Date.now();
  s.running++; s.lastAt = t;
  try { await fn(); }
  catch (err) { log('WARN', `Background job "${name}" failed`, { err }); }
  finally {
    s.running--; s.runs++; s.lastMs = Date.now() - t; s.maxMs = Math.max(s.maxMs, s.lastMs);
  }
}

function every(name, ms, fn, { offsetSeconds } = {}) {
  let interval = null, first = null, stopped = false;
  const delay = ms + (offsetSeconds ?? spread(name)) * 1000;
  const run = () => { if (!stopped) runOnce(name, fn); };
  first = setTimeout(() => { if (stopped) return; run(); interval = setInterval(run, ms); interval.unref?.(); }, delay);
  first.unref?.();
  return {
    unref() { return this; },
    stop() { stopped = true; clearTimeout(first); if (interval) clearInterval(interval); },
  };
}

/** Names of the jobs running right now, and of those that started within the last `sinceMs` (for the freeze log). */
function active(sinceMs = 0, now = Date.now()) {
  const out = [];
  for (const [name, s] of stats) if (s.running > 0 || (sinceMs && s.lastAt && now - s.lastAt <= sinceMs)) out.push(name);
  return out;
}

/** What each job has done so far, slowest first. */
const report = () => [...stats].map(([name, s]) => ({ name, ...s })).sort((a, b) => b.maxMs - a.maxMs);

module.exports = { every, active, report, spread, OFFSETS, runOnce };
