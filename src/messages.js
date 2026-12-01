/**
 * Messages: the wording of what the bot says, chosen from /owner > Messages.
 *
 * Every message here has a few ready-made presets. The owner can pick one, change the text of a preset, or write their
 * own from scratch. A message can also be opened to servers, so each server can word it for itself; the owner decides
 * per message whether servers may. The text can use placeholders such as {server} and {reason}.
 *
 * Messages not listed here yet are still worded in code. They move over in later updates.
 */

const globalConfig = require('./globalConfig');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');

const TITLE_MAX = 256, BODY_MAX = 3800;
const clip = (t, n) => String(t ?? '').slice(0, n);

// ── Placeholders ──────────────────────────────────────────────────────────────

const VARS = {
  server:   { label: 'The server name',                     sample: 'Night Owls' },
  reason:   { label: 'The reason given',                    sample: 'Spamming links' },
  case:     { label: 'The case number',                     sample: '14' },
  duration: { label: 'How long, like 1 day',                sample: '1 day' },
  action:   { label: 'What happens, like softbanned',       sample: 'softbanned' },
  feature:  { label: 'The feature name, like Polls',        sample: 'Polls' },
  message:  { label: 'What the bot owner wrote',           sample: 'Please pick a welcome channel in /setup.' },
  command:  { label: 'The command, like /poll',             sample: '/poll' },
};

// ── The messages ──────────────────────────────────────────────────────────────

const CP_REASON = 'because you posted in a channel that exists only to catch spam bots and hacked accounts';
const FREE_AGAIN = 'If this was really you, you are free to rejoin. If your account was hacked, change your password and turn on two factor authentication first.';

const mod = (action, label, vars, standard, short) => ({
  key: `mod.dm.${action}`, area: 'Moderation messages', label: `Message to the member: ${label}`, desc: `Sent to someone when staff ${label.toLowerCase()} them, if the server has member messages on.`,
  vars, colour: null,
  presets: [
    { id: 'standard', label: 'Standard', title: `${label} · Case #{case}`, body: standard },
    { id: 'short',    label: 'Short',    title: `${label} · Case #{case}`, body: short },
  ],
});
const MOD_VARS = ['server', 'reason', 'case', 'duration'];

