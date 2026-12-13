/**
 * /setup > Command rules: which commands members and staff see, and how often a member can use a command.
 *
 * Staff commands need the permission shown or a bot manager role that allows them (see Who can do what). This page lists them, so a server can see exactly
 * who gets what, and sets a cooldown for the commands members use (off unless chosen, see cooldowns.js).
 *
 * customIds: setup:commands[:pick | :set:<cmd> | :all | :own:<cmd> | :ownsave:<cmd> | :reset]
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const kit = require('./setupKit');
const cooldowns = require('./cooldowns');
const botPermissions = require('./botPermissions');
const { audit } = require('./diagnostics');

const { noteGood, noteBad, respond, screen, bar } = kit;

kit.helpFor('commands', 'Staff commands (ban, kick, purge and so on) need their Discord permission, or a role group that allows them in Who can do what. This page counts them and shows the ones a role group changes.\n\nCooldowns make a member wait before using the same command again. They are off unless you set one. Staff, the server owner and the bot owner are never limited.\n\nReset to default turns every cooldown off.');
const PAGES = ['commands'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

const label = (s) => (s ? (s % 60 === 0 ? `${s / 60} min` : `${s} s`) : 'Off');
const presetMenu = (id, placeholder, current) => new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder)
  .addOptions(cooldowns.PRESETS.map(s => ({ label: s ? `Wait ${label(s)}` : 'No cooldown', value: String(s), default: current === s })));

/** The staff commands a role group changes: a count, and one line for each command that is allowed or blocked for someone. */
function staffSummary(guild) {
  const access = require('./featureAccess'), groups = access.groupsOf(guild.id), staff = cooldowns.staffCommands();
  const lines = [];
  for (const c of staff) {
    const key = access.COMMAND_ABILITY[c.name];
    if (!key || key.startsWith('*')) continue;
    const allowed = groups.filter(g => g.level === 'pick' && g.allow.includes(key)).map(g => g.name), blocked = groups.filter(g => g.level !== 'admin' && g.deny.includes(key)).map(g => g.name);
    if (!allowed.length && !blocked.length) continue;
    lines.push(`/${c.name} · ${c.need.map(botPermissions.label).join(', ')}${allowed.length ? ` · allowed for ${allowed.join(', ')}` : ''}${blocked.length ? ` · not allowed for ${blocked.join(', ')}` : ''}`);
  }
  const everyone = groups.filter(g => g.level === 'admin').map(g => g.name);
  const head = `${staff.length} staff commands, ${lines.length ? `${lines.length} changed by a role group` : 'none changed by a role group'}.`;
  const rest = lines.length ? '' : '\nEach one follows its Discord permission. Who can do what shows the permission for each command.';
  return `${head}${rest}${lines.length ? `\n${lines.join('\n')}` : ''}${everyone.length ? `\n${everyone.join(', ')} ${everyone.length === 1 ? 'is' : 'are'} the same as an admin, so can use all of them.` : ''}`.slice(0, 1000);
}

function view(guild, user, picked, note) {
  const mine = cooldowns.all(guild.id), list = cooldowns.eligible();
  const pick = list.find(c => c.name === picked) || null;
  const set = list.filter(c => mine[c.name]);
  const embed = screen({
    section: 'Command rules', title: 'Command rules', state: null, note,
    intro: 'Staff commands need the permission shown or a role group, and you can make members wait between uses of a command.',
    fields: [
      ['Staff commands', staffSummary(guild)],
      ['Cooldowns', set.length ? `${set.map(c => `/${c.name} · ${label(mine[c.name])}`).join('\n').slice(0, 900)}\n${list.length - set.length} more member commands have no cooldown.` : `None set. All ${list.length} member commands have no cooldown.`],
    ],
    footer: 'Staff commands show in the / menu for everyone, and I check who may run each one: the Discord permission, or a role group that allows it in Who can do what.',
  });
  const components = [
    row(new StringSelectMenuBuilder().setCustomId('setup:commands:pick').setPlaceholder('Pick a command to limit…')
      .addOptions(list.slice(0, 25).map(c => ({ label: `/${c.name}`, value: c.name, description: `${label(mine[c.name])} · ${c.description}`.slice(0, 100), default: c.name === picked })))),
  ];
  if (pick) components.push(row(presetMenu(`setup:commands:set:${pick.name}`, `Cooldown for /${pick.name}…`, mine[pick.name])));
  components.push(row(presetMenu('setup:commands:all', 'Set every member command to…', null)));
  components.push(row(...(pick ? [button(`setup:commands:own:${pick.name}`, 'Own seconds…', ButtonStyle.Primary)] : []), button('setup:fixes:go:commands-hidden', 'Guide: a command is missing')));
  components.push(bar({ reset: 'setup:commands:reset', help: 'commands', back: ['control', 'Back'] }));
  return { embeds: [embed], components };
}

const VIEWS = { commands: (guild, user, note) => view(guild, user, null, note) };

function modal(guild, command) {
  return new ModalBuilder().setCustomId(`setup:commands:ownsave:${command}`).setTitle(`Cooldown for /${command}`).addComponents(row(
    new TextInputBuilder().setCustomId('seconds').setLabel(`Seconds to wait (0 = off, up to ${cooldowns.MAX_SECONDS})`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(4).setValue(String(cooldowns.seconds(guild.id, command)))));
}

async function handle(interaction, { guild, by, action, arg }) {
  const show = (picked, note) => respond(interaction, view(guild, by, picked, note));
  const done = (what, details) => audit({ action: `Setup: command rules, ${what}`, actor: by, guild, details });
  if (!action) return show(null);
  if (action === 'pick') return show(interaction.values[0]);
  if (action === 'set') {
    const res = cooldowns.set(guild.id, arg, interaction.values[0]);
    if (!res.ok) return show(arg, noteBad(res.error));
    done('cooldown set', `/${arg}: ${label(cooldowns.seconds(guild.id, arg))}`);
    return show(arg, noteGood(`/${arg}: ${cooldowns.seconds(guild.id, arg) ? `members wait ${label(cooldowns.seconds(guild.id, arg))} between uses` : 'no cooldown'}.`));
  }
  if (action === 'all') {
    for (const c of cooldowns.eligible()) cooldowns.set(guild.id, c.name, interaction.values[0]);
    done('cooldown set for every member command', label(Number(interaction.values[0])));
    return show(null, noteGood(`Every member command: ${Number(interaction.values[0]) ? `wait ${label(Number(interaction.values[0]))}` : 'no cooldown'}.`));
  }
  if (action === 'own') return interaction.showModal(modal(guild, arg));
  if (action === 'ownsave') {
    const res = cooldowns.set(guild.id, arg, interaction.fields.getTextInputValue('seconds').trim());
    if (!res.ok) return show(arg, noteBad(res.error));
    done('cooldown set', `/${arg}: ${label(cooldowns.seconds(guild.id, arg))}`);
    return show(arg, noteGood('Saved.'));
  }
  if (action === 'reset') { cooldowns.clear(guild.id); done('all cooldowns turned off'); return show(null, noteGood('Every cooldown is off.')); }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS, view };
