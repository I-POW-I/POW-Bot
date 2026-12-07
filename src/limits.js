/**
 * What one server may create, in one place.
 *
 * Every limit has a flat, generous default for every server. The bot owner can raise (or lower) a limit for one server in
 * /owner > Servers > Limits. A limit can only be raised as far as the screens that list its items can show (`max`), so a
 * higher number never breaks a menu. Limits that are already at the most a screen can show are not listed here.
 *
 * Stored for the whole bot: limits { <guildId>: { <key>: number } }.
 */
const globalConfig = require('./globalConfig');

const LIMITS = [
  { key: 'roleMenus',        label: 'Role menus',                  def: 5,  max: 25,  desc: 'Role menus a server can have' },
  { key: 'giveaways',        label: 'Giveaways running at once',   def: 10, max: 25,  desc: 'Giveaways that can be running at the same time' },
  { key: 'scheduledPosts',   label: 'Scheduled posts',             def: 10, max: 25,  desc: 'Posts that go out by themselves' },
  { key: 'plannedEvents',    label: 'Planned events',              def: 10, max: 25,  desc: 'Events planned with /event' },
  { key: 'statChannels',     label: 'Stat channels',               def: 6,  max: 20,  desc: 'Channels whose name shows a number' },
  { key: 'tempRooms',        label: 'Temporary voice rooms',       def: 25, max: 100, desc: 'Join-to-create rooms open at once' },
  { key: 'watchedGames',     label: 'Games watched for updates',   def: 20, max: 25,  desc: 'Games a server follows for patch notes' },
  { key: 'feeds',            label: 'Feeds followed',              def: 10, max: 25,  desc: 'Subreddits, RSS feeds and YouTube channels a server follows' },
  { key: 'templates',        label: 'Saved templates',             def: 5,  max: 15,  desc: 'Server templates a server can keep saved at once' },
  { key: 'leaderboardTiers', label: 'Leaderboard role tiers',      def: 8,  max: 15,  desc: 'Role rewards in the voice leaderboard ladder' },
];
const BY_KEY = new Map(LIMITS.map(l => [l.key, l]));

const stored = (guildId, key) => globalConfig.get().limits?.[String(guildId)]?.[key];

/** The limit in force for a server: the owner's number for it, else the default. */
function of(guildId, key) {
  const l = BY_KEY.get(key);
  if (!l) throw new Error(`Unknown limit "${key}"`);
  const n = Number(stored(guildId, key));
  return Number.isInteger(n) && n >= 1 && n <= l.max ? n : l.def;
}
const isRaised = (guildId, key) => stored(guildId, key) !== undefined && of(guildId, key) !== BY_KEY.get(key).def;
const all = (guildId) => LIMITS.map(l => ({ ...l, value: of(guildId, l.key) }));

/** Set a limit for one server. Passing null (or the default) goes back to the default. Returns { ok, error? }. */
function set(guildId, key, value) {
  const l = BY_KEY.get(key);
  if (!l) return { ok: false, error: 'That limit does not exist.' };
  if (value === null || value === undefined || value === '') { clear(guildId, key); return { ok: true }; }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > l.max) return { ok: false, error: `Use a whole number from 1 to ${l.max} for ${l.label.toLowerCase()}.` };
  globalConfig.update(c => { c.limits = c.limits || {}; c.limits[String(guildId)] = { ...(c.limits[String(guildId)] || {}), [key]: n }; });
  return { ok: true };
}

function clear(guildId, key) {
  globalConfig.update(c => {
    const mine = { ...(c.limits?.[String(guildId)] || {}) };
    if (key) delete mine[key]; else for (const k of Object.keys(mine)) delete mine[k];
    c.limits = c.limits || {};
    if (Object.keys(mine).length) c.limits[String(guildId)] = mine; else delete c.limits[String(guildId)];
  });
}

/** Servers that have a number of their own, with how many. */
const customised = () => Object.entries(globalConfig.get().limits || {}).map(([guildId, v]) => ({ guildId, count: Object.keys(v).length })).filter(x => x.count);

module.exports = { LIMITS, of, all, set, clear, isRaised, customised };
