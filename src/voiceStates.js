/**
 * Time spent muted or deafened in voice, and the hours of the day a member is usually in voice.
 *
 * Muted and deafened time is always recorded, like voice time, and only from the first time the bot saw a server with this version:
 * there is no history before it. One row per stretch: when it started, when it ended, and which kind it was. "Muted" is a stretch with
 * the microphone off and the headphones on; "Deafened" is a stretch with the headphones off (a deafened member is also muted, but
 * that is counted once). Time in the AFK channel is left out. Nothing here stores what anyone said.
 *
 * The usual hours come from the voice sessions the bot already keeps.
 *
 * A member can hide both from other people's lookups (/privacy). They always see their own.
 */

const { run, selectAll, selectOne } = require('./database');
const activity = require('./activity');
const tz = require('./timezone');

const DAY = 86_400_000, HOUR = 3_600_000;
const WINDOW_DAYS = 90;      // the usual hours look at the last 90 days
const OPEN_CAP = 14 * DAY;   // a stretch with no end (the bot was down) counts at most this long

/** 'deafened', 'muted' or null for what a voice state means for the stats. */
function kindOf(state, guild) {
  if (!state?.channelId || state.channelId === guild.afkChannelId) return null;
  return state.deaf ? 'deafened' : state.mute ? 'muted' : null;
}

async function closeOpen(guildId, userId, now) {
  await run('UPDATE voice_states SET ended_at = ?, duration_ms = ? - started_at WHERE guild_id = ? AND user_id = ? AND ended_at IS NULL', [now, now, guildId, userId]);
}

/** Called on every voice state change. Starts and ends stretches; does nothing when the kind did not change. */
async function onVoice(oldState, newState) {
  const member = newState.member || oldState.member;
  if (!member || member.user.bot) return;
  const guild = newState.guild, before = kindOf(oldState, guild), after = kindOf(newState, guild);
  if (before === after) return;
  const now = Date.now();
  await closeOpen(guild.id, member.id, now);
  if (after) {
    since(guild.id, now);
    await run('INSERT INTO voice_states (guild_id, user_id, kind, started_at) VALUES (?, ?, ?, ?)', [guild.id, member.id, after, now]);
  }
}

/** When recording began in this server (remembered the first time the bot sees it), so cards can say "counted since". */
function since(guildId, now = Date.now()) {
  const s = activity.settings(guildId);
  if (s.statesSince) return s.statesSince;
  activity.setSettings(guildId, { statesSince: now });
  return now;
}

/** After a restart: keep the stretches that are still going, end the rest, and start one for anyone muted who has none. */
async function seed(guild) {
  const open = await selectAll('SELECT id, user_id, kind FROM voice_states WHERE guild_id = ? AND ended_at IS NULL', [guild.id]);
  const now = Date.now(), kept = new Set();
  since(guild.id, now);
  for (const r of open) {
    if (!kept.has(r.user_id) && kindOf(guild.voiceStates.cache.get(r.user_id), guild) === r.kind) kept.add(r.user_id);
    else await run('UPDATE voice_states SET ended_at = ?, duration_ms = ? - started_at WHERE id = ?', [now, now, r.id]);
  }
  for (const st of guild.voiceStates.cache.values()) {
    if (!st.member || st.member.user.bot || kept.has(st.id)) continue;
    const kind = kindOf(st, guild);
    if (kind) await run('INSERT INTO voice_states (guild_id, user_id, kind, started_at) VALUES (?, ?, ?, ?)', [guild.id, st.id, kind, now]);
  }
}

/** Delete everything recorded for a server and forget when recording began. Returns how many stretches went. */
async function eraseStates(guildId) {
  const n = Number((await selectOne('SELECT COUNT(*) AS n FROM voice_states WHERE guild_id = ?', [guildId]))?.n || 0);
  await run('DELETE FROM voice_states WHERE guild_id = ?', [guildId]);
  activity.setSettings(guildId, { statesSince: Date.now() });   // recording carries on, so it starts again from now
  return n;
}

