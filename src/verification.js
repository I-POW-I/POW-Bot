/**
 * Verification + member log.
 *
 * What a new member goes through (all optional, configured in /setup → Verification):
 *   1. Joins → gets the "unverified" role (if set), a prompt is posted in the verify channel
 *      and/or sent by DM, and staff see a detailed join log.
 *   2. Presses "Verify" →  button mode: verified immediately
 */

const crypto = require('crypto');
const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder,
  TextInputBuilder, TextInputStyle, AttachmentBuilder, MessageFlags, PermissionFlagsBits,
} = require('discord.js');
const { createCanvas } = require('@napi-rs/canvas');

const { getGuildConfig, setGuildConfig, getLogChannel } = require('./guildConfig');
const memberLog = require('./memberLog');
const { log }   = require('./logger');
const alerts    = require('./errorAlerts');
const messages  = require('./messages');
const expiry = require('./expiry');

const ACCENT = 0x2F6FD6;
const COLOURS = { High: 0xED4245, Medium: 0xFAA61A, Low: 0x57F287 };
const CAPTCHA_TTL_MS   = 5 * 60_000;
const LOCKOUT_MS       = 10 * 60_000;
const MAX_ATTEMPTS     = 3;
const SWEEP_EVERY_MS   = 2 * 60_000;
const MAX_KICKS_SWEEP  = 5;

