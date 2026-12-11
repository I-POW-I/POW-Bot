/**
 * /setup > Who can do what: the server's bot manager roles.
 *
 * A bot manager role setup has a name, the Discord roles that belong to it, and for every option (a setup page, a moderation
 * command, ticket and application tools, features) Allowed, Not allowed or Default. The rules are in src/featureAccess.js.
 *
 * Every setup has an access level: the same as an admin, the same as an admin except what is blocked, or only what is picked. The
 * rest of the page is the summary, one area at a time, and "Check a member" to see what a person can really do.
 *
 * customIds: setup:control[:open | :new | :mode | :g:<id> | :level:<id> | :area:<id> | :allow:<id>_<area> | :deny:<id>_<area> |
 *            :aall:<id>_<area> | :ablk:<id>_<area> | :aclr:<id>_<area> | :chk[:<id>] | :chkpick[:<id>] |
 *            :roles:<id> | :setroles:<id> | :rename:<id> | :renamesave:<id> | :copy:<id> | :del:<id> | :delyes:<id> | :reset | :resetyes]
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, UserSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits } = require('discord.js');
const kit = require('./setupKit');
const access = require('./featureAccess');
const { audit } = require('./diagnostics');

const { noteGood, noteBad, respond, screen, bar, backButton } = kit;

kit.helpFor('control', 'Each bot manager role setup has a name, the Discord roles that belong to it, and an access level.\n\n**Same as an admin** lets those roles use every command and every setup page, including the risky ones. **Same as an admin, except…** is the same, apart from the things you block. **Only what I pick** lets you choose, area by area, what is Allowed and what is Not allowed; everything else stays on Default, where Discord decides.\n\nAllowed lets people use something without the Discord permission. Not allowed stops it even for someone who has the permission. The Discord role itself does not need any permissions: a plain role with nothing ticked in Server Settings can run whatever you allow here.\n\nThe server owner and anyone with Administrator are never blocked. If someone holds two roles that disagree, Not allowed wins, unless you switch that on this page.\n\n**Check a member** shows what one person can really do, what is blocked and by which setup, and what is left to Discord.\n\nOnly Administrators can give the same access as an admin or allow the four risky setup pages (this page, Anti-nuke, Templates, Protection levels). Two things this does not change: Discord still decides which channels people can see, so staff need to see the channels they work in (the ones the bot makes for tickets and applications already let your staff roles in), and the bot still stops anyone acting on a member whose highest role is the same as or above theirs.\n\nReset to default removes every setup.');
const PAGES = ['control'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

const isAdmin = (interaction) => interaction.guild.ownerId === interaction.user.id || !!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
const roleText = (g) => (g.roles.length ? g.roles.map(r => `<@&${r}>`).join(' ') : '*no roles yet*');
const LEVEL_TEXT = { admin: 'Same as an admin', except: 'Same as an admin, except what is blocked', pick: 'Only what is picked' };
const count = (g) => {
  if (g.level === 'admin') return 'Same as an admin';
  const keys = Object.keys(access.ABILITIES());
  const allowed = keys.filter(k => access.stateIn(g, k) === 'allow').length, denied = g.deny.length;
  if (g.level === 'except') return `Same as an admin${denied ? `, ${denied} blocked` : ''}`;
  return `${allowed} allowed${denied ? ` · ${denied} not allowed` : ''}`;
};

// ---------- the list of setups ----------
function viewList(guild, note, confirm = false) {
  const groups = access.groupsOf(guild.id), mode = access.conflictMode(guild.id);
  const heads = access.disagreements(guild);
  const embed = screen({
    section: 'Who can do what', title: 'Who can do what', state: null, note: confirm ? `⚠️ **Remove every bot manager role setup?** Everyone goes back to the Discord permissions.` : note,
    intro: 'Make a setup for each kind of helper: pick the roles, then choose how much they get: the same as an admin, or only what you pick. Discord permissions still work, and Not allowed can block them. The owner and Administrators are never blocked.',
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
    components.push(row(button('setup:control:mode', `When roles disagree: ${mode === 'deny' ? 'Not allowed wins' : 'Allowed wins'}`), button('setup:control:chk', 'Check a member'), button('setup:commands', 'Command rules')));
    components.push(bar({ reset: 'setup:control:reset', help: 'control', back: ['home', 'Back'] }));
  }
  return { embeds: [embed], components };
}

// ---------- one setup ----------
const mark = (g, key) => { const s = access.stateIn(g, key); return s === 'allow' ? '✅' : s === 'deny' ? '⛔' : '▫️'; };
const AREA_OPTS = (areas, current) => areas.map(a => ({ label: a.label, value: a.id, emoji: a.emoji, default: a.id === current }));
const LEVEL_OPTS = (g) => [
  { label: 'Same as an admin', value: 'admin', description: 'Everything the bot has, including the risky setup pages', default: g.level === 'admin' },
  { label: 'Same as an admin, except…', value: 'except', description: 'Everything, apart from the things you block', default: g.level === 'except' },
  { label: 'Only what I pick', value: 'pick', description: 'Choose what is allowed. The rest follows Discord', default: g.level === 'pick' },
];

/** One line of the summary: what this setup says about one area. */
function areaLine(g, area) {
  const keys = access.keysIn(area.id), total = keys.length;
  const allowed = keys.filter(k => access.stateIn(g, k) === 'allow').length, blocked = keys.filter(k => access.stateIn(g, k) === 'deny').length;
  const text = allowed === total ? 'All' : allowed ? `${allowed} of ${total}` : blocked === total ? 'None' : 'Default';
  return `${area.emoji} ${area.label} · **${text}**${blocked && blocked < total ? ` · ${blocked} blocked` : ''}`;
}

