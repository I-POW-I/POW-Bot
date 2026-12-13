/**
 * /setup > Templates: saving this server and editing a saved template.
 *
 * One summary screen with ticks (roles, channels, bot settings, name, category), a roles screen, a channels screen (by
 * category), and, for a saved template, a way to rename, move, add and take out single items. The same screens are used
 * for a new template and for a saved one.
 *
 * customIds (all setup:templates:<action>[:<arg>]):
 *   bnew, bedit:<id>, bsum, broles, brpage:<n>, brpick, brall, brnone, bchans, bcat, bcpage:<n>, bchpage:<n>, bcpick, bcall, bcnone, bacc,
 *   bnamebtn, bnamemodal, bcategory, bgroups, bsave, bcancel,
 *   bitems, bitempage:<n>, bitem, brename, brenamemodal, bup, bdown, bremove, bremoveyes, badd, baddkind, baddparent, baddgo, baddmodal
 */

const { EmbedBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, ChannelType: T } = require('discord.js');
const kit = require('./setupKit');
const tpl = require('./templates');
const edit = require('./templateEdit');
const K = require('./setupTemplatesKit');

const { BLUE, GREEN, AMBER, noteBad, noteGood } = kit;
const { button, row, clip, plural, input, short } = K;

const ACTIONS = new Set(['bnew', 'bedit', 'bsum', 'broles', 'brpage', 'brpick', 'brall', 'brnone', 'bchans', 'bcat', 'bcpage', 'bchpage', 'bcpick', 'bcall', 'bcnone', 'bacc',
  'bnamebtn', 'bnamemodal', 'bcategory', 'bgroups', 'bsave', 'bcancel', 'bitems', 'bitempage', 'bitem', 'brename', 'brenamemodal', 'bup', 'bdown', 'bremove', 'bremoveyes', 'badd', 'baddkind', 'baddparent', 'baddgo', 'baddmodal']);
const PER = 25;
const isCat = (c) => c.type === T.GuildCategory;
const MARK = { [T.GuildText]: '#', [T.GuildAnnouncement]: '📢', [T.GuildVoice]: '🔊', [T.GuildStageVoice]: '🎤', [T.GuildForum]: '💬', [T.GuildCategory]: '📁' };

// ---------- the state of the builder ----------
/** The roles and channels this server has, as a layout the ticks refer to. Server Booster and bot roles are never offered. */
function baseOf(guild) {
  const layout = tpl.captureLayout(guild, null, { uncapped: true, allowEmpty: true });
  const booster = new Set([...guild.roles.cache.values()].filter(r => r.tags?.premiumSubscriberRole).map(r => r.name));
  return { ...layout, roles: layout.roles.filter(r => !booster.has(r.name)) };
}
function start(guild, d, mode, saved = null) {
  const base = mode === 'edit' ? saved.layout : baseOf(guild);
  d.build = {
    mode, id: saved?.row?.id ?? null, base,
    roles: new Set(base.roles.map(r => r.id)), chans: new Set(base.channels.map(c => c.id)),
    access: true, name: mode === 'edit' ? saved.name : clip(guild.name, 60), desc: mode === 'edit' ? saved.description || '' : '', category: mode === 'edit' ? saved.row.category || null : null,
    groups: null, rolePage: 0, cat: null, catPage: 0, chPage: 0, item: null, itemPage: 0, addKind: 'text', addParent: null,
    available: mode === 'edit' ? [] : tpl.describeSettings(guild, tpl.captureSettings(guild)),
  };
  d.build.groups = d.build.available.map(g => g.id);
  return d.build;
}
const ticked = (b) => ({
  roles: b.base.roles.filter(r => b.roles.has(r.id)).length,
  channels: b.base.channels.filter(c => !isCat(c) && b.chans.has(c.id)).length,
  cats: b.base.channels.filter(c => isCat(c) && (b.chans.has(c.id) || b.base.channels.some(k => k.parent === c.id && b.chans.has(k.id) && !isCat(k)))).length,
});
const totals = (b) => ({ roles: b.base.roles.length, channels: b.base.channels.filter(c => !isCat(c)).length });
/** What will be saved: the ticked part of the base. */
const layoutOf = (b) => edit.pickLayout(b.base, b.roles, b.chans, { access: b.access });

