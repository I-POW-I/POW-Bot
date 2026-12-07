/**
 * /setup > Protection levels: one choice for Raid protection, AutoMod and Anti-nuke together (the engine is protection.js).
 * Pick a level, read what it changes, then apply it. The last change can be undone.
 *
 * customIds: setup:protection[:pick | :apply:<level> | :undo]
 */
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const kit = require('./setupKit');
const protection = require('./protection');
const { audit } = require('./diagnostics');

const { BLUE, GREEN, AMBER, noteGood, noteBad, backButton, respond } = kit;
const PAGES = ['protection'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const NAME = { custom: 'Your own settings', ...Object.fromEntries(Object.entries(protection.LEVELS).map(([k, l]) => [k, l.label])) };

function view(guild, user, picked, note) {
  const now = protection.current(guild.id), level = protection.LEVELS[picked] || null;
  const embed = new EmbedBuilder().setColor(now === 'off' ? BLUE : now === 'custom' ? AMBER : GREEN).setAuthor({ name: 'Setup · Protection levels' }).setTitle('Protection levels')
    .setDescription([note,
      'One choice for **Raid protection**, **Message filters (AutoMod)** and **Anti-nuke** together. Protection starts **off** in every server. Pick a level to read what it changes before anything happens. You can fine-tune each part afterwards, or undo.',
      '', `**Right now:** ${now === 'custom' ? 'your own settings (they do not match a level exactly)' : NAME[now]}`, '',
      ...protection.ORDER.map(k => `${protection.LEVELS[k].emoji} **${protection.LEVELS[k].label}**: ${protection.LEVELS[k].desc}`),
    ].filter(Boolean).join('\n'));
  if (level) {
    const lines = protection.plan(guild.id, picked);
    embed.addFields({ name: `If you apply ${level.label}`, value: (lines.length ? lines.map(l => `• ${l}`).join('\n') : 'Nothing changes: it is already like this.').slice(0, 1000) }, { name: 'Stays as it is', value: protection.UNTOUCHED });
  }
  const menu = new StringSelectMenuBuilder().setCustomId('setup:protection:pick').setPlaceholder('Pick a level to preview…')
    .addOptions(protection.ORDER.map(k => ({ label: protection.LEVELS[k].label, value: k, description: protection.LEVELS[k].desc.slice(0, 100), default: k === picked })));
  return { embeds: [embed], components: [row(menu), row(
    button(`setup:protection:apply:${picked || 'none'}`, level ? `Apply ${level.label}` : 'Apply', ButtonStyle.Success, !level || now === picked),
    button('setup:protection:undo', 'Undo the last change', ButtonStyle.Secondary, !protection.canUndo(guild.id)),
    backButton('home', 'Back to setup'))] };
}

const VIEWS = { protection: (guild, user, note) => view(guild, user, null, note) };

async function handle(interaction, { guild, by, action, arg }) {
  const show = (picked, note) => respond(interaction, view(guild, by, picked, note));
  if (!action) return show(null);
  if (action === 'pick') return show(interaction.values[0]);
  if (action === 'apply') {
    const res = protection.apply(guild.id, arg);
    if (!res.ok) return show(null, noteBad(res.error));
    audit({ action: 'Setup: protection level applied', actor: by, guild, details: protection.LEVELS[arg].label });
    const need = [];
    const me = guild.members.me;
    if (arg !== 'off') {
      if (!me.permissions.has('KickMembers') || !me.permissions.has('BanMembers') || !me.permissions.has('ModerateMembers')) need.push('Kick, Ban and Timeout Members');
      if (!me.permissions.has('ManageMessages')) need.push('Manage Messages');
      if (!me.permissions.has('ManageRoles')) need.push('Manage Roles');
    }
    return show(null, noteGood(`**${protection.LEVELS[arg].label}** is on.${need.length ? ` ⚠️ I am missing **${need.join(', ')}**, so some of it cannot act yet. See Fix guides.` : ''}${arg !== 'off' ? ' Choose where alerts go in each part\'s page.' : ''}`));
  }
  if (action === 'undo') {
    const res = protection.undo(guild.id);
    if (!res.ok) return show(null, noteBad(res.error));
    audit({ action: 'Setup: protection level undone', actor: by, guild });
    return show(null, noteGood('Put back how it was before the last change.'));
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS, view };
