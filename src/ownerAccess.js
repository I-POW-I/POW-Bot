/**
 * /owner > Access: what the people in ADMIN_IDS can and cannot do. Owner only.
 * One shared list for all admins. Pick an ability to switch it on or off for them.
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessageFlags } = require('discord.js');
const access = require('./access');
const { isOwner } = require('./permissions');
const { audit } = require('./diagnostics');

const ui = require('./ownerUi');
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const mark = (cap) => access.adminAllowed(cap) ? '✅' : '⛔';

ui.helpFor('access', 'People listed in ADMIN_IDS are bot admins. Pick an ability to switch it on or off for them. You, the owner, can always do everything, and only you can change this page.\n\nReset to default puts every ability back to how it started.');
function view(note) {
  const embed = ui.screen({ section: 'Access', title: 'Access for bot admins', note,
    intro: ['People listed in ADMIN_IDS get what is ticked below. You, the owner, can always do everything, and only you can change this screen.', '',
      ...access.CAPS.map(c => `${mark(c.key)} **${c.label}**${access.isChanged(c.key) ? ' *(changed)*' : ''}\n${c.desc}`)].join('\n').slice(0, 3900) });
  // Discord allows 25 options in one menu, so a long list is split across several.
  const menus = [];
  for (let i = 0; i < access.CAPS.length; i += 25) {
    menus.push(row(new StringSelectMenuBuilder().setCustomId(`owner:acc_toggle${i ? i / 25 + 1 : ''}`).setPlaceholder(menus.length ? 'More abilities…' : 'Pick something to switch on or off for admins…')
      .addOptions(access.CAPS.slice(i, i + 25).map(c => ({ label: `${access.adminAllowed(c.key) ? 'On' : 'Off'}: ${c.label}`.slice(0, 100), value: c.key, description: `Click to turn ${access.adminAllowed(c.key) ? 'off' : 'on'}`, emoji: mark(c.key) })))));
  }
  const changed = access.CAPS.some(c => access.isChanged(c.key));
  return { embeds: [embed], components: [...menus, row(
    new ButtonBuilder().setCustomId('owner:acc_reset').setLabel('Reset to default').setStyle(ButtonStyle.Danger).setDisabled(!changed),
    ui.helpButton('access'),
    new ButtonBuilder().setCustomId('owner:to:grp_control').setLabel('Back').setStyle(ButtonStyle.Secondary))] };
}

async function handle(interaction) {
  if (!isOwner(interaction.user.id)) { await interaction.reply({ content: 'Only the bot owner can change this.', flags: [MessageFlags.Ephemeral] }); return true; }
  const id = interaction.customId;
  if (/^owner:acc_toggle\d*$/.test(id) && interaction.isStringSelectMenu()) {
    const cap = interaction.values[0], now = !access.adminAllowed(cap), c = access.CAPS.find(x => x.key === cap);
    if (!c) return interaction.update(view('That is not something I know.')), true;
    access.set(cap, now);
    audit({ action: 'Bot admin access changed', actor: interaction.user, details: `${c.label}: ${now ? 'on' : 'off'}` });
    await interaction.update(view(`**${c.label}** is now ${now ? 'on' : 'off'} for bot admins.`));
    return true;
  }
  if (id === 'owner:acc_reset') {
    access.reset();
    audit({ action: 'Bot admin access reset', actor: interaction.user, details: 'back to the defaults' });
    await interaction.update(view('Back to the defaults.'));
    return true;
  }
  return false;
}

module.exports = { view, handle };
