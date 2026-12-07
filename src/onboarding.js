/**
 * Onboarding: a "Get started" message with optional steps for new members: accept the rules, pick roles, write an intro.
 * Every step is optional and switched on by the server. When the member finishes, they can be given a role.
 *
 * Settings (server config): onboardOn, onboardChannelId, onboardMessageId, onboardRules (text), onboardRulesOn,
 *   onboardRoleIds, onboardIntroChannelId, onboardFinalRoleId
 * Buttons: ob:start:<guild> · ob:accept:<guild> · ob:roles:<guild> (menu) · ob:skip:<guild>:<step> · ob:intro:<guild> · ob:introgo:<guild> (modal)
 * The member's progress lives only in memory while they click through. Finishing is written to the member history ("onboarded").
 * What a member writes as an intro is posted in the channel and not kept anywhere else.
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const messages = require('./messages');
const memberLog = require('./memberLog');
const features = require('./features');
const { log } = require('./logger');
const expiry = require('./expiry');

const RULES_MAX = 1500, INTRO_MAX = 600, MAX_ROLES = 25;
const eph = [MessageFlags.Ephemeral];

/** Ready-made rule sets to start from. The server edits them or writes its own. */
const RULE_SETS = [
  { id: 'basic', label: 'Basic', text: '1. Be kind and treat everyone with respect.\n2. No spam, no advertising.\n3. Keep chats on topic.\n4. Listen to the staff.' },
  { id: 'gaming', label: 'Gaming', text: '1. Respect every player, win or lose.\n2. No cheating talk, no selling accounts.\n3. No spoilers outside the spoiler channels.\n4. Keep voice chat clean: no ear rape, no soundboards.\n5. Listen to the staff.' },
  { id: 'community', label: 'Community', text: '1. Be welcoming. We are all here to have a good time.\n2. No hate, harassment or personal attacks.\n3. No NSFW content outside age-gated channels.\n4. No self promotion without asking.\n5. Use the right channel for the right topic.' },
];

function settings(guildId) {
  const c = getGuildConfig(guildId);
  return {
    on: c.onboardOn === true, channelId: c.onboardChannelId || null, messageId: c.onboardMessageId || null,
    rules: String(c.onboardRules || '').slice(0, RULES_MAX), rulesOn: c.onboardRulesOn !== false && !!String(c.onboardRules || '').trim(),
    roleIds: Array.isArray(c.onboardRoleIds) ? c.onboardRoleIds.slice(0, MAX_ROLES) : [], introChannelId: c.onboardIntroChannelId || null, finalRoleId: c.onboardFinalRoleId || null,
  };
}
/** The steps this server switched on, in order. */
function steps(guild) {
  const s = settings(guild.id), out = [];
  if (s.rulesOn) out.push('rules');
  if (s.roleIds.some(id => guild.roles.cache.has(id))) out.push('roles');
  if (s.introChannelId && guild.channels.cache.has(s.introChannelId)) out.push('intro');
  return out;
}

const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const progress = new Map();   // `${guildId}:${userId}` → { at, accepted }
expiry.track('onboarding.progress', progress, { stale: expiry.olderThan(24 * 3_600_000) });
const key = (guildId, userId) => `${guildId}:${userId}`;

/** The message with the Get started button. */
function buildPrompt(guild) {
  const embed = messages.embedOf('onboarding.prompt', guild.id, { server: guild.name });
  return { embeds: [embed], components: [row(btn(`ob:start:${guild.id}`, 'Get started', ButtonStyle.Success))] };
}
/** Post (or replace) the message in a channel. */
async function postPrompt(channel) {
  const guild = channel.guild, old = settings(guild.id);
  if (old.channelId && old.messageId) { try { const ch = await guild.channels.fetch(old.channelId), m = await ch?.messages.fetch(old.messageId); await m?.delete(); } catch { /* already gone */ } }
  const msg = await channel.send(buildPrompt(guild));
  setGuildConfig(guild.id, { onboardChannelId: channel.id, onboardMessageId: msg.id });
  return msg;
}
/** Change the posted message in place. false when it cannot be found. */
async function updatePrompt(guild) {
  const s = settings(guild.id); if (!s.channelId || !s.messageId) return false;
  try { const ch = await guild.channels.fetch(s.channelId), m = await ch?.messages.fetch(s.messageId); if (!m) return false; await m.edit(buildPrompt(guild)); return true; } catch { return false; }
}

// ── The steps a member sees ───────────────────────────────────────────────────

function stepView(guild, user, step) {
  const s = settings(guild.id), vars = { server: guild.name };
  if (step === 'rules') return { embeds: [messages.embedOf('onboarding.rules', guild.id, { ...vars, rules: s.rules })], components: [row(btn(`ob:accept:${guild.id}`, 'I accept', ButtonStyle.Success))] };
  if (step === 'roles') {
    const options = s.roleIds.map(id => guild.roles.cache.get(id)).filter(Boolean).slice(0, MAX_ROLES);
    const mine = guild.members.cache.get(user.id);
    const menu = new StringSelectMenuBuilder().setCustomId(`ob:roles:${guild.id}`).setPlaceholder('Pick your roles…').setMinValues(0).setMaxValues(options.length)
      .addOptions(options.map(r => ({ label: r.name.slice(0, 100), value: r.id, default: !!mine?.roles.cache.has(r.id) })));
    return { embeds: [messages.embedOf('onboarding.roles', guild.id, vars)], components: [row(menu), row(btn(`ob:skip:${guild.id}:roles`, 'Continue'))] };
  }
  return { embeds: [messages.embedOf('onboarding.intro', guild.id, vars)], components: [row(btn(`ob:intro:${guild.id}`, 'Write an intro', ButtonStyle.Primary), btn(`ob:skip:${guild.id}:intro`, 'Skip'))] };
}