const ts  = (ms, style = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const ephemeral = [MessageFlags.Ephemeral];

/** `${guildId}:${userId}` while a verification, approval or kick is being processed. */
const busy = new Set();

/** Staff-log messages that still carry Approve / Kick buttons: `${guildId}:${userId}` → [{ channelId, messageId }] */
const openLogs = new Map();

function trackLog(guildId, userId, message) {
  if (!message) return;
  const key = `${guildId}:${userId}`;
  const list = openLogs.get(key) || [];
  list.push({ channelId: message.channelId, messageId: message.id });
  openLogs.set(key, list.slice(-10));
  if (openLogs.size > 2000) openLogs.delete(openLogs.keys().next().value);
}

/** Remove the buttons from every open staff log for a member and record why. */
async function closeLogs(guild, userId, status, exceptMessageId = null) {
  const key = `${guild.id}:${userId}`;
  const list = openLogs.get(key);
  openLogs.delete(key);
  for (const ref of list || []) {
    if (ref.messageId === exceptMessageId) continue;
    try {
      const channel = guild.channels.cache.get(ref.channelId) || await guild.channels.fetch(ref.channelId);
      const message = await channel.messages.fetch(ref.messageId);
      const embeds = message.embeds.map((e, i) => i === 0 ? EmbedBuilder.from(e).addFields({ name: 'Status', value: `${status} ${ts(Date.now())}`, inline: false }) : e);
      await message.edit({ embeds, components: [] });
    } catch { /* message or channel was deleted */ }
  }
}

/** Where a member types the code of the human check: in a form window, in a direct message, or as a message in the channel. */
const ENTRIES = ['form', 'dm', 'channel'];

function settings(guildId) {
  const c = getGuildConfig(guildId);
  return {
    roleId:           c.verifyRoleId || null,
    unverifiedRoleId: c.unverifiedRoleId || null,
    mode:             c.verifyMode === 'captcha' ? 'captcha' : 'button',   // existing servers keep the one-click button
    entry:            ENTRIES.includes(c.verifyEntry) ? c.verifyEntry : 'form',   // where the code is typed (the human check only)
    minAgeDays:       Number(c.verifyMinAccountDays) || 0,
    kickMinutes:      Number(c.verifyKickMinutes) || 0,
    dmOnJoin:         !!c.verifyDmOnJoin,
    enabledAt:        Number(c.verifyEnabledAt) || 0,
    channelId:        c.verifyChannelId || null,
    messageId:        c.verifyMessageId || null,
    staffButtons:     !!c.verifyStaffButtons,   // Approve / Kick buttons on the staff log (off unless chosen)
    buttonLabel:      String(c.verifyButtonLabel || '').slice(0, 80) || 'Verify',
    buttonStyle:      BUTTON_STYLES[c.verifyButtonStyle] ? c.verifyButtonStyle : 'success',
    colour:           Number.isInteger(c.verifyColour) ? c.verifyColour : ACCENT,
  };
}

/** How the verification message looks besides its words: the button text and colour, and the colour of the message. */
const BUTTON_STYLES = { success: ButtonStyle.Success, primary: ButtonStyle.Primary, secondary: ButtonStyle.Secondary, danger: ButtonStyle.Danger };
const LOOKS = [   // ready-made looks: [id, name, button text, button colour, message colour]
  ['classic', 'Classic', 'Verify', 'success', ACCENT],
  ['human',   'I am human', 'I am human', 'primary', 0x5865F2],
  ['letin',   'Let me in', 'Let me in', 'success', 0x57F287],
  ['calm',    'Calm', 'Continue', 'secondary', 0x747F8D],
];

const isConfigured = (s) => !!s.roleId;
/** Verification is set up all the way: the role is chosen and the message is posted. */
const isLive = (s) => !!(s.roleId && s.messageId);
/** Approve / Kick buttons on the staff log: only when verification is set up all the way and the server chose to have them. */
const wantsButtons = (s) => isLive(s) && s.staffButtons;

function badgeNames(user) {
  try {
    const list = user.flags?.toArray?.() || [];
    return list.map(f => f.replace(/([a-z])([A-Z0-9])/g, '$1 $2'));
  } catch { return []; }
}

/** Risk flags for a new account. Level: Low / Medium / High. */
function assessAccount(user, prior = { leaves: 0 }) {
  const ageMs   = Date.now() - user.createdTimestamp;
  const ageDays = Math.floor(ageMs / 86_400_000);
  const flags = [];
  let score = 0;

  if (ageMs < 86_400_000)      { flags.push('Account is less than 24 hours old'); score += 3; }
  else if (ageDays < 7)        { flags.push(`Account is only ${ageDays} day(s) old`); score += 2; }
  else if (ageDays < 30)       { flags.push(`Account is under 30 days old (${ageDays}d)`); score += 1; }

  if (!user.avatar)            { flags.push('Default avatar'); score += 1; }
  if (/discord\.gg|discord(?:app)?\.com\/invite|https?:\/\//i.test(`${user.username} ${user.globalName || ''}`)) { flags.push('Link or invite in username'); score += 2; }
  else if (/\d{6,}$/.test(user.username)) { flags.push('Username ends in a long number'); score += 1; }
  if (prior.leaves > 0)        { flags.push(`Rejoining (left ${prior.leaves}× before)`); score += prior.leaves >= 2 ? 2 : 1; }
  if (user.bot)                  flags.push('Bot account');

  return { ageMs, ageDays, flags, score, level: score >= 4 ? 'High' : score >= 2 ? 'Medium' : 'Low' };
}

function ageText(days) {
  if (days < 1) return 'under a day';
  if (days < 60) return `${days} day${days === 1 ? '' : 's'}`;
  const m = Math.floor(days / 30.4);
  return m < 24 ? `${m} months` : `${(days / 365).toFixed(1)} years`;
}

async function postStaffLog(guild, payload, kind = null) {
  const channelId = kind ? require('./logs').dest(guild, kind) : getLogChannel(guild.id, 'verify');
  if (!channelId) return null;
  try {
    const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId);
    if (!channel?.isTextBased()) return null;
    return await channel.send(payload);
  } catch (err) {
    log('WARN', 'Could not post to the verification log channel', { guild: guild.name, err });
    return null;
  }
}

/** Mirror to the bot owner's private alerts when VERIFY_OWNER_FEED=true. */
function ownerFeed(title, fields, level = 'AUDIT') {
  if (String(process.env.VERIFY_OWNER_FEED || '').toLowerCase() !== 'true') return;
  alerts.notify({ level, title, fields, category: 'verify' });
}

function buildJoinLog(member, a, prior, s) {
  const { user, guild } = member;
  const badges = badgeNames(user);
  const waiting = isConfigured(s) && !user.bot;
  const embed = new EmbedBuilder()
    .setColor(user.bot ? 0x5865F2 : COLOURS[a.level])
    .setTitle(user.bot ? '🤖 Bot added' : '🌟 New member')
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .addFields(
      { name: '👥 User',    value: `${member}\n**${user.tag}**\nID: \`${user.id}\``, inline: true },
      { name: '🗓️ Account', value: `Created ${ts(user.createdTimestamp, 'F')}\n${ts(user.createdTimestamp)} · **${ageText(a.ageDays)}** old\nAvatar: ${user.avatar ? 'custom' : 'default'}\nBadges: ${badges.length ? badges.join(', ') : 'none'}`, inline: true },
      { name: '🚪 Join',    value: `Member **#${guild.memberCount}**\nJoins here: **${prior.joins + 1}**${prior.leaves ? ` · left **${prior.leaves}×**` : ''}${prior.lastLeft ? `\nLast left ${ts(prior.lastLeft)}` : ''}`, inline: true },
      { name: `⚠️ Risk: ${a.level}`, value: a.flags.length ? a.flags.map(f => `• ${f}`).join('\n') : 'No risk flags found', inline: false },
      { name: '🔐 Verification', value: !waiting ? (user.bot ? 'Not required for bots' : 'Not set up for this server') : `Pending — ${s.mode === 'captcha' ? 'human check' : 'button'}${s.minAgeDays && a.ageDays < s.minAgeDays ? ` · **account under ${s.minAgeDays} day(s): ${wantsButtons(s) ? 'staff approval needed' : 'staff must give the role by hand'}**` : ''}`, inline: false },
    )
    .setFooter({ text: `${guild.name} · Verification log` });
  return embed;
}

function staffButtons(guildId, userId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`verify:approve:${guildId}:${userId}`).setLabel('Approve').setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`verify:kick:${guildId}:${userId}`).setLabel('Kick').setEmoji('👢').setStyle(ButtonStyle.Danger),
  );
}

/** True when an administrator accepted this role's mild permissions (and they have not changed since). */
function confirmedRisky(guildId, role) {
  const guard = require('./roleGuard'), ok = getGuildConfig(guildId).verifyRiskOk;
  return !!role && !!guard.confirmable(role) && ok === `${role.id}:${guard.fingerprint(role)}`;
}

