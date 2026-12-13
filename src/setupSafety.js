/**
 * /setup > Anti-nuke and /setup > Staff digest (engines: src/antinuke.js, src/snapshots.js, src/health.js).
 * customIds: setup:antinuke[:<action>]  ·  setup:digest[:<action>]
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, UserSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const kit = require('./setupKit');
const nuke = require('./antinuke');
const snapshots = require('./snapshots');
const health = require('./health');
const { audit } = require('./diagnostics');

const { chan, onOff, noteBad, noteGood, channelSelect, respond, screen, bar } = kit;
const PAGES = ['antinuke', 'digest'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const when = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

/** Every limit in one place, with a button for each group of them. */
function viewLimits(guild, s, note) {
  const line = (k) => `${nuke.BUCKETS[k].label}: **${s.limits[k]}** a minute`;
  const basic = Object.keys(nuke.BUCKETS).filter(k => nuke.BUCKETS[k].level === 'basic'), full = Object.keys(nuke.BUCKETS).filter(k => nuke.BUCKETS[k].level === 'full');
  const embed = screen({ section: 'Anti-nuke', title: 'Limits', state: null, note,
    intro: 'How many of each thing one person can do in a minute before the response starts. The server owner and trusted people are never counted.',
    fields: [['Deleting and banning', basic.map(line).join('\n')], ['Creating and changing', `${full.map(line).join('\n')}${s.level === 'full' ? '' : '\n*Only counted at the Full level.*'}`]] });
  return { embeds: [embed], components: [row(button('setup:antinuke:lim:a', 'Edit deleting and banning', ButtonStyle.Primary), button('setup:antinuke:lim:b', 'Edit creating and changing', ButtonStyle.Primary, s.level !== 'full'), button('setup:antinuke', 'Back'))] };
}

async function viewNuke(guild, user, note) {
  const s = nuke.settings(guild.id), snaps = await snapshots.list(guild.id), locked = nuke.isLocked(guild.id);
  const limits = Object.entries(nuke.BUCKETS).filter(([, b]) => b.level === 'basic' || s.level === 'full').map(([k, b]) => `${b.label}: **${s.limits[k]}** a minute`).join('\n');
  const hasAdmin = !!guild.members.me?.permissions.has('Administrator'), fullInvite = hasAdmin ? [] : require('./invites').buttons(guild.id, ['full']);
  const missingRoles = s.enabled && !guild.members.me.permissions.has('ManageRoles');
  const embed = screen({
    section: 'Anti-nuke', title: 'Anti-nuke', state: s.enabled ? (missingRoles ? 'setup' : 'on') : 'off',
    note: missingRoles ? noteBad('I need Manage Roles, Kick Members and Ban Members to respond.') : note,
    intro: 'Stops one person with powerful permissions from deleting or banning their way through the server. The server owner and trusted people are never touched.',
    fields: [
      ['Level', s.level === 'full' ? 'Full (also counts creations, webhooks, bot adds, role changes)' : 'Basic (deleted channels and roles, bans, kicks)'],
      ['Response', `${nuke.RESPONSES[s.response].label}\nPut back what was deleted: ${onOff(s.restore)}`],
      ['Trusted people', s.trusted.length ? s.trusted.map(id => `<@${id}>`).join(' ') : 'None'],
      ['Limits', limits || 'None'],
      ['Snapshots', `${s.snapshots ? `Saved every ${s.snapshotHours} hours` : 'Not saved on a schedule'} · ${snaps.length} kept${snaps[0] ? `, newest ${when(snaps[0].at)}` : ''}`],
      ['When an attack starts', s.snapFirst ? 'A snapshot is taken as soon as someone deletes a channel or role, scheduled ones pause for 45 minutes, and what is put back comes from before the attack' : 'Off, nothing extra is saved'],
      ['Lockdown', locked ? 'On. Press the button to end it.' : 'Off'],
    ],
    footer: hasAdmin ? 'I have Administrator here, so lockdown and putting things back always work.' : 'The Full protection invite gives me Administrator, so lockdown and putting things back always work.',
  });
  return { embeds: [embed], components: [
    row(new StringSelectMenuBuilder().setCustomId('setup:antinuke:resp').setPlaceholder('What happens when a limit is passed?').addOptions(Object.entries(nuke.RESPONSES).map(([value, r]) => ({ label: r.label, value, description: r.desc, default: s.response === value })))),
    row(new UserSelectMenuBuilder().setCustomId('setup:antinuke:trust').setPlaceholder('Trusted people (never acted on)').setMinValues(0).setMaxValues(10).setDefaultUsers(s.trusted.slice(0, 10))),
    row(button('setup:antinuke:lvl', s.level === 'full' ? 'Level: Full' : 'Level: Basic'), button('setup:antinuke:rst', `${s.restore ? 'Turn off' : 'Turn on'} put back deleted`, s.restore ? ButtonStyle.Secondary : ButtonStyle.Success), button('setup:antinuke:lim', 'Edit limits'), button('setup:antinuke:first', `${s.snapFirst ? 'Turn off' : 'Turn on'} save a copy when an attack starts`, s.snapFirst ? ButtonStyle.Secondary : ButtonStyle.Success), button('setup:antinuke:snap', s.snapshots ? 'Turn off scheduled snapshots' : 'Turn on scheduled snapshots', s.snapshots ? ButtonStyle.Secondary : ButtonStyle.Success)),
    bar({ toggle: { id: 'setup:antinuke:tg', on: s.enabled }, extra: [button('setup:antinuke:now', 'Take a snapshot now'), button('setup:antinuke:lock', locked ? 'End lockdown' : 'Panic lockdown', locked ? ButtonStyle.Success : ButtonStyle.Danger), button('setup:wording:go:antinuke.alert', 'Alert wording…')], back: ['home', 'Back to setup'] }),
    ...(fullInvite.length ? [row(...fullInvite)] : []),
  ] };
}

