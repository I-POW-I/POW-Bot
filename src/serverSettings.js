/**
 * One server's saved settings, as the owner sees and changes them from /owner (src/ownerSettings.js has the screens).
 *
 *   describe(guild)          every saved setting, grouped into areas, in plain words
 *   setField(...)            change one of the settings that can be changed from here (checked the same way /setup checks them)
 *   resetArea / resetAll     put an area, or the whole server, back to the bot's defaults. Settings only: never member data
 *   undo(...)                put back what the latest reset removed, within 7 days
 */

const guildConfig = require('./guildConfig');
const globalConfig = require('./globalConfig');
const database = require('./database');
const { TABLES } = require('./db/schema');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const DAY = 86_400_000;
const UNDO_FOR = 7 * DAY, UNDO_KEEP = 3, UNDO_MAX_BYTES = 900_000;

/** Saved per server but not a setting: what is happening now, or a record of something done. A reset leaves these alone. */
const RUNTIME_KEYS = ['stats', 'lastChannelId', 'lockdown', 'locks', 'snapshotHoldUntil', 'digestLast', 'templateUndo', 'panelExtraPosts', 'dmJob'];

/** Inside these settings, a part that describes "right now" stays when the rest is reset. */
const KEEP_INSIDE = {
  automod: ['caught'],
  raid: ['active', 'until', 'startedBy', 'startedAt', 'invitesPausedByUs', 'caught', 'raids'],
  tempVoice: ['rooms'],
};

/** Watch lists and automatic posts live in tables, not in the settings file. They are settings too, so a reset carries them. */
const AREAS = [
  { key: 'basics',     label: 'Basics',              desc: 'Announcement channel, voice panel, who may control the bot, time zone', has: (k) => /^(announceChannelId|panelChannelId|panelMessageId|panelRepostMinutes|panelExtras|botControlRoleId|access|groups|accessConflict|timezone|problemNotify|commandCooldowns)$/.test(k) },
  { key: 'look',       label: 'Look and wording',    desc: 'Images or embeds, accent colour, reworded messages', has: (k) => /^(uiStyle|accent|messageOverrides)$/.test(k) },
  { key: 'logs',       label: 'Logs',                desc: 'Which logs are on, where they go, what they leave out', has: (k) => /^(log[A-Z]|otherLogOff|profileLogOff|voiceKindsSplit|removalKindsSplit|verifyLogSplit)/.test(k) },
  { key: 'verify',     label: 'Verification',        desc: 'The verification message, roles and rules', has: (k) => /^(verify|unverifiedRoleId)/.test(k) },
  { key: 'welcome',    label: 'Welcome and leave',   desc: 'Welcome and leave posts, the welcome message and join roles', has: (k) => /^((welcome|leave)[A-Z]|auto(BotRoleIds|DelayMin|MinAgeDays|AgeMode|Rejoin|LogChannelId))/.test(k) },
  { key: 'protection', label: 'Protection',          desc: 'AutoMod, raid protection, the trap channel, moderation and anti-nuke', has: (k) => /^(automod|raid|checkpoint|moderation|nuke[A-Z]\w*|protectionBefore|snapshotsOn|snapshotHours)$/.test(k) },
  { key: 'birthdays',  label: 'Birthdays',           desc: 'Birthday posts, the birthday role and who may add one', has: (k) => /^birthday[A-Z]/.test(k) },
  { key: 'community',  label: 'Community',           desc: 'Suggestions, custom replies, automatic posts, counters, events, role menus, levels, starboard, counting, sticky messages and AFK', has: (k) => /^(suggest[A-Z]\w*|repliesOn|replyPrefix|autopostChannelId|statChannels|eventsChannelId|eventsRsvp|eventPlans|eventTemplates|roleMenus|levels|starboard|counting|sticky|afk)$/.test(k), tables: ['autoposts', 'custom_replies', 'giveaway_templates', 'event_rsvps', 'role_timers'] },
  { key: 'leaderboard', label: 'Leaderboard and Wrapped', desc: 'The voice leaderboard, its roles and the yearly reset', has: (k) => /^(leaderboard|wrapped|yearlyReset|autoRoles|rewards|tiers|ignoreAlone)$/.test(k) },
  { key: 'tempvoice',  label: 'Join to create',      desc: 'Temporary voice rooms: names, limits and blocked words', has: (k) => k === 'tempVoice' },
  { key: 'alerts',     label: 'Alerts and feeds',    desc: 'Streamer alerts, game alerts and feeds this server follows', has: () => false, tables: ['streamer_subscriptions', 'game_subscriptions', 'feed_subscriptions'] },
  { key: 'digest',     label: 'Staff digest',        desc: 'The weekly summary for staff', has: (k) => /^digest(On|ChannelId|Day|Hour)$/.test(k) },
  { key: 'other',      label: 'Other',               desc: 'Anything saved for this server that the areas above do not cover', has: () => true },
];
const CATCH_ALL = 'other';
const AREA = new Map(AREAS.map(a => [a.key, a]));