const REGISTRY = [
  {
    key: 'support.ask', serverEditable: false, area: 'Support', label: 'Message from the bot owner to a server owner', desc: 'The wrapper around what you type when you message a server owner from Support.',
    vars: ['server', 'message'], colour: 0x5865F2,
    presets: [
      { id: 'standard', label: 'Standard', title: 'A message about POW-Bot in {server}', body: '{message}' },
      { id: 'friendly', label: 'Friendly', title: 'A quick note about {server}',          body: 'Hi, this is from the person who runs POW-Bot.\n\n{message}' },
    ],
  },
  {
    key: 'system.featureOff', serverEditable: false, area: 'Switched off and blocked', label: 'A feature is switched off', desc: 'Shown when someone uses a feature the bot owner has switched off, for everyone or for this server.',
    vars: ['server', 'feature'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: '{feature} is switched off', body: 'The bot owner has switched {feature} off for {server} for now. Please try again later.' },
      { id: 'short',    label: 'Short',    title: 'Not available',            body: '{feature} is switched off right now.' },
    ],
  },
  {
    key: 'system.commandOff', serverEditable: false, area: 'Switched off and blocked', label: 'A command is switched off', desc: 'Shown when someone uses a command the bot owner has switched off.',
    vars: ['server', 'command'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: '{command} is switched off', body: 'That command is switched off for now. Please try again later.' },
      { id: 'short',    label: 'Short',    title: 'Not available',            body: '{command} is off right now.' },
    ],
  },
  {
    key: 'system.serverBlocked', serverEditable: false, area: 'Switched off and blocked', label: 'This server is blocked', desc: 'Shown when someone uses the bot in a server the owner has blocked.',
    vars: ['server'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: 'This server is blocked', body: '{server} has been blocked from using this bot.' },
      { id: 'short',    label: 'Short',    title: 'Blocked',                body: 'This server cannot use the bot.' },
    ],
  },
  {
    key: 'system.userBlocked', serverEditable: false, area: 'Switched off and blocked', label: 'This person is blocked', desc: 'Shown to someone the owner has blocked when they use the bot.',
    vars: ['server'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: 'You are blocked', body: 'You have been blocked from using this bot.' },
      { id: 'short',    label: 'Short',    title: 'Blocked',        body: 'You cannot use the bot.' },
    ],
  },
  {
    key: 'system.pending', serverEditable: false, area: 'Switched off and blocked', label: 'A new server is waiting for approval', desc: 'Shown in a new server while the owner has approval switched on and has not approved it yet.',
    vars: ['server'], colour: 0xFAA61A,
    presets: [
      { id: 'standard', label: 'Standard', title: 'Waiting for approval', body: '{server} is waiting for the bot owner to approve it. The bot will start working here as soon as it is approved.' },
      { id: 'short',    label: 'Short',    title: 'Not approved yet',      body: 'This server has not been approved yet.' },
    ],
  },
  {
    key: 'checkpoint.warning', area: 'Security Check Point', label: 'The warning in the trap channel', desc: 'The message pinned in the do-not-post channel.',
    vars: ['server', 'action'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: '⛔ Do not post in this channel', body: 'This channel is a trap for spam bots and hacked accounts.\nAnyone who sends a message here is **{action}** automatically.\n\nNothing happens in this channel, so there is no reason to type in it. If you can read this, you are fine: just do not post.' },
      { id: 'short',    label: 'Short',    title: 'Do not post here',          body: 'Posting in this channel gets you **{action}**. It is here to catch spam bots and hacked accounts.\n\nIf you can read this, you are fine. Just do not post.' },
      { id: 'strict',   label: 'Strict',   title: '⛔ Stop. Do not post here.', body: 'Anyone who sends a message in this channel is **{action}** straight away, with no warning.\n\nIt is a trap for spam bots. Reading it is fine. Posting is not.' },
    ],
  },
  ...[['softban', 'softbanned'], ['kick', 'kicked']].map(([a]) => ({
    key: `checkpoint.dm.${a}`, area: 'Security Check Point', label: `Message to someone ${a === 'kick' ? 'kicked' : 'softbanned'} by the trap`, desc: 'Sent to the person before they are removed.',
    vars: ['server', 'action'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: 'Security check in {server}', body: `You were removed ${CP_REASON}. ${FREE_AGAIN}` },
      { id: 'short',    label: 'Short',    title: 'Removed from {server}',     body: 'You posted in the trap channel, which is only there to catch spam bots and hacked accounts. If it was really you, you can rejoin. If your account was hacked, change your password first.' },
    ],
  })),
  {
    key: 'checkpoint.dm.ban', area: 'Security Check Point', label: 'Message to someone banned by the trap', desc: 'Sent to the person before they are banned.',
    vars: ['server', 'action'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: 'Security check in {server}', body: `You were banned ${CP_REASON}. If this was a mistake, contact the server staff.` },
      { id: 'short',    label: 'Short',    title: 'Banned from {server}',       body: 'You posted in the trap channel and were banned. If this was a mistake, contact the server staff.' },
    ],
  },
  {
    key: 'checkpoint.dm.timeout', area: 'Security Check Point', label: 'Message to someone timed out by the trap', desc: 'Sent to the person before they are timed out.',
    vars: ['server', 'action', 'duration'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: 'Security check in {server}', body: `You were timed out for {duration} ${CP_REASON}. If your account was hacked, change your password and turn on two factor authentication.` },
      { id: 'short',    label: 'Short',    title: 'Timed out in {server}',      body: 'You posted in the trap channel and were timed out for {duration}. If your account was hacked, change your password.' },
    ],
  },
  mod('warn', 'Warning', MOD_VARS, 'You received a warning in **{server}**.\n\n**Reason:** {reason}', 'Warning in **{server}**.\n**Reason:** {reason}'),
  mod('timeout', 'Timeout', MOD_VARS, 'You were timed out in **{server}** for {duration}.\n\n**Reason:** {reason}', 'Timed out in **{server}** for {duration}.\n**Reason:** {reason}'),
  mod('untimeout', 'Timeout removed', MOD_VARS, 'Your timeout in **{server}** was removed.\n\n**Reason:** {reason}', 'Your timeout in **{server}** is over.'),
  mod('kick', 'Kick', MOD_VARS, 'You were kicked from **{server}**. You can rejoin if you have an invite.\n\n**Reason:** {reason}', 'Kicked from **{server}**. You can rejoin with an invite.\n**Reason:** {reason}'),
  mod('softban', 'Softban', MOD_VARS, 'You were removed from **{server}** and your recent messages were deleted. You can rejoin if you have an invite.\n\n**Reason:** {reason}', 'Removed from **{server}**, and your recent messages were deleted. You can rejoin with an invite.\n**Reason:** {reason}'),
  mod('ban', 'Ban', MOD_VARS, 'You were banned from **{server}**.\n\n**Reason:** {reason}\n\nIf you think this is a mistake, contact the server staff.', 'Banned from **{server}**.\n**Reason:** {reason}\nIf this is a mistake, contact the server staff.'),
  mod('unban', 'Unban', MOD_VARS, 'You were unbanned from **{server}**.\n\n**Reason:** {reason}', 'Unbanned from **{server}**.'),
];

const BY_KEY = new Map(REGISTRY.map(m => [m.key, m]));
const get = (key) => BY_KEY.get(key) || null;
const preset = (m, id) => m.presets.find(p => p.id === id) || m.presets[0];

// ── What the owner chose ──────────────────────────────────────────────────────