/** Add or remove a role with every safety check; never throws. */
async function changeRole(member, roleId, add, reason) {
  const guild = member.guild;
  const me = guild.members.me;
  const role = guild.roles.cache.get(roleId) || await guild.roles.fetch(roleId).catch(() => null);
  if (!role) return { ok: false, error: 'The role no longer exists — an admin needs to pick it again in /setup.' };
  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) return { ok: false, error: 'I need the **Manage Roles** permission.' };
  if (!role.editable) return { ok: false, error: `I can't manage **${role.name}** — move my role above it in Server Settings → Roles.` };
  if (add && require('./roleGuard').powerful(role).length && !confirmedRisky(guild.id, role)) return { ok: false, error: `**${role.name}** has permissions I never hand out (${require('./roleGuard').powerful(role).join(', ')}), so I will not give it out. Switch them off on the role, or pick another in /setup.` };
  try {
    if (add) await member.roles.add(role, reason); else await member.roles.remove(role, reason);
    return { ok: true, role };
  } catch (err) {
    log('ERROR', `Could not ${add ? 'give' : 'remove'} a verification role`, { guild: guild.name, user: member.user.tag, role: role.name, err });
    return { ok: false, error: 'Discord refused the role change. An admin has been notified.' };
  }
}

function buildPrompt(guild) {
  const s = settings(guild.id), look = messages.render('verify.prompt', guild.id, { server: guild.name });
  const embed = new EmbedBuilder()
    .setColor(s.colour)
    .setTitle(look.title)
    .setDescription(look.description);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`verify:start:${guild.id}`).setLabel(s.buttonLabel).setStyle(BUTTON_STYLES[s.buttonStyle]),
    new ButtonBuilder().setCustomId(`verify:why:${guild.id}`).setLabel('Why?').setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}

/** Change the posted verification message in place (after a wording or look change). false when it cannot be found: post it again. */
async function updatePrompt(guild) {
  const s = settings(guild.id); if (!s.channelId || !s.messageId) return false;
  try { const ch = await guild.channels.fetch(s.channelId), m = await ch?.messages.fetch(s.messageId); if (!m) return false; await m.edit(buildPrompt(guild)); return true; }
  catch { return false; }
}