/** Which area a saved setting belongs to. Every setting belongs to one: a name nothing else claims lands in Other. */
function areaOf(key) {
  for (const a of AREAS) if (a.key !== CATCH_ALL && a.has(key)) return a.key;
  return CATCH_ALL;
}
const isRuntime = (key) => RUNTIME_KEYS.includes(key);

/** The settings saved for a server, by area. Runtime keys are not included. */
function byArea(guildId) {
  const cfg = guildConfig.getGuildConfig(guildId), out = Object.fromEntries(AREAS.map(a => [a.key, {}]));
  for (const [k, v] of Object.entries(cfg)) if (!isRuntime(k) && v !== undefined) out[areaOf(k)][k] = v;
  return out;
}

const LABELS = {
  announceChannelId: 'Announcement channel', panelChannelId: 'Voice panel channel', panelMessageId: 'Voice panel message', panelRepostMinutes: 'Voice panel refresh', panelExtras: 'Voice panel: other calls', botControlRoleId: 'Role that may control the bot',
  access: 'Who may use setup and commands (older roles)', groups: 'Bot manager roles', accessConflict: 'When a member\'s roles disagree', timezone: 'Server time zone', problemNotify: 'Tell the server owner about permission problems', commandCooldowns: 'Command cooldowns',
  uiStyle: 'Images or embeds', accent: 'Accent colour', messageOverrides: 'Reworded messages',
  logChannels: 'Log channels', logRoutes: 'Where each log goes', logOff: 'Logs switched off', logIncludeOwn: 'Include this bot\'s own changes', logQuietOn: 'Busy log kinds switched on', logBotMessages: 'Log other bots\' deleted messages', logWhoOff: 'Who-did-it lookups off',
  logIgnoreChannelIds: 'Channels left out of logs', logIgnoreRoleIds: 'Roles left out of logs', logIgnoreUserIds: 'People left out of logs',
  verifyMode: 'Verification method', verifyEntry: 'Where the code is typed', verifyRoleId: 'Verified role', unverifiedRoleId: 'Unverified role', verifyChannelId: 'Verification channel', verifyMessageId: 'Verification message',
  verifyMinAccountDays: 'Minimum account age (days)', verifyKickMinutes: 'Remove unverified after (minutes)', verifyDmOnJoin: 'Message new members to verify', verifyStaffButtons: 'Approve and Kick buttons on the staff log',
  welcomeEnabled: 'Welcome posts', leaveEnabled: 'Leave posts', welcomeChannelId: 'Welcome channel', leaveChannelId: 'Leave channel', welcomeRoleWhen: 'When new members get their roles', autoBotRoleIds: 'Roles given to new bots', autoDelayMin: 'Minutes to wait before giving auto roles', autoMinAgeDays: 'Account age needed for auto roles', autoAgeMode: 'Auto roles for accounts that are too new', autoRejoin: 'Auto roles for members who come back', autoLogChannelId: 'Auto roles log channel', welcomeDm: 'Welcome message to the member', welcomeRoleIds: 'Roles given on join',
  automod: 'AutoMod', raid: 'Raid protection', checkpoint: 'Security check point', moderation: 'Moderation', nukeEnabled: 'Anti-nuke', snapshotsOn: 'Server snapshots', snapshotHours: 'Snapshot spacing (hours)',
  birthdayEnabled: 'Birthday posts', birthdayChannelId: 'Birthday channel', birthdayHour: 'Birthday post hour', birthdayTz: 'Birthday time zone', birthdayWho: 'Who may add a birthday', birthdayShowAge: 'Show ages', birthdayRoleId: 'Birthday role', birthdayRoleOn: 'Give the birthday role',
  levels: 'Levels', starboard: 'Starboard', counting: 'Counting game', sticky: 'Sticky messages', afk: 'AFK notes',
  suggestOn: 'Suggestions', suggestChannelId: 'Suggestions channel', suggestThreads: 'Open a thread for each suggestion', suggestDm: 'Tell the author about a decision', suggestVotes: 'Suggestion votes', suggestAnon: 'Anonymous suggestions', suggestCooldownMin: 'Wait between suggestions (minutes)', suggestMaxOpen: 'Most suggestions waiting per member', suggestRoleId: 'Role that may post suggestions', suggestVoteRoleId: 'Role that may vote on suggestions', suggestAutoUp: 'Approve at this many votes for', suggestAutoDown: 'Deny at this many votes against', suggestUpEmoji: 'Up vote emoji', suggestDownEmoji: 'Down vote emoji', suggestUpText: 'Up vote text', suggestDownText: 'Down vote text', suggestColour: 'Colour of open suggestions', suggestCounts: 'Vote counts on the buttons', suggestHide: 'Hide votes until decided', suggestReviewOn: 'Staff look at suggestions first', suggestReviewChannelId: 'Suggestion review channel', suggestDecisionChannelId: 'Suggestion decisions channel', suggestPingRoleId: 'Role pinged on a new suggestion', repliesOn: 'Custom replies', replyPrefix: 'Custom reply prefix',
  autopostChannelId: 'Automatic posts channel', statChannels: 'Counter channels', eventsChannelId: 'Events channel', eventPlans: 'Event plans', eventsRsvp: 'RSVP post on new events', eventTemplates: 'Event templates', roleMenus: 'Role menus',
  leaderboard: 'Voice leaderboard', wrapped: 'Wrapped', yearlyReset: 'Yearly reset', tempVoice: 'Join to create',
  digestOn: 'Staff digest', digestChannelId: 'Digest channel', digestDay: 'Digest day', digestHour: 'Digest hour',
};
const humanise = (k) => k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/Id(s?)\b/g, 'ID$1').toLowerCase().replace(/^./, c => c.toUpperCase());
const labelOf = (k) => LABELS[k] || humanise(k);

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const REFRESH_CHOICES = { 0: 'edit in place every minute', 5: 'post again every 5 minutes', 15: 'post again every 15 minutes', 60: 'post again every hour' };
const WHO_CHOICES = { anyone: 'Anyone can add one for a friend', staff: 'Only staff can add for others', self: 'Members only add their own' };
const VERIFY_CHOICES = { button: 'One-click button', captcha: 'Human check' };
const VERIFY_ENTRY_CHOICES = { form: 'In a form window', dm: 'In a direct message', channel: 'In the verification channel' };
const hourText = (h) => `${String(h).padStart(2, '0')}:00`;