/** Muted and deafened time for one member, plus their voice time over the same period (for "x% of the time"). */
async function totals(guildId, userId, now = Date.now()) {
  const done = await selectAll('SELECT kind, SUM(duration_ms) AS ms, COUNT(*) AS n FROM voice_states WHERE guild_id = ? AND user_id = ? AND ended_at IS NOT NULL GROUP BY kind', [guildId, userId]);
  const open = await selectAll('SELECT kind, started_at FROM voice_states WHERE guild_id = ? AND user_id = ? AND ended_at IS NULL', [guildId, userId]);
  const out = { muted: 0, deafened: 0, stretches: 0 };
  for (const r of done) { out[r.kind] = (out[r.kind] || 0) + Number(r.ms || 0); out.stretches += Number(r.n || 0); }
  for (const r of open) { out[r.kind] = (out[r.kind] || 0) + Math.min(OPEN_CAP, Math.max(0, now - r.started_at)); out.stretches++; }
  const since = activity.settings(guildId).statesSince || 0;
  const v = await selectOne(`SELECT SUM(COALESCE(duration_ms, ? - joined_at)) AS ms FROM vc_sessions WHERE guild_id = ? AND user_id = ? AND COALESCE(summary, 0) = 0 AND joined_at >= ?`, [now, guildId, userId, since]);
  out.voiceMs = Number(v?.ms || 0);
  return out;
}

/** Minutes of voice per hour of the server's clock over the last 90 days, from the voice sessions. */
async function hourlyProfile(guild, userId, now = Date.now(), zone = tz.zoneOf(guild.id)) {
  const from = now - WINDOW_DAYS * DAY;
  const sessions = await selectAll(
    `SELECT joined_at, duration_ms FROM vc_sessions WHERE guild_id = ? AND user_id = ? AND COALESCE(summary, 0) = 0 AND channel_id != ?
       AND joined_at + COALESCE(duration_ms, ? - joined_at) > ? AND joined_at < ?`, [guild.id, userId, guild.afkChannelId || '', now, from, now]);
  const hours = new Array(24).fill(0), days = new Set();
  for (const s of sessions) {
    const end = Math.min(now, s.joined_at + (s.duration_ms ?? now - s.joined_at));
    for (let t = Math.max(s.joined_at, from); t < end;) {
      const next = Math.min(end, (Math.floor(t / HOUR) + 1) * HOUR), d = new Date(tz.local(zone, t));
      hours[d.getUTCHours()] += (next - t) / 60_000;
      days.add(d.toISOString().slice(0, 10));
      t = next;
    }
  }
  return { hours, total: hours.reduce((a, b) => a + b, 0), days: days.size };
}

/** The start of the `len` hours in a row (around midnight too) where `hours` adds up the most (or the least). */
function window(hours, len, most = true) {
  let best = 0, bestSum = most ? -Infinity : Infinity;
  for (let start = 0; start < 24; start++) {
    let sum = 0; for (let i = 0; i < len; i++) sum += hours[(start + i) % 24];
    if (most ? sum > bestSum : sum < bestSum) { bestSum = sum; best = start; }
  }
  return best;
}

/** Is there any voice time to show the usual hours from? No minimum: a little history shows a little. */
const enough = (p) => p.total > 0;

/** Messages by hour of the server's clock over the last 90 days (only in servers that count messages). */
async function chatHours(guild, userId, now = Date.now(), zone = tz.zoneOf(guild.id)) {
  if (!activity.counting(guild.id)) return null;
  const rows = await selectAll('SELECT hour, SUM(messages) AS n FROM activity WHERE guild_id = ? AND user_id = ? AND day >= ? GROUP BY hour', [guild.id, userId, activity.dayOf(now - WINDOW_DAYS * DAY)]);
  const shift = Math.round(tz.offsetMs(zone, now) / HOUR), hours = new Array(24).fill(0);
  for (const r of rows) hours[(((Number(r.hour) + shift) % 24) + 24) % 24] += Number(r.n || 0);
  const total = hours.reduce((a, b) => a + b, 0);
  return total >= 20 ? { hours, total } : null;
}

// ---------- members who hide their activity ----------
const isHidden = async (userId) => !!(await selectOne('SELECT user_id FROM stats_hidden WHERE user_id = ?', [String(userId)]));
async function setHidden(userId, hide) {
  if (hide) await run('INSERT INTO stats_hidden (user_id, at) VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING', [String(userId), Date.now()]);
  else await run('DELETE FROM stats_hidden WHERE user_id = ?', [String(userId)]);
}

module.exports = { kindOf, onVoice, seed, since, eraseStates, totals, hourlyProfile, chatHours, window, enough, isHidden, setHidden, WINDOW_DAYS };
