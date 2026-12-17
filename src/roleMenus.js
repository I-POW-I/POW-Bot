/**
 * Role menus: a message where members pick their own roles (pronouns, game pings, colours, notification pings…).
 *
 * Saved per server as
 *   roleMenus: [{ id, channelId, messageId, title, description, colour, type, mode, roleIds: [],
 *                 items: { <roleId>: { label, emoji, description, limit } }, requiredRoleId, maxRoles,
 *                 expireMin (roles run out after this many minutes, 0 = never), clearButton (a "Clear my roles" button), sort ('chosen' | 'name' | 'position') }]
 */

const { ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { log } = require('./logger');
const roleGuard = require('./roleGuard');
const looks = require('./ui/looks');
const timers = require('./roleTimers');

const MAX_MENUS = 5;
const TYPES = { select: 'Drop-down', buttons: 'Buttons', reactions: 'Reactions' };
const PER_SELECT = 25, MAX_ROLES_OF = { select: 75, buttons: 25, reactions: 20 };
const MAX_ROLES = 75;
const SORTS = { chosen: 'As chosen', name: 'A to Z', position: 'By role order' };
const MODES = {
  multi:  { label: 'Normal',      desc: 'Choosing a role again takes it away' },
  single: { label: 'Unique',      desc: 'Only one role from the menu at a time' },
  add:    { label: 'Add only',    desc: 'Members can get roles but not hand them back' },
  remove: { label: 'Remove only', desc: 'Choosing a role takes it away' },
};

const menus = (guildId) => (getGuildConfig(guildId).roleMenus || []);
const saveMenus = (guildId, list) => setGuildConfig(guildId, { roleMenus: list });
const newId = () => Math.random().toString(36).slice(2, 8);
const typeOf = (m) => TYPES[m.type] ? m.type : 'select';
const modeOf = (m) => MODES[m.mode] ? m.mode : 'multi';
const maxRolesFor = (type) => MAX_ROLES_OF[type] || PER_SELECT;
const sortOf = (m) => (SORTS[m.sort] ? m.sort : 'chosen');
/** The menu's roles that still exist, in the order the menu shows them. */
function rolesOf(guild, menu) {
  const list = menu.roleIds.map(id => guild.roles.cache.get(id)).filter(Boolean);
  const sort = sortOf(menu);
  if (sort === 'name') list.sort((a, b) => itemOf(menu, a).label.localeCompare(itemOf(menu, b).label, undefined, { sensitivity: 'base' }));
  else if (sort === 'position') list.sort((a, b) => b.position - a.position);
  return list;
}

/** An emoji written the way people type it: a normal emoji, or a custom one as <:name:id> or <a:name:id>. Anything else is not one. */
const CUSTOM = /^<(a?):(\w{2,32}):(\d{15,21})>$/;
const UNICODE = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[0-9#*]️?⃣)(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*$/u;
function cleanEmoji(v) {
  const s = String(v ?? '').trim();
  return s && (CUSTOM.test(s) || UNICODE.test(s)) ? s : null;
}
/** What identifies an emoji when it comes back as a reaction: the id for a custom one, the character for a normal one. */
const emojiKey = (s) => { const m = CUSTOM.exec(s || ''); return m ? m[3] : String(s || '').replace(/️/g, ''); };
const reactionKey = (emoji) => emoji.id || String(emoji.name || '').replace(/️/g, '');
const forComponent = (s) => { const m = CUSTOM.exec(s); return m ? { id: m[3], name: m[2], animated: !!m[1] } : s; };

/** Roles the bot could not hand out: @everyone, integration-managed ones, and any at or above the bot's own top role. */
function problems(guild, roleIds) {
  const me = guild.members.me, out = [];
  for (const id of roleIds) {
    const r = guild.roles.cache.get(id);
    if (!r) continue;
    if (r.id === guild.id) out.push(`**@everyone** can't be handed out`);
    else if (r.managed) out.push(`**${r.name}** is managed by an integration`);
    else if (me && r.position >= me.roles.highest.position) out.push(`**${r.name}** is above my highest role: move my role higher`);
    else if (roleGuard.powerful(r).length) out.push(`**${r.name}** has powerful permissions (${roleGuard.powerful(r).slice(0, 3).join(', ')}): a menu cannot hand it out`);
  }
  return out;
}

const itemOf = (menu, role) => {
  const i = menu.items?.[role.id] || {};
  return { label: (i.label || role.name).slice(0, 80), emoji: cleanEmoji(i.emoji), description: i.description ? String(i.description).slice(0, 100) : null };
};

/** The colours Discord offers for a button: these four and no others. */
const BUTTON_STYLES = { grey: { label: 'Grey', style: ButtonStyle.Secondary }, blue: { label: 'Blue', style: ButtonStyle.Primary }, green: { label: 'Green', style: ButtonStyle.Success }, red: { label: 'Red', style: ButtonStyle.Danger } };

function build(guild, menu) {
  const type = typeOf(menu), mode = modeOf(menu);
  const roles = rolesOf(guild, menu).slice(0, maxRolesFor(type));
  if (!roles.length) throw Object.assign(new Error('This menu has no roles left: pick at least one role that exists.'), { code: 'NO_ROLES' });   // Discord refuses a drop-down with no options
  const lines = roles.map(r => { const it = itemOf(menu, r); return `${it.emoji ? `${it.emoji} ` : ''}<@&${r.id}>${it.description ? ` · ${it.description}` : ''}`; });
  const hint = { select: { multi: 'Pick any', single: 'Pick one', add: 'Pick any · roles cannot be taken back here', remove: 'Pick the roles to take off' },
    buttons: { multi: 'Press a button to get a role, press again to drop it', single: 'Press a button. You can hold one at a time', add: 'Press a button to get a role', remove: 'Press a button to take a role off' },
    reactions: { multi: 'React to get a role, take your reaction away to drop it', single: 'React to get a role. You can hold one at a time', add: 'React to get a role', remove: 'React to take a role off' } }[type][mode];
  const spec = { title: menu.title, hint, rows: [], blocks: [] };
  if (menu.description) spec.blocks.push({ type: 'text', value: menu.description });
  spec.blocks.push({ type: 'section', name: 'Roles', value: lines.join('\n').slice(0, 1000), bare: true });
  const clear = menu.clearButton === true && mode !== 'add' && type !== 'reactions';
  const clearButton = () => new ButtonBuilder().setCustomId(`rolemenu:${menu.id}:clear`).setLabel('Clear my roles').setStyle(ButtonStyle.Secondary);
  if (type === 'buttons') {
    roles.forEach((r, i) => {
      if (i % 5 === 0) spec.rows.push(new ActionRowBuilder());
      const it = itemOf(menu, r), b = new ButtonBuilder().setCustomId(`rolemenu:${menu.id}:${r.id}`).setLabel(it.label).setStyle(BUTTON_STYLES[menu.buttonColour]?.style ?? ButtonStyle.Secondary);
      if (it.emoji) b.setEmoji(forComponent(it.emoji));
      spec.rows[spec.rows.length - 1].addComponents(b);
    });
    if (clear) { const last = spec.rows[spec.rows.length - 1]; if (last.components.length < 5) last.addComponents(clearButton()); else if (spec.rows.length < 5) spec.rows.push(new ActionRowBuilder().addComponents(clearButton())); }
  } else if (type !== 'reactions') {
    const pages = Math.ceil(roles.length / PER_SELECT);
    for (let p = 0; p < pages; p++) {
      const part = roles.slice(p * PER_SELECT, (p + 1) * PER_SELECT), tail = pages > 1 ? ` (${p + 1}/${pages})` : '';
      const select = new StringSelectMenuBuilder().setCustomId(p === 0 ? `rolemenu:${menu.id}` : `rolemenu:${menu.id}:p${p}`)
        .setPlaceholder(`${mode === 'remove' ? 'Choose roles to take off…' : mode === 'single' ? 'Choose a role…' : 'Choose your roles…'}${tail}`)
        .setMinValues(0).setMaxValues(mode === 'single' ? 1 : part.length)
        .addOptions(part.map(r => { const it = itemOf(menu, r), o = { label: it.label, value: r.id }; if (it.description) o.description = it.description; if (it.emoji) o.emoji = forComponent(it.emoji); return o; }));
      spec.rows.push(new ActionRowBuilder().addComponents(select));
    }
    if (clear) spec.rows.push(new ActionRowBuilder().addComponents(clearButton()));
  }
  // Menus made before formats existed keep the plain embed they always had. A bare role list ("Roles" heading left out) is used for it.
  const look = looks.resolve(menu.look ? { ...menu.look, colour: Number.isInteger(menu.colour) ? menu.colour : undefined } : { style: 'embed', banner: false, colour: Number.isInteger(menu.colour) ? menu.colour : undefined });
  const out = looks.render(spec, look, guild);
  // The payload is what a new message needs; `edit` and `card` ride along (not enumerable) for refresh().
  const payload = { ...out.send, allowedMentions: { parse: [] } };
  Object.defineProperties(payload, { edit: { value: { ...out.edit, allowedMentions: { parse: [] } } }, container: { value: out.container } });
  return payload;
}

const reactionRoles = (guild, menu) => menu.roleIds.map(id => guild.roles.cache.get(id)).filter(Boolean).map(r => ({ role: r, emoji: itemOf(menu, r).emoji })).filter(x => x.emoji);

async function addReactions(message, guild, menu) {
  for (const { emoji } of reactionRoles(guild, menu)) await message.react(CUSTOM.test(emoji) ? CUSTOM.exec(emoji)[3] : emoji).catch(() => {});
}

async function post(guild, menu, channel) {
  const payload = build(guild, menu);
  const sent = await channel.send(payload);
  if (typeOf(menu) === 'reactions') await addReactions(sent, guild, menu);
  return sent.id;
}

/**
 * Rewrite a posted menu. Returns { ok, messageId?, error? }.
 * A container and an ordinary message cannot be turned into each other, so when the format moves between the two the menu is posted
 * again and the old message removed: `messageId` is then the new one and the caller has to save it.
 */
async function refresh(guild, menu) {
  const channel = guild.channels.cache.get(menu.channelId);
  const msg = channel && menu.messageId ? await channel.messages.fetch(menu.messageId).catch(() => null) : null;
  if (!msg) return { ok: false, error: 'The posted message is gone. Post the menu again.' };
  try {
    const payload = build(guild, menu);
    if (looks.isContainer(msg) === payload.container) {
      await msg.edit(payload.edit);
      if (typeOf(menu) === 'reactions') { await msg.reactions.removeAll().catch(() => {}); await addReactions(msg, guild, menu); }
      else if (msg.reactions.cache.size) await msg.reactions.removeAll().catch(() => {});
      return { ok: true, messageId: msg.id };
    }
    const sent = await channel.send(payload);
    if (typeOf(menu) === 'reactions') await addReactions(sent, guild, menu);
    await msg.delete().catch(() => {});
    return { ok: true, messageId: sent.id };
  } catch (err) {
    if (err.code === 'NO_ROLES') return { ok: false, error: err.message };
    log('WARN', 'Could not update a role menu', { guild: guild.name, err });
    return { ok: false, error: 'Discord refused the change.' };
  }
}

/**
 * "Check and fix this menu": take out roles that were deleted, clear a required role that was deleted, and bring the posted message up to date
 * (posting it again if it is gone). Returns { menu, changes: [text], issues: [text] }; the caller saves `menu`. Problems I cannot fix are listed as issues.
 */
async function fix(guild, menu) {
  const next = { ...menu, roleIds: [...menu.roleIds], items: { ...(menu.items || {}) } }, changes = [], issues = [];
  const gone = next.roleIds.filter(id => !guild.roles.cache.has(id));
  if (gone.length) { next.roleIds = next.roleIds.filter(id => guild.roles.cache.has(id)); for (const id of gone) delete next.items[id]; changes.push(`Took ${gone.length} deleted role${gone.length === 1 ? '' : 's'} out of the menu.`); }
  if (next.requiredRoleId && !guild.roles.cache.has(next.requiredRoleId)) { next.requiredRoleId = null; changes.push('The role needed to use the menu was deleted, so anyone can use it now.'); }
  const over = maxRolesFor(typeOf(next)); if (next.roleIds.length > over) issues.push(`A ${TYPES[typeOf(next)].toLowerCase()} menu holds up to ${over} roles, and this one has ${next.roleIds.length}.`);
  if (typeOf(next) === 'reactions') { const none = next.roleIds.filter(id => !cleanEmoji(next.items[id]?.emoji)); if (none.length) issues.push(`A reaction menu needs an emoji on every role. Missing for ${none.map(id => `<@&${id}>`).join(' ')}.`); }
  issues.push(...problems(guild, next.roleIds));
  if (!next.roleIds.length) { issues.push('No roles are left in this menu. Choose some with **Change it**.'); return { menu: next, changes, issues }; }
  const channel = guild.channels.cache.get(next.channelId);
  if (!channel) { issues.push('The channel was deleted. Use **Change it** to post the menu in another channel.'); return { menu: next, changes, issues }; }
  const need = ['ViewChannel', 'SendMessages', 'EmbedLinks', ...(typeOf(next) === 'reactions' ? ['AddReactions'] : [])], miss = need.filter(n => !channel.permissionsFor(guild.members.me)?.has(n));
  if (miss.length) { issues.push(`I am missing **${miss.join(', ')}** in <#${channel.id}>.`); return { menu: next, changes, issues }; }
  const r = await refresh(guild, next);
  if (r.ok) { if (r.messageId !== next.messageId) { next.messageId = r.messageId; changes.push('Posted the menu again, because the message had to be replaced.'); } else changes.push('Brought the message up to date.'); }
  else if (/gone/.test(r.error || '')) {
    try { next.messageId = await post(guild, next, channel); changes.push('The message was gone, so I posted the menu again.'); }
    catch (err) { log('WARN', 'Could not post a role menu again', { guild: guild.name, err }); issues.push('Discord refused the message.'); }
  } else issues.push(r.error);
  return { menu: next, changes, issues };
}

const names = (l) => l.map(r => `**${r.name}**`).join(', ');

/**
 * What should change when this member uses the menu. `picks` are the role ids chosen; `how` is 'toggle' for drop-downs and
 * buttons, or 'give' / 'take' for a reaction put on or taken away.
 * Returns { add: [roles], remove: [roles], notes: [text] } and has changed nothing yet.
 */
function plan(guild, member, menu, picks, how = 'toggle') {
  const mode = modeOf(menu), out = { add: [], remove: [], notes: [] };
  const all = menu.roleIds.map(id => guild.roles.cache.get(id)).filter(Boolean);
  const has = (r) => member.roles.cache.has(r.id);
  const chosen = all.filter(r => picks.includes(r.id));
  const guarded = [], stuck = [], full = [];
  const room = (r) => { const lim = Number(menu.items?.[r.id]?.limit) || 0; if (lim && r.members.size >= lim) { full.push(r); return false; } return true; };
  const usable = (r) => { if (roleGuard.powerful(r).length) { guarded.push(r); return false; } if (!r.editable) { stuck.push(r); return false; } return true; };

  if (how === 'take') {
    if (mode === 'add' || mode === 'remove') return out;
    for (const r of chosen) if (has(r) && usable(r)) out.remove.push(r);
  } else if (mode === 'remove') {
    for (const r of chosen) { if (has(r)) { if (usable(r)) out.remove.push(r); } else out.notes.push(`You do not have ${names([r])}.`); }
  } else if (mode === 'single') {
    const r = chosen[0];
    if (r) {
      if (has(r)) { if (how === 'toggle' && usable(r)) out.remove.push(r); }
      else if (usable(r) && room(r)) { out.add.push(r); for (const o of all) if (o.id !== r.id && has(o) && usable(o)) out.remove.push(o); }
    }
  } else {
    for (const r of chosen) {
      if (has(r)) { if (mode === 'multi' && how === 'toggle') { if (usable(r)) out.remove.push(r); } else if (how === 'toggle') out.notes.push(`You already have ${names([r])}.`); }
      else if (usable(r) && room(r)) out.add.push(r);
    }
  }
  const cap = Number(menu.maxRoles) || 0;
  if (cap && mode !== 'single') {
    const now = all.filter(has).length - out.remove.length;
    if (now + out.add.length > cap) { const refused = out.add.splice(Math.max(0, cap - now)); if (refused.length) out.notes.push(`You can have up to ${cap} role${cap === 1 ? '' : 's'} from this menu. Take one away first to get ${names(refused)}.`); }
  }
  if (full.length) out.notes.push(`${names(full)} ${full.length === 1 ? 'is' : 'are'} full: no more people can take ${full.length === 1 ? 'it' : 'them'} from this menu.`);
  if (stuck.length) out.notes.push(`I cannot change ${names(stuck)}. An admin needs to move my role higher.`);
  if (guarded.length) out.notes.push(`${names(guarded)} ${guarded.length === 1 ? 'has' : 'have'} powerful permissions, so a menu will not hand ${guarded.length === 1 ? 'it' : 'them'} out. An admin needs to take those permissions off, or remove ${guarded.length === 1 ? 'it' : 'them'} from the menu.`);
  return out;
}

/** The menu rule that is not about which roles: the role needed to use it. Returns text for the member, or null. */
function blocked(guild, member, menu) {
  const need = menu.requiredRoleId && guild.roles.cache.get(menu.requiredRoleId);
  if (need && !member.roles.cache.has(need.id)) return `You need the **${need.name}** role to use this menu.`;
  return null;
}

async function run(guild, member, menu, p, reason = 'Role menu') {
  if (p.add.length) await member.roles.add(p.add, reason);
  if (p.remove.length) await member.roles.remove(p.remove, reason);
  if (p.add.length || p.remove.length) require('./botLog').note(guild, 'useRoles', { user: member.user, member, title: 'Role menu used', fields: [...(p.add.length ? [{ name: 'Given', value: p.add.map(r => `<@&${r.id}>`).join(' ') }] : []), ...(p.remove.length ? [{ name: 'Taken back', value: p.remove.map(r => `<@&${r.id}>`).join(' ') }] : [])] });
  // A menu with a time limit starts a timer for each role handed out (getting it again starts it again), and a role given back stops it.
  const expire = Number(menu.expireMin) || 0;
  try {
    if (expire) for (const r of p.add) await timers.set(guild.id, member.id, r.id, 'remove', Date.now() + expire * 60_000, `menu:${menu.id}`);
    for (const r of p.remove) await timers.cancel(guild.id, member.id, r.id, 'remove');
  } catch (err) { log('WARN', 'Could not set a role timer', { guild: guild.name, err }); }
}

/** A menu with role limits needs to know who holds the roles: make sure the members are loaded (once, and only for such menus). */
async function ensureMembers(guild, menu) {
  if (!Object.values(menu.items || {}).some(i => Number(i?.limit) > 0)) return;
  if (guild.members.cache.size < (guild.memberCount || 0)) await guild.members.fetch().catch(() => {});
}

const summary = (p, menu = null) => {
  const expire = Number(menu?.expireMin) || 0;
  return [p.add.length && `Added ${names(p.add)}.`, p.add.length && expire && `${p.add.length === 1 ? 'It runs' : 'They run'} out <t:${Math.floor((Date.now() + expire * 60_000) / 1000)}:R>.`, p.remove.length && `Removed ${names(p.remove)}.`, ...p.notes].filter(Boolean).join(' ') || 'Nothing changed.';
};

/** Take back every role the member holds from this menu (the Clear my roles button). */
function clearPlan(guild, member, menu) {
  const out = { add: [], remove: [], notes: [] };
  if (modeOf(menu) === 'add') return out;
  for (const r of rolesOf(guild, menu)) if (member.roles.cache.has(r.id) && r.editable && !r.managed) out.remove.push(r);
  if (!out.remove.length) out.notes.push('You have none of the roles from this menu.');
  return out;
}

/** A member used a drop-down or a button. Returns true when the interaction was a role menu. */
async function handle(interaction) {
  const id = interaction.customId || '';
  if (!id.startsWith('rolemenu:') || !(interaction.isStringSelectMenu?.() || interaction.isButton?.())) return false;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { guild, member } = interaction;
  const [, menuId, buttonRole] = id.split(':');
  const menu = menus(guild.id).find(m => m.id === menuId);
  if (!menu) { await interaction.editReply({ content: 'This menu has been removed.' }); return true; }
  const why = blocked(guild, member, menu);
  if (why) { await interaction.editReply({ content: why }); return true; }

  const clearing = interaction.isButton?.() && buttonRole === 'clear';
  const picks = interaction.isButton?.() ? [buttonRole] : interaction.values.filter(v => menu.roleIds.includes(v));
  if (!picks.length) { await interaction.editReply({ content: 'Nothing chosen.' }); return true; }
  if (!clearing) await ensureMembers(guild, menu);
  const p = clearing ? clearPlan(guild, member, menu) : plan(guild, member, menu, picks);
  try { await run(guild, member, menu, p); }
  catch (err) {
    log('WARN', 'Role menu could not change roles', { guild: guild.name, err });
    await interaction.editReply({ content: 'I could not change your roles. Ask an admin to check that my role is above these roles.' });
    return true;
  }
  await interaction.editReply({ content: summary(p, menu) });
  return true;
}

/** A reaction was put on a message or taken off it. Returns true when the message is a reaction role menu. */
async function onReaction(reaction, user, added) {
  if (user.bot) return false;
  if (reaction.partial) reaction = await reaction.fetch().catch(() => null);
  const message = reaction?.message; if (!message?.guildId) return false;
  const menu = menus(message.guildId).find(m => m.messageId === message.id && typeOf(m) === 'reactions');
  if (!menu) return false;
  const guild = message.guild || reaction.client.guilds.cache.get(message.guildId);
  const member = await guild.members.fetch(user.id).catch(() => null); if (!member) return true;
  const key = reactionKey(reaction.emoji);
  const hit = reactionRoles(guild, menu).find(x => emojiKey(x.emoji) === key);
  if (!hit) { if (added) await reaction.users.remove(user.id).catch(() => {}); return true; }   // not one of the menu's emoji
  const why = blocked(guild, member, menu);
  if (why) { if (added) { await reaction.users.remove(user.id).catch(() => {}); await user.send({ content: why, components: require('./serverButton').sentFrom(guild) }).catch(() => {}); } return true; }
  if (added) await ensureMembers(guild, menu);
  const p = plan(guild, member, menu, [hit.role.id], added ? 'give' : 'take');
  try {
    await run(guild, member, menu, p, 'Reaction role');
    if (added && modeOf(menu) === 'single') {   // one at a time: their other reactions on the menu go too
      for (const other of message.reactions.cache.values()) if (reactionKey(other.emoji) !== key) await other.users.remove(user.id).catch(() => {});
    }
    if (added && modeOf(menu) === 'remove') await reaction.users.remove(user.id).catch(() => {});
    if (added && p.notes.length) { await reaction.users.remove(user.id).catch(() => {}); await user.send({ content: p.notes.join(' '), components: require('./serverButton').sentFrom(guild) }).catch(() => {}); }
  } catch (err) { log('WARN', 'Reaction role could not change roles', { guild: guild.name, err }); }
  return true;
}

module.exports = {
  MAX_MENUS, MAX_ROLES, MAX_ROLES_OF, PER_SELECT, SORTS, TYPES, MODES, sortOf, rolesOf, fix, clearPlan, limitFor: (guildId) => require('./limits').of(guildId, 'roleMenus'),
  BUTTON_STYLES, menus, saveMenus, newId, problems, build, post, refresh, handle, onReaction, plan, itemOf, typeOf, modeOf, maxRolesFor, cleanEmoji, reactionRoles,
};