function viewDigest(guild, user, note) {
  const s = health.settings(guild.id), ok = s.channelId && guild.channels.cache.has(s.channelId);
  const embed = screen({
    section: 'Staff digest', title: 'Staff digest', state: !s.on ? 'off' : (ok ? 'on' : 'setup'), note: [note, !ok ? 'Pick a channel to switch it on.' : null].filter(Boolean).join('\n\n') || null,
    intro: 'Once a week, the last seven days in numbers: joins and leaves, verifications, moderation actions and the busiest voice hour. Pick a private staff channel.',
    fields: [['Channel', chan(s.channelId)], ['Sent', `${DAYS[s.day]} at ${String(s.hour).padStart(2, '0')}:00 (the server's time zone from /setup > Display)`]],
  });
  return { embeds: [embed], components: [
    channelSelect('setup:digest:chn', 'Staff channel for the digest', s.channelId),
    row(new StringSelectMenuBuilder().setCustomId('setup:digest:day').setPlaceholder('Which day?').addOptions(DAYS.map((d, i) => ({ label: d, value: String(i), default: s.day === i })))),
    row(new StringSelectMenuBuilder().setCustomId('setup:digest:hour').setPlaceholder('What hour?').addOptions(Array.from({ length: 24 }, (_, h) => ({ label: `${String(h).padStart(2, '0')}:00`, value: String(h), default: s.hour === h })))),
    bar({ toggle: { id: 'setup:digest:tg', on: s.on }, extra: [button('setup:digest:now', 'Send one now', ButtonStyle.Primary, !ok), button('setup:digest:health', 'Health report'), button('setup:wording:go:digest.post', 'Wording…')], back: ['home', 'Back to setup'] }),
  ] };
}

const VIEWS = { antinuke: viewNuke, digest: (g, u, n) => viewDigest(g, u, n) };

async function handle(interaction, { guild, by, page, action, arg }) {
  const done = (what) => audit({ action: `Setup: ${page}, ${what}`, actor: by, guild });
  if (page === 'antinuke') {
    const s = nuke.settings(guild.id), view = async (note) => respond(interaction, await viewNuke(guild, by, note));
    if (!action) return view();
    if (['resp', 'trust'].includes(action)) { await interaction.deferUpdate(); if (action === 'resp') nuke.save(guild.id, { nukeResponse: interaction.values[0] }); else nuke.save(guild.id, { nukeTrusted: [...interaction.values] }); done(action); return view(noteGood('Saved.')); }
    // limits: the basic ones (deleting and banning) and, at the full level, the creating and changing ones, in two pop-ups of up to five
    const GROUPS = { a: Object.keys(nuke.BUCKETS).filter(k => nuke.BUCKETS[k].level === 'basic'), b: Object.keys(nuke.BUCKETS).filter(k => nuke.BUCKETS[k].level === 'full') };
    if (action === 'lim' && !arg) return respond(interaction, viewLimits(guild, s));
    if (action === 'lim') {
      if (!GROUPS[arg] || (arg === 'b' && s.level !== 'full')) return respond(interaction, viewLimits(guild, s, noteBad('Switch to the Full level first.')));
      const fields = GROUPS[arg].map(k => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(k).setLabel(`${nuke.BUCKETS[k].label} per minute`.slice(0, 45)).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(3).setValue(String(s.limits[k]))));
      return interaction.showModal(new ModalBuilder().setCustomId(`setup:antinuke:limm:${arg}`).setTitle(arg === 'a' ? 'Limits: deleting and banning' : 'Limits: creating and changing').addComponents(...fields)), true;
    }
    if (action === 'limm') {
      if (!GROUPS[arg]) return respond(interaction, viewLimits(guild, s));
      const out = { ...s.limits };
      for (const k of GROUPS[arg]) { const n = Number(interaction.fields.getTextInputValue(k)); if (!Number.isInteger(n) || n < 1 || n > 50) return respond(interaction, viewLimits(guild, s, noteBad(`${nuke.BUCKETS[k].label}: use a whole number from 1 to 50.`))); out[k] = n; }
      nuke.save(guild.id, { nukeLimits: out }); done('limits'); return respond(interaction, viewLimits(guild, nuke.settings(guild.id), noteGood('Limits saved.')));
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
  else if (action === 'tg') { if (!s.on && !(s.channelId && guild.channels.cache.has(s.channelId))) return view(noteBad('Pick a channel to switch it on.')); setGuildConfig(guild.id, { digestOn: !s.on }); }
  else return false;
  done(action); return view(noteGood('Saved.'));
}

module.exports = { PAGES, owns, handle, VIEWS };
