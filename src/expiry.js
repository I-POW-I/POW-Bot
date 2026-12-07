/**
 * Keeps the bot's in-memory lookup tables from growing for as long as the bot runs.
 *
 * Several features remember something per member or per server for a short while (recent messages for the spam filter,
 * join times for raid detection, cooldowns). Each one used to forget an entry only when that same member came back, so the
 * entries of everyone who never returned stayed until the next restart. A table registered here is checked every ten minutes:
 * entries that are past their useful life are dropped, and if a table is still over `max` entries the oldest are dropped.
 *
 *   track('automod.recentMessages', map, { stale: olderThan(3 * 60_000) })
 *
 * `stale(value, key, now)` says an entry is no longer needed. `olderThan(ms)` covers the usual shapes: a timestamp, a list of
 * timestamps, a list of { at }, or an { at } object, judged by the newest time in it.
 */

const EVERY_MS = 10 * 60_000;
const tables = [];
let timer = null;

const newest = (v) => {
  if (typeof v === 'number') return v;
  if (Array.isArray(v)) return newest(v[v.length - 1]);
  return v && typeof v === 'object' ? v.at : undefined;
};
/** Stale once the newest time in the value is older than `ms` (or there is no time at all). */
const olderThan = (ms) => (v, _k, now) => { const t = newest(v); return typeof t !== 'number' || now - t > ms; };

function track(name, map, { stale = () => false, max = 5000 } = {}) {
  tables.push({ name, map, stale, max });
  if (!timer) { timer = setInterval(() => sweep(), EVERY_MS); timer.unref?.(); }
  return map;
}

/** One pass over every registered table. Returns { name: entries removed } for the tables that changed. */
function sweep(now = Date.now()) {
  const removed = {};
  for (const { name, map, stale, max } of tables) {
    let n = 0;
    for (const [k, v] of map) { let old = false; try { old = stale(v, k, now); } catch { old = true; } if (old) { map.delete(k); n++; } }
    while (map.size > max) { map.delete(map.keys().next().value); n++; }
    if (n) removed[name] = n;
  }
  return removed;
}

module.exports = { track, sweep, olderThan, EVERY_MS, _tables: tables };
