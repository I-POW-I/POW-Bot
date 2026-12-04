/**
 * Stops one person pressing buttons, picking from menus or sending forms faster than any human could.
 *
 * Each person gets BURST presses in WINDOW_MS. Past that they get one polite "slow down" and the rest are ignored until the
 * window clears. Slash commands are not counted here (Discord and each command have their own limits), and the bot owner and
 * the bot admins are never limited. Kept in memory; it starts empty when the bot restarts.
 */

const WINDOW_MS = 10_000, BURST = 12, NOTICE_MS = 10_000;
const hits = new Map();   // userId -> { times: number[], noticeAt }

/** Returns 'ok', 'notice' (over the limit, say so once) or 'drop' (over the limit, say nothing). */
function check(userId, now = Date.now()) {
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.times.length || now - v.times[v.times.length - 1] > WINDOW_MS) hits.delete(k);
  const h = hits.get(userId) || { times: [], noticeAt: 0 };
  h.times = h.times.filter(t => now - t < WINDOW_MS);
  if (h.times.length >= BURST) {
    hits.set(userId, h);
    if (now - h.noticeAt > NOTICE_MS) { h.noticeAt = now; return 'notice'; }
    return 'drop';
  }
  h.times.push(now);
  hits.set(userId, h);
  return 'ok';
}

module.exports = { WINDOW_MS, BURST, check, _reset: () => hits.clear() };