/** Post (or replace) the verification message in a channel and remember it. */
async function postPrompt(channel) {
  const guild = channel.guild;
  const old = settings(guild.id);
  if (old.channelId && old.messageId) {
    try { const ch = await guild.channels.fetch(old.channelId); const m = await ch?.messages.fetch(old.messageId); await m?.delete(); } catch { /* already gone */ }
  }
  const msg = await channel.send(buildPrompt(guild));
  setGuildConfig(guild.id, { verifyChannelId: channel.id, verifyMessageId: msg.id });
  return msg;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I/L lookalikes
const rand = (min, max) => min + (crypto.randomInt(1_000_000) / 1_000_000) * (max - min);

function makeCaptcha() {
  const code = Array.from({ length: 5 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
  const W = 280, H = 96;
  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1e1f22'; ctx.fillRect(0, 0, W, H);

  for (let i = 0; i < 70; i++) { ctx.fillStyle = `rgba(${rand(80, 200)},${rand(80, 200)},${rand(80, 200)},0.35)`; ctx.fillRect(rand(0, W), rand(0, H), 2, 2); }
  for (let i = 0; i < 7; i++) {
    ctx.strokeStyle = `rgba(${rand(90, 220)},${rand(90, 220)},${rand(90, 220)},0.45)`; ctx.lineWidth = rand(1, 2.5);
    ctx.beginPath(); ctx.moveTo(rand(0, W), rand(0, H)); ctx.bezierCurveTo(rand(0, W), rand(0, H), rand(0, W), rand(0, H), rand(0, W), rand(0, H)); ctx.stroke();
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  [...code].forEach((ch, i) => {
    ctx.save();
    ctx.translate(38 + i * 48, H / 2 + rand(-8, 8));
    ctx.rotate(rand(-0.4, 0.4));
    ctx.font = `bold ${Math.round(rand(40, 50))}px sans-serif`;
    ctx.fillStyle = `rgb(${rand(170, 255)},${rand(170, 255)},${rand(170, 255)})`;
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  });
  for (let i = 0; i < 3; i++) {
    ctx.strokeStyle = `rgba(255,255,255,0.35)`; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, rand(15, H - 15)); ctx.bezierCurveTo(W / 3, rand(0, H), (2 * W) / 3, rand(0, H), W, rand(15, H - 15)); ctx.stroke();
  }
  return { code, buffer: canvas.toBuffer('image/png') };
}

// key `${guildId}:${userId}` → { code, nonce, expires, attempts, startedAt }
const sessions = new Map();
const lockouts = new Map();      // key → until
const sKey = (g, u) => `${g}:${u}`;

function sweepSessions() {
  const now = Date.now();
  for (const [k, v] of sessions) if (v.expires < now) sessions.delete(k);
  for (const [k, t] of lockouts) if (t < now) lockouts.delete(k);
}

const ENTRY_NOTES = {
  channel: 'Type the 5 characters **as a message in this channel**. I delete your message right after.',
  dm:      'Type the 5 characters **here, as a message to me**.',
};

/** The picture and the buttons. `entry` is where this copy is shown: form (the private message with the buttons), channel (the same, but the code is typed as a message) or dm. */
function captchaMessage(guildId, session, note, entry = 'form') {
  const file = new AttachmentBuilder(session.image, { name: 'captcha.png' }), look = messages.render('verify.codeAsk', guildId, {});
  const embed = new EmbedBuilder()
    .setColor(settings(guildId).colour)
    .setTitle(look.title)
    .setDescription([note, look.description, ENTRY_NOTES[entry]].filter(Boolean).join('\n\n'))
    .setImage('attachment://captcha.png')
    .setFooter({ text: `Attempt ${session.attempts + 1} of ${MAX_ATTEMPTS} · expires in 5 minutes` });
  if (entry === 'dm') return { embeds: [embed], files: [file] };
  const row = new ActionRowBuilder().addComponents(
    ...(entry === 'form' ? [new ButtonBuilder().setCustomId(`verify:enter:${guildId}:${session.nonce}`).setLabel('Enter code').setStyle(ButtonStyle.Primary)] : []),
    new ButtonBuilder().setCustomId(`verify:start:${guildId}`).setLabel('New image').setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row], files: [file], attachments: [] };
}

function newSession(guildId, userId, previous) {
  sweepSessions();
  const { code, buffer } = makeCaptcha();
  const session = { code, image: buffer, nonce: crypto.randomBytes(4).toString('hex'), expires: Date.now() + CAPTCHA_TTL_MS, attempts: previous?.attempts || 0, startedAt: previous?.startedAt || Date.now(),
    entry: previous?.entry || 'form', interaction: previous?.interaction || null, channelId: previous?.channelId || null };   // how the code is typed carries over to a new picture
  sessions.set(sKey(guildId, userId), session);
  return session;
}

async function complete({ guild, member, method, attempts = 0, startedAt = Date.now(), by = null, exceptMessageId = null }) {
  const s = settings(guild.id);
  if (s.roleId && member.roles.cache.has(s.roleId)) { sessions.delete(sKey(guild.id, member.id)); return { ok: true, already: true }; }   // never log a second time
  const given = await changeRole(member, s.roleId, true, `Verified (${method})`);
  if (!given.ok) return given;
  if (s.unverifiedRoleId) await changeRole(member, s.unverifiedRoleId, false, 'Verified');

  const tookMs = Date.now() - startedAt;
  const staff = method === 'staff approval';
  await memberLog.record(guild.id, member.id, staff ? 'approved' : 'verify_ok', { method, attempts, tookMs, by });
  sessions.delete(sKey(guild.id, member.id));

  await closeLogs(guild, member.id, staff ? `Approved by ${by}` : `Verified themselves (${method})`, exceptMessageId);

  const a = assessAccount(member.user, await memberLog.priorCounts(guild.id, member.id));
  log('INFO', 'Member verified', { guild: guild.name, user: member.user.tag, method, attempts, took: `${Math.round(tookMs / 1000)}s`, risk: a.level });

  const embed = new EmbedBuilder()
    .setColor(0x57F287)
    .setTitle('✅ Member verified')
    .setThumbnail(member.user.displayAvatarURL({ size: 128 }))
    .addFields(
      { name: '👥 User',   value: `${member}\n**${member.user.tag}**\nID: \`${member.id}\``, inline: true },
      { name: '🔐 Method', value: `${method}${by ? `\nApproved by ${by}` : ''}\nAttempts: **${attempts || 1}**\nTook: **${Math.max(1, Math.round(tookMs / 1000))}s**`, inline: true },
      { name: '🏷️ Roles',  value: `+ ${given.role.name}${s.unverifiedRoleId ? '\n− unverified' : ''}`, inline: true },
      { name: `⚠️ Risk: ${a.level}`, value: a.flags.length ? a.flags.map(f => `• ${f}`).join('\n') : 'No risk flags', inline: false },
    )
    .setFooter({ text: `${guild.name} · Verification log` });
  await postStaffLog(guild, { embeds: [embed] }, 'verifyPass');
  ownerFeed(`Member verified — ${guild.name}`, [
    { name: 'User', value: member.user.tag }, { name: 'Method', value: method }, { name: 'Account age', value: ageText(a.ageDays) }, { name: 'Risk', value: a.level },
  ]);
  require('./autoRoles').onVerified(member);   // the auto roles, if the server chose to give them once someone passes verification
  return { ok: true };
}

const joinsByGuild = new Map();
const raidAlerted  = new Map();
expiry.track('verification.joinsByGuild', joinsByGuild, { stale: expiry.olderThan(60 * 60_000) });
expiry.track('verification.raidAlerted', raidAlerted, { stale: expiry.olderThan(60 * 60_000) });

async function checkRaid(guild, s) {
  if (require('./raid').settings(guild.id).enabled) return;   // Raid protection (/setup > Raid protection) does this, with more options
  const now = Date.now();
  const recent = (joinsByGuild.get(guild.id) || []).filter(t => now - t < 60_000);
  recent.push(now);
  joinsByGuild.set(guild.id, recent);
  const limit = require('./raid').settings(guild.id).joins;   // the same number as Raid protection, so there is one place to set it
  if (recent.length < limit || now - (raidAlerted.get(guild.id) || 0) < 10 * 60_000) return;

  raidAlerted.set(guild.id, now);
  await memberLog.record(guild.id, '0', 'raid', { joins: recent.length });
  log('WARN', 'Possible raid: many joins in one minute', { guild: guild.name, joins: recent.length });
  await postStaffLog(guild, { embeds: [messages.embedOf('staff.verifyRaid', guild.id, { count: recent.length, limit })] }, 'verifyRaid');
  ownerFeed(`Possible raid — ${guild.name}`, [{ name: 'Joins in 60s', value: String(recent.length) }], 'WARN');
}

async function onMemberJoin(member) {
  if (!require('./features').on('verification', member.guild.id)) return;   // switched off by the bot owner
  const { guild, user } = member;
  const s = settings(guild.id);
  const prior = await memberLog.priorCounts(guild.id, user.id);
  const a = assessAccount(user, prior);

  await memberLog.record(guild.id, user.id, 'join', { ageDays: a.ageDays, risk: a.level, flags: a.flags, bot: user.bot });
  log('INFO', user.bot ? 'Bot added' : 'Member joined', { guild: guild.name, user: user.tag, age: ageText(a.ageDays), risk: a.level, members: guild.memberCount });
  if (!user.bot) await checkRaid(guild, s);

  if (isConfigured(s) && !user.bot) {
    if (s.unverifiedRoleId) await changeRole(member, s.unverifiedRoleId, true, 'Awaiting verification');
    if (s.dmOnJoin) { try { const p = buildPrompt(guild); await member.send({ ...p, components: [...(p.components || []), ...require('./serverButton').sentFrom(guild)].slice(0, 5) }); } catch { /* DMs closed */ } }
  }

  const payload = { embeds: [buildJoinLog(member, a, prior, s)] };
  if (wantsButtons(s) && !user.bot) payload.components = [staffButtons(guild.id, user.id)];
  const sent = await postStaffLog(guild, payload, 'verifyJoin');
  if (isConfigured(s) && !user.bot) trackLog(guild.id, user.id, sent);   // so the log shows how it ended, with or without buttons

  if (a.level === 'High' && !user.bot) {
    ownerFeed(`High-risk join — ${guild.name}`, [{ name: 'User', value: user.tag }, { name: 'Account age', value: ageText(a.ageDays) }, { name: 'Flags', value: a.flags.join('\n') }]);
  }
}

async function onMemberLeave(member, status = 'Left the server') {
  const pending = isConfigured(settings(member.guild.id)) && !member.user?.bot && member.roles?.cache && !member.roles.cache.has(settings(member.guild.id).roleId);
  await memberLog.record(member.guild.id, member.id, 'leave', { unverified: !!pending, bot: !!member.user?.bot });
  closeLogs(member.guild, member.id, status).catch(() => {});
}

async function resolveTarget(interaction, client, guildId) {
  const guild = interaction.guild || await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return {};
  const member = interaction.member?.guild?.id === guild.id ? interaction.member : await guild.members.fetch(interaction.user.id).catch(() => null);
  return { guild, member };
}

const say = (interaction, content) => interaction.reply({ content, flags: ephemeral });

async function handleStart(interaction, client, guildId) {
  // Answer Discord straight away: the work below can easily take longer than its 3-second limit.
  const inPlace = !!interaction.message?.flags?.has(MessageFlags.Ephemeral);   // "New picture" on the code message
  if (inPlace) await interaction.deferUpdate(); else await interaction.deferReply({ flags: ephemeral });
  const reply = (content) => interaction.editReply({ content, embeds: [], components: [], files: [], attachments: [] });

  const lock = sKey(guildId, interaction.user.id);
  if (busy.has(lock)) return inPlace ? null : reply(messages.plain('verify.processing', guildId, {}));
  busy.add(lock);
  try {
    const { guild, member } = await resolveTarget(interaction, client, guildId);
    if (!guild) return reply('I can\'t find that server any more.');
    if (!member) return reply('You are not a member of that server.');

    const s = settings(guild.id);
    if (!isConfigured(s)) return reply(messages.plain('verify.notSetUp', guild.id, { server: guild.name }));
    if (member.roles.cache.has(s.roleId)) return reply(messages.plain('verify.already', guild.id, { server: guild.name }));

    const key = sKey(guild.id, member.id);
    const lockedUntil = lockouts.get(key);
    if (lockedUntil && lockedUntil > Date.now()) return reply(messages.plain('verify.locked', guild.id, { server: guild.name, time: ts(lockedUntil) }));

    const prior = await memberLog.priorCounts(guild.id, member.id);
    const a = assessAccount(member.user, prior);
    if (s.minAgeDays && a.ageDays < s.minAgeDays) {
      await memberLog.record(guild.id, member.id, 'verify_blocked', { reason: 'account too new', ageDays: a.ageDays });
      log('INFO', 'Verification needs staff approval (new account)', { guild: guild.name, user: member.user.tag, age: ageText(a.ageDays) });
      const sent = await postStaffLog(guild, {
        embeds: [messages.embedOf('staff.verifyAge', guild.id, { user: `${member}`, age: ageText(a.ageDays), days: s.minAgeDays }).setThumbnail(member.user.displayAvatarURL())],
        ...(wantsButtons(s) ? { components: [staffButtons(guild.id, member.id)] } : {}),
      }, 'verifyFail');
      trackLog(guild.id, member.id, sent);
      return reply(messages.plain('verify.tooNew', guild.id, { server: guild.name, days: `${s.minAgeDays} ${s.minAgeDays === 1 ? 'day' : 'days'}` }));
    }

    if (s.mode === 'captcha') {
      const before = sessions.get(key);
      before?.dmMessage?.delete().catch(() => {});                       // the picture an earlier press sent by direct message is out of date now
      const session = newSession(guild.id, member.id, before);
      session.entry = 'form'; session.interaction = null; session.channelId = null; session.dmMessage = null;
      // the code is typed in a direct message or in this channel when the server chose that, and in the form window when that cannot work
      if (s.entry === 'dm') {
        const sent = await member.user.send(captchaMessage(guild.id, session, null, 'dm')).catch(() => null);
        if (sent) { session.entry = 'dm'; session.dmMessage = sent; return reply('I sent you a picture in a **direct message**. Type the 5 characters there, as a message to me.'); }
        return interaction.editReply(captchaMessage(guild.id, session, '⚠️ I could not send you a direct message, so type the code here instead.'));
      }
      if (s.entry === 'channel' && interaction.channel?.permissionsFor?.(member)?.has(PermissionFlagsBits.SendMessages)) {
        session.entry = 'channel'; session.interaction = interaction; session.channelId = interaction.channelId;
        return interaction.editReply(captchaMessage(guild.id, session, null, 'channel'));
      }
      return interaction.editReply(captchaMessage(guild.id, session));
    }

    const res = await complete({ guild, member, method: 'button' });
    return reply(res.ok ? messages.plain('verify.done', guild.id, { server: guild.name }) : res.error);
  } finally { busy.delete(lock); }
}

async function handleEnter(interaction, guildId, nonce) {
  const session = sessions.get(sKey(guildId, interaction.user.id));
  if (!session || session.nonce !== nonce || session.expires < Date.now()) {
    return interaction.update({ content: messages.plain('verify.expired', guildId, { server: interaction.client.guilds.cache.get(guildId)?.name || '' }), embeds: [], components: [], files: [] });
  }
  const modal = new ModalBuilder().setCustomId(`verify:modal:${guildId}:${nonce}`).setTitle('Enter the code')
    .addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('code').setLabel('Type the 5 characters from the picture').setStyle(TextInputStyle.Short).setMinLength(5).setMaxLength(5).setRequired(true),
    ));
  return interaction.showModal(modal);
}