// ---------- summary ----------
function viewSummary(guild, user, d, note) {
  const b = d.build; if (!b) return null;
  const t = ticked(b), all = totals(b), made = layoutOf(b), lost = b.access ? edit.needsRoles(b.base, b.roles, b.chans) : [];
  const edits = b.mode === 'edit';
  const lines = [
    note,
    edits ? 'Change what is in this template. Nothing in your server changes, only the template.' : 'Choose what goes in the template. Everything is ticked to start with. Server Booster and bot roles are never offered, and a template never carries who is in a role or what anyone said.',
    '',
    `**Roles** ${t.roles} of ${all.roles} ticked`,
    `**Channels** ${t.channels} of ${all.channels} ticked, in ${plural(t.cats, 'category', 'categories')}`,
    `**Who can see what** ${b.access ? 'kept for ticked roles' : 'left out, channels are made open to everyone'}`,
    edits ? null : `**Bot settings** ${b.groups.length ? b.available.filter(g => b.groups.includes(g.id)).map(g => g.label).join(', ') : 'none'}${b.available.length ? '' : ' (nothing set up to save)'}`,
    edits ? null : `**Name** ${b.name}${b.desc ? `\n-# ${clip(b.desc, 120)}` : ''}`,
    b.category ? `**Category** ${b.category}` : (edits ? null : '**Category** not chosen yet (Other)'),
    lost.length ? `\n⚠️ ${plural(lost.length, 'channel')} use${lost.length === 1 ? 's' : ''} a role that is not ticked (${clip(lost.slice(0, 4).map(n => `#${n}`).join(', '), 120)}${lost.length > 4 ? '…' : ''}). Those access settings are left out.` : null,
    made.layout.roles.length > tpl.MAX_ROLES || made.layout.channels.length > tpl.MAX_CHANNELS ? `\n⚠️ A template can hold up to ${tpl.MAX_ROLES} roles and ${tpl.MAX_CHANNELS} channels. This is ${made.layout.roles.length} roles and ${made.layout.channels.length} channels, so untick some.` : null,
  ];
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(edits ? `Edit what is in “${clip(b.name, 60)}”` : 'Save this server as a template').setDescription(lines.filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000));
  const components = [];
  if (!edits) {
    components.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:bcategory').setPlaceholder('Category (where it shows in the library)…')
      .addOptions(tpl.CATEGORIES.map(c => ({ label: c, value: c, default: b.category === c })))));
    if (b.available.length) components.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:bgroups').setPlaceholder('Also save these bot settings…').setMinValues(0).setMaxValues(b.available.length)
      .addOptions(b.available.map(g => ({ label: g.label, value: g.id, description: clip(g.desc, 100), default: b.groups.includes(g.id) })))));
  }
  components.push(row(
    button('setup:templates:broles', 'Choose roles…'),
    button('setup:templates:bchans', 'Choose channels…'),
    edits ? button('setup:templates:bitems', 'Change an item…') : button('setup:templates:bnamebtn', 'Name…'),
    edits ? button('setup:templates:badd', 'Add…') : null,
  ));
  components.push(row(button('setup:templates:bsave', edits ? 'Save changes' : 'Save template', ButtonStyle.Success), button('setup:templates:bcancel', 'Cancel')));
  return { embeds: [embed], components };
}

// ---------- roles ----------
const rolesSorted = (b) => [...b.base.roles].sort((a, c) => c.position - a.position);
function viewRoles(guild, user, d, note) {
  const b = d.build, list = rolesSorted(b), pages = Math.max(1, Math.ceil(list.length / PER));
  b.rolePage = Math.min(Math.max(0, b.rolePage), pages - 1);
  const slice = list.slice(b.rolePage * PER, b.rolePage * PER + PER);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Choose roles').setDescription([
    note,
    `${list.filter(r => b.roles.has(r.id)).length} of ${list.length} ticked. Roles are listed from the top. Strong permissions are shown next to the name.`,
    pages > 1 ? `-# Page ${b.rolePage + 1} of ${pages}` : null,
  ].filter(Boolean).join('\n'));
  const components = [];
  if (slice.length) components.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:brpick').setPlaceholder('Tick the roles to include…').setMinValues(0).setMaxValues(slice.length)
    .addOptions(slice.map(r => { const s = K.strongOf(r.permissions); return { label: clip(r.name, 100), value: r.id, description: s ? clip(s, 100) : undefined, default: b.roles.has(r.id) }; }))));
  components.push(row(
    button('setup:templates:brall', 'Tick all'), button('setup:templates:brnone', 'Untick all'),
    pages > 1 ? button(`setup:templates:brpage:${b.rolePage - 1}`, 'Previous', ButtonStyle.Secondary, b.rolePage === 0) : null,
    pages > 1 ? button(`setup:templates:brpage:${b.rolePage + 1}`, 'Next', ButtonStyle.Secondary, b.rolePage >= pages - 1) : null,
    button('setup:templates:bsum', 'Done', ButtonStyle.Primary),
  ));
  return { embeds: [embed], components };
}