/**
 * The settings that can be changed from /owner. Everything else can be seen and reset here, and changed in /setup inside the server.
 * `def` is what the bot uses when the setting was never saved, so a toggle shows and flips the real state.
 * `also` is what /setup saves along with it, so the two ways of changing a setting agree.
 */
const FIELDS = {
  announceChannelId: { type: 'channel' }, welcomeChannelId: { type: 'channel', also: { welcomeEnabled: true } }, leaveChannelId: { type: 'channel' },
  birthdayChannelId: { type: 'channel', also: { birthdayEnabled: true } }, suggestChannelId: { type: 'channel' }, digestChannelId: { type: 'channel' }, eventsChannelId: { type: 'channel' },
  birthdayRoleId: { type: 'role', give: true, also: { birthdayRoleOn: true }, clearAlso: { birthdayRoleOn: false } }, botControlRoleId: { type: 'role' },
  welcomeEnabled: { type: 'bool', def: true }, leaveEnabled: { type: 'bool', def: true }, welcomeDm: { type: 'bool', def: false },
  birthdayEnabled: { type: 'bool', def: true }, birthdayShowAge: { type: 'bool', def: false }, birthdayRoleOn: { type: 'bool', def: false },
  suggestOn: { type: 'bool', def: false }, suggestThreads: { type: 'bool', def: false }, suggestDm: { type: 'bool', def: true }, repliesOn: { type: 'bool', def: false },
  digestOn: { type: 'bool', def: false }, problemNotify: { type: 'bool', def: true }, verifyDmOnJoin: { type: 'bool', def: false }, verifyStaffButtons: { type: 'bool', def: false }, logBotMessages: { type: 'bool', def: false },
  panelRepostMinutes: { type: 'choice', choices: REFRESH_CHOICES, def: 0, number: true },
  verifyMode: { type: 'choice', choices: VERIFY_CHOICES, def: 'button' }, verifyEntry: { type: 'choice', choices: VERIFY_ENTRY_CHOICES, def: 'form' }, birthdayWho: { type: 'choice', choices: WHO_CHOICES, def: 'anyone' },
  digestDay: { type: 'choice', choices: Object.fromEntries(DAY_NAMES.map((d, i) => [i, d])), def: 1, number: true },
  digestHour: { type: 'number', min: 0, max: 23, def: 9, unit: 'o\'clock' }, birthdayHour: { type: 'number', min: 0, max: 23, def: 9, unit: 'o\'clock' },
  verifyMinAccountDays: { type: 'number', min: 0, max: 365, def: 0, unit: 'days (0 = off)' },
  verifyKickMinutes: { type: 'number', min: 0, max: 10080, def: 0, unit: 'minutes (0 = off, or 10 or more)', not: [[1, 9]] },
};
const isEditable = (key) => !!FIELDS[key];
const editableIn = (area) => Object.keys(FIELDS).filter(k => areaOf(k) === area);