/**
 * Judges a typed code, whichever way it was typed (form, direct message, channel). Counts the attempt and gives the next picture.
 * -> { kind: 'expired' } | { kind: 'ok', res } | { kind: 'locked', until } | { kind: 'wrong', fresh, left }
 */
async function checkCode(guild, member, typed, nonce = null) {
  const key = sKey(guild.id, member.id);
  const session = sessions.get(key);
  if (!session || (nonce && session.nonce !== nonce) || session.expires < Date.now()) return { kind: 'expired' };

  if (typed === session.code) return { kind: 'ok', res: await complete({ guild, member, method: 'human check', attempts: session.attempts + 1, startedAt: session.startedAt }) };

  session.attempts++;
  if (session.attempts >= MAX_ATTEMPTS) {
    sessions.delete(key);
    const until = Date.now() + LOCKOUT_MS;
    lockouts.set(key, until);
    await memberLog.record(guild.id, member.id, 'verify_fail', { attempts: session.attempts });
    log('INFO', 'Verification failed (too many wrong codes)', { guild: guild.name, user: member.user.tag });
    const sent = await postStaffLog(guild, { embeds: [messages.embedOf('staff.verifyFailed', guild.id, { user: `${member}`, count: MAX_ATTEMPTS })], ...(wantsButtons(settings(guild.id)) ? { components: [staffButtons(guild.id, member.id)] } : {}) }, 'verifyFail');
    trackLog(guild.id, member.id, sent);
    return { kind: 'locked', until };
  }
  return { kind: 'wrong', fresh: newSession(guild.id, member.id, session), left: MAX_ATTEMPTS - session.attempts };
}