function viewGroup(guild, id, note, confirmDelete = false) {
  const g = access.groupOf(guild.id, id);
  if (!g) return viewList(guild, noteBad('That setup no longer exists.'));
  const areas = access.areas();
  const intro = { admin: 'This setup can use every command and every setup page, nothing held back. The owner and Administrators are never blocked either way.',
    except: 'This setup can use everything the bot has, except the things you block. Press **Edit an area** to block more or fewer.',
    pick: 'This setup can only do what you allow. Press **Edit an area** to choose, or pick a higher access level above. Anything left on Default follows Discord.' }[g.level];
  const embed = screen({
    section: 'Who can do what', title: g.name, state: null, note: confirmDelete ? `⚠️ **Delete ${g.name}?** Its roles go back to the Discord permissions.` : note,
    intro: `${intro} 🔒 marks a risky setup page.`,
    fields: [['Roles', roleText(g)], ['Access level', LEVEL_TEXT[g.level]], ['Areas', areas.map(a => areaLine(g, a)).join('\n').slice(0, 1000)]],
  });
  embed.data.fields.forEach(f => { f.inline = false; });
  const components = [
    row(new StringSelectMenuBuilder().setCustomId(`setup:control:level:${g.id}`).setPlaceholder('Access level…').addOptions(LEVEL_OPTS(g))),
    row(new StringSelectMenuBuilder().setCustomId(`setup:control:area:${g.id}`).setPlaceholder(g.level === 'admin' ? 'Everything is allowed' : g.level === 'except' ? 'Block things in an area…' : 'Edit an area…').setDisabled(g.level === 'admin').addOptions(AREA_OPTS(areas))),
  ];
  if (confirmDelete) components.push(row(button(`setup:control:delyes:${g.id}`, 'Yes, delete it', ButtonStyle.Danger), button(`setup:control:g:${g.id}`, 'No, keep it')));
  else {
    components.push(row(button(`setup:control:roles:${g.id}`, 'Roles…', ButtonStyle.Primary), button(`setup:control:chk:${g.id}`, 'Check a member'), button(`setup:control:rename:${g.id}`, 'Rename…'), button(`setup:control:copy:${g.id}`, 'Copy'), button(`setup:control:del:${g.id}`, 'Delete', ButtonStyle.Danger)));
    components.push(bar({ help: 'control', back: ['control', 'All setups'] }));
  }
  return { embeds: [embed], components };
}

