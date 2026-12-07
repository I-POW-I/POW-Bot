/**
 * /setup > Auto roles: roles every new member gets, and when they get them.
 * (Engine: src/welcome.js giveJoinRoles. The settings are the same ones that used to sit under Welcome & leave > extras.)
 *
 * customIds: setup:autorole[:<action>]   actions: roles · when · clear
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder } = require('discord.js');
const kit = require('./setupKit');
const welcome = require('./welcome');
const guard = require('./roleGuard');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');

const { BLUE, role, noteBad, noteGood, backButton, respond } = kit;
const PAGES = ['autorole'];
const owns = (page) => PAGES.includes(page);
const MAX = 5;

function viewAutoRole(guild, user, note) {
  const c = getGuildConfig(guild.id);
  const roles = (c.welcomeRoleIds || []).filter(id => guild.roles.cache.has(id));
  const when = welcome.whenOf(c);
  const verifying = !!c.verifyRoleId;
  const lines = roles.map(id => { const why = guard.refusal(guild, guild.roles.cache.get(id)); return `${why ? '⚠️' : '✅'} ${role(id)}${why ? `: ${why}` : ''}`; });
  const warnings = [
    verifying ? '⚠️ **Verification is switched on, so these roles are not given.** Verification decides who gets which role. Turn it off under **Verification** to use this.' : null,
    !verifying && roles.length && when === 'join' ? 'ℹ️ If you use Discord\'s rules screening, pick **After they accept the rules**: a role given the moment someone joins skips the screening.' : null,
    !verifying && roles.length && (when === 'onboarding' || when === 'both') ? 'ℹ️ This waits for Discord\'s onboarding, so onboarding must be switched on in Server Settings > Onboarding. If it is off nobody will get the roles.' : null,
  ];
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Auto roles').setDescription([note,
    'Roles every new member gets by themselves. Bots never get them, and a member who already has a role is skipped.',
    `**Roles:** ${roles.length ? '' : '*none*'}${lines.length ? `\n${lines.join('\n')}` : ''}`,
    `**They get them:** ${welcome.WHEN[when].label}\n*${welcome.WHEN[when].desc}*`,
    ...warnings,
    '*Roles to pick from later (games, pings, colours) belong in **Role menus**.*',
  ].filter(v => v !== null && v !== undefined && v !== '').join('\n\n'));

  const roleMenu = new RoleSelectMenuBuilder().setCustomId('setup:autorole:roles').setPlaceholder('Roles to give every new member').setMinValues(0).setMaxValues(MAX);
  if (roles.length) roleMenu.setDefaultRoles(...roles);
  const whenMenu = new StringSelectMenuBuilder().setCustomId('setup:autorole:when').setPlaceholder('When they get the roles')
    .addOptions(Object.entries(welcome.WHEN).map(([value, w]) => ({ label: w.label, value, description: w.desc.slice(0, 100), default: when === value })));
  const buttons = [new ButtonBuilder().setCustomId('setup:autorole:clear').setLabel('Remove all').setStyle(ButtonStyle.Danger).setDisabled(!roles.length)];
  if (verifying) buttons.push(new ButtonBuilder().setCustomId('setup:verify').setLabel('Verification…').setStyle(ButtonStyle.Secondary));
  buttons.push(backButton());
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(roleMenu), new ActionRowBuilder().addComponents(whenMenu), new ActionRowBuilder().addComponents(...buttons)] };
}

const VIEWS = { autorole: viewAutoRole };

async function handle(interaction, { guild, by, action }) {
  const done = (what, details) => audit({ action: `Setup: auto roles, ${what}`, actor: by, guild, details });
  const show = (note) => respond(interaction, viewAutoRole(guild, by, note));
  if (!action) return show();

  if (action === 'roles') {
    await interaction.deferUpdate();
    const picked = [...interaction.roles.values()];
    const bad = picked.filter(r => guard.refusal(guild, r));
    const kept = picked.filter(r => !bad.includes(r));
    setGuildConfig(guild.id, { welcomeRoleIds: kept.map(r => r.id) });
    done('roles', kept.map(r => r.name).join(', ') || 'none');
    return show(bad.length ? noteBad(`${bad.map(r => guard.refusal(guild, r)).join(' ')} The others were saved.`) : noteGood(kept.length ? 'Saved.' : 'No roles are given now.'));
  }
  if (action === 'when') {
    await interaction.deferUpdate();
    const v = interaction.values[0];
    if (!welcome.WHEN[v]) return show(noteBad('Pick one of the options.'));
    setGuildConfig(guild.id, { welcomeRoleWhen: v });
    done('timing', welcome.WHEN[v].label);
    return show(noteGood('Saved.'));
  }
  if (action === 'clear') {
    await interaction.deferUpdate();
    setGuildConfig(guild.id, { welcomeRoleIds: [], welcomeRoleWhen: null });
    done('all roles removed');
    return show(noteGood('No roles are given to new members now.'));
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