const store = () => globalConfig.get().messages || {};
/** { preset, custom, edited, serversMayChange } with defaults filled in. */
function setting(key) {
  const m = get(key), s = store()[key] || {};
  return { preset: s.preset && (s.preset === 'custom' || m?.presets.some(p => p.id === s.preset)) ? s.preset : m?.presets[0].id, custom: s.custom || null, edited: s.edited || {}, serversMayChange: s.serversMayChange === undefined ? m?.serverEditable !== false : s.serversMayChange !== false };
}
function save(key, fn) {
  globalConfig.update(c => { c.messages = c.messages || {}; const cur = c.messages[key] || {}; c.messages[key] = { ...cur, edited: { ...(cur.edited || {}) } }; fn(c.messages[key]); });
}

/** The text in force for the owner's choice (ignoring any server): { title, body, source }. */
function ownerText(key) {
  const m = get(key), s = setting(key);
  if (s.preset === 'custom' && s.custom && (s.custom.title || s.custom.body)) return { title: s.custom.title, body: s.custom.body, source: 'custom' };
  const p = preset(m, s.preset === 'custom' ? m.presets[0].id : s.preset), e = s.edited[p.id];
  return e ? { title: e.title, body: e.body, source: 'edited', presetId: p.id } : { title: p.title, body: p.body, source: 'preset', presetId: p.id };
}

function pickPreset(key, id) { save(key, s => { s.preset = id; }); }
/** Change the text of what is selected: a copy of the preset, or the custom text. */
function setText(key, title, body) {
  const s = setting(key), t = { title: clip(title, TITLE_MAX).trim(), body: clip(body, BODY_MAX).trim() };
  save(key, x => { if (s.preset === 'custom') x.custom = t; else x.edited = { ...x.edited, [s.preset]: t }; });
}
/** Write from scratch: switches the message to "my own". */
function setCustom(key, title, body) { save(key, s => { s.preset = 'custom'; s.custom = { title: clip(title, TITLE_MAX).trim(), body: clip(body, BODY_MAX).trim() }; }); }
/** Back to the first preset, with every edit forgotten. */
function reset(key) { globalConfig.update(c => { if (c.messages) delete c.messages[key]; }); }
function setServersMayChange(key, on) { save(key, s => { s.serversMayChange = !!on; }); }
const isChanged = (key) => !!store()[key] && (store()[key].preset && store()[key].preset !== get(key)?.presets[0].id || Object.keys(store()[key].edited || {}).length > 0 || !!store()[key].custom || (store()[key].serversMayChange !== undefined && store()[key].serversMayChange !== (get(key)?.serverEditable !== false)));

// ── What a server chose ───────────────────────────────────────────────────────

const overrides = (guildId) => getGuildConfig(guildId).messageOverrides || {};
const serverText = (guildId, key) => guildId && setting(key).serversMayChange ? overrides(guildId)[key] || null : null;
function setServerText(guildId, key, title, body) {
  if (!get(key) || !setting(key).serversMayChange) return { ok: false, error: 'The bot owner has locked this message.' };
  const o = { ...overrides(guildId) };
  if (title == null && body == null) delete o[key]; else o[key] = { title: clip(title, TITLE_MAX).trim(), body: clip(body, BODY_MAX).trim() };
  setGuildConfig(guildId, { messageOverrides: o });
  return { ok: true };
}

// ── Putting it together ───────────────────────────────────────────────────────

/** Fill in {placeholders}. Unknown ones become empty rather than showing braces to members. */
const fill = (text, vars) => String(text ?? '').replace(/\{(\w+)\}/g, (_, n) => vars[n] == null ? '' : String(vars[n]));

/** Which placeholders does this text use that this message does not offer? */
function unknownVars(key, ...texts) {
  const ok = new Set(get(key)?.vars || []);
  return [...new Set(texts.flatMap(t => [...String(t || '').matchAll(/\{(\w+)\}/g)].map(x => x[1])))].filter(n => !ok.has(n));
}

/** { title, description, colour } for a server: its own wording if it has some, else the owner's choice. Never empty. */
function render(key, guildId, vars = {}) {
  const m = get(key); if (!m) throw new Error(`Unknown message "${key}"`);
  const std = preset(m, m.presets[0].id);
  const pick = serverText(guildId, key) || ownerText(key);
  const title = fill(pick.title, vars).trim() || fill(std.title, vars), description = fill(pick.body, vars).trim() || fill(std.body, vars);
  return { title: clip(title, TITLE_MAX), description: clip(description, 4000), colour: m.colour };
}
const sampleVars = (key) => Object.fromEntries((get(key)?.vars || []).map(n => [n, VARS[n]?.sample ?? n]));

module.exports = { REGISTRY, VARS, get, preset, setting, ownerText, pickPreset, setText, setCustom, reset, setServersMayChange, isChanged, setServerText, serverText, unknownVars, render, sampleVars, fill, TITLE_MAX, BODY_MAX };
