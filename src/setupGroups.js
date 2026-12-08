/**
 * /setup > Who can do what: the server's bot manager roles.
 *
 * A bot manager role setup has a name, the Discord roles that belong to it, and for every option (a setup page, a moderation
 * command, ticket and application tools, features) Allowed, Not allowed or Default. The rules are in src/featureAccess.js.
 *
 * customIds: setup:control[:open | :new | :mode | :g:<id> | :area:<id> | :allow:<id>_<area> | :deny:<id>_<area> |
 *            :roles:<id> | :setroles:<id> | :rename:<id> | :renamesave:<id> | :copy:<id> | :full:<id> | :del:<id> | :delyes:<id> | :reset | :resetyes]
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits } = require('discord.js');
const kit = require('./setupKit');
const access = require('./featureAccess');
const { audit } = require('./diagnostics');

const { noteGood, noteBad, respond, screen, bar, backButton } = kit;

kit.helpFor('control', 'Each bot manager role setup has a name, the Discord roles that belong to it, and a list of options. Every option is Allowed, Not allowed or Default.\n\n**Allowed** lets those roles use it without the Discord permission, so a role can run the whole bot, including /setup, if you want that. **Not allowed** stops it even for someone who has the Discord permission. **Default** leaves it to Discord.\n\nThe Discord role itself does not need any permissions. A plain role with nothing ticked in Server Settings can run whatever you allow here.\n\nThe server owner and anyone with Administrator are never blocked. If someone holds two roles that disagree, Not allowed wins, unless you switch that on this page.\n\nThe four risky setup pages (this page, Anti-nuke, Templates, Protection levels) are options too, and you set them one by one. Only Administrators can allow them. Two things this does not change: Discord still decides which channels people can see, so staff need to see the channels they work in (the ones the bot makes for tickets and applications already let your staff roles in), and the bot still stops anyone acting on a member whose highest role is the same as or above theirs.\n\nReset to default removes every setup.');
const PAGES = ['control'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

const isAdmin = (interaction) => interaction.guild.ownerId === interaction.user.id || !!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
const roleText = (g) => (g.roles.length ? g.roles.map(r => `<@&${r}>`).join(' ') : '*no roles yet*');
const count = (g) => {
  const keys = Object.keys(access.ABILITIES());
  const allowed = keys.filter(k => access.stateIn(g, k) === 'allow').length, denied = g.deny.length;
  return `${g.all ? 'Everything allowed' : `${allowed} allowed`}${denied ? ` · ${denied} not allowed` : ''}`;
};

// ---------- the list of setups ----------
function viewList(guild, note, confirm = false) {
  const groups = access.groupsOf(guild.id), mode = access.conflictMode(guild.id);
  const heads = access.disagreements(guild);
  const embed = screen({
    section: 'Who can do what', title: 'Who can do what', state: null, note: confirm ? `⚠️ **Remove every bot manager role setup?** Everyone goes back to the Discord permissions.` : note,
    intro: 'Make a setup for each kind of helper: pick the roles, then choose what they can do. Discord permissions still work, and Not allowed can block them. The owner and Administrators are never blocked.',
    fields: [
      ...(groups.length ? groups.map(g => [g.name, `${roleText(g)}\n${count(g)}`]) : [['Bot manager roles', 'None yet. People with Manage Server can use setup, and each command follows its Discord permission.']]),
      ['When roles disagree', mode === 'deny' ? 'Not allowed wins' : 'Allowed wins'],
      ...(heads ? [['Heads up', heads]] : []),
    ],
  });
  embed.data.fields.forEach(f => { f.inline = false; });
  const components = [];
  if (groups.length) components.push(row(new StringSelectMenuBuilder().setCustomId('setup:control:open').setPlaceholder('Open a setup…').addOptions(groups.map(g => ({ label: g.name, description: `${g.roles.length} role${g.roles.length === 1 ? '' : 's'} · ${count(g)}`.slice(0, 100), value: g.id })))));
  components.push(row(new StringSelectMenuBuilder().setCustomId('setup:control:new').setPlaceholder(groups.length >= access.MAX_GROUPS ? 'You have the most setups allowed' : 'Add a setup from a preset…').setDisabled(groups.length >= access.MAX_GROUPS)
    .addOptions(access.PRESETS.map(p => ({ label: p.name, description: p.detail.slice(0, 100), value: p.id })))));
  if (confirm) components.push(row(button('setup:control:resetyes', 'Yes, remove all', ButtonStyle.Danger), button('setup:control', 'No, keep them')));
  else {
    components.push(row(button('setup:control:mode', `When roles disagree: ${mode === 'deny' ? 'Not allowed wins' : 'Allowed wins'}`), button('setup:commands', 'Command rules')));
    components.push(bar({ reset: 'setup:control:reset', help: 'control', back: ['home', 'Back'] }));
  }
  return { embeds: [embed], components };
}

// ---------- one setup ----------
const mark = (g, key) => { const s = access.stateIn(g, key); return s === 'allow' ? '✅' : s === 'deny' ? '⛔' : '▫️'; };

function viewGroup(guild, id, areaId, note, confirmDelete = false) {
  const g = access.groupOf(guild.id, id);
  if (!g) return viewList(guild, noteBad('That setup no longer exists.'));
  const areas = access.areas(), area = areas.find(a => a.id === areaId) || areas[0], keys = access.keysIn(area.id);
  const lines = keys.map(k => { const a = access.ability(k); return `${mark(g, k)} **${a.label}**${a.risky ? ' 🔒' : ''} · ${access.stateIn(g, k) ? (access.stateIn(g, k) === 'allow' ? 'Allowed' : 'Not allowed') : `Default (${a.needText})`}`; });
  const embed = screen({
    section: 'Who can do what', title: g.name, state: null, note: confirmDelete ? `⚠️ **Delete ${g.name}?** Its roles go back to the Discord permissions.` : note,
    intro: `${g.all ? '**Full access is on:** everything is allowed except what you mark Not allowed. ' : ''}Pick an area, then choose what is Allowed and what is Not allowed. Everything left unpicked stays on Default (Discord decides). 🔒 marks a risky setup page.`,
    fields: [['Roles', roleText(g)], ['Summary', count(g)], [`${area.emoji} ${area.label}`, lines.join('\n').slice(0, 1000)]],
  });
  embed.data.fields.forEach(f => { f.inline = false; });
  const opts = (pick) => keys.map(k => { const a = access.ability(k); return { label: a.label.slice(0, 100), description: `${a.risky ? 'Risky. ' : ''}${a.detail}`.slice(0, 100), value: k, default: pick.includes(k) }; });
  const allowed = keys.filter(k => g.allow.includes(k)), denied = keys.filter(k => g.deny.includes(k));
  const components = [
    row(new StringSelectMenuBuilder().setCustomId(`setup:control:area:${g.id}`).setPlaceholder('Pick an area…').addOptions(areas.map(a => ({ label: a.label, value: a.id, emoji: a.emoji, default: a.id === area.id })))),
    row(new StringSelectMenuBuilder().setCustomId(`setup:control:allow:${g.id}_${area.id}`).setPlaceholder(`Allowed in ${area.label}…`).setMinValues(0).setMaxValues(keys.length).addOptions(opts(allowed))),
    row(new StringSelectMenuBuilder().setCustomId(`setup:control:deny:${g.id}_${area.id}`).setPlaceholder(`Not allowed in ${area.label}…`).setMinValues(0).setMaxValues(keys.length).addOptions(opts(denied))),
  ];
  if (confirmDelete) components.push(row(button(`setup:control:delyes:${g.id}`, 'Yes, delete it', ButtonStyle.Danger), button(`setup:control:g:${g.id}`, 'No, keep it')));
  else {
    components.push(row(button(`setup:control:roles:${g.id}`, 'Roles…', ButtonStyle.Primary), button(`setup:control:rename:${g.id}`, 'Rename…'), button(`setup:control:copy:${g.id}`, 'Copy'),
      button(`setup:control:full:${g.id}`, g.all ? 'Full access: On' : 'Full access: Off', g.all ? ButtonStyle.Success : ButtonStyle.Secondary), button(`setup:control:del:${g.id}`, 'Delete', ButtonStyle.Danger)));
    components.push(bar({ help: 'control', back: ['control', 'All setups'] }));
  }
  return { embeds: [embed], components };
}

function viewRoles(guild, id, note) {
  const g = access.groupOf(guild.id, id);
  if (!g) return viewList(guild, noteBad('That setup no longer exists.'));
  const menu = new RoleSelectMenuBuilder().setCustomId(`setup:control:setroles:${g.id}`).setPlaceholder(`Roles in ${g.name} (up to ${access.MAX_ROLES})`).setMinValues(0).setMaxValues(access.MAX_ROLES);
  const now = g.roles.filter(r => guild.roles.cache.has(r)); if (now.length) menu.setDefaultRoles(now);
  const embed = screen({ section: 'Who can do what', title: `${g.name}: roles`, state: null, note,
    intro: 'Everyone who has one of these roles gets this setup. A person can hold roles from more than one setup.', fields: [['Roles now', roleText(g)]] });
  return { embeds: [embed], components: [row(menu), row(backButton(`control:g:${g.id}`, 'Back'))] };
}

const VIEWS = { control: (guild, user, note) => viewList(guild, note) };

function renameModal(g) {
  return new ModalBuilder().setCustomId(`setup:control:renamesave:${g.id}`).setTitle('Rename this setup').addComponents(row(
    new TextInputBuilder().setCustomId('name').setLabel(`Name (up to ${access.NAME_MAX} letters)`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(access.NAME_MAX).setValue(g.name)));
}

async function handle(interaction, { guild, by, action, arg }) {
  const done = (what, details) => audit({ action: `Setup: who can do what, ${what}`, actor: by, guild, details });
  const admin = isAdmin(interaction);
  const [gid, areaId] = String(arg || '').split('_');
  if (!action) { access.ensure(guild.id); return respond(interaction, viewList(guild)); }
  if (action === 'open') return respond(interaction, viewGroup(guild, interaction.values[0]));
  if (action === 'g') return respond(interaction, viewGroup(guild, arg));
  if (action === 'area') return respond(interaction, viewGroup(guild, arg, interaction.values[0]));
  if (action === 'mode') { const next = access.conflictMode(guild.id) === 'deny' ? 'allow' : 'deny'; access.setConflictMode(guild.id, next); done('conflict rule changed', next === 'deny' ? 'Not allowed wins' : 'Allowed wins'); return respond(interaction, viewList(guild, noteGood(next === 'deny' ? 'When roles disagree, Not allowed wins.' : 'When roles disagree, Allowed wins.'))); }
  if (action === 'new') {
    const preset = interaction.values[0];
    if (['full', 'head'].includes(preset) && !admin) return respond(interaction, viewList(guild, noteBad('Only Administrators can start from that preset.')));
    const r = access.create(guild.id, null, preset);
    if (!r.ok) return respond(interaction, viewList(guild, noteBad(r.error)));
    done('setup added', r.group.name);
    return respond(interaction, viewGroup(guild, r.group.id, undefined, noteGood('Added. Choose the roles next, then change anything you like.')));
  }
  if (action === 'allow' || action === 'deny') {
    const group = access.groupOf(guild.id, gid);
    if (!group) return respond(interaction, viewList(guild, noteBad('That setup no longer exists.')));
    const picked = interaction.values, keys = access.keysIn(areaId);
    const allowed = action === 'allow' ? picked : keys.filter(k => group.allow.includes(k) && !picked.includes(k));
    const denied = action === 'deny' ? picked : keys.filter(k => group.deny.includes(k) && !picked.includes(k));
    // Only Administrators can change the risky pages; for anyone else those stay as they were
    const r = access.setArea(guild.id, gid, areaId, allowed, denied, { keepRisky: !admin });
    done(`${action === 'allow' ? 'allowed' : 'not allowed'} options changed`, `${group.name}: ${picked.length} picked`);
    const note = !admin && picked.some(k => access.isRisky(k)) ? noteBad('Only Administrators can change the risky setup pages. Everything else was saved.') : noteGood('Saved.');
    return respond(interaction, viewGroup(guild, gid, areaId, r.ok ? note : noteBad(r.error)));
  }
  if (action === 'roles') return respond(interaction, viewRoles(guild, arg));
  if (action === 'setroles') {
    const ids = [...interaction.roles.keys()].filter(r => r !== guild.id);
    const r = access.setRoles(guild.id, arg, ids);
    if (r.ok) done('roles changed', `${r.group.name}: ${ids.length} role(s)`);
    return respond(interaction, r.ok ? viewGroup(guild, arg, undefined, noteGood(ids.length ? `Saved. ${ids.length} role${ids.length === 1 ? '' : 's'} in this setup.` : 'No roles in this setup, so it does nothing yet.')) : viewList(guild, noteBad(r.error)));
  }
  if (action === 'rename') { const g = access.groupOf(guild.id, arg); return g ? interaction.showModal(renameModal(g)) : respond(interaction, viewList(guild, noteBad('That setup no longer exists.'))); }
  if (action === 'renamesave') {
    const r = access.rename(guild.id, arg, interaction.fields.getTextInputValue('name'));
    if (r.ok) done('setup renamed', r.group.name);
    return respond(interaction, r.ok ? viewGroup(guild, arg, undefined, noteGood('Renamed.')) : viewList(guild, noteBad(r.error)));
  }
  if (action === 'copy') {
    const r = access.copy(guild.id, arg);
    if (!r.ok) return respond(interaction, viewGroup(guild, arg, undefined, noteBad(r.error)));
    done('setup copied', r.group.name);
    return respond(interaction, viewGroup(guild, r.group.id, undefined, noteGood('Copied. Pick the roles for the copy.')));
  }
  if (action === 'full') {
    const g = access.groupOf(guild.id, arg);
    if (g && !g.all && !admin) return respond(interaction, viewGroup(guild, arg, undefined, noteBad('Only Administrators can turn Full access on.')));
    const r = access.toggleAll(guild.id, arg);
    if (r.ok) done(`full access ${r.group.all ? 'on' : 'off'}`, r.group.name);
    return respond(interaction, viewGroup(guild, arg, undefined, r.ok ? noteGood(r.group.all ? 'Full access is on. Mark anything you want blocked as Not allowed.' : 'Full access is off.') : noteBad(r.error)));
  }
  if (action === 'del') return respond(interaction, viewGroup(guild, arg, undefined, undefined, true));
  if (action === 'delyes') { const g = access.groupOf(guild.id, arg); access.remove(guild.id, arg); done('setup deleted', g?.name); return respond(interaction, viewList(guild, noteGood('Deleted.'))); }
  if (action === 'reset') return respond(interaction, viewList(guild, undefined, true));
  if (action === 'resetyes') { access.clearAll(guild.id); done('who can do what reset'); return respond(interaction, viewList(guild, noteGood('Reset. Only the Discord permissions decide now.'))); }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS, viewList, viewGroup };