/** The step after `step` (or the first when step is null); null when there are no more. */
const nextStep = (guild, step) => { const list = steps(guild); return list[step ? list.indexOf(step) + 1 : 0] || null; };

async function finish(guild, member) {
  const s = settings(guild.id);
  if (s.finalRoleId) {
    const role = guild.roles.cache.get(s.finalRoleId);
    if (role && role.editable && !require('./roleGuard').powerful(role).length && guild.members.me.permissions.has('ManageRoles')) await member.roles.add(role, 'Finished onboarding').catch(err => log('WARN', 'Onboarding: could not give the final role', { guild: guild.name, err }));
  }
  await memberLog.record(guild.id, member.id, 'onboarded', {});
  progress.delete(key(guild.id, member.id));
}
const doneView = (guild) => ({ embeds: [], components: [], content: messages.plain('onboarding.done', guild.id, { server: guild.name }) });

async function advance(interaction, guild, from) {
  const next = nextStep(guild, from);
  if (!next) { await finish(guild, interaction.member); return interaction.update(doneView(guild)); }
  return interaction.update({ content: null, ...stepView(guild, interaction.user, next) });
}

async function handleInteraction(interaction) {
  const id = interaction.customId;
  if (!id || !id.startsWith('ob:') || !interaction.guild) return false;
  const [, action, , from] = id.split(':'), guild = interaction.guild, say = (k, v = {}) => messages.plain(k, guild.id, v);
  if (!features.on('onboarding', guild.id)) { await interaction.reply({ content: messages.plain('system.featureOff', guild.id, { server: guild.name, feature: 'Onboarding' }), flags: eph }); return true; }
  const s = settings(guild.id);
  if (!s.on) { await interaction.reply({ content: say('onboarding.notSetUp'), flags: eph }); return true; }

  if (action === 'start') {
    const done = (await memberLog.history(guild.id, interaction.user.id, 100)).some(e => e.event === 'onboarded');
    if (done) { await interaction.reply({ content: say('onboarding.already'), flags: eph }); return true; }
    progress.set(key(guild.id, interaction.user.id), { at: Date.now() });
    const first = nextStep(guild, null);
    if (!first) { await finish(guild, interaction.member); await interaction.reply({ ...doneView(guild), flags: eph }); return true; }
    await interaction.reply({ ...stepView(guild, interaction.user, first), flags: eph }); return true;
  }
  if (action === 'accept') { await advance(interaction, guild, 'rules'); return true; }
  if (action === 'roles') {
    const allowed = new Set(s.roleIds), picked = new Set(interaction.values.filter(v => allowed.has(v)));
    const member = interaction.member;
    for (const rid of allowed) {
      const role = guild.roles.cache.get(rid); if (!role || !role.editable || require('./roleGuard').powerful(role).length) continue;
      if (picked.has(rid) && !member.roles.cache.has(rid)) await member.roles.add(role, 'Onboarding').catch(() => {});
      else if (!picked.has(rid) && member.roles.cache.has(rid)) await member.roles.remove(role, 'Onboarding').catch(() => {});
    }
    await advance(interaction, guild, 'roles'); return true;
  }
  if (action === 'skip') { await advance(interaction, guild, from === 'intro' ? 'intro' : 'roles'); return true; }
  if (action === 'intro') {
    await interaction.showModal(new ModalBuilder().setCustomId(`ob:introgo:${guild.id}`).setTitle('Write an intro').addComponents(
      row(new TextInputBuilder().setCustomId('intro').setLabel('A few words about you').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(INTRO_MAX))));
    return true;
  }
  if (action === 'introgo') {
    const text = interaction.fields.getTextInputValue('intro').trim(), ch = s.introChannelId ? await guild.channels.fetch(s.introChannelId).catch(() => null) : null;
    if (ch?.isTextBased() && text) {
      const embed = messages.embedOf('onboarding.introPost', guild.id, { user: interaction.member.displayName, intro: text }).setThumbnail(interaction.user.displayAvatarURL());
      await ch.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(err => log('WARN', 'Onboarding: could not post the intro', { guild: guild.name, err }));
    }
    if (interaction.isFromMessage?.()) { await advance(interaction, guild, 'intro'); return true; }
    await finish(guild, interaction.member); await interaction.reply({ ...doneView(guild), flags: eph }); return true;
  }
  return false;
}

module.exports = { RULE_SETS, RULES_MAX, MAX_ROLES, settings, steps, buildPrompt, postPrompt, updatePrompt, stepView, nextStep, finish, handleInteraction };
