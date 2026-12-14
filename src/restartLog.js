/**
 * Restart history: when the bot started, and why.
 *
 * The bot cannot know every reason, so it says only what it can tell:
 *   - a restart it asked for itself (the owner pressed Restart, a scheduled task, the memory watch) was written down first,
 *     so the reason is the one given then;
 *   - a stop signal from the host was written down when it arrived (Discloud sends one for a restart, a stop and a new
 *     deploy, and they cannot be told apart);
 *   - if neither was written down, the bot did not stop cleanly: it crashed, or it was killed. Discloud's own flag says
 *     when it was killed for using too much memory.
 */
const globalConfig = require('./globalConfig');

const KEEP = 30;
const FRESH_MS = 30 * 60_000;     // a stop note older than this belongs to some earlier run

/** Called when the stop signal arrives (index.js). */
function noteStop(signal) {
  try { globalConfig.update(s => { s.lastStop = { at: Date.now(), signal: String(signal || 'stop') }; }); } catch { /* shutting down anyway */ }
}

/** Decide the reason for this start from what was written down, and keep it in the history. Returns the entry. */
function recordStart({ pending = null, ramKilled = false, exitCode = null, now = Date.now() } = {}) {
  const cfg = globalConfig.get();
  const stop = cfg.lastStop && now - cfg.lastStop.at < FRESH_MS ? cfg.lastStop : null;
  let kind, reason;
  if (pending && now - pending.requestedAt < FRESH_MS) {
    kind = pending.auto ? 'automatic' : 'asked';
    reason = pending.reason ? String(pending.reason) : 'A restart the bot asked for';
  } else if (stop) {
    kind = 'host';
    reason = 'Stopped by Discloud: a restart, a stop or a new deploy';
  } else if (ramKilled) {
    kind = 'killed';
    reason = 'Killed by Discloud for using more memory than it has';
  } else if (!cfg.restartLog?.length && !cfg.lastStop) {
    kind = 'first';
    reason = 'First start since this history began';
  } else {
    kind = 'crash';
    reason = 'No clean stop was recorded: it crashed or was killed';
  }
  const entry = { at: now, kind, reason, ...(exitCode !== null && exitCode !== undefined ? { exitCode } : {}) };
  globalConfig.update(s => { s.restartLog = [entry, ...(Array.isArray(s.restartLog) ? s.restartLog : [])].slice(0, KEEP); s.lastStop = null; });
  return entry;
}

const list = () => (globalConfig.get().restartLog || []).slice();
const ICON = { asked: '🔁', automatic: '🤖', host: '🚀', killed: '💥', crash: '⚠️', first: '▶️' };

module.exports = { noteStop, recordStart, list, KEEP, ICON };