const clip = (t, n) => { const s = String(t); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const SNOWFLAKE = /^\d{15,25}$/;

/** One saved value in words. Channel and role ids become names, using the server's own lists. */
function say(guild, key, value) {
  const f = FIELDS[key];
  const name = (id) => {
    const c = guild?.channels?.cache?.get(id); if (c) return `#${c.name}`;
    const r = guild?.roles?.cache?.get(id); if (r) return `@${r.name}`;
    return 'something that no longer exists';
  };
  if (value === null || value === undefined) return 'not set';
  if (f?.type === 'bool') return value === false || value === 0 ? 'off' : 'on';
  if (f?.type === 'choice') return f.choices[value] || String(value);
  if (f?.type === 'number') return key === 'digestHour' || key === 'birthdayHour' ? hourText(value) : `${value}`;
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return SNOWFLAKE.test(value) ? name(value) : (value ? `"${clip(value, 80)}"` : 'empty');
  if (Array.isArray(value)) return value.length ? (value.every(v => typeof v === 'string' && SNOWFLAKE.test(v)) ? clip(value.slice(0, 6).map(name).join(', ') + (value.length > 6 ? ` and ${value.length - 6} more` : ''), 160) : `${value.length} item${value.length === 1 ? '' : 's'}`) : 'none';
  if (typeof value === 'object') { const n = Object.keys(value).length; return n ? `${n} saved setting${n === 1 ? '' : 's'}` : 'nothing saved'; }
  return clip(String(value), 80);
}

/** The server's settings as lines: [{ area, label, desc, lines: [{ key, label, text, editable }], tables: [{ name, rows }] }], only areas that hold something. */
async function describe(guild) {
  const groups = byArea(guild.id), out = [];
  for (const a of AREAS) {
    const keys = Object.entries(groups[a.key]);
    const tables = [];
    for (const t of a.tables || []) { const rows = await countRows(t, guild.id); if (rows) tables.push({ name: t, rows }); }
    if (!keys.length && !tables.length) continue;
    out.push({ area: a.key, label: a.label, desc: a.desc, lines: keys.map(([k, v]) => ({ key: k, label: labelOf(k), text: say(guild, k, v), editable: isEditable(k) })), tables });
  }
  return out;
}

const TABLE_WORDS = { autoposts: 'automatic posts', custom_replies: 'custom replies', giveaway_templates: 'saved giveaway presets', streamer_subscriptions: 'streamer alerts', game_subscriptions: 'game alerts', feed_subscriptions: 'feeds' };
const tableWords = (t) => TABLE_WORDS[t] || t.replace(/_/g, ' ');
const countRows = async (table, guildId) => Number((await database.selectOne(`SELECT COUNT(*) AS n FROM ${table} WHERE guild_id = ?`, [String(guildId)]))?.n || 0);

const ID = /^\d{15,25}$/;
const POST_PERMS = ['ViewChannel', 'SendMessages', 'EmbedLinks'];

/** Text and announcement channels the bot can post in, for the picker. Only this server's own channels are ever offered. */
function postableChannels(guild) {
  const { ChannelType } = require('discord.js');
  return [...guild.channels.cache.values()].filter(c => [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type)
    && POST_PERMS.every(p => c.permissionsFor(guild.members.me)?.has(require('discord.js').PermissionFlagsBits[p]))).sort((a, b) => a.rawPosition - b.rawPosition);
}
/** Roles that may be picked: never @everyone or a bot's own role; a role the bot hands out must also pass the same safety check as in /setup. */
function pickableRoles(guild, field) {
  const give = FIELDS[field]?.give;
  return [...guild.roles.cache.values()].filter(r => r.id !== guild.id && !r.managed && (!give || !require('./roleGuard').refusal(guild, r))).sort((a, b) => b.position - a.position);
}

/**
 * Change one setting. `value` is a channel or role id (or null to clear), true or false, a number, or a choice key.
 * Returns { ok, text } with a sentence for the owner, or { ok: false, error }.
 */
function setField(guild, key, value, by) {
  const f = FIELDS[key];
  if (!f) return { ok: false, error: 'That setting cannot be changed from here. Use /setup inside the server.' };
  const before = guildConfig.getGuildConfig(guild.id)[key];
  let patch = {}, now = value;
  if (f.type === 'channel') {
    if (value === null) patch = { [key]: null };
    else {
      const ch = guild.channels.cache.get(String(value));
      if (!ch || !ID.test(String(value)) || !postableChannels(guild).some(c => c.id === ch.id)) return { ok: false, error: 'I cannot post in that channel (or it is not in this server).' };
      patch = { [key]: ch.id, ...(f.also || {}) };
    }
  } else if (f.type === 'role') {
    if (value === null) patch = { [key]: null, ...(f.clearAlso || {}) };
    else {
      const role = guild.roles.cache.get(String(value));
      if (!role || role.id === guild.id || role.managed) return { ok: false, error: 'That role cannot be used.' };
      const why = f.give ? require('./roleGuard').refusal(guild, role) : null;
      if (why) return { ok: false, error: why };
      patch = { [key]: role.id, ...(f.also || {}) };
    }
  } else if (f.type === 'bool') {
    if (typeof value !== 'boolean') return { ok: false, error: 'That should be on or off.' };
    patch = { [key]: value };
  } else if (f.type === 'choice') {
    const k = String(value);
    if (!(k in f.choices)) return { ok: false, error: 'That is not one of the choices.' };
    now = f.number ? Number(k) : k; patch = { [key]: now };
  } else if (f.type === 'number') {
    const n = typeof value === 'number' ? value : (/^-?\d+$/.test(String(value).trim()) ? parseInt(String(value).trim(), 10) : NaN);
    if (!Number.isInteger(n) || n < f.min || n > f.max || (f.not || []).some(([a, b]) => n >= a && n <= b)) return { ok: false, error: `That should be a whole number from ${f.min} to ${f.max}${key === 'verifyKickMinutes' ? ' (0 for off, otherwise 10 or more)' : ''}.` };
    now = n; patch = { [key]: n };
    if (key === 'verifyKickMinutes' && n > 0 && !Number(before)) patch.verifyEnabledAt = Date.now();   // the same as /setup: it only applies to people who join from now on
  } else return { ok: false, error: 'That setting cannot be changed from here.' };
  guildConfig.setGuildConfig(guild.id, patch);
  const text = `${labelOf(key)}: ${say(guild, key, before === undefined ? null : before)} → ${say(guild, key, now)}`;
  audit({ action: 'Owner: changed a server setting', actor: by, guild, details: text });
  return { ok: true, text };
}

/** What a toggle currently shows (the saved value, or the default when nothing was saved). */
function current(guildId, key) {
  const v = guildConfig.getGuildConfig(guildId)[key], f = FIELDS[key];
  return v === undefined || v === null ? f?.def : v;
}

const tableDef = (name) => TABLES.find(t => t.name === name);
const pick = (obj, keys) => { const o = {}; for (const k of keys) if (obj && k in obj) o[k] = obj[k]; return o; };

/** What a reset of these areas would change, without changing anything. */
async function preview(guild, areaKeys) {
  const groups = byArea(guild.id), keys = [], tables = [];
  for (const ak of areaKeys) { keys.push(...Object.keys(groups[ak] || {})); for (const t of AREA.get(ak)?.tables || []) { const rows = await countRows(t, guild.id); if (rows) tables.push({ name: t, rows }); } }
  return { keys, tables };
}

/** Put one area, a list of areas, or everything back to the defaults. Returns { ok, error?, summary, id }. */
async function reset(guild, areaKeys, by, { label } = {}) {
  const groups = byArea(guild.id), cfg = guildConfig.getGuildConfig(guild.id);
  const config = {}, rows = {};
  for (const ak of areaKeys) {
    if (!AREA.has(ak)) return { ok: false, error: 'That area does not exist.' };
    for (const k of Object.keys(groups[ak])) config[k] = cfg[k];
    for (const t of AREA.get(ak).tables || []) {
      const have = await database.selectAll(`SELECT ${tableDef(t).cols.join(', ')} FROM ${t} WHERE guild_id = ?`, [guild.id]);
      if (have.length) rows[t] = have;
    }
  }
  if (!Object.keys(config).length && !Object.keys(rows).length) return { ok: false, error: 'There is nothing saved there, so there is nothing to reset.' };
  const record = { id: Math.random().toString(36).slice(2, 8), at: Date.now(), scope: label || areaKeys.map(k => AREA.get(k).label).join(', '), by: by?.tag || by?.id || null, config, rows };
  if (Buffer.byteLength(JSON.stringify(record)) > UNDO_MAX_BYTES) return { ok: false, error: 'This server has too much saved to keep an undo copy. Nothing was reset.' };

  // keep the copy before anything is removed
  globalConfig.update(s => { s.resetUndo = s.resetUndo || {}; s.resetUndo[guild.id] = [record, ...(s.resetUndo[guild.id] || [])].slice(0, UNDO_KEEP); });
  try {
    const next = { ...cfg };
    for (const k of Object.keys(config)) {
      const keep = KEEP_INSIDE[k] ? pick(cfg[k], KEEP_INSIDE[k]) : null;
      if (keep && Object.keys(keep).length) next[k] = keep; else delete next[k];
    }
    guildConfig.deleteGuildConfig(guild.id);
    if (Object.keys(next).length) guildConfig.setGuildConfig(guild.id, next);
    for (const t of Object.keys(rows)) await database.run(`DELETE FROM ${t} WHERE guild_id = ?`, [guild.id]);
  } catch (err) {
    log('ERROR', 'A settings reset failed part way, putting it back', { tag: 'OWNER', guild: guild.name, err });
    const back = await undo(guild, record.id, by).catch(() => ({ ok: false }));
    return { ok: false, error: back.ok ? 'Something went wrong, so everything was put back as it was.' : 'Something went wrong part way. Use Undo to put back what was removed.' };
  }
  const counted = Object.keys(config).length, tableLines = Object.entries(rows).map(([t, r]) => `${r.length} ${tableWords(t)}`);
  const summary = [counted ? `${counted} setting${counted === 1 ? '' : 's'}` : null, ...tableLines].filter(Boolean).join(', ');
  audit({ action: 'Owner: reset server settings', actor: by, guild, details: `${record.scope}: ${summary}` });
  log('AUDIT', 'Server settings reset by the owner', { guild: guild.name, scope: record.scope });
  return { ok: true, summary, id: record.id, scope: record.scope };
}
const resetArea = (guild, areaKey, by) => reset(guild, [areaKey], by);
const resetAll = (guild, by) => reset(guild, AREAS.map(a => a.key), by, { label: 'Everything' });

/** Resets still on offer for a server (not older than 7 days), newest first. Old ones are dropped here. */
function undoable(guildId, now = Date.now()) {
  const all = globalConfig.get().resetUndo?.[guildId] || [], fresh = all.filter(r => now - r.at < UNDO_FOR);
  if (fresh.length !== all.length) globalConfig.update(s => { if (fresh.length) s.resetUndo[guildId] = fresh; else delete s.resetUndo[guildId]; });
  return fresh;
}

/** Put back what a reset removed. What is there now in those places is replaced, then the record is used up. */
async function undo(guild, id, by) {
  const rec = undoable(guild.id).find(r => r.id === id);
  if (!rec) return { ok: false, error: 'That reset can no longer be undone (it is more than 7 days old, or already undone).' };
  const cfg = guildConfig.getGuildConfig(guild.id), keep = { ...cfg };
  for (const [k, v] of Object.entries(rec.config)) {
    const now = cfg[k];
    // a part that was kept through the reset (see KEEP_INSIDE) is merged back, so the "right now" bits stay current
    keep[k] = KEEP_INSIDE[k] && now && typeof now === 'object' && v && typeof v === 'object' ? { ...v, ...pick(now, KEEP_INSIDE[k]) } : v;
  }
  guildConfig.deleteGuildConfig(guild.id); guildConfig.setGuildConfig(guild.id, keep);
  for (const [t, saved] of Object.entries(rec.rows || {})) {
    const def = tableDef(t); if (!def) continue;
    await database.run(`DELETE FROM ${t} WHERE guild_id = ?`, [guild.id]);
    for (const r of saved) {
      const taken = def.cols.includes('id') && r.id != null && await database.selectOne(`SELECT 1 AS x FROM ${t} WHERE id = ?`, [r.id]);
      const cols = def.cols.filter(c => !(c === 'id' && taken));
      await database.run(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map(c => r[c] ?? null));
    }
  }
  try { await require('./db/migrate').repairCounters(database.active()); } catch (err) { log('WARN', 'Could not move the id counters after an undo', { tag: 'DATA', err }); }
  globalConfig.update(s => { const left = (s.resetUndo?.[guild.id] || []).filter(r => r.id !== id); if (left.length) s.resetUndo[guild.id] = left; else delete s.resetUndo?.[guild.id]; });
  audit({ action: 'Owner: undid a settings reset', actor: by, guild, details: rec.scope });
  return { ok: true, scope: rec.scope };
}

module.exports = {
  RUNTIME_KEYS, KEEP_INSIDE, AREAS, FIELDS, UNDO_FOR,
  areaOf, byArea, describe, labelOf, say, isEditable, editableIn, current, tableWords,
  postableChannels, pickableRoles, setField, preview, reset, resetArea, resetAll, undoable, undo,
};