const wrongNote = (left) => `That code was wrong. **${left}** ${left === 1 ? 'attempt' : 'attempts'} left.`;

/** What a member is told for each result of checkCode (not for a wrong code: that gets a new picture). */
function verdictText(guild, v) {
  if (v.kind === 'expired') return messages.plain('verify.expired', guild.id, { server: guild.name });
  if (v.kind === 'locked')  return messages.plain('verify.noAttempts', guild.id, { server: guild.name, time: ts(v.until) });
  return v.res.ok ? messages.plain('verify.correct', guild.id, { server: guild.name }) : v.res.error;
}

async function handleModal(interaction, client, guildId, nonce) {
  if (interaction.isFromMessage()) await interaction.deferUpdate(); else await interaction.deferReply({ flags: ephemeral });
  const reply = (content) => interaction.editReply({ content, embeds: [], components: [], files: [], attachments: [] });

  const lock = sKey(guildId, interaction.user.id);
  if (busy.has(lock)) return null;
  busy.add(lock);
  try {
    const { guild, member } = await resolveTarget(interaction, client, guildId);
    if (!guild || !member) return reply('I can\'t find you in that server.');
    const v = await checkCode(guild, member, interaction.fields.getTextInputValue('code').trim().toUpperCase(), nonce);
    if (v.kind === 'wrong') return interaction.editReply(captchaMessage(guild.id, v.fresh, wrongNote(v.left)));
    return reply(verdictText(guild, v));
  } finally { busy.delete(lock); }
}

/** Tell the member the result where they typed the code: in the private message (channel) or in the direct message. */
async function answerTyped(session, message, payload) {
  try {
    if (session.entry === 'channel') await session.interaction.editReply({ content: null, embeds: [], components: [], files: [], attachments: [], ...(typeof payload === 'string' ? { content: payload } : payload) });
    else await message.channel.send(payload);
  } catch (err) { log('DEBUG', 'Could not answer a typed verification code', { err }); }
}

