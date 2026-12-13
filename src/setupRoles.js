/**
 * /setup > Role menus: make a message where members choose their own roles, and change it afterwards.
 *
 * A menu is a drop-down, a row of buttons or a set of reactions, in one of four modes (normal, unique, add only, remove only).
 * Each role can have its own label, emoji, description and a limit on how many people can hold it. A menu can need a role to use it, cap how many
 * roles a member can hold from it, make the roles run out after a time, show a Clear my roles button and sort its roles. A drop-down menu can hold more
 * than 25 roles (a drop-down for each 25: the role picker works in pages of 25). Everything stays editable after posting: Save changes rewrites the posted message in place.
 * The draft lives in memory only until it is posted or saved.
 *
 * customIds: setup:roles[:new|newmodal|preset|dr|dc|dreq|dt|dm|dtext|dtextmodal|dlimit|dlimitmodal|di|dimodal|dlook|dbanner|dbtn|dpost|dsave|dcancel|
 *                        dpg|dexp|dexpmodal|dsort|dclear|open|edit|repost|fix|delete|delete_yes[:<menu id or role id>]]
 */

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const kit = require('./setupKit');
const menus = require('./roleMenus');
const { audit } = require('./diagnostics');
const { log } = require('./logger');
const expiry = require('./expiry');
const looks = require('./ui/looks');
const timers = require('./roleTimers');
const { duration } = require('./duration');

const { BLUE, chan, noteBad, noteGood, backButton, channelSelect, missingIn, respond, screen, bar } = kit;

kit.helpFor('roles', 'A role menu is a message where members choose their own roles. It can be a drop-down, a row of buttons or a set of reactions, in one of four modes: normal, unique, add only or remove only.\n\nEach role can have its own label, emoji, description and a limit on how many people can hold it. A menu can need a role to use it, cap how many roles a member can hold, make the roles run out after a time, show a Clear my roles button and sort its roles.\n\nEverything stays editable after posting: Save changes rewrites the posted message in place. The draft lives in memory only until it is posted or saved.');
const PAGES = ['roles'];
const owns = (page) => PAGES.includes(page);