/** One area of one setup: what is allowed and blocked in it, with the quick buttons. */
function viewArea(guild, id, areaId, note) {
  const g = access.groupOf(guild.id, id);
  if (!g) return viewList(guild, noteBad('That setup no longer exists.'));
  if (g.level === 'admin') return viewGroup(guild, id, noteGood('This setup is the same as an admin, so everything is allowed. Change the access level to hold something back.'));
  const areas = access.areas(), area = areas.find(a => a.id === areaId) || areas[0], keys = access.keysIn(area.id);
  const lines = keys.map(k => { const a = access.ability(k); return `${mark(g, k)} **${a.label}**${a.risky ? ' 🔒' : ''} · ${access.stateIn(g, k) ? (access.stateIn(g, k) === 'allow' ? 'Allowed' : 'Not allowed') : `Default (${a.needText})`}`; });
  const pick = g.level === 'pick';
  const embed = screen({
    section: 'Who can do what', title: `${g.name}: ${area.label}`, state: null, note,
    intro: pick ? 'Choose what is Allowed and what is Not allowed here. Everything left unpicked stays on Default (Discord decides). 🔒 marks a risky setup page.'
      : 'This setup can do everything. Choose what to block here. 🔒 marks a risky setup page.',
    fields: [['Roles', roleText(g)], ['Access level', LEVEL_TEXT[g.level]], [`${area.emoji} ${area.label}`, lines.join('\n').slice(0, 1000)]],
  });
  embed.data.fields.forEach(f => { f.inline = false; });
  const opts = (list) => keys.map(k => { const a = access.ability(k); return { label: a.label.slice(0, 100), description: `${a.risky ? 'Risky. ' : ''}${a.detail}`.slice(0, 100), value: k, default: list.includes(k) }; });
  const allowed = keys.filter(k => g.allow.includes(k)), denied = keys.filter(k => g.deny.includes(k));
  const components = [row(new StringSelectMenuBuilder().setCustomId(`setup:control:area:${g.id}`).setPlaceholder('Pick an area…').addOptions(AREA_OPTS(areas, area.id)))];
  if (pick) components.push(row(new StringSelectMenuBuilder().setCustomId(`setup:control:allow:${g.id}_${area.id}`).setPlaceholder(`Allowed in ${area.label}…`).setMinValues(0).setMaxValues(keys.length).addOptions(opts(allowed))));
  components.push(row(new StringSelectMenuBuilder().setCustomId(`setup:control:deny:${g.id}_${area.id}`).setPlaceholder(`Not allowed in ${area.label}…`).setMinValues(0).setMaxValues(keys.length).addOptions(opts(denied))));
  components.push(row(...(pick ? [button(`setup:control:aall:${g.id}_${area.id}`, 'Allow all here', ButtonStyle.Success)] : []), button(`setup:control:ablk:${g.id}_${area.id}`, 'Block all here', ButtonStyle.Danger), button(`setup:control:aclr:${g.id}_${area.id}`, pick ? 'Clear here' : 'Unblock all here')));
  components.push(bar({ help: 'control', back: [`control:g:${g.id}`, 'Back'] }));
  return { embeds: [embed], components };
}

// ---------- check a member ----------
function viewCheckPicker(guild, gid, note) {
  const embed = screen({ section: 'Who can do what', title: 'Check a member', state: null, note,
    intro: 'Pick a member to see what they can do, what a bot manager role blocks, and what is left to their Discord permissions.' });
  return { embeds: [embed], components: [row(new UserSelectMenuBuilder().setCustomId(`setup:control:chkpick${gid ? `:${gid}` : ''}`).setPlaceholder('Pick a member…')), row(backButton(gid ? `control:g:${gid}` : 'control', 'Back'))] };
}