/** A member typed something while a human check waits for a code. `where` is 'channel' or 'dm'. */
async function takeTypedCode(message, guild, session, where) {
  const typed = message.content.trim().toUpperCase();
  const lock = sKey(guild.id, message.author.id);
  if (busy.has(lock)) return;
  busy.add(lock);
  try {
    if (where === 'channel') message.delete().catch(() => {});          // the code does not stay in the channel
    const member = await guild.members.fetch(message.author.id).catch(() => null);
    if (!member) return;
    const v = await checkCode(guild, member, typed);
    if (v.kind === 'wrong') {
      if (where === 'dm') {                                              // a new picture by direct message, and the old one is taken away
        session.dmMessage?.delete().catch(() => {});
        v.fresh.dmMessage = await message.channel.send(captchaMessage(guild.id, v.fresh, wrongNote(v.left), 'dm')).catch(() => null);
        return;
      }
      return await answerTyped(session, message, captchaMessage(guild.id, v.fresh, wrongNote(v.left), where));
    }
    await answerTyped(session, message, verdictText(guild, v));
  } finally { busy.delete(lock); }
}

/** Called for every server message. True when it was the code someone is typing for the human check (so the other tools leave it alone). */
function onChannelMessage(message) {
  if (!sessions.size || message.author?.bot || !message.guild) return false;
  const session = sessions.get(sKey(message.guild.id, message.author.id));
  if (!session || session.entry !== 'channel' || session.channelId !== message.channelId) return false;
  if (!/^[A-Za-z0-9]{5}$/.test(message.content.trim())) return false;   // anything else is normal chat and is not counted as an attempt
  takeTypedCode(message, message.guild, session, 'channel').catch(err => log('WARN', 'Verification code in a channel failed', { err }));
  return true;
}

/** Called for every direct message to the bot. Answers the member who is typing a code for a server that chose direct messages. */
function onDirectMessage(message) {
  if (!sessions.size || message.author?.bot || message.guild) return false;
  if (!/^[A-Za-z0-9]{5}$/.test(message.content.trim())) return false;
  for (const [key, session] of sessions) {
    if (session.entry !== 'dm' || !key.endsWith(`:${message.author.id}`)) continue;
    const guild = message.client.guilds.cache.get(key.split(':')[0]);
    if (!guild) continue;
    takeTypedCode(message, guild, session, 'dm').catch(err => log('WARN', 'Verification code by direct message failed', { err }));
    return true;
  }
  return false;
}

/** What stops "type it in the channel" from working: members who cannot write there, or a bot that cannot delete what they wrote. */
function entryProblems(guild) {
  const s = settings(guild.id); if (s.mode !== 'captcha' || s.entry !== 'channel') return [];
  const ch = s.channelId ? guild.channels.cache.get(s.channelId) : null;
  if (!ch) return ['The verification message is not posted yet, so there is no channel to type in.'];
  const out = [], send = PermissionFlagsBits.SendMessages;
  const unverified = s.unverifiedRoleId ? ch.permissionOverwrites?.cache.get(s.unverifiedRoleId) : null;
  if (!ch.permissionsFor(guild.roles.everyone)?.has(send) || unverified?.deny.has(send)) out.push(`Members who are not verified cannot send messages in ${ch}. Allow **Send Messages** there for ${s.unverifiedRoleId ? 'the unverified role' : '@everyone'}, or the code cannot be typed (they get the form instead).`);
  if (!ch.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.ManageMessages)) out.push(`I cannot delete messages in ${ch} (I need **Manage Messages**), so the codes members type stay visible there.`);
  return out;
}

function handleWhy(interaction, guildId) {
  const name = interaction.guild?.name || interaction.client.guilds.cache.get(guildId)?.name || 'this server';
  return interaction.reply({
    flags: ephemeral,
    embeds: [messages.embedOf('verify.why', interaction.guild?.id || guildId, { server: name }).setColor(settings(interaction.guild?.id || guildId).colour)],
  });
}

async function handleStaff(interaction, client, action, guildId, userId) {
  if (!interaction.guild || interaction.guildId !== guildId) return say(interaction, 'Use this button inside the server.');
  const access = require('./featureAccess'), key = action === 'approve' ? 'people.verify' : 'people.reject';
  if (!access.canInteraction(interaction, key)) return say(interaction, access.why(guildId, key));

  const lock = sKey(guildId, userId);
  if (busy.has(lock)) return say(interaction, 'Another action is already in progress for this member.');
  busy.add(lock);
  try {
    await interaction.deferUpdate();   // acknowledge first; the work below can be slow
    const guild = interaction.guild;
    const s = settings(guild.id);
    const finish = (text) => interaction.editReply({
      embeds: [EmbedBuilder.from(interaction.message.embeds[0]).addFields({ name: 'Status', value: `${text} ${ts(Date.now())}`, inline: false })],
      components: [],
    });
    const tell = (content) => interaction.followUp({ content, flags: ephemeral });

    const target = await guild.members.fetch(userId).catch(() => null);
    if (!target) { await closeLogs(guild, userId, 'Left the server', interaction.message.id); await finish('Left the server'); return tell('That member has already left.'); }

    // They may have verified themselves while this log was open: close it instead of acting.
    if (s.roleId && target.roles.cache.has(s.roleId)) {
      await closeLogs(guild, userId, 'Already verified', interaction.message.id);
      await finish('Already verified, no action needed');
      return tell(`**${target.user.tag}** has already verified, so this log is now closed.`);
    }

    if (action === 'approve') {
      const res = await complete({ guild, member: target, method: 'staff approval', by: interaction.user.tag, exceptMessageId: interaction.message.id });
      if (!res.ok) return tell(`⚠️ ${res.error}`);
      return finish(`Approved by ${interaction.user.tag}`);
    }

    if (!target.kickable) return tell('I can\'t kick that member (their role is above mine or they\'re the owner).');
    try { await target.kick(`Kicked from verification log by ${interaction.user.tag}`); }
    catch (err) { log('ERROR', 'Kick from verification log failed', { guild: guild.name, err }); return tell('Discord refused the kick.'); }
    await memberLog.record(guild.id, userId, 'kicked_staff', { by: interaction.user.tag });
    log('INFO', 'Member kicked from verification log', { guild: guild.name, user: target.user.tag, by: interaction.user.tag });
    await closeLogs(guild, userId, `Kicked by ${interaction.user.tag}`, interaction.message.id);
    return finish(`Kicked by ${interaction.user.tag}`);
  } finally { busy.delete(lock); }
}

