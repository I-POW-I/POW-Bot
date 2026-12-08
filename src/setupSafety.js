/**
 * /setup > Anti-nuke and /setup > Staff digest (engines: src/antinuke.js, src/snapshots.js, src/health.js).
 * customIds: setup:antinuke[:<action>]  ·  setup:digest[:<action>]
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, UserSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const kit = require('./setupKit');
const nuke = require('./antinuke');
const snapshots = require('./snapshots');
const health = require('./health');
const { audit } = require('./diagnostics');

const { BLUE, chan, onOff, noteBad, noteGood, backButton, channelSelect, respond } = kit;
const PAGES = ['antinuke', 'digest'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const when = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

async function viewNuke(guild, user, note) {
  const s = nuke.settings(guild.id), snaps = await snapshots.list(guild.id), locked = nuke.isLocked(guild.id);
  const limits = Object.entries(nuke.BUCKETS).filter(([, b]) => b.level === 'basic' || s.level === 'full').map(([k, b]) => `${b.label}: **${s.limits[k]}** a minute`).join('\n');
  const hasAdmin = !!guild.members.me?.permissions.has('Administrator'), fullInvite = hasAdmin ? [] : require('./invites').buttons(guild.id, ['full']);
  const embed = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Anti-nuke' }).setTitle('Anti-nuke and snapshots').setDescription([note,
    'Stops one person with powerful permissions from deleting or banning their way through the server. Going over a limit triggers the response below. The server owner and trusted people are never touched.', '',
    `**Anti-nuke:** ${onOff(s.enabled)} · **Level:** ${s.level === 'full' ? 'Full (also counts creations, webhooks, bot adds, role changes)' : 'Basic (deleted channels and roles, bans, kicks)'}`,
    `**Response:** ${nuke.RESPONSES[s.response].label} · **Put back what was deleted:** ${onOff(s.restore)}`,
    `**Trusted people:** ${s.trusted.length ? s.trusted.map(id => `<@${id}>`).join(' ') : 'none'}`, '', limits, '',
    `**Snapshots:** ${s.snapshots ? `saved every ${s.snapshotHours} hours` : 'not saved on a schedule'} · ${snaps.length} kept${snaps[0] ? `, newest ${when(snaps[0].at)}` : ''}`,
    `**At the first sign of an attack:** ${s.snapFirst ? 'a snapshot is taken as soon as someone deletes a channel or role, scheduled ones pause for 45 minutes, and what is put back comes from before the attack' : 'off, nothing extra is saved'}`,
    `**Lockdown:** ${locked ? '🔒 ON. Press the button to end it.' : 'off'}`,
    hasAdmin ? '-# I have Administrator here, so lockdown and putting things back always work. To go back, turn Administrator off on my role.'
      : '-# Want the strongest protection? The **Full protection invite** button gives me Administrator, so lockdown and putting things back always work. To go back, turn Administrator off on my role.',
    s.enabled && !guild.members.me.permissions.has('ManageRoles') ? '\n⚠️ I need Manage Roles, Kick Members and Ban Members to respond.' : null].filter(v => v != null).join('\n'));
  return { embeds: [embed], components: [
    row(new StringSelectMenuBuilder().setCustomId('setup:antinuke:resp').setPlaceholder('What happens when a limit is passed?').addOptions(Object.entries(nuke.RESPONSES).map(([value, r]) => ({ label: r.label, value, description: r.desc, default: s.response === value })))),
    row(new UserSelectMenuBuilder().setCustomId('setup:antinuke:trust').setPlaceholder('Trusted people (never acted on)').setMinValues(0).setMaxValues(10).setDefaultUsers(s.trusted.slice(0, 10))),
    row(button('setup:antinuke:tg', s.enabled ? 'Anti-nuke on' : 'Anti-nuke off', s.enabled ? ButtonStyle.Success : ButtonStyle.Secondary), button('setup:antinuke:lvl', s.level === 'full' ? 'Level: Full' : 'Level: Basic'), button('setup:antinuke:rst', `Put back deleted: ${onOff(s.restore)}`), button('setup:antinuke:lim', 'Edit limits'), button('setup:antinuke:first', `Snapshot at first sign: ${onOff(s.snapFirst)}`)),
    row(button('setup:antinuke:snap', s.snapshots ? 'Scheduled snapshots on' : 'Scheduled snapshots off', s.snapshots ? ButtonStyle.Success : ButtonStyle.Secondary), button('setup:antinuke:now', 'Take a snapshot now'), button('setup:antinuke:lock', locked ? 'End lockdown' : 'Panic lockdown', locked ? ButtonStyle.Success : ButtonStyle.Danger), button('setup:wording:go:antinuke.alert', 'Alert wording…'), backButton('home', 'Back to setup')),
    ...(fullInvite.length ? [row(...fullInvite)] : []),
  ] };
}

function viewDigest(guild, user, note) {
  const s = health.settings(guild.id), ok = s.channelId && guild.channels.cache.has(s.channelId);
  const embed = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Staff digest' }).setTitle('Weekly staff digest').setDescription([note,
    'Once a week, the last seven days in numbers: joins and leaves, verifications, moderation actions and the busiest voice hour. Pick a private staff channel.', '',
    `**Channel:** ${chan(s.channelId)} · ${onOff(s.on)}`, `**Sent:** ${DAYS[s.day]} at ${String(s.hour).padStart(2, '0')}:00 (the server's time zone from /setup > Display)`,
    !ok ? '\nPick a channel to switch it on.' : null].filter(v => v != null).join('\n'));
  return { embeds: [embed], components: [
    channelSelect('setup:digest:chn', 'Staff channel for the digest', s.channelId),
    row(new StringSelectMenuBuilder().setCustomId('setup:digest:day').setPlaceholder('Which day?').addOptions(DAYS.map((d, i) => ({ label: d, value: String(i), default: s.day === i })))),
    row(new StringSelectMenuBuilder().setCustomId('setup:digest:hour').setPlaceholder('What hour?').addOptions(Array.from({ length: 24 }, (_, h) => ({ label: `${String(h).padStart(2, '0')}:00`, value: String(h), default: s.hour === h })))),
    row(button('setup:digest:tg', s.on ? 'Digest on' : 'Digest off', s.on ? ButtonStyle.Success : ButtonStyle.Secondary, !ok), button('setup:digest:now', 'Send one now', ButtonStyle.Primary, !ok), button('setup:digest:health', 'Health report'), button('setup:wording:go:digest.post', 'Wording…'), backButton('home', 'Back to setup')),
  ] };
}

const VIEWS = { antinuke: viewNuke, digest: (g, u, n) => viewDigest(g, u, n) };

async function handle(interaction, { guild, by, page, action }) {
  const done = (what) => audit({ action: `Setup: ${page}, ${what}`, actor: by, guild });
  if (page === 'antinuke') {
    const s = nuke.settings(guild.id), view = async (note) => respond(interaction, await viewNuke(guild, by, note));
    if (!action) return view();
    if (['resp', 'trust'].includes(action)) { await interaction.deferUpdate(); if (action === 'resp') nuke.save(guild.id, { nukeResponse: interaction.values[0] }); else nuke.save(guild.id, { nukeTrusted: [...interaction.values] }); done(action); return view(noteGood('Saved.')); }
    if (action === 'lim') {
      const fields = Object.entries(nuke.BUCKETS).slice(0, 5).map(([k, b]) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(k).setLabel(`${b.label} per minute`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(3).setValue(String(s.limits[k]))));
      return interaction.showModal(new ModalBuilder().setCustomId('setup:antinuke:limm').setTitle('Anti-nuke limits').addComponents(...fields)), true;
    }
    if (action === 'limm') {
      const out = { ...s.limits };
      for (const k of Object.keys(nuke.BUCKETS).slice(0, 5)) { const n = Number(interaction.fields.getTextInputValue(k)); if (!Number.isInteger(n) || n < 1 || n > 50) return view(noteBad(`${nuke.BUCKETS[k].label}: use a whole number from 1 to 50.`)); out[k] = n; }
      nuke.save(guild.id, { nukeLimits: out }); done('limits'); return view(noteGood('Limits saved. The full level also has limits for creations, webhooks, bots and role changes (defaults 6, 6, 3, 2, 12).'));
    }
    if (action === 'lock') { await interaction.deferUpdate(); const r = nuke.isLocked(guild.id) ? await nuke.unlock(guild, by) : await nuke.lockdown(guild, by); done('lockdown'); return view(r.ok ? noteGood(`${r.done} channels changed${r.failed ? `, ${r.failed} could not be changed` : ''}.`) : noteBad(r.text)); }
    if (action === 'now') { await interaction.deferUpdate(); const t = await snapshots.take(guild, `By ${by.username}`); return view(noteGood(`Saved: ${t.roles} roles and ${t.channels} channels.`)); }
    await interaction.deferUpdate();
    if (action === 'tg') nuke.save(guild.id, { nukeEnabled: !s.enabled });
    else if (action === 'lvl') nuke.save(guild.id, { nukeLevel: s.level === 'full' ? 'basic' : 'full' });
    else if (action === 'rst') nuke.save(guild.id, { nukeRestore: !s.restore });
    else if (action === 'snap') nuke.save(guild.id, { snapshotsOn: !s.snapshots });
    else if (action === 'first') nuke.save(guild.id, { nukeSnapFirst: !s.snapFirst });
    else return false;
    done(action); return view();
  }
  const s = health.settings(guild.id), view = (note) => respond(interaction, viewDigest(guild, by, note));
  if (!action) return view();
  if (action === 'health') { await interaction.deferReply({ flags: kit.ephemeral }); await guild.members.fetch().catch(() => {}); await interaction.editReply({ embeds: [health.reportEmbed(guild, await health.report(guild))] }); return true; }
  if (action === 'now') { await interaction.deferUpdate(); const ch = await guild.channels.fetch(s.channelId).catch(() => null); if (ch) await ch.send({ embeds: [health.digestEmbed(guild, await health.digest(guild))] }).catch(() => {}); return view(noteGood('Sent.')); }
  await interaction.deferUpdate();
  const { setGuildConfig } = require('./guildConfig');
  if (action === 'chn') { const c = interaction.channels.first(), missing = kit.missingIn(c, guild); if (missing.length) return view(noteBad(`I can't post in ${c}: missing **${missing.join(', ')}**.`)); setGuildConfig(guild.id, { digestChannelId: c.id, digestOn: true }); }
  else if (action === 'day') setGuildConfig(guild.id, { digestDay: Number(interaction.values[0]) });
  else if (action === 'hour') setGuildConfig(guild.id, { digestHour: Number(interaction.values[0]) });
  else if (action === 'tg') setGuildConfig(guild.id, { digestOn: !s.on });
  else return false;
  done(action); return view(noteGood('Saved.'));
}

module.exports = { PAGES, owns, handle, VIEWS };
