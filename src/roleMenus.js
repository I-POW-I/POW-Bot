/**
 * Role menus: a message where members pick their own roles (pronouns, game pings, colours, notification pings…).
 *
 * Saved per server as
 *   roleMenus: [{ id, channelId, messageId, title, description, colour, type, mode, roleIds: [],
 *                 items: { <roleId>: { label, emoji, description } }, requiredRoleId, maxRoles }]
 *
 * type  'select' a drop-down (the default, and what every older menu is) · 'buttons' one button per role · 'reactions' react to get the role
 * mode  'multi' normal: choosing a role again takes it away · 'single' unique: one role from the menu at a time
 *       'add' add only: members can get roles but not hand them back · 'remove' remove only: choosing a role takes it away
 *
 * Every control carries `rolemenu:<menu id>` (plus `:<role id>` on a button), so a menu keeps working after a restart. A menu can be
 * changed after it is posted: refresh() rewrites the message in place.
 */

const { ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { log } = require('./logger');
const roleGuard = require('./roleGuard');
const looks = require('./ui/looks');

const MAX_MENUS = 5;
const TYPES = { select: 'Drop-down', buttons: 'Buttons', reactions: 'Reactions' };
const MAX_ROLES_OF = { select: 25, buttons: 25, reactions: 20 };
const MAX_ROLES = 25;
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
const maxRolesFor = (type) => MAX_ROLES_OF[type] || MAX_ROLES;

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
  const roles = menu.roleIds.map(id => guild.roles.cache.get(id)).filter(Boolean).slice(0, maxRolesFor(type));
  if (!roles.length) throw Object.assign(new Error('This menu has no roles left: pick at least one role that exists.'), { code: 'NO_ROLES' });   // Discord refuses a drop-down with no options
  const lines = roles.map(r => { const it = itemOf(menu, r); return `${it.emoji ? `${it.emoji} ` : ''}<@&${r.id}>${it.description ? ` · ${it.description}` : ''}`; });
  const hint = { select: { multi: 'Pick any', single: 'Pick one', add: 'Pick any · roles cannot be taken back here', remove: 'Pick the roles to take off' },
    buttons: { multi: 'Press a button to get a role, press again to drop it', single: 'Press a button. You can hold one at a time', add: 'Press a button to get a role', remove: 'Press a button to take a role off' },
    reactions: { multi: 'React to get a role, take your reaction away to drop it', single: 'React to get a role. You can hold one at a time', add: 'React to get a role', remove: 'React to take a role off' } }[type][mode];
  const spec = { title: menu.title, hint, rows: [], blocks: [] };
  if (menu.description) spec.blocks.push({ type: 'text', value: menu.description });
  spec.blocks.push({ type: 'section', name: 'Roles', value: lines.join('\n').slice(0, 1000), bare: true });
  if (type === 'buttons') {
    roles.forEach((r, i) => {
      if (i % 5 === 0) spec.rows.push(new ActionRowBuilder());
      const it = itemOf(menu, r), b = new ButtonBuilder().setCustomId(`rolemenu:${menu.id}:${r.id}`).setLabel(it.label).setStyle(BUTTON_STYLES[menu.buttonColour]?.style ?? ButtonStyle.Secondary);
      if (it.emoji) b.setEmoji(forComponent(it.emoji));
      spec.rows[spec.rows.length - 1].addComponents(b);
    });
  } else if (type !== 'reactions') {
    const select = new StringSelectMenuBuilder().setCustomId(`rolemenu:${menu.id}`).setPlaceholder(mode === 'remove' ? 'Choose roles to take off…' : mode === 'single' ? 'Choose a role…' : 'Choose your roles…')
      .setMinValues(0).setMaxValues(mode === 'single' ? 1 : roles.length)
      .addOptions(roles.map(r => { const it = itemOf(menu, r), o = { label: it.label, value: r.id }; if (it.description) o.description = it.description; if (it.emoji) o.emoji = forComponent(it.emoji); return o; }));
    spec.rows.push(new ActionRowBuilder().addComponents(select));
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

// ── Using a menu ──────────────────────────────────────────────────────────────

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
  const guarded = [], stuck = [];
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
      else if (usable(r)) { out.add.push(r); for (const o of all) if (o.id !== r.id && has(o) && usable(o)) out.remove.push(o); }
    }
  } else {
    for (const r of chosen) {
      if (has(r)) { if (mode === 'multi' && how === 'toggle') { if (usable(r)) out.remove.push(r); } else if (how === 'toggle') out.notes.push(`You already have ${names([r])}.`); }
      else if (usable(r)) out.add.push(r);
    }
  }
  const cap = Number(menu.maxRoles) || 0;
  if (cap && mode !== 'single') {
    const now = all.filter(has).length - out.remove.length;
    if (now + out.add.length > cap) { const refused = out.add.splice(Math.max(0, cap - now)); if (refused.length) out.notes.push(`You can have up to ${cap} role${cap === 1 ? '' : 's'} from this menu. Take one away first to get ${names(refused)}.`); }
  }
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
}

const summary = (p) => [p.add.length && `Added ${names(p.add)}.`, p.remove.length && `Removed ${names(p.remove)}.`, ...p.notes].filter(Boolean).join(' ') || 'Nothing changed.';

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

  const picks = interaction.isButton?.() ? [buttonRole] : interaction.values.filter(v => menu.roleIds.includes(v));
  if (!picks.length) { await interaction.editReply({ content: 'Nothing chosen.' }); return true; }
  const p = plan(guild, member, menu, picks);
  try { await run(guild, member, menu, p); }
  catch (err) {
    log('WARN', 'Role menu could not change roles', { guild: guild.name, err });
    await interaction.editReply({ content: 'I could not change your roles. Ask an admin to check that my role is above these roles.' });
    return true;
  }
  await interaction.editReply({ content: summary(p) });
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
  if (why) { if (added) { await reaction.users.remove(user.id).catch(() => {}); await user.send(why).catch(() => {}); } return true; }
  const p = plan(guild, member, menu, [hit.role.id], added ? 'give' : 'take');
  try {
    await run(guild, member, menu, p, 'Reaction role');
    if (added && modeOf(menu) === 'single') {   // one at a time: their other reactions on the menu go too
      for (const other of message.reactions.cache.values()) if (reactionKey(other.emoji) !== key) await other.users.remove(user.id).catch(() => {});
    }
    if (added && modeOf(menu) === 'remove') await reaction.users.remove(user.id).catch(() => {});
    if (added && p.notes.length) { await reaction.users.remove(user.id).catch(() => {}); await user.send(p.notes.join(' ')).catch(() => {}); }
  } catch (err) { log('WARN', 'Reaction role could not change roles', { guild: guild.name, err }); }
  return true;
}

module.exports = {
  MAX_MENUS, MAX_ROLES, MAX_ROLES_OF, TYPES, MODES, limitFor: (guildId) => require('./limits').of(guildId, 'roleMenus'),
  BUTTON_STYLES, menus, saveMenus, newId, problems, build, post, refresh, handle, onReaction, plan, itemOf, typeOf, modeOf, maxRolesFor, cleanEmoji, reactionRoles,
};
