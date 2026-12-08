/**
 * /setup > Protection levels: one choice for Raid protection, AutoMod and Anti-nuke together (the engine is protection.js).
 * Pick a level, read what it changes, then apply it. The last change can be undone.
 *
 * customIds: setup:protection[:pick | :apply:<level> | :undo]
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const kit = require('./setupKit');
const protection = require('./protection');
const { audit } = require('./diagnostics');

const { noteGood, noteBad, respond, screen, bar } = kit;

kit.helpFor('protection', 'Protection starts off in every server. A level switches Raid protection, AutoMod and Anti-nuke together to a set of ready-made values.\n\nPick a level in the menu to see exactly what it would change, then press Apply. Undo puts back how it was before the last change. After applying you can still fine-tune each part on its own page.');
const PAGES = ['protection'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const NAME = { custom: 'Your own settings', ...Object.fromEntries(Object.entries(protection.LEVELS).map(([k, l]) => [k, l.label])) };

function view(guild, user, picked, note) {
  const now = protection.current(guild.id), level = protection.LEVELS[picked] || null;
  const fields = [
    ['Right now', now === 'custom' ? 'Your own settings (they do not match a level exactly)' : NAME[now]],
    ['Levels', protection.ORDER.map(k => `**${protection.LEVELS[k].label}**: ${protection.LEVELS[k].desc}`).join('\n')],
  ];
  if (level) {
    const lines = protection.plan(guild.id, picked);
    fields.push([`If you apply ${level.label}`, (lines.length ? lines.map(l => `• ${l}`).join('\n') : 'Nothing changes: it is already like this.').slice(0, 1000)], ['Stays as it is', protection.UNTOUCHED]);
  }
  const embed = screen({
    section: 'Protection levels', title: 'Protection levels', state: now === 'off' ? 'off' : 'on', colour: now === 'custom' ? kit.AMBER : null, note,
    intro: 'One choice for Raid protection, Message filters (AutoMod) and Anti-nuke together. Protection starts off in every server. Pick a level to read what it changes before anything happens.',
    fields,
  });
  const menu = new StringSelectMenuBuilder().setCustomId('setup:protection:pick').setPlaceholder('Pick a level to preview…')
    .addOptions(protection.ORDER.map(k => ({ label: protection.LEVELS[k].label, value: k, description: protection.LEVELS[k].desc.slice(0, 100), default: k === picked })));
  return { embeds: [embed], components: [row(menu), row(
    button(`setup:protection:apply:${picked || 'none'}`, level ? `Apply ${level.label}` : 'Apply', ButtonStyle.Success, !level || now === picked),
    button('setup:protection:undo', 'Undo the last change', ButtonStyle.Secondary, !protection.canUndo(guild.id))), bar({ help: 'protection', back: ['home', 'Back to setup'] })] };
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