function viewCheck(guild, member, gid) {
  const r = access.report(member), total = r.allowed + r.blocked + r.needs;
  const fields = [['Roles that count', r.groups.length ? r.groups.join(', ') : 'No bot manager role. Only their Discord permissions count.']];
  if (r.everything) fields.push(['Can do', `Everything. ${r.owner ? 'They own the server' : 'They have Administrator'}, so nothing can block them.`]);
  else {
    fields.push(['Can do', `${r.allowed} of ${total} options`, ]);
    fields.push(['By area', r.areas.map(a => `${a.emoji} ${a.label} · **${a.allowed === a.total ? 'all' : `${a.allowed} of ${a.total}`}**`).join('\n').slice(0, 1000)]);
    const blocked = r.areas.flatMap(a => a.blocked.map(b => `${b.label} (${b.by.join(', ')})`));
    const needs = r.areas.flatMap(a => a.needs.map(n => `${n.label} (${n.need})`));
    if (blocked.length) fields.push(['Blocked by a bot manager role', blocked.slice(0, 12).join(', ').slice(0, 900) + (blocked.length > 12 ? ` and ${blocked.length - 12} more` : '')]);
    if (needs.length) fields.push(['Left to Discord, and they lack the permission', needs.slice(0, 12).join(', ').slice(0, 900) + (needs.length > 12 ? ` and ${needs.length - 12} more` : '')]);
  }
  fields.push(['Discord still decides', 'Which channels they can see, and members ranked at or above them.']);
  const embed = screen({ section: 'Who can do what', title: `What can ${member.displayName} do?`, state: null, fields });
  embed.data.fields.forEach(f => { f.inline = false; });
  return { embeds: [embed], components: [row(new UserSelectMenuBuilder().setCustomId(`setup:control:chkpick${gid ? `:${gid}` : ''}`).setPlaceholder('Check someone else…')), row(backButton(gid ? `control:g:${gid}` : 'control', 'Back'))] };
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
  if (action === 'area') return respond(interaction, viewArea(guild, arg, interaction.values[0]));
  if (action === 'level') {
    const level = interaction.values[0], group = access.groupOf(guild.id, arg);
    if (!group) return respond(interaction, viewList(guild, noteBad('That setup no longer exists.')));
    if (level !== 'pick' && !admin) return respond(interaction, viewGroup(guild, arg, noteBad('Only Administrators can give the same access as an admin.')));
    const r = access.setLevel(guild.id, arg, level);
    if (r.ok) done('access level changed', `${r.group.name}: ${LEVEL_TEXT[r.group.level]}`);
    const text = { admin: 'Same as an admin. Everything is allowed, including the risky setup pages.', except: 'Same as an admin, except what you block. Press the area menu to block things.', pick: 'Only what you pick. Choose an area to say what is allowed.' }[level];
    return respond(interaction, r.ok ? viewGroup(guild, arg, noteGood(text)) : viewGroup(guild, arg, noteBad(r.error)));
  }
  if (action === 'chk') return respond(interaction, viewCheckPicker(guild, arg));
  if (action === 'chkpick') {
    const id = interaction.values[0], member = interaction.members?.get(id) || await guild.members.fetch(id).catch(() => null);
    if (!member) return respond(interaction, viewCheckPicker(guild, arg, noteBad('I could not find that member in this server.')));
    return respond(interaction, viewCheck(guild, member, arg));
  }
  if (action === 'mode') { const next = access.conflictMode(guild.id) === 'deny' ? 'allow' : 'deny'; access.setConflictMode(guild.id, next); done('conflict rule changed', next === 'deny' ? 'Not allowed wins' : 'Allowed wins'); return respond(interaction, viewList(guild, noteGood(next === 'deny' ? 'When roles disagree, Not allowed wins.' : 'When roles disagree, Allowed wins.'))); }
  if (action === 'new') {
    const preset = interaction.values[0];
    if (['full', 'head'].includes(preset) && !admin) return respond(interaction, viewList(guild, noteBad('Only Administrators can start from that preset.')));
    const r = access.create(guild.id, null, preset);
    if (!r.ok) return respond(interaction, viewList(guild, noteBad(r.error)));
    done('setup added', r.group.name);
    return respond(interaction, viewGroup(guild, r.group.id, noteGood('Added. Choose the roles next, then change anything you like.')));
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
    return respond(interaction, viewArea(guild, gid, areaId, r.ok ? note : noteBad(r.error)));
  }
  if (action === 'aall' || action === 'ablk' || action === 'aclr') {
    const group = access.groupOf(guild.id, gid);
    if (!group) return respond(interaction, viewList(guild, noteBad('That setup no longer exists.')));
    const keys = access.keysIn(areaId), r = access.setArea(guild.id, gid, areaId, action === 'aall' ? keys : [], action === 'ablk' ? keys : [], { keepRisky: !admin });
    const what = { aall: 'everything allowed here', ablk: 'everything blocked here', aclr: 'back to default here' }[action];
    done(`area set: ${what}`, `${group.name}: ${access.areas().find(a => a.id === areaId)?.label || areaId}`);
    const risky = !admin && keys.some(k => access.isRisky(k));
    return respond(interaction, viewArea(guild, gid, areaId, r.ok ? (risky ? noteBad('Only Administrators can change the risky setup pages. Everything else was saved.') : noteGood('Saved.')) : noteBad(r.error)));
  }
  if (action === 'roles') return respond(interaction, viewRoles(guild, arg));
  if (action === 'setroles') {
    const ids = [...interaction.roles.keys()].filter(r => r !== guild.id);
    const r = access.setRoles(guild.id, arg, ids);
    if (r.ok) done('roles changed', `${r.group.name}: ${ids.length} role(s)`);
    return respond(interaction, r.ok ? viewGroup(guild, arg, noteGood(ids.length ? `Saved. ${ids.length} role${ids.length === 1 ? '' : 's'} in this setup.` : 'No roles in this setup, so it does nothing yet.')) : viewList(guild, noteBad(r.error)));
  }
  if (action === 'rename') { const g = access.groupOf(guild.id, arg); return g ? interaction.showModal(renameModal(g)) : respond(interaction, viewList(guild, noteBad('That setup no longer exists.'))); }
  if (action === 'renamesave') {
    const r = access.rename(guild.id, arg, interaction.fields.getTextInputValue('name'));
    if (r.ok) done('setup renamed', r.group.name);
    return respond(interaction, r.ok ? viewGroup(guild, arg, noteGood('Renamed.')) : viewList(guild, noteBad(r.error)));
  }
  if (action === 'copy') {
    const r = access.copy(guild.id, arg);
    if (!r.ok) return respond(interaction, viewGroup(guild, arg, noteBad(r.error)));
    done('setup copied', r.group.name);
    return respond(interaction, viewGroup(guild, r.group.id, noteGood('Copied. Pick the roles for the copy.')));
  }
  if (action === 'del') return respond(interaction, viewGroup(guild, arg, undefined, true));
  if (action === 'delyes') { const g = access.groupOf(guild.id, arg); access.remove(guild.id, arg); done('setup deleted', g?.name); return respond(interaction, viewList(guild, noteGood('Deleted.'))); }
  if (action === 'reset') return respond(interaction, viewList(guild, undefined, true));
  if (action === 'resetyes') { access.clearAll(guild.id); done('who can do what reset'); return respond(interaction, viewList(guild, noteGood('Reset. Only the Discord permissions decide now.'))); }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS, viewList, viewGroup, viewArea, viewCheck };