// ---------- channels, by category ----------
const NONE = '_none';
function groupsOf(b) {
  const cats = b.base.channels.filter(isCat).sort((a, c) => a.position - c.position);
  const loose = b.base.channels.filter(c => !isCat(c) && !c.parent);
  return [...(loose.length ? [{ id: NONE, name: 'No category', kids: loose.sort((a, c) => a.position - c.position) }] : []),
    ...cats.map(c => ({ id: c.id, name: c.name, kids: b.base.channels.filter(k => k.parent === c.id).sort((a, x) => a.position - x.position) }))];
}
function viewChannels(guild, user, d, note) {
  const b = d.build, groups = groupsOf(b);
  if (!groups.length) return viewSummary(guild, user, d, noteBad('There are no channels to choose from.'));
  if (!b.cat || !groups.some(g => g.id === b.cat)) b.cat = groups[0].id;
  const pages = Math.max(1, Math.ceil(groups.length / PER)), idx = groups.findIndex(g => g.id === b.cat);
  b.catPage = Math.min(Math.max(0, b.catPage), pages - 1);
  const cur = groups[idx], kids = cur.kids, kpages = Math.max(1, Math.ceil(kids.length / PER));
  b.chPage = Math.min(Math.max(0, b.chPage), kpages - 1);
  const slice = kids.slice(b.chPage * PER, b.chPage * PER + PER);
  const on = (c) => b.chans.has(c.id);
  const lost = b.access ? edit.needsRoles(b.base, b.roles, b.chans) : [];
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Choose channels').setDescription([
    note,
    `${b.base.channels.filter(c => !isCat(c) && on(c)).length} of ${b.base.channels.filter(c => !isCat(c)).length} ticked. Pick a category, then tick the channels in it.`,
    '',
    `**${cur.name}** · ${kids.filter(on).length} of ${kids.length} ticked`,
    kids.length ? kids.slice(0, 25).map(c => `${on(c) ? '☑' : '☐'} ${MARK[c.type] || '#'}${c.name}`).join('\n') + (kids.length > 25 ? `\n…and ${kids.length - 25} more (Next channels)` : '') : '*nothing in it*',
    '',
    `Include who can see it: **${b.access ? 'on' : 'off'}**`,
    lost.length ? `⚠️ ${plural(lost.length, 'channel')} ${lost.length === 1 ? 'needs' : 'need'} a role that is not ticked: ${clip(lost.slice(0, 5).map(n => `#${n}`).join(', '), 150)}. Tick the role, or those access settings are left out.` : null,
  ].filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000));
  const catOpts = groups.slice(b.catPage * PER, b.catPage * PER + PER).map(g => ({ label: clip(g.name, 100), value: g.id, description: `${g.kids.filter(on).length} of ${g.kids.length} ticked`, default: g.id === b.cat }));
  const components = [row(new StringSelectMenuBuilder().setCustomId('setup:templates:bcat').setPlaceholder('Category…').addOptions(catOpts))];
  if (slice.length) components.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:bcpick').setPlaceholder('Tick the channels to include…').setMinValues(0).setMaxValues(slice.length)
    .addOptions(slice.map(c => ({ label: clip(`${MARK[c.type] || '#'}${c.name}`, 100), value: c.id, description: c.overwrites.some(o => o.id === '@everyone' && (BigInt(o.deny) & 1024n)) ? 'Hidden from most members' : undefined, default: on(c) })))));
  components.push(row(button('setup:templates:bcall', 'Tick category'), button('setup:templates:bcnone', 'Untick category'), button('setup:templates:bacc', `${b.access ? 'Turn off' : 'Turn on'} who can see it`, b.access ? ButtonStyle.Secondary : ButtonStyle.Success), button('setup:templates:bsum', 'Done', ButtonStyle.Primary)));
  if (pages > 1 || kpages > 1) components.push(row(
    pages > 1 ? button(`setup:templates:bcpage:${b.catPage - 1}`, 'Earlier categories', ButtonStyle.Secondary, b.catPage === 0) : null,
    pages > 1 ? button(`setup:templates:bcpage:${b.catPage + 1}`, 'More categories', ButtonStyle.Secondary, b.catPage >= pages - 1) : null,
    kpages > 1 ? button(`setup:templates:bchpage:${b.chPage - 1}`, 'Previous channels', ButtonStyle.Secondary, b.chPage === 0) : null,
    kpages > 1 ? button(`setup:templates:bchpage:${b.chPage + 1}`, 'Next channels', ButtonStyle.Secondary, b.chPage >= kpages - 1) : null,
  ));
  return { embeds: [embed], components };
}