const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const frame = (title, description) => new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Role menus' }).setTitle(title).setDescription(description);
const clip = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
const input = (id, label, o = {}) => row(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(o.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
  .setRequired(!!o.required).setMaxLength(o.max || 100).setValue(o.value || '').setPlaceholder(o.placeholder || ''));

const drafts = new Map();                       // "guild:user" → draft
expiry.track('setupRoles.drafts', drafts, { max: 200 });   // an abandoned draft is never cleared otherwise
const key = (guild, user) => `${guild.id}:${user.id}`;

const TYPE_ORDER = ['select', 'buttons', 'reactions'], MODE_ORDER = ['multi', 'single', 'add', 'remove'];
const PRESETS = {
  pings:   { label: 'Notification pings', title: 'Pick your pings', description: 'Choose what you want to hear about. Change it whenever you like.', type: 'buttons', mode: 'multi' },
  colours: { label: 'Colour roles',       title: 'Pick a colour', description: 'Choose a colour for your name. You can only wear one at a time.', type: 'select', mode: 'single' },
  pronouns: { label: 'Pronouns',          title: 'Pronouns', description: 'Pick the ones that fit you.', type: 'select', mode: 'multi' },
  games:   { label: 'Games',              title: 'What do you play?', description: 'Pick your games and find people to play with.', type: 'buttons', mode: 'multi' },
};

/** Role pickers hold 25 roles, so a long menu is picked in pages of 25. */
const PAGE = 25;
const pageCount = (d) => Math.max(1, Math.min(Math.ceil(menus.maxRolesFor(d.type) / PAGE), Math.floor(d.roleIds.length / PAGE) + 1));
const hex = (n) => (Number.isInteger(n) ? n.toString(16).padStart(6, '0').toUpperCase() : '');
const describeMenu = (m) => `${menus.TYPES[menus.typeOf(m)]} · ${menus.MODES[menus.modeOf(m)].label}`;

function viewRoles(guild, user, note) {
  const list = menus.menus(guild.id);
  const embed = screen({
    section: 'Role menus', title: 'Role menus', state: list.length ? 'on' : 'off', note,
    intro: 'A message where members choose their own roles: pronouns, game pings, colours, anything. Make it a drop-down, buttons or reactions.',
    fields: [['Menus', list.length ? list.map(m => `**${m.title}** in ${chan(m.channelId)}: ${m.roleIds.length} roles · ${describeMenu(m)}`).join('\n').slice(0, 1000) : 'No menus yet'], ['Good to know', 'My role has to be above the roles a menu hands out.']],
  });
  const components = [];
  if (list.length) components.push(row(new StringSelectMenuBuilder().setCustomId('setup:roles:open').setPlaceholder('Open a menu…').addOptions(list.map(m => ({ label: m.title.slice(0, 100), value: m.id, description: `${describeMenu(m)} · ${m.roleIds.length} roles` })))));
  components.push(row(new StringSelectMenuBuilder().setCustomId('setup:roles:preset').setPlaceholder('Start from an example…').addOptions(Object.entries(PRESETS).map(([k, p]) => ({ label: p.label, value: k, description: `${menus.TYPES[p.type]} · ${menus.MODES[p.mode].label}` })))));
  components.push(bar({ extra: [btn('setup:roles:new', 'New menu', ButtonStyle.Primary, list.length >= menus.limitFor(guild.id))], help: 'roles' }));
  return { embeds: [embed], components };
}
const VIEWS = { roles: (guild, user, note) => viewRoles(guild, user, note) };

/** A draft made from a saved menu, so it can be changed and then saved back. */
const draftOf = (m) => ({ editing: m.id, title: m.title, description: m.description || '', colour: m.colour ?? null, type: menus.typeOf(m), mode: menus.modeOf(m),
  roleIds: [...m.roleIds], items: JSON.parse(JSON.stringify(m.items || {})), channelId: m.channelId, requiredRoleId: m.requiredRoleId || null, maxRoles: m.maxRoles || 0,
  style: looks.norm(m.look?.style) || 'embed', banner: m.look ? m.look.banner !== false : false, buttonColour: m.buttonColour || 'grey',
  expireMin: m.expireMin || 0, clearButton: m.clearButton === true, sort: menus.sortOf(m), page: 0 });
const blankDraft = (o = {}) => ({ editing: null, title: 'Pick your roles', description: '', colour: null, type: 'select', mode: 'multi', roleIds: [], items: {}, channelId: null, requiredRoleId: null, maxRoles: 0, style: 'fields', banner: true, buttonColour: 'grey', expireMin: 0, clearButton: false, sort: 'chosen', page: 0, ...o });

function viewDraft(guild, user, note) {
  const d = drafts.get(key(guild, user));
  if (!d) return viewRoles(guild, user, noteBad('That draft expired. Start again.'));
  const cap = menus.maxRolesFor(d.type), pages = pageCount(d), page = Math.min(d.page || 0, pages - 1);
  const roleLines = d.roleIds.map(id => { const r = guild.roles.cache.get(id), i = d.items[id] || {}; return `${i.emoji ? `${i.emoji} ` : ''}<@&${id}>${i.label ? ` as “${i.label}”` : ''}${i.description ? ` · ${clip(i.description, 40)}` : ''}`; });
  const lines = [note, `**Title:** ${d.title}`, d.description ? `**Text:** ${clip(d.description, 300)}` : null,
    `**Roles (${d.roleIds.length}/${cap}):**${roleLines.length ? `\n${roleLines.join('\n')}` : ' *choose below*'}`,
    `**Shown as:** ${menus.TYPES[d.type]}`, `**Mode:** ${menus.MODES[d.mode].label}: ${menus.MODES[d.mode].desc}`,
    `**Format:** ${looks.STYLES[d.style] || looks.STYLES.embed}${d.style === 'fields' || d.style === 'container' ? (d.banner ? ' with a banner image' : ' without a banner image') : ''}`,
    d.type === 'buttons' ? `**Button colour:** ${menus.BUTTON_STYLES[d.buttonColour]?.label || 'Grey'}` : null,
    d.colour != null ? `**Colour:** #${hex(d.colour)}` : null,
    d.requiredRoleId ? `**Needs the role:** <@&${d.requiredRoleId}>` : null, d.maxRoles ? `**Most roles one member can hold from it:** ${d.maxRoles}` : null,
    d.expireMin ? `**Roles run out after:** ${duration(d.expireMin * 60_000)}` : null, d.clearButton && d.mode !== 'add' && d.type !== 'reactions' ? '**Clear my roles button:** on' : null, d.sort !== 'chosen' ? `**Order:** ${menus.SORTS[d.sort]}` : null,
    `**Channel:** ${chan(d.channelId)}`].filter(Boolean).join('\n');
  const pageRoles = d.roleIds.slice(page * PAGE, (page + 1) * PAGE);
  const rs = new RoleSelectMenuBuilder().setCustomId('setup:roles:dr').setPlaceholder(pages > 1 ? `Roles, page ${page + 1} of ${pages} (up to ${PAGE} on a page)` : `Roles members can pick (up to ${cap})`).setMinValues(pages > 1 ? 0 : 1).setMaxValues(Math.min(cap, PAGE));
  if (pageRoles.length) rs.setDefaultRoles(pageRoles);
  let second;
  if (d.editing) {
    const req = new RoleSelectMenuBuilder().setCustomId('setup:roles:dreq').setPlaceholder('Only members with this role can use it (optional)').setMinValues(0).setMaxValues(1);
    if (d.requiredRoleId) req.setDefaultRoles([d.requiredRoleId]);
    second = row(req);
  } else second = channelSelect('setup:roles:dc', 'Channel to post it in', d.channelId);
  return { embeds: [frame(d.editing ? 'Change role menu' : 'New role menu', lines)], components: [
    row(rs), second,
    row(btn('setup:roles:dt', `Shown as: ${menus.TYPES[d.type]}`), btn('setup:roles:dm', `Mode: ${menus.MODES[d.mode].label}`), btn('setup:roles:dtext', 'Text and colour…'), btn('setup:roles:di', 'Role details…', ButtonStyle.Secondary, !d.roleIds.length), btn('setup:roles:dlimit', 'Limit…')),
    row(d.editing ? btn('setup:roles:dsave', 'Save changes', ButtonStyle.Success, !d.roleIds.length) : btn('setup:roles:dpost', 'Post menu', ButtonStyle.Success, !d.roleIds.length || !d.channelId),
      btn('setup:roles:dlook', `Format: ${looks.STYLES[d.style] || looks.STYLES.embed}`), btn('setup:roles:dbtn', `Buttons: ${menus.BUTTON_STYLES[d.buttonColour]?.label || 'Grey'}`, menus.BUTTON_STYLES[d.buttonColour]?.style ?? ButtonStyle.Secondary, d.type !== 'buttons'), btn('setup:roles:dbanner', `Banner image: ${d.banner ? 'on' : 'off'}`, ButtonStyle.Secondary, !['fields', 'container'].includes(d.style)), btn('setup:roles:dcancel', 'Cancel', ButtonStyle.Danger)),
    row(btn('setup:roles:dexp', d.expireMin ? `Roles run out: ${duration(d.expireMin * 60_000)}` : 'Timed roles…'), btn('setup:roles:dsort', `Order: ${menus.SORTS[d.sort]}`, ButtonStyle.Secondary, d.type === 'reactions'),
      btn('setup:roles:dclear', `${d.clearButton ? 'Turn off' : 'Turn on'} clear my roles`, d.clearButton ? ButtonStyle.Secondary : ButtonStyle.Success, d.type === 'reactions' || d.mode === 'add'), ...(cap > PAGE ? [btn('setup:roles:dpg', `Role page ${page + 1} of ${pages}`)] : [])),
  ] };
}

function viewMenu(guild, menu, note) {
  const lines = [note, `**Channel:** ${chan(menu.channelId)}`, `**Shown as:** ${describeMenu(menu)}`, `**Format:** ${looks.STYLES[looks.norm(menu.look?.style)] || looks.STYLES.embed}`, `**Roles:** ${menu.roleIds.map(id => `<@&${id}>`).join(' ')}`,
    menu.requiredRoleId ? `**Needs the role:** <@&${menu.requiredRoleId}>` : null, menu.maxRoles ? `**Most roles one member can hold from it:** ${menu.maxRoles}` : null,
    menu.expireMin ? `**Roles run out after:** ${duration(menu.expireMin * 60_000)}` : null, menu.clearButton ? '**Clear my roles button:** on' : null, menus.sortOf(menu) !== 'chosen' ? `**Order:** ${menus.SORTS[menus.sortOf(menu)]}` : null,
    menu.messageId ? `[Open the message](https://discord.com/channels/${guild.id}/${menu.channelId}/${menu.messageId})` : null].filter(Boolean).join('\n');
  return { embeds: [frame(menu.title, lines)], components: [row(btn(`setup:roles:edit:${menu.id}`, 'Change it', ButtonStyle.Primary), btn(`setup:roles:repost:${menu.id}`, 'Post again'), btn(`setup:roles:fix:${menu.id}`, 'Check and fix'), btn(`setup:roles:delete:${menu.id}`, 'Remove menu', ButtonStyle.Danger), backButton('roles'))] };
}

/** What stops this draft being posted or saved, or null. */
function trouble(guild, d) {
  if (!d.roleIds.length) return 'Choose at least one role first.';
  if (d.roleIds.length > menus.maxRolesFor(d.type)) return `${menus.TYPES[d.type]} menus hold up to ${menus.maxRolesFor(d.type)} roles. Take some off, or change how it is shown.`;
  if (d.type === 'reactions') { const none = d.roleIds.filter(id => !menus.cleanEmoji(d.items[id]?.emoji)); if (none.length) return `A reaction menu needs an emoji for every role. Missing for ${none.map(id => `<@&${id}>`).join(' ')}. Use Role details.`; }
  const bad = menus.problems(guild, d.roleIds); if (bad.length) return bad.join('. ');
  return null;
}

const toMenu = (d, base) => ({ ...base, title: d.title, description: d.description, colour: d.colour, type: d.type, mode: d.mode, roleIds: d.roleIds,
  items: Object.fromEntries(d.roleIds.filter(id => d.items[id]).map(id => [id, d.items[id]])), requiredRoleId: d.requiredRoleId || null, maxRoles: d.maxRoles || 0,
  buttonColour: menus.BUTTON_STYLES[d.buttonColour] ? d.buttonColour : 'grey', expireMin: d.expireMin || 0, clearButton: d.clearButton === true, sort: menus.SORTS[d.sort] ? d.sort : 'chosen',
  look: { style: looks.norm(d.style) || 'embed', banner: d.banner !== false } });

async function handle(interaction, { guild, by, action, arg }) {
  const k = key(guild, by), done = (a, d) => audit({ action: `Setup: ${a}`, actor: by, guild, details: d });
  const show = (note) => respond(interaction, viewRoles(guild, by, note));
  const draft = () => drafts.get(k);
  const again = (note) => respond(interaction, viewDraft(guild, by, note));
  if (!action) return show();

  if (action === 'new') {
    return interaction.showModal(new ModalBuilder().setCustomId('setup:roles:newmodal').setTitle('New role menu').addComponents(
      input('title', 'Title', { required: true, placeholder: 'Pick your roles' }),
      input('text', 'Text under the title (optional)', { long: true, max: 500 })));
  }
  if (action === 'newmodal') {
    drafts.set(k, blankDraft({ title: interaction.fields.getTextInputValue('title').trim(), description: interaction.fields.getTextInputValue('text').trim() }));
    return again();
  }
  if (action === 'preset') {
    const p = PRESETS[interaction.values?.[0]]; if (!p) return show(noteBad('That example does not exist.'));
    drafts.set(k, blankDraft({ title: p.title, description: p.description, type: p.type, mode: p.mode }));
    return again();
  }
  if (action === 'dcancel') { drafts.delete(k); return show(); }

  if (draft()) {
    const d = draft();
    if (action === 'dr') {
      const page = Math.min(d.page || 0, pageCount(d) - 1), others = new Set([...d.roleIds.slice(0, page * PAGE), ...d.roleIds.slice((page + 1) * PAGE)]);
      d.roleIds = [...d.roleIds.slice(0, page * PAGE), ...interaction.values.filter(id => !others.has(id)), ...d.roleIds.slice((page + 1) * PAGE)].slice(0, menus.maxRolesFor(d.type));
      d.page = Math.min(page, pageCount(d) - 1);
      for (const id of Object.keys(d.items)) if (!d.roleIds.includes(id)) delete d.items[id];
      const bad = menus.problems(guild, d.roleIds); return again(bad.length ? noteBad(bad.join('. ')) : null);
    }
    if (action === 'dc') {
      const channel = interaction.channels.first(), missing = channel ? missingIn(channel, guild) : [];
      if (missing.length) return again(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
      d.channelId = channel?.id || null; return again();
    }
    if (action === 'dpg') { d.page = ((d.page || 0) + 1) % pageCount(d); return again(); }
    if (action === 'dsort') { const order = Object.keys(menus.SORTS); d.sort = order[(order.indexOf(d.sort) + 1) % order.length]; return again(); }
    if (action === 'dclear') { d.clearButton = !d.clearButton; return again(); }
    if (action === 'dexp') {
      return interaction.showModal(new ModalBuilder().setCustomId('setup:roles:dexpmodal').setTitle('Timed roles').addComponents(
        input('time', 'Roles last (like 7d or 12h, empty = for good)', { max: 12, value: d.expireMin ? duration(d.expireMin * 60_000, { short: true }).replace(/\s+/g, '') : '', placeholder: 'Empty: the roles stay until taken away' })));
    }
    if (action === 'dexpmodal') {
      const v = interaction.fields.getTextInputValue('time').trim();
      if (!v) d.expireMin = 0;
      else { const ms = require('./moderation').parseDuration(v); if (!ms || ms < 5 * 60_000 || ms > 365 * 86_400_000) return again(noteBad('Use a time between 5 minutes and 365 days, like 12h or 7d. Leave it empty for roles that stay.')); d.expireMin = Math.round(ms / 60_000); }
      return again(d.expireMin ? noteGood(`Roles from this menu run out after ${duration(d.expireMin * 60_000)}. Getting a role again starts the time again.`) : null);
    }
    if (action === 'dreq') { d.requiredRoleId = interaction.values?.[0] || null; return again(); }
    if (action === 'dt') { d.type = TYPE_ORDER[(TYPE_ORDER.indexOf(d.type) + 1) % TYPE_ORDER.length]; return again(d.roleIds.length > menus.maxRolesFor(d.type) ? noteBad(`${menus.TYPES[d.type]} menus hold up to ${menus.maxRolesFor(d.type)} roles.`) : null); }
    if (action === 'dlook') { const order = Object.keys(looks.STYLES); d.style = order[(order.indexOf(d.style) + 1) % order.length]; return again(); }
    if (action === 'dbtn') { const order = Object.keys(menus.BUTTON_STYLES); d.buttonColour = order[(order.indexOf(d.buttonColour) + 1) % order.length]; return again(); }
    if (action === 'dbanner') { d.banner = !d.banner; return again(); }
    if (action === 'dm') { d.mode = MODE_ORDER[(MODE_ORDER.indexOf(d.mode) + 1) % MODE_ORDER.length]; return again(); }
    if (action === 'dtext') {
      return interaction.showModal(new ModalBuilder().setCustomId('setup:roles:dtextmodal').setTitle('Text and colour').addComponents(
        input('title', 'Title', { required: true, value: d.title }), input('text', 'Text under the title', { long: true, max: 1000, value: d.description }),
        input('colour', 'Colour (6 letters or digits, like 5865F2)', { max: 7, value: d.colour != null ? hex(d.colour) : '', placeholder: 'Leave empty for the usual blue' })));
    }
    if (action === 'dtextmodal') {
      d.title = interaction.fields.getTextInputValue('title').trim() || d.title; d.description = interaction.fields.getTextInputValue('text').trim();
      const c = interaction.fields.getTextInputValue('colour').trim().replace(/^#/, '');
      if (!c) d.colour = null; else if (/^[0-9a-fA-F]{6}$/.test(c)) d.colour = parseInt(c, 16); else return again(noteBad('A colour is six letters or digits, like 5865F2.'));
      return again();
    }
    if (action === 'dlimit') {
      return interaction.showModal(new ModalBuilder().setCustomId('setup:roles:dlimitmodal').setTitle('Limit').addComponents(
        input('max', 'Most roles one member can hold from this menu', { max: 2, value: d.maxRoles ? String(d.maxRoles) : '', placeholder: 'Leave empty for no limit' })));
    }
    if (action === 'dlimitmodal') {
      const v = interaction.fields.getTextInputValue('max').trim();
      if (!v) d.maxRoles = 0; else if (/^\d{1,2}$/.test(v) && Number(v) >= 1) d.maxRoles = Number(v); else return again(noteBad('Use a number, or leave it empty.'));
      return again();
    }
    if (action === 'di') {
      const page = Math.min(d.page || 0, pageCount(d) - 1), options = d.roleIds.slice(page * PAGE, (page + 1) * PAGE).map(id => ({ label: (guild.roles.cache.get(id)?.name || id).slice(0, 100), value: id }));
      return respond(interaction, { embeds: [frame('Role details', 'Pick a role to give it its own label, emoji and description. Reaction menus need an emoji on every role.')], components: [
        row(new StringSelectMenuBuilder().setCustomId('setup:roles:dipick').setPlaceholder('Pick a role…').addOptions(options)), row(btn('setup:roles:dback', 'Back')),
      ] });
    }
    if (action === 'dback') return again();
    if (action === 'dipick') {
      const id = interaction.values[0], r = guild.roles.cache.get(id), i = d.items[id] || {};
      return interaction.showModal(new ModalBuilder().setCustomId(`setup:roles:dimodal:${id}`).setTitle(clip(r?.name || 'Role', 45)).addComponents(
        input('label', 'Label (empty: the role name)', { max: 80, value: i.label || '' }),
        input('emoji', 'Emoji (normal, or <:name:id> if custom)', { max: 60, value: i.emoji || '' }),
        input('description', 'Description (drop-downs and the list)', { max: 100, value: i.description || '' }),
        input('limit', 'Most people who can have it (empty = any)', { max: 5, value: i.limit ? String(i.limit) : '' })));
    }
    if (action === 'dimodal') {
      if (!d.roleIds.includes(arg)) return again();
      const label = interaction.fields.getTextInputValue('label').trim(), emojiRaw = interaction.fields.getTextInputValue('emoji').trim(), description = interaction.fields.getTextInputValue('description').trim();
      const emoji = menus.cleanEmoji(emojiRaw);
      if (emojiRaw && !emoji) return again(noteBad('That is not an emoji I can use. Use a normal emoji, or a custom one written like <:name:123456789012345678>.'));
      const limitRaw = interaction.fields.getTextInputValue('limit').trim();
      if (limitRaw && (!/^\d{1,5}$/.test(limitRaw) || Number(limitRaw) < 1)) return again(noteBad('The most people who can have a role has to be a number, or empty for no limit.'));
      const item = { ...(label && { label }), ...(emoji && { emoji }), ...(description && { description }), ...(limitRaw && { limit: Number(limitRaw) }) };
      if (Object.keys(item).length) d.items[arg] = item; else delete d.items[arg];
      return again();
    }
    if (action === 'dpost') {
      const channel = guild.channels.cache.get(d.channelId);
      if (!channel) return again(noteBad('Choose a channel.'));
      const missing = missingIn(channel, guild, d.type === 'reactions' ? [...kit.POST_PERMS, 'AddReactions'] : kit.POST_PERMS);
      if (missing.length) return again(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
      const t = trouble(guild, d); if (t) return again(noteBad(t));
      const menu = toMenu(d, { id: menus.newId(), channelId: channel.id, messageId: null });
      try { menu.messageId = await menus.post(guild, menu, channel); }
      catch (err) { log('WARN', 'Could not post a role menu', { guild: guild.name, err }); return again(noteBad('Discord refused the message.')); }
      menus.saveMenus(guild.id, [...menus.menus(guild.id), menu]); drafts.delete(k);
      done('Role menu posted', `${menu.title} in #${channel.name}`);
      return show(noteGood(`Posted **${menu.title}** in ${channel}.`));
    }
    if (action === 'dsave') {
      const t = trouble(guild, d); if (t) return again(noteBad(t));
      const old = menus.menus(guild.id).find(m => m.id === d.editing);
      if (!old) { drafts.delete(k); return show(noteBad('That menu no longer exists.')); }
      const menu = toMenu(d, old);
      if (old.expireMin && !menu.expireMin) await timers.cancelSource(guild.id, `menu:${menu.id}`).catch(() => {});
      menus.saveMenus(guild.id, menus.menus(guild.id).map(m => m.id === menu.id ? menu : m)); drafts.delete(k);
      const r = await menus.refresh(guild, menu);
      if (r.ok && r.messageId && r.messageId !== menu.messageId) { menu.messageId = r.messageId; menus.saveMenus(guild.id, menus.menus(guild.id).map(m => m.id === menu.id ? menu : m)); }
      done('Role menu changed', menu.title);
      return respond(interaction, viewMenu(guild, menu, r.ok ? noteGood('Saved. The message in the channel has been changed.') : noteBad(`Saved, but the message was not changed: ${r.error}`)));
    }
  } else if (/^(dr|dc|dreq|dt|dm|dtext|dtextmodal|dlimit|dlimitmodal|di|dback|dipick|dimodal|dpost|dsave|dlook|dbanner|dbtn|dpg|dexp|dexpmodal|dsort|dclear)$/.test(action)) return show(noteBad('That draft expired. Start again.'));

  const menu = menus.menus(guild.id).find(m => m.id === (arg || interaction.values?.[0]));
  if (action === 'open') return menu ? respond(interaction, viewMenu(guild, menu)) : show(noteBad('That menu no longer exists.'));
  if (action === 'edit') {
    if (!menu) return show(noteBad('That menu no longer exists.'));
    drafts.set(k, draftOf(menu)); return again();
  }
  if (action === 'repost') {
    if (!menu) return show(noteBad('That menu no longer exists.'));
    const channel = guild.channels.cache.get(menu.channelId);
    if (!channel) return respond(interaction, viewMenu(guild, menu, noteBad('The channel was deleted.')));
    try {
      const old = menu.messageId && await channel.messages.fetch(menu.messageId).catch(() => null);
      menu.messageId = await menus.post(guild, menu, channel); if (old) await old.delete().catch(() => {});
    } catch (err) {
      if (err.code === 'NO_ROLES') return respond(interaction, viewMenu(guild, menu, noteBad(err.message)));
      log('WARN', 'Could not repost a role menu', { guild: guild.name, err }); return respond(interaction, viewMenu(guild, menu, noteBad('Discord refused the message.')));
    }
    menus.saveMenus(guild.id, menus.menus(guild.id).map(m => m.id === menu.id ? menu : m));
    return respond(interaction, viewMenu(guild, menu, noteGood('Posted again.')));
  }
  if (action === 'fix') {
    if (!menu) return show(noteBad('That menu no longer exists.'));
    const r = await menus.fix(guild, menu);
    menus.saveMenus(guild.id, menus.menus(guild.id).map(m => m.id === menu.id ? r.menu : m));
    done('Role menu checked', menu.title);
    const text = [r.changes.length ? `**Fixed:**\n${r.changes.map(c => `• ${c}`).join('\n')}` : null, r.issues.length ? `**Needs you:**\n${r.issues.map(c => `• ${c}`).join('\n')}` : null].filter(Boolean).join('\n\n') || 'Nothing to fix. The menu looks fine.';
    return respond(interaction, viewMenu(guild, r.menu, r.issues.length ? noteBad(text) : noteGood(text)));
  }
  if (action === 'delete') return menu ? respond(interaction, { embeds: [frame(`Remove ${menu.title}?`, 'The message is deleted and members can no longer use the menu. Roles they already have stay.')], components: [row(btn(`setup:roles:delete_yes:${menu.id}`, 'Remove it', ButtonStyle.Danger), backButton('roles', 'Keep it'))] }) : show(noteBad('That menu no longer exists.'));
  if (action === 'delete_yes') {
    if (menu) {
      const msg = await guild.channels.cache.get(menu.channelId)?.messages.fetch(menu.messageId).catch(() => null); await msg?.delete().catch(() => {});
      menus.saveMenus(guild.id, menus.menus(guild.id).filter(m => m.id !== menu.id)); await timers.cancelSource(guild.id, `menu:${menu.id}`).catch(() => {}); done('Role menu removed', menu.title);
    }
    return show(noteGood('Menu removed.'));
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