/** Returns true when the interaction belonged to verification. */
async function handleInteraction(interaction, client) {
  const id = interaction.customId;
  if (!id) return false;

  if (interaction.isButton()) {
    if (id === 'bot_verify')           { await handleStart(interaction, client, interaction.guildId); return true; }   // buttons posted before the upgrade
    if (!id.startsWith('verify:'))     return false;
    const [, action, guildId, extra] = id.split(':');
    if (action === 'start')   { await handleStart(interaction, client, guildId); return true; }
    if (action === 'why')     { await handleWhy(interaction, guildId); return true; }
    if (action === 'enter')   { await handleEnter(interaction, guildId, extra); return true; }
    if (action === 'approve' || action === 'kick') { await handleStaff(interaction, client, action, guildId, extra); return true; }
    return false;
  }
  if (interaction.isModalSubmit() && id.startsWith('verify:modal:')) {
    const [, , guildId, nonce] = id.split(':');
    await handleModal(interaction, client, guildId, nonce);
    return true;
  }
  return false;
}

const { selectAll } = require('./database');

async function sweep(client) {
  for (const guild of client.guilds.cache.values()) {
    const s = settings(guild.id);
    if (!s.kickMinutes || !s.roleId || !s.enabledAt) continue;
    if (!guild.members.me?.permissions.has(PermissionFlagsBits.KickMembers)) continue;

    const since = Math.max(s.enabledAt, Date.now() - 7 * 86_400_000);
    const pending = (await selectAll(
      `SELECT user_id, joined, resolved FROM (
         SELECT user_id,
                MAX(CASE WHEN event = 'join' THEN at END) AS joined,
                MAX(CASE WHEN event IN ('verify_ok','approved','leave','kicked_unverified','kicked_staff') THEN at END) AS resolved
           FROM member_events WHERE guild_id = ? AND at >= ? AND user_id != '0'
           GROUP BY user_id) t
         WHERE joined IS NOT NULL AND (resolved IS NULL OR resolved < joined)`,
      [guild.id, since]
    )).filter(r => Date.now() - r.joined >= s.kickMinutes * 60_000);

    let kicked = 0;
    for (const row of pending) {
      if (kicked >= MAX_KICKS_SWEEP) break;
      const member = await guild.members.fetch(row.user_id).catch(() => null);
      if (!member) { await memberLog.record(guild.id, row.user_id, 'leave', { assumed: true }); continue; }
      if (member.user.bot || member.roles.cache.has(s.roleId) || !member.kickable) continue;

      try { await member.send({ content: `You were removed from **${guild.name}** because you didn't verify within ${s.kickMinutes} minutes. You're welcome to rejoin and verify.`, components: require('./serverButton').sentFrom(guild) }); } catch { /* DMs closed */ }
      try { await member.kick(`Did not verify within ${s.kickMinutes} minutes`); }
      catch (err) { log('ERROR', 'Auto-kick of an unverified member failed', { guild: guild.name, user: member.user.tag, err }); continue; }

      kicked++;
      await memberLog.record(guild.id, member.id, 'kicked_unverified', { minutes: s.kickMinutes });
      log('INFO', 'Unverified member removed', { guild: guild.name, user: member.user.tag, after: `${s.kickMinutes} min` });
      await closeLogs(guild, member.id, 'Removed: did not verify in time');
      await postStaffLog(guild, { embeds: [messages.embedOf('staff.verifyRemoved', guild.id, { user: member.user.tag, id: member.id, minutes: s.kickMinutes })] }, 'verifyFail');
    }
  }
}

let sweeper = null;
function startSweeper(client) {
  if (sweeper) return;
  sweeper = require('./jobs').every('verification', SWEEP_EVERY_MS, () => sweep(client));
}
function stopSweeper() { sweeper?.stop(); sweeper = null; }

module.exports = {
  settings, ENTRIES, entryProblems, onChannelMessage, onDirectMessage, confirmedRisky, changeRole, isConfigured, assessAccount, ageText, buildJoinLog, buildPrompt, postPrompt, updatePrompt, LOOKS, BUTTON_STYLES, makeCaptcha,
  onMemberJoin, onMemberLeave, handleInteraction, sweep, startSweeper, stopSweeper,
  _sessions: sessions, _lockouts: lockouts,
};