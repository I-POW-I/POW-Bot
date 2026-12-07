/**
 * Protection levels: one choice that sets Raid protection, AutoMod and Anti-nuke together.
 *
 * Protection starts Off. A server picks Light, Standard or Strict (see what each one changes first), or keeps its own settings.
 * A level only changes what is listed in it. It never touches channels, log channels, exempt roles, trusted people, blocked
 * words or anything else a server chose, and the previous settings are kept so the last change can be undone.
 *
 * Stored in the server's settings: protectionBefore { at, level, raid, automod, nuke } (the state before the last change).
 */
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const raid = require('./raid');
const automod = require('./automod');
const nuke = require('./antinuke');

/** The config keys Anti-nuke keeps its settings under (nuke settings are stored flat in the server config). */
const NUKE_KEYS = ['nukeEnabled', 'nukeLevel', 'nukeResponse', 'nukeRestore', 'nukeLimits', 'snapshotsOn', 'snapshotHours', 'nukeSnapFirst'];

const filter = (response, extra = {}) => ({ on: true, response, ...extra });

const LEVELS = {
  off: {
    label: 'Off', emoji: '⚪', desc: 'Nothing runs. This is how a new server starts.',
    raid: { enabled: false, gateEnabled: false },
    automod: { enabled: false },
    nuke: { nukeEnabled: false },
  },
  light: {
    label: 'Light', emoji: '🟢', desc: 'Warns staff and removes obvious scams. Nobody is removed from the server. Good for a small, friendly server.',
    raid: { enabled: true, joins: 15, seconds: 30, response: 'alert', gateEnabled: false },
    automod: { enabled: true, filters: { scam: filter('delete'), mentions: filter('delete', { limit: 10 }) } },
    nuke: { nukeEnabled: true, nukeLevel: 'basic', nukeResponse: 'alert', nukeRestore: true },
  },
  standard: {
    label: 'Standard', emoji: '🟡', desc: 'The usual choice. Catches join raids, scam and invite links, spam and mass pings, and stops one person deleting the server.',
    raid: { enabled: true, joins: 8, seconds: 30, response: 'mode', modeAction: 'timeout', modeTarget: 'young', modeYoungDays: 7, modeMinutes: 30, pauseInvites: true, gateEnabled: false },
    automod: { enabled: true, filters: { scam: filter('timeout'), invites: filter('delete'), spam: filter('delete', { count: 5, seconds: 6 }), mentions: filter('timeout', { limit: 5 }) } },
    nuke: { nukeEnabled: true, nukeLevel: 'basic', nukeResponse: 'strip', nukeRestore: true, snapshotsOn: true, snapshotHours: 24 },
  },
  strict: {
    label: 'Strict', emoji: '🔴', desc: 'For a large or often targeted server. Acts faster and on more, so real people are caught sometimes. Check the preview.',
    raid: { enabled: true, joins: 5, seconds: 30, response: 'mode', modeAction: 'kick', modeTarget: 'either', modeYoungDays: 14, modeMinutes: 60, pauseInvites: true, gateEnabled: true, gateDays: 3, gateAction: 'kick' },
    automod: { enabled: true, filters: { scam: filter('timeout'), invites: filter('delete'), spam: filter('timeout', { count: 4, seconds: 5 }), mentions: filter('timeout', { limit: 4 }), caps: filter('delete', { percent: 70, minLetters: 12 }), emoji: filter('delete', { limit: 10 }) } },
    nuke: { nukeEnabled: true, nukeLevel: 'full', nukeResponse: 'kick', nukeRestore: true, nukeLimits: { channelDelete: 2, roleDelete: 2, ban: 3, kick: 3 }, snapshotsOn: true, snapshotHours: 12 },
  },
};
const ORDER = ['off', 'light', 'standard', 'strict'];

// ── Reading what a server has now ─────────────────────────────────────────────

const nukeState = (guildId) => { const c = getGuildConfig(guildId); return Object.fromEntries(NUKE_KEYS.filter(k => c[k] !== undefined).map(k => [k, c[k]])); };
const subset = (have, want) => Object.entries(want).every(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? subset(have?.[k] || {}, v) : have?.[k] === v));

/** Which level the server's settings match: a level name, or 'custom' when they are the server's own. */
function current(guildId) {
  const r = raid.settings(guildId), a = automod.settings(guildId), n = getGuildConfig(guildId);
  const nk = { ...n, nukeLimits: { ...(n.nukeLimits || {}) } };
  const anyOn = r.enabled || r.gateEnabled || a.enabled || n.nukeEnabled === true;
  if (!anyOn) return 'off';
  for (const key of ['light', 'standard', 'strict']) {
    const l = LEVELS[key];
    if (subset(r, l.raid) && subset(a, l.automod) && subset(nk, l.nuke)) return key;
  }
  return 'custom';
}

