/**
 * Editing a saved template without touching any server: rename an item, take it out, move it up or down, or add a channel,
 * category or role by hand. Each function takes a layout (see templates.js) and returns a new one; nothing is stored here.
 */

const { ChannelType: T } = require('discord.js');
const tpl = require('./templates');

const clone = (l) => JSON.parse(JSON.stringify(l));
const nextId = (list, prefix) => { let n = 1; const used = new Set(list.map(x => x.id)); while (used.has(`${prefix}${n}`)) n++; return `${prefix}${n}`; };
const kindOf = (layout, id) => (layout.roles.some(r => r.id === id) ? 'role' : layout.channels.some(c => c.id === id) ? 'channel' : null);
const isCategory = (c) => c.type === T.GuildCategory;
const TYPES = { text: T.GuildText, voice: T.GuildVoice, announcement: T.GuildAnnouncement, stage: T.GuildStageVoice, forum: T.GuildForum };

/** Channel names are lowercase with dashes in Discord; voice channels, categories and roles keep what was typed. */
function cleanName(type, name) {
  const n = tpl.clip(name, 100);
  return type === T.GuildText || type === T.GuildAnnouncement || type === T.GuildForum ? n.toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '').replace(/-+/g, '-').replace(/^-|-$/g, '') : n;
}

function rename(layout, id, name) {
  const l = clone(layout), kind = kindOf(l, id);
  if (kind === 'role') { const r = l.roles.find(x => x.id === id), n = tpl.clip(name, 100); if (!n || /^@(everyone|here)$/i.test(n)) return { ok: false, error: 'Give it a name.' }; r.name = n; }
  else if (kind === 'channel') { const c = l.channels.find(x => x.id === id), n = cleanName(c.type, name); if (!n) return { ok: false, error: 'Give it a name.' }; c.name = n; }
  else return { ok: false, error: 'That item is no longer in the template.' };
  return { ok: true, layout: l };
}

/** Take an item out. A category goes with the channels in it. */
function remove(layout, id, { allowEmpty = false } = {}) {
  const l = clone(layout), kind = kindOf(l, id);
  if (kind === 'role') l.roles = l.roles.filter(r => r.id !== id);
  else if (kind === 'channel') { const c = l.channels.find(x => x.id === id); l.channels = l.channels.filter(x => x.id !== id && !(isCategory(c) && x.parent === id)); }
  else return { ok: false, error: 'That item is no longer in the template.' };
  if (!l.roles.length && !l.channels.length && !allowEmpty) return { ok: false, error: 'A template needs at least one role or channel.' };
  return { ok: true, layout: l };
}

/** Move an item one place up or down among the items beside it (the same category, or the categories, or the roles). */
function move(layout, id, dir) {
  const l = clone(layout), kind = kindOf(l, id);
  if (kind === 'role') {
    const list = [...l.roles].sort((a, b) => a.position - b.position);
    list.forEach((r, k) => { r.position = k + 1; });
    const i = list.findIndex(r => r.id === id), j = i + (dir === 'up' ? 1 : -1);   // roles: a higher position is higher in the list
    if (j < 0 || j >= list.length) return { ok: false, error: 'It is already there.' };
    [list[i].position, list[j].position] = [list[j].position, list[i].position];
    return { ok: true, layout: l };
  }
  if (kind !== 'channel') return { ok: false, error: 'That item is no longer in the template.' };
  const c = l.channels.find(x => x.id === id);
  const sib = l.channels.filter(x => isCategory(c) ? isCategory(x) : x.parent === c.parent && !isCategory(x)).sort((a, b) => a.position - b.position);
  sib.forEach((x, k) => { x.position = k; });
  const i = sib.indexOf(c), j = i + (dir === 'up' ? -1 : 1);
  if (j < 0 || j >= sib.length) return { ok: false, error: 'It is already there.' };
  [sib[i].position, sib[j].position] = [sib[j].position, sib[i].position];
  return { ok: true, layout: l };
}