// ---------- editing single items (a saved template) ----------
/** Everything in the template as one list: roles from the top, then each category with its channels. */
function itemList(b) {
  const x = edit.items(b.base), out = [];
  for (const r of x.roles) out.push({ id: r.id, label: r.name, kind: 'role', note: 'Role' });
  for (const c of x.loose) out.push({ id: c.id, label: `${MARK[c.type] || '#'}${c.name}`, kind: 'channel', note: 'No category' });
  for (const cat of x.cats) { out.push({ id: cat.id, label: `📁 ${cat.name}`, kind: 'channel', note: 'Category' }); for (const c of x.kids(cat.id)) out.push({ id: c.id, label: `${MARK[c.type] || '#'}${c.name}`, kind: 'channel', note: `In ${cat.name}` }); }
  return out;
}
function viewItems(guild, user, d, note) {
  const b = d.build, list = itemList(b), pages = Math.max(1, Math.ceil(list.length / PER));
  b.itemPage = Math.min(Math.max(0, b.itemPage), pages - 1);
  const slice = list.slice(b.itemPage * PER, b.itemPage * PER + PER);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Change an item').setDescription([note, 'Pick a role, category or channel to rename, move or take out of the template.', pages > 1 ? `-# Page ${b.itemPage + 1} of ${pages}` : null].filter(Boolean).join('\n'));
  const components = [];
  if (slice.length) components.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:bitem').setPlaceholder('Choose an item…').addOptions(slice.map(i => ({ label: clip(i.label, 100), value: i.id, description: i.note })))));
  components.push(row(
    pages > 1 ? button(`setup:templates:bitempage:${b.itemPage - 1}`, 'Previous', ButtonStyle.Secondary, b.itemPage === 0) : null,
    pages > 1 ? button(`setup:templates:bitempage:${b.itemPage + 1}`, 'Next', ButtonStyle.Secondary, b.itemPage >= pages - 1) : null,
    button('setup:templates:bsum', 'Back'),
  ));
  return { embeds: [embed], components };
}
function viewItem(guild, user, d, note) {
  const b = d.build, it = itemList(b).find(i => i.id === b.item);
  if (!it) return viewItems(guild, user, d, noteBad('That item is no longer in the template.'));
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(it.label).setDescription([note, `${it.note}${it.kind === 'channel' && it.note === 'Category' ? '. Taking it out takes its channels too.' : ''}`].filter(Boolean).join('\n'));
  return { embeds: [embed], components: [row(button('setup:templates:brename', 'Rename…'), button('setup:templates:bup', 'Move up'), button('setup:templates:bdown', 'Move down'), button('setup:templates:bremove', 'Take it out', ButtonStyle.Danger), button('setup:templates:bitems', 'Back'))] };
}
function viewAdd(guild, user, d, note) {
  const b = d.build, cats = b.base.channels.filter(isCat).sort((a, c) => a.position - c.position);
  const kinds = [['role', 'A role'], ['category', 'A category'], ['text', 'A text channel'], ['voice', 'A voice channel'], ['announcement', 'An announcement channel'], ['stage', 'A stage channel'], ['forum', 'A forum channel']];
  const channel = !['role', 'category'].includes(b.addKind);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Add to the template').setDescription([note, 'Add something by hand. It is only added to the template, not to your server.', channel ? `Goes in: **${cats.find(c => c.id === b.addParent)?.name || 'no category'}**` : null].filter(Boolean).join('\n'));
  const components = [row(new StringSelectMenuBuilder().setCustomId('setup:templates:baddkind').setPlaceholder('What to add…').addOptions(kinds.map(([value, label]) => ({ label, value, default: b.addKind === value }))))];
  if (channel && cats.length) components.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:baddparent').setPlaceholder('Which category…').addOptions([{ label: 'No category', value: NONE, default: !b.addParent }, ...cats.slice(0, 24).map(c => ({ label: clip(c.name, 100), value: c.id, default: b.addParent === c.id }))])));
  components.push(row(button('setup:templates:baddgo', 'Name it…', ButtonStyle.Primary), button('setup:templates:bsum', 'Back')));
  return { embeds: [embed], components };
}