// ── What a level would change (for the preview) ───────────────────────────────

const yes = (v) => (v ? 'on' : 'off');
const FILTER_NAMES = Object.fromEntries(Object.entries(automod.FILTERS).map(([k, f]) => [k, f.label]));

/** Plain lines saying what applying a level does, compared with what the server has now. */
function plan(guildId, level) {
  const l = LEVELS[level];
  if (!l) return [];
  const r = raid.settings(guildId), a = automod.settings(guildId), n = nuke.settings(guildId);
  const lines = [];
  // raid
  if (l.raid.enabled === false) lines.push(r.enabled || r.gateEnabled ? '**Raid protection:** switched off' : null);
  else lines.push(`**Raid protection:** ${yes(true)}, ${l.raid.joins} joins in ${l.raid.seconds} seconds ${l.raid.response === 'alert' ? 'only alerts staff' : `starts raid mode (${raid.ACTIONS[l.raid.modeAction].short} ${l.raid.modeTarget === 'either' ? `accounts under ${l.raid.modeYoungDays} days old or with no profile picture` : `accounts under ${l.raid.modeYoungDays} days old`}, for ${raid.MODE_LENGTHS[l.raid.modeMinutes]})`}${l.raid.gateEnabled ? `; accounts under ${l.raid.gateDays} days old are ${raid.ACTIONS[l.raid.gateAction].short} when they join` : ''}`);
  // automod
  if (l.automod.enabled === false) lines.push(a.enabled ? '**Message filters:** switched off' : null);
  else lines.push(`**Message filters:** ${Object.entries(l.automod.filters).map(([k, f]) => `${FILTER_NAMES[k].toLowerCase()} (${f.response === 'timeout' ? 'time out' : f.response})`).join(', ')}`);
  // anti-nuke
  if (l.nuke.nukeEnabled === false) lines.push(n.enabled ? '**Anti-nuke:** switched off' : null);
  else lines.push(`**Anti-nuke:** ${l.nuke.nukeLevel} level, ${nuke.RESPONSES[l.nuke.nukeResponse].label.toLowerCase()}${l.nuke.nukeLimits ? `, lower limits (${l.nuke.nukeLimits.channelDelete} channels a minute)` : ''}${l.nuke.snapshotsOn ? `, a saved copy of the server every ${l.nuke.snapshotHours} hours` : ''}`);
  return lines.filter(Boolean);
}

/** What stays exactly as the server set it. */
const UNTOUCHED = 'Not changed by any level: channels, log channels, exempt roles, trusted people, blocked words and sites, the Do not post channel and verification.';

// ── Applying and undoing ──────────────────────────────────────────────────────

function apply(guildId, level) {
  const l = LEVELS[level];
  if (!l) return { ok: false, error: 'That level does not exist.' };
  const before = { at: Date.now(), level: current(guildId), raid: raid.settings(guildId), automod: automod.settings(guildId), nuke: nukeState(guildId) };
  raid.patch(guildId, l.raid);
  const a = automod.settings(guildId);
  const filters = { ...a.filters };
  for (const [key, f] of Object.entries(l.automod.filters || {})) filters[key] = { ...filters[key], ...f };
  automod.save(guildId, { ...a, enabled: l.automod.enabled, filters });
  nuke.save(guildId, { ...nukeState(guildId), ...l.nuke });
  setGuildConfig(guildId, { protectionBefore: before });
  return { ok: true, level };
}

const canUndo = (guildId) => !!getGuildConfig(guildId).protectionBefore;

function undo(guildId) {
  const b = getGuildConfig(guildId).protectionBefore;
  if (!b) return { ok: false, error: 'There is nothing to undo.' };
  raid.save(guildId, b.raid);
  automod.save(guildId, b.automod);
  const wipe = Object.fromEntries(NUKE_KEYS.map(k => [k, undefined]));
  nuke.save(guildId, { ...wipe, ...b.nuke, protectionBefore: undefined });
  setGuildConfig(guildId, { protectionBefore: undefined });
  return { ok: true, level: b.level };
}

module.exports = { LEVELS, ORDER, NUKE_KEYS, current, plan, apply, undo, canUndo, UNTOUCHED };