/** Add a channel (to a category, or loose), a category or a role. */
function add(layout, { kind, name, type = 'text', parent = null }) {
  const l = clone(layout);
  if (kind === 'role') {
    const n = tpl.clip(name, 100); if (!n || /^@(everyone|here)$/i.test(n)) return { ok: false, error: 'Give the role a name.' };
    if (l.roles.some(r => r.name.toLowerCase() === n.toLowerCase())) return { ok: false, error: 'The template already has a role with that name.' };
    l.roles.push({ id: nextId(l.roles, 'r'), name: n, colour: 0, hoist: false, mentionable: false, permissions: '0', position: Math.max(0, ...l.roles.map(r => r.position)) + 1 });
    return { ok: true, layout: l };
  }
  const t = kind === 'category' ? T.GuildCategory : TYPES[type]; if (t === undefined) return { ok: false, error: 'Choose what kind of channel.' };
  const n = cleanName(t, name); if (!n) return { ok: false, error: 'Give it a name.' };
  if (parent && !l.channels.some(c => c.id === parent && isCategory(c))) return { ok: false, error: 'That category is no longer in the template.' };
  const inside = l.channels.filter(c => (kind === 'category' ? isCategory(c) : c.parent === (parent || null) && !isCategory(c)));
  if (inside.some(c => c.name.toLowerCase() === n.toLowerCase() && c.type === t)) return { ok: false, error: 'It already has one with that name.' };
  l.channels.push({ id: nextId(l.channels, 'c'), name: n, type: t, parent: kind === 'category' ? null : parent || null, position: Math.max(-1, ...inside.map(c => c.position)) + 1, topic: null, nsfw: false, slow: 0, bitrate: null, limit: null, overwrites: [] });
  return { ok: true, layout: l };
}

/** A layout sorted for showing: categories with their channels, channels with no category, and roles from the top. */
function items(layout) {
  const cats = layout.channels.filter(isCategory).sort((a, b) => a.position - b.position);
  const kids = (id) => layout.channels.filter(c => c.parent === id && !isCategory(c)).sort((a, b) => a.position - b.position);
  const loose = layout.channels.filter(c => !c.parent && !isCategory(c)).sort((a, b) => a.position - b.position);
  return { cats, kids, loose, roles: [...layout.roles].sort((a, b) => b.position - a.position) };
}

/**
 * The part of a layout that is ticked. A category stays when it or a channel in it is ticked. With access off, nobody's
 * "who can see it" settings are kept; with it on, settings that name a role that is not ticked are dropped from that channel.
 * Returns { layout, lost: [channel names whose access needed an unticked role] }.
 */
function pickLayout(layout, roleIds, channelIds, { access = true } = {}) {
  const l = clone(layout), keepRole = new Set(roleIds), lost = [];
  const kept = new Set(l.channels.filter(c => channelIds.has(c.id) && !isCategory(c)).map(c => c.id));
  const cats = new Set(l.channels.filter(c => kept.has(c.id) && c.parent).map(c => c.parent));
  l.roles = l.roles.filter(r => keepRole.has(r.id));
  l.channels = l.channels.filter(c => kept.has(c.id) || (isCategory(c) && (channelIds.has(c.id) || cats.has(c.id))));
  for (const c of l.channels) {
    if (!access) { c.overwrites = []; continue; }
    const before = c.overwrites.length;
    c.overwrites = c.overwrites.filter(o => o.id === '@everyone' || keepRole.has(o.id));
    if (c.overwrites.length < before) lost.push(c.name);
  }
  return { layout: l, lost };
}
/** Channels whose access settings name a role that is not ticked (shown as a warning on the channel screen). */
function needsRoles(layout, roleIds, channelIds) {
  const keepRole = new Set(roleIds), out = [];
  for (const c of layout.channels) if (channelIds.has(c.id) && c.overwrites.some(o => o.id !== '@everyone' && !keepRole.has(o.id))) out.push(c.name);
  return out;
}

module.exports = { rename, remove, move, add, items, cleanName, pickLayout, needsRoles, TYPES };