// ---------- doing things ----------
const modal = (id, title, ...rows) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(...rows);

async function save(guild, user, d, interaction) {
  const b = d.build, made = layoutOf(b);
  if (b.mode === 'edit') {
    const res = await tpl.updateLayout(guild, b.id, made.layout, { by: user, note: 'items changed' });
    if (!res.ok) return { error: res.error };
    d.build = null; return { saved: `t_${b.id}`, note: `Saved: ${tpl.countLine(tpl.counts(res.layout))}.${res.template.review === 'pending' ? ' Because it is shared, it goes back to the bot owner for another look.' : ''}` };
  }
  const res = await tpl.save(guild, { name: b.name, description: b.desc, withSettings: b.groups.length > 0, groups: b.groups, layout: made.layout, category: b.category, by: user });
  if (!res.ok) return { error: res.error };
  d.build = null;
  return { saved: `t_${res.template.id}`, note: `Saved: ${tpl.countLine(tpl.counts(res.layout))}${res.settings ? ', with bot settings' : ''}. It is private to this server.` };
}

/** Handles the builder's actions. Returns true when the action was one of ours. `go` is the router's view helpers. */
async function handle(interaction, { guild, by, action, arg, d, go }) {
  if (!ACTIONS.has(action)) return false;
  if (!K.can(interaction, 'save')) { await go.show(K.notAllowed('save')); return true; }
  const view = (fn, note) => go.show(fn(guild, by, d, note));
  const needBuild = () => { if (d.build) return true; go.home(noteBad('That was closed after a while. Start again.')); return false; };

  if (action === 'bnew') {
    const cap = require('./limits').of(guild.id, 'templates');
    if ((await tpl.countOf(guild.id)) >= cap) { await go.home(noteBad(`This server has already saved ${cap} templates. Delete one first.`)); return true; }
    start(guild, d, 'new'); await view(viewSummary); return true;
  }
  if (action === 'bedit') {
    const t = await K.find(guild, `t_${arg}`, by);
    if (!t || t.error || t.kind !== 'own') { await go.home(noteBad('That template no longer exists.')); return true; }
    start(guild, d, 'edit', t); await view(viewSummary); return true;
  }
  if (!needBuild()) return true;
  const b = d.build;

  switch (action) {
    case 'bsum': await view(viewSummary); return true;
    case 'bcancel': { const was = b.mode === 'edit' ? `t_${b.id}` : null; d.build = null; await (was ? go.one(was) : go.home()); return true; }

    case 'broles': await view(viewRoles); return true;
    case 'brpage': b.rolePage = Number(arg) || 0; await view(viewRoles); return true;
    case 'brpick': {
      const list = rolesSorted(b), slice = list.slice(b.rolePage * PER, b.rolePage * PER + PER);
      for (const r of slice) b.roles.delete(r.id);
      for (const id of interaction.values) if (slice.some(r => r.id === id)) b.roles.add(id);
      await view(viewRoles); return true;
    }
    case 'brall': b.base.roles.forEach(r => b.roles.add(r.id)); await view(viewRoles); return true;
    case 'brnone': b.roles.clear(); await view(viewRoles); return true;

    case 'bchans': await view(viewChannels); return true;
    case 'bcat': b.cat = interaction.values[0]; b.chPage = 0; await view(viewChannels); return true;
    case 'bcpage': b.catPage = Number(arg) || 0; await view(viewChannels); return true;
    case 'bchpage': b.chPage = Number(arg) || 0; await view(viewChannels); return true;
    case 'bcpick': {
      const g = groupsOf(b).find(x => x.id === b.cat); if (!g) { await view(viewChannels); return true; }
      const slice = g.kids.slice(b.chPage * PER, b.chPage * PER + PER);
      for (const c of slice) b.chans.delete(c.id);
      for (const id of interaction.values) if (slice.some(c => c.id === id)) b.chans.add(id);
      await view(viewChannels); return true;
    }
    case 'bcall': case 'bcnone': {
      const g = groupsOf(b).find(x => x.id === b.cat);
      if (g) { for (const c of g.kids) (action === 'bcall' ? b.chans.add(c.id) : b.chans.delete(c.id)); if (g.id !== NONE) (action === 'bcall' ? b.chans.add(g.id) : b.chans.delete(g.id)); }
      await view(viewChannels); return true;
    }
    case 'bacc': b.access = !b.access; await view(viewChannels); return true;

    case 'bnamebtn': await interaction.showModal(K.nameModal(ModalBuilder, 'setup:templates:bnamemodal', 'Name the template', b.name, b.desc)); return true;
    case 'bnamemodal': {
      const name = tpl.cleanName(interaction.fields.getTextInputValue('name'));
      if (!name) { await view(viewSummary, noteBad('Give the template a name.')); return true; }
      b.name = name; b.desc = tpl.cleanDesc(interaction.fields.getTextInputValue('desc')) || ''; await view(viewSummary); return true;
    }
    case 'bcategory': b.category = tpl.cleanCategory(interaction.values[0]); await view(viewSummary); return true;
    case 'bgroups': b.groups = interaction.values; await view(viewSummary); return true;

    case 'bsave': {
      const res = await save(guild, by, d, interaction);
      if (res.error) { await view(viewSummary, noteBad(res.error)); return true; }
      await go.one(res.saved, noteGood(res.note)); return true;
    }

    // ----- editing items -----
    case 'bitems': await view(viewItems); return true;
    case 'bitempage': b.itemPage = Number(arg) || 0; await view(viewItems); return true;
    case 'bitem': b.item = interaction.values[0]; await view(viewItem); return true;
    case 'brename': {
      const it = itemList(b).find(i => i.id === b.item); if (!it) { await view(viewItems); return true; }
      const cur = b.base.roles.find(r => r.id === b.item)?.name || b.base.channels.find(c => c.id === b.item)?.name || '';
      await interaction.showModal(modal('setup:templates:brenamemodal', 'Rename', input('name', 'New name', short, { value: cur, max: 100 }))); return true;
    }
    case 'brenamemodal': {
      const res = edit.rename(b.base, b.item, interaction.fields.getTextInputValue('name'));
      if (res.ok) b.base = res.layout;
      await view(viewItem, res.ok ? noteGood('Renamed.') : noteBad(res.error)); return true;
    }
    case 'bup': case 'bdown': {
      const res = edit.move(b.base, b.item, action === 'bup' ? 'up' : 'down');
      if (res.ok) b.base = res.layout;
      await view(viewItem, res.ok ? noteGood('Moved.') : noteBad(res.error)); return true;
    }
    case 'bremove': {
      const it = itemList(b).find(i => i.id === b.item); if (!it) { await view(viewItems); return true; }
      await go.show(K.confirmView('Take it out of the template?', `**${it.label}** is taken out of the template${it.note === 'Category' ? ', together with the channels in it' : ''}. Your server is not touched. Nothing changes until you press Save changes.`, 'setup:templates:bremoveyes', 'Take it out', 'setup:templates:bitem', ButtonStyle.Danger));
      return true;
    }
    case 'bremoveyes': {
      const res = edit.remove(b.base, b.item, { allowEmpty: false });
      if (res.ok) { b.base = res.layout; b.roles.delete(b.item); b.chans.delete(b.item); b.item = null; await view(viewItems, noteGood('Taken out. It is gone for good once you save.')); }
      else await view(viewItem, noteBad(res.error));
      return true;
    }

    // ----- adding by hand -----
    case 'badd': await view(viewAdd); return true;
    case 'baddkind': b.addKind = interaction.values[0]; await view(viewAdd); return true;
    case 'baddparent': b.addParent = interaction.values[0] === NONE ? null : interaction.values[0]; await view(viewAdd); return true;
    case 'baddgo': await interaction.showModal(modal('setup:templates:baddmodal', 'Name it', input('name', 'Name', short, { max: 100 }))); return true;
    case 'baddmodal': {
      const kind = b.addKind === 'role' ? 'role' : b.addKind === 'category' ? 'category' : 'channel';
      const res = edit.add(b.base, { kind, name: interaction.fields.getTextInputValue('name'), type: b.addKind, parent: b.addParent });
      if (res.ok) {
        const before = new Set([...b.base.roles.map(r => r.id), ...b.base.channels.map(c => c.id)]);
        b.base = res.layout;
        for (const r of b.base.roles) if (!before.has(r.id)) b.roles.add(r.id);
        for (const c of b.base.channels) if (!before.has(c.id)) b.chans.add(c.id);
      }
      await view(viewAdd, res.ok ? noteGood('Added. Add another, or go back.') : noteBad(res.error)); return true;
    }
  }
  return false;
}

module.exports = { ACTIONS, handle, start, baseOf, layoutOf, viewSummary, viewRoles, viewChannels, ticked };
