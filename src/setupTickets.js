/**
 * /setup > Tickets (engine: src/tickets.js).
 *
 *   main      on/off, staff roles, log channel, channels or threads, and the way into every other page
 *   cats      the kinds of ticket: name, emoji, text, hours, questions, own staff roles, open/closed
 *   panels    the messages members press: channel, which categories, wording, look, button looks, post
 *   look      how one panel looks: format, layout, button arrangement, colour
 *   pbtn      the name, emoji and colour of one panel button
 *   btns      the buttons inside a ticket and the bar under a closed one
 *   closing   what happens on close, the categories tickets move between, the name pattern
 *   limits    tickets per person and per staff member, ping staff when nobody answers
 *   tr        transcripts (format, where they go, how long they are kept) and ratings
 *   events    the log channel and which events it records
 *
 * customIds: setup:tickets[:<action>[:<arg>]]   (arg is a category key, a panel id, or <panel>.<category>)
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType, MessageFlags,
} = require('discord.js');
const kit = require('./setupKit');
const T = require('./tickets');
const looks = require('./ui/looks');
const database = require('./database');
const { setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const { chan, noteBad, noteGood, respond, screen, bar, missingIn, POST_PERMS } = kit;
const PAGES = ['tickets'];
const owns = (page) => PAGES.includes(page);
const SECTION = 'Tickets';
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const clip = (t, n) => { const s = String(t ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const short = (v, n = 60) => (v ? `\`${clip(v, n)}\`` : '*none*');
const list = (items, none = '*none*') => (items.length ? items.join(', ') : none);
const roles = (ids) => list(ids.map(id => `<@&${id}>`));
const pickable = Object.keys(T.LAYOUTS).filter(k => k !== 'custom');

function menu(id, placeholder, options, { min = 1, max = 1 } = {}) {
  return row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(clip(placeholder, 150)).setMinValues(min).setMaxValues(Math.min(max, Math.max(1, options.length))).addOptions(options.slice(0, 25)));
}
const roleMulti = (id, placeholder, current, max = 10) => {
  const m = new RoleSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setMinValues(0).setMaxValues(max);
  if (current.length) m.setDefaultRoles(...current.slice(0, max));
  return row(m);
};
const chanPick = (id, placeholder, current, types = [ChannelType.GuildText, ChannelType.GuildAnnouncement]) => {
  const m = new ChannelSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setChannelTypes(...types).setMinValues(0).setMaxValues(1);
  if (current) m.setDefaultChannels(current);
  return row(m);
};
const input = (id, label, style, value, max, placeholder = '', required = false) => row(new TextInputBuilder().setCustomId(id).setLabel(clip(label, 45)).setStyle(style).setRequired(required).setMaxLength(max).setPlaceholder(clip(placeholder, 100)).setValue(String(value || '').slice(0, max)));
const okEmoji = (e) => /^(\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3|<a?:\w+:\d+>)/u.test(e);
const COLOUR_OPTS = Object.entries(T.COLOURS).map(([value, label]) => ({ label, value }));

const stateOf = (st) => (!st.on ? 'off' : (st.staffRoleIds.length && st.categories.length && st.panels.some(p => p.messageId) ? 'on' : 'setup'));
const catLine = (c) => `${c.emoji ? `${c.emoji} ` : ''}${c.label}`;

async function viewMain(guild, user, note) {
  const st = T.settings(guild.id);
  const open = Number((await database.selectOne("SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND status = 'open'", [guild.id]))?.n || 0);
  const lacking = [];
  if (st.mode === 'channels' && !guild.members.me.permissions.has('ManageChannels')) lacking.push('Manage Channels');
  if (st.mode === 'threads' && !guild.members.me.permissions.has('CreatePrivateThreads')) lacking.push('Create Private Threads');
  const logLack = st.logChannelId && guild.channels.cache.get(st.logChannelId) ? missingIn(guild.channels.cache.get(st.logChannelId), guild, [...POST_PERMS, 'AttachFiles']) : [];
  const embed = screen({
    section: SECTION, title: 'Tickets', state: stateOf(st),
    note: [note, lacking.length ? noteBad(`I am missing **${lacking.join(', ')}**, so I can't make tickets yet.`) : null, logLack.length ? noteBad(`I can't post in the log channel: missing **${logLack.join(', ')}**.`) : null].filter(Boolean).join('\n') || null,
    intro: 'Members press a button on a panel and get a private channel with your team. Pick who the staff are, then add a category and a panel.',
    fields: [
      ['Staff roles', roles(st.staffRoleIds)],
      ['Log channel', chan(st.logChannelId)],
      ['Tickets are', st.mode === 'threads' ? 'Private threads' : 'Private channels'],
      ['Categories', st.categories.length ? clip(st.categories.map(catLine).join(', '), 300) : '*none yet*'],
      ['Panels', st.panels.length ? `${st.panels.filter(p => p.messageId).length} posted of ${st.panels.length}` : '*none yet*'],
      ['Open now', String(open)],
    ],
  });
  return { embeds: [embed], components: [
    roleMulti('setup:tickets:staff', 'Which roles are ticket staff?', st.staffRoleIds),
    chanPick('setup:tickets:log', 'Where should ticket events be logged?', st.logChannelId),
    menu('setup:tickets:mode', 'Private channels or private threads?', [
      { label: 'Private channels', value: 'channels', description: 'One channel per ticket, in a category you choose', default: st.mode !== 'threads' },
      { label: 'Private threads', value: 'threads', description: 'A thread in the panel channel, so no extra channels are made', default: st.mode === 'threads' }]),
    row(button('setup:tickets:cats', 'Categories', ButtonStyle.Primary), button('setup:tickets:panels', 'Panels', ButtonStyle.Primary), button('setup:tickets:btns', 'Ticket buttons'), button('setup:tickets:closing', 'Closing'), button('setup:tickets:more', 'More')),
    bar({ toggle: { id: 'setup:tickets:tg', on: st.on }, preview: 'setup:tickets:pv', reset: 'setup:tickets:rs', extra: [button('setup:tickets:rm', 'Remove feature', ButtonStyle.Danger)] }),
  ] };
}

function viewMore(guild, note) {
  const st = T.settings(guild.id);
  const embed = screen({ section: SECTION, title: 'More ticket settings', state: stateOf(st), note, intro: 'Limits, transcripts, ratings and the log.', fields: [
    ['Per person', st.limitPerUser ? `${st.limitPerUser} open` : 'No limit'], ['Per staff member', st.limitPerStaff ? `${st.limitPerStaff} claimed` : 'No limit'], ['Ping staff after', st.pingAfterMin ? `${st.pingAfterMin} min` : 'Off'],
    ['Transcripts', st.transcript.format === 'off' ? 'Off' : `${st.transcript.format.toUpperCase()}, ${{ log: 'to the log', dm: 'to the opener', both: 'to both' }[st.transcript.to]}, ${st.transcript.days} days`], ['Rating', st.rating ? 'Asked after closing' : 'Off'],
    ['Logged events', `${Object.keys(T.EVENTS).filter(k => st.events[k] !== false).length} of ${Object.keys(T.EVENTS).length}`]] });
  return { embeds: [embed], components: [
    row(button('setup:tickets:limits', 'Limits and pings', ButtonStyle.Primary), button('setup:tickets:tr', 'Transcripts and ratings', ButtonStyle.Primary), button('setup:tickets:events', 'Log events', ButtonStyle.Primary)),
    bar({ back: ['tickets', 'Back'] }),
  ] };
}

const formText = (cat) => {
  const parts = T.formsOf(cat);
  return parts.length ? parts.map(p => p.map(q => `${q.q}${q.long === false ? ' (short)' : ''}${q.optional ? ' (optional)' : ''}`).join('\n')).join('\n---\n') : '';
};

function viewCats(guild, key, note) {
  const st = T.settings(guild.id), cat = T.categoryOf(st, key) || st.categories[0] || null;
  const parts = cat ? T.formsOf(cat) : [];
  const embed = screen({
    section: SECTION, title: 'Categories', state: st.categories.length ? (st.on ? 'on' : 'off') : 'setup', note,
    intro: cat ? 'The kinds of ticket members can open. Pick one to change it.' : 'Add the first kind of ticket from a preset. You can change everything afterwards.',
    fields: cat ? [
      ['Name', catLine(cat)], ['Description', cat.desc || '*none*'], ['Hours', cat.hours || '*not shown*'],
      ['Questions', parts.length ? `${parts.reduce((n, p) => n + p.length, 0)} in ${parts.length} part${parts.length === 1 ? '' : 's'}` : 'None, opens straight away'],
      ['Staff', cat.staffRoleIds?.length ? roles(cat.staffRoleIds) : 'The server staff roles'], ['Status', cat.open === false ? 'Closed to new tickets' : 'Open'],
    ] : [],
  });
  const comps = [];
  if (st.categories.length) comps.push(menu('setup:tickets:cpick', 'Which category?', st.categories.map(c => ({ label: clip(c.label, 100), value: c.key, emoji: c.emoji || undefined, default: cat && c.key === cat.key }))));
  if (cat) {
    comps.push(roleMulti(`setup:tickets:cstaff:${cat.key}`, 'Staff for this category (blank = the server staff roles)', cat.staffRoleIds || []));
    comps.push(row(button(`setup:tickets:cdet:${cat.key}`, 'Details'), button(`setup:tickets:cq:${cat.key}`, 'Questions'), button(`setup:tickets:cw:${cat.key}`, 'Welcome text'),
      button(`setup:tickets:cop:${cat.key}`, cat.open === false ? 'Closed' : 'Open', cat.open === false ? ButtonStyle.Secondary : ButtonStyle.Success), button(`setup:tickets:crm:${cat.key}`, 'Remove', ButtonStyle.Danger)));
  }
  if (st.categories.length < T.MAX_CATEGORIES) {
    comps.push(menu('setup:tickets:cadd', 'Add a category…', [...Object.entries(T.PRESETS).map(([value, p]) => ({ label: p.label, value, description: p.desc, emoji: p.emoji })), { label: 'Blank category', value: 'blank', description: 'Start empty' }]));
  }
  comps.push(bar({ preview: cat ? `setup:tickets:cpv:${cat.key}` : null, back: ['tickets', 'Back'] }));
  return { embeds: [embed], components: comps.slice(0, 5) };
}

function detailsModal(cat) {
  return new ModalBuilder().setCustomId(`setup:tickets:cdetm:${cat.key}`).setTitle('Category details').addComponents(
    input('label', 'Name', TextInputStyle.Short, cat.label, 80, 'Support', true), input('emoji', 'Emoji (blank = none)', TextInputStyle.Short, cat.emoji, 50, '🎫'),
    input('desc', 'Description (blank = none)', TextInputStyle.Short, cat.desc, 100, 'Get help from the team'), input('hours', 'Support hours (blank = not shown)', TextInputStyle.Short, cat.hours, 60, 'Weekdays 9 AM to 6 PM'));
}
function questionsModal(cat) {
  return new ModalBuilder().setCustomId(`setup:tickets:cqm:${cat.key}`).setTitle('Questions').addComponents(
    input('q', 'One question per line (5 a part, 4 parts)', TextInputStyle.Paragraph, formText(cat), 2000, 'What do you need help with?\nAdd (short) for a one-line answer, (optional) to allow a blank\nA line of --- starts the next part'));
}
function welcomeModal(cat) {
  const w = cat.welcome || {};
  return new ModalBuilder().setCustomId(`setup:tickets:cwm:${cat.key}`).setTitle('Welcome message').addComponents(
    input('title', 'Title (blank = default)', TextInputStyle.Short, w.title, 100, '{category} ticket'),
    input('text', 'Text (blank = default)', TextInputStyle.Paragraph, w.text, 1500, 'Thanks for opening a ticket, {user}. Someone will be with you soon.'));
}

/** Questions typed one per line into the form data the engine uses. Returns { forms } or { error }. */
function parseQuestions(text) {
  const parts = String(text || '').split(/^\s*-{3,}\s*$/m).map(p => p.split('\n').map(l => l.trim()).filter(Boolean)).filter(p => p.length);
  if (parts.length > T.MAX_FORM_PARTS) return { error: `A form can have at most ${T.MAX_FORM_PARTS} parts.` };
  const forms = [];
  for (const p of parts) {
    if (p.length > T.MAX_Q) return { error: `A part can hold at most ${T.MAX_Q} questions. Start the next part with a line of three dashes.` };
    forms.push(p.map(line => {
      let q = line, long = true, optional = false;
      for (let i = 0; i < 2; i++) {
        if (/\(short\)\s*$/i.test(q)) { long = false; q = q.replace(/\s*\(short\)\s*$/i, ''); }
        if (/\(optional\)\s*$/i.test(q)) { optional = true; q = q.replace(/\s*\(optional\)\s*$/i, ''); }
      }
      return { q: q.slice(0, 200), long, ...(optional ? { optional: true } : {}) };
    }));
  }
  return { forms };
}

function viewPanels(guild, id, note) {
  const st = T.settings(guild.id), panel = T.panelOf(st, id) || st.panels[0] || null;
  const cats = panel ? (panel.buttons || []).map(b => T.categoryOf(st, b.category)).filter(Boolean) : [];
  const embed = screen({
    section: SECTION, title: 'Panels', state: !st.panels.length ? 'setup' : (panel?.messageId ? 'on' : 'setup'),
    note: [note, !st.categories.length ? noteBad('Add a category first, then put it on a panel.') : null].filter(Boolean).join('\n') || null,
    intro: panel ? 'A panel is the message with the buttons. Pick the channel and the categories, then post it.' : 'No panel yet. Press **Add panel** to make one.',
    fields: panel ? [
      ['Channel', chan(panel.channelId)], ['Posted', panel.messageId ? `[Jump to it](https://discord.com/channels/${guild.id}/${panel.channelId}/${panel.messageId})` : 'Not posted yet'],
      ['Buttons', cats.length ? cats.map(catLine).join(', ') : '*none*'], ['Look', `${looks.STYLES[looks.norm(panel.format) || 'container']}, ${T.LAYOUTS[panel.layout || 'clean']?.label || 'Clean'}`],
      ['Title', short(panel.title ?? 'Need help?', 50)], ['Text', short(panel.text ?? 'Press a button below to open a private ticket with the team.', 80)],
    ] : [],
  });
  const comps = [];
  if (st.panels.length) comps.push(menu('setup:tickets:ppick', 'Which panel?', st.panels.map(p => ({ label: clip(p.title || p.id, 100), value: p.id, description: p.channelId ? `#${guild.channels.cache.get(p.channelId)?.name || 'unknown'}` : 'No channel yet', default: panel && p.id === panel.id }))));
  if (panel) {
    comps.push(chanPick(`setup:tickets:pchn:${panel.id}`, 'Which channel does the panel go in?', panel.channelId));
    if (st.categories.length) comps.push(menu(`setup:tickets:pcats:${panel.id}`, 'Which categories get a button? (up to 5)', st.categories.slice(0, 25).map(c => ({ label: clip(c.label, 100), value: c.key, emoji: c.emoji || undefined, default: (panel.buttons || []).some(b => b.category === c.key) })), { min: 0, max: T.MAX_PANEL_BUTTONS }));
    comps.push(row(button(`setup:tickets:ptx:${panel.id}`, 'Wording'), button(`setup:tickets:look:${panel.id}`, 'Look'), button(`setup:tickets:pbtn:${panel.id}`, 'Button looks'),
      button(`setup:tickets:post:${panel.id}`, panel.messageId ? 'Update post' : 'Post it', ButtonStyle.Success), button(`setup:tickets:pdel:${panel.id}`, 'Delete', ButtonStyle.Danger)));
  }
  comps.push(bar({ preview: panel ? `setup:tickets:ppv:${panel.id}` : null, back: ['tickets', 'Back'], extra: st.panels.length < T.MAX_PANELS ? [button('setup:tickets:padd', 'Add panel', ButtonStyle.Primary)] : [] }));
  return { embeds: [embed], components: comps.slice(0, 5) };
}

function textModal(panel) {
  return new ModalBuilder().setCustomId(`setup:tickets:ptxm:${panel.id}`).setTitle('Panel wording').addComponents(
    input('title', 'Title', TextInputStyle.Short, panel.title ?? 'Need help?', 100, 'Need help?'),
    input('text', 'Text', TextInputStyle.Paragraph, panel.text ?? 'Press a button below to open a private ticket with the team.', 1800, 'Press a button below to open a private ticket with the team.'),
    input('footer', 'Footer (blank = none)', TextInputStyle.Short, panel.footer, 100, 'Support hours or a rule'),
    input('placeholder', 'Drop-down hint (drop-down layout only)', TextInputStyle.Short, panel.placeholder, 100, 'Choose what you need help with'));
}

function viewLook(guild, id, note) {
  const st = T.settings(guild.id), panel = T.panelOf(st, id);
  if (!panel) return viewPanels(guild, null, noteBad('That panel no longer exists.'));
  const style = looks.norm(panel.format) || 'container', layout = pickable.includes(panel.layout) ? panel.layout : 'clean', rows = panel.buttonRows === 2 ? 'two' : panel.buttonRows === 'stack' ? 'stack' : 'one';
  const embed = screen({ section: SECTION, title: 'Panel look', state: null, note, intro: 'How the panel is drawn, and what is in it. Press Preview on the panel page to see it.',
    fields: [['Format', looks.STYLES[style]], ['Layout', T.LAYOUTS[layout].label], ['Buttons', { one: 'One row', two: 'Two rows', stack: 'One under another' }[rows]], ['Colour', looks.colourName(Number.isInteger(panel.colour) ? panel.colour : looks.COLOURS.blue)], ['Banner image', panel.banner ? 'On' : 'Off']] });
  return { embeds: [embed], components: [
    menu(`setup:tickets:lfmt:${id}`, 'Format', Object.entries(looks.STYLES).map(([value, label]) => ({ label, value, description: looks.STYLE_HELP[value].slice(0, 100), default: style === value }))),
    menu(`setup:tickets:llay:${id}`, 'Layout', pickable.map(value => ({ label: T.LAYOUTS[value].label, value, description: T.LAYOUTS[value].desc, default: layout === value }))),
    menu(`setup:tickets:lrow:${id}`, 'How the buttons are arranged', [{ label: 'One row', value: 'one', default: rows === 'one' }, { label: 'Two rows', value: 'two', default: rows === 'two' }, { label: 'One under another', value: 'stack', default: rows === 'stack' }]),
    menu(`setup:tickets:lcol:${id}`, 'Colour', Object.keys(looks.COLOURS).map(value => ({ label: value[0].toUpperCase() + value.slice(1), value, default: Number.isInteger(panel.colour) ? looks.COLOURS[value] === panel.colour : value === 'blue' }))),
    bar({ preview: `setup:tickets:ppv:${id}`, back: [`tickets:panels:${id}`, 'Back'], extra: [button(`setup:tickets:lbn:${id}`, `Banner: ${panel.banner ? 'on' : 'off'}`, panel.banner ? ButtonStyle.Success : ButtonStyle.Secondary)] }),
  ] };
}

function viewPanelButtons(guild, arg, note) {
  const st = T.settings(guild.id), [id, key] = String(arg || '').split('.'), panel = T.panelOf(st, id);
  if (!panel) return viewPanels(guild, null, noteBad('That panel no longer exists.'));
  const buttons = (panel.buttons || []).filter(b => T.categoryOf(st, b.category));
  const cur = buttons.find(b => b.category === key) || buttons[0] || null, cat = cur ? T.categoryOf(st, cur.category) : null;
  const embed = screen({ section: SECTION, title: 'Panel button looks', state: null, note, intro: buttons.length ? 'Pick a button, then change its name, emoji or colour.' : 'Put a category on the panel first.',
    fields: cur ? [['Name', cur.label || cat.label], ['Emoji', cur.emoji || cat.emoji || '*none*'], ['Colour', T.COLOURS[cur.colour] || 'Blue']] : [] });
  const comps = [];
  if (buttons.length) comps.push(menu(`setup:tickets:pbsel:${id}`, 'Which button?', buttons.map(b => ({ label: clip(b.label || T.categoryOf(st, b.category).label, 100), value: b.category, default: cur && b.category === cur.category }))));
  if (cur) {
    comps.push(menu(`setup:tickets:pbcol:${id}.${cur.category}`, 'Colour', COLOUR_OPTS.map(o => ({ ...o, default: (cur.colour || 'blue') === o.value }))));
    comps.push(row(button(`setup:tickets:pbn:${id}.${cur.category}`, 'Name and emoji')));
  }
  comps.push(bar({ preview: `setup:tickets:ppv:${id}`, back: [`tickets:panels:${id}`, 'Back'] }));
  return { embeds: [embed], components: comps };
}

function viewBtns(guild, arg, note) {
  const st = T.settings(guild.id);
  const all = [...Object.keys(T.BUTTONS).map(k => `o-${k}`), ...Object.keys(T.CLOSED_BUTTONS).map(k => `c-${k}`)];
  const sel = all.includes(arg) ? arg : all[0], closed = sel.startsWith('c-'), key = sel.slice(2), look = T.buttonLook(st, key, closed), def = (closed ? T.CLOSED_BUTTONS : T.BUTTONS)[key];
  const fmt = st.welcomeFormat || 'container';
  const embed = screen({ section: SECTION, title: 'Ticket buttons', state: null, note,
    intro: 'The buttons inside a ticket, and the bar under a closed one. Switch each on or off, rename it, or change its colour.',
    fields: [['Button', `${closed ? 'After closing' : 'In a ticket'}: ${def.label}`], ['What it does', def.help], ['Shown', look.on ? 'Yes' : 'No'], ['Name', look.label], ['Emoji', look.emoji || '*none*'], ['Colour', T.COLOURS[look.style]]] });
  return { embeds: [embed], components: [
    menu('setup:tickets:bfmt', 'How the first message in a ticket looks', Object.entries(looks.STYLES).filter(([v]) => v !== 'fields').map(([value, label]) => ({ label, value, description: looks.STYLE_HELP[value].slice(0, 100), default: (looks.norm(fmt) || 'container') === value }))),
    menu('setup:tickets:bsel', 'Which button?', [...Object.entries(T.BUTTONS).map(([k, b]) => ({ label: `${b.label}${T.buttonLook(st, k).on ? '' : ' (off)'}`, value: `o-${k}`, description: 'In a ticket', default: sel === `o-${k}` })), ...Object.entries(T.CLOSED_BUTTONS).map(([k, b]) => ({ label: `${b.label}${T.buttonLook(st, k, true).on ? '' : ' (off)'}`, value: `c-${k}`, description: 'After closing', default: sel === `c-${k}` }))]),
    menu(`setup:tickets:bcol:${sel}`, 'Colour', COLOUR_OPTS.map(o => ({ ...o, default: look.style === o.value }))),
    row(button(`setup:tickets:bon:${sel}`, look.on ? 'Shown' : 'Hidden', look.on ? ButtonStyle.Success : ButtonStyle.Secondary), button(`setup:tickets:bnm:${sel}`, 'Name and emoji'), button(`setup:tickets:brs:${sel}`, 'Reset this button')),
    bar({ preview: 'setup:tickets:wpv', back: ['tickets', 'Back'] }),
  ] };
}

function viewClosing(guild, note) {
  const st = T.settings(guild.id), cat = (id) => (id && guild.channels.cache.get(id) ? `**${guild.channels.cache.get(id).name}**` : '*none*');
  const embed = screen({ section: SECTION, title: 'Closing tickets', state: null, note, intro: 'What happens when a ticket is closed, and where tickets live.',
    fields: [['On close', T.CLOSE_STYLES[st.closeStyle].label], ['Ask first', st.closeConfirm ? 'Yes, with a confirm button' : 'No'], ['Opener can close', st.creatorClose ? 'Yes' : 'Staff only'],
      ['New tickets go in', cat(st.openCategoryId)], ['Closed tickets move to', cat(st.closedCategoryId)], ['Name pattern', `\`${st.namePattern}\``]] });
  return { embeds: [embed], components: [
    menu('setup:tickets:cstyle', 'What happens when a ticket is closed?', Object.entries(T.CLOSE_STYLES).map(([value, c]) => ({ label: c.label, value, description: c.desc.slice(0, 100), default: st.closeStyle === value }))),
    chanPick('setup:tickets:ocat', 'Category for new tickets (blank = top of the list)', st.openCategoryId, [ChannelType.GuildCategory]),
    chanPick('setup:tickets:ccat', 'Category closed tickets move to (Rename and move)', st.closedCategoryId, [ChannelType.GuildCategory]),
    row(button('setup:tickets:cnf', `Ask first: ${st.closeConfirm ? 'on' : 'off'}`, st.closeConfirm ? ButtonStyle.Success : ButtonStyle.Secondary), button('setup:tickets:ccl', `Opener can close: ${st.creatorClose ? 'on' : 'off'}`, st.creatorClose ? ButtonStyle.Success : ButtonStyle.Secondary), button('setup:tickets:npm', 'Name pattern')),
    bar({ back: ['tickets', 'Back'] }),
  ] };
}

const LIMIT_OPTS = [0, 1, 2, 3, 5, 10];
function viewLimits(guild, note) {
  const st = T.settings(guild.id), opt = (arr, cur, fmt) => arr.map(v => ({ label: fmt(v), value: String(v), default: cur === v }));
  const embed = screen({ section: SECTION, title: 'Limits and pings', state: null, note, intro: 'Keep tickets under control. Staff always decide by hand; the bot only reminds them.',
    fields: [['Open per person', st.limitPerUser ? String(st.limitPerUser) : 'No limit'], ['Claimed per staff member', st.limitPerStaff ? String(st.limitPerStaff) : 'No limit'], ['Ping staff if nobody replied', st.pingAfterMin ? `after ${st.pingAfterMin} minutes` : 'Off'], ['Who is pinged', st.pingRoleIds.length ? roles(st.pingRoleIds) : 'The ticket\'s staff roles']] });
  return { embeds: [embed], components: [
    menu('setup:tickets:lpu', 'Open tickets per person', opt(LIMIT_OPTS, st.limitPerUser, v => (v ? `${v} at a time` : 'No limit'))),
    menu('setup:tickets:lps', 'Claimed tickets per staff member', opt([0, 3, 5, 10, 20], st.limitPerStaff, v => (v ? `${v} at a time` : 'No limit'))),
    menu('setup:tickets:lpa', 'Ping staff if nobody has replied after', opt([0, 15, 30, 60, 120, 360], st.pingAfterMin, v => (v ? (v >= 60 ? `${v / 60} hour${v === 60 ? '' : 's'}` : `${v} minutes`) : 'Never'))),
    roleMulti('setup:tickets:lpr', 'Who to ping (blank = the ticket\'s staff roles)', st.pingRoleIds, 5),
    bar({ back: ['tickets:more', 'Back'] }),
  ] };
}

function viewTranscripts(guild, note) {
  const st = T.settings(guild.id), tr = st.transcript;
  const embed = screen({ section: SECTION, title: 'Transcripts and ratings', state: tr.format === 'off' ? 'off' : 'on', note, intro: 'A copy of the chat is saved when a ticket closes. It is deleted after the number of days you choose.',
    fields: [['Format', { html: 'HTML page', text: 'Plain text', off: 'Off' }[tr.format]], ['Sent to', { log: 'The log channel', dm: 'The person who opened it', both: 'Both' }[tr.to]], ['Kept for', `${tr.days} days`], ['Made on close', tr.auto ? 'Automatically' : 'Only when a staff member asks'], ['Rating', st.rating ? 'Asked by DM after closing' : 'Off']] });
  return { embeds: [embed], components: [
    menu('setup:tickets:tfmt', 'Transcript format', [{ label: 'HTML page', value: 'html', description: 'Looks like the chat, opens in a browser', default: tr.format === 'html' }, { label: 'Plain text', value: 'text', description: 'A simple .txt file', default: tr.format === 'text' }, { label: 'Off', value: 'off', description: 'No transcripts', default: tr.format === 'off' }]),
    menu('setup:tickets:tto', 'Where the transcript goes', [{ label: 'The log channel', value: 'log', default: tr.to === 'log' }, { label: 'The person who opened the ticket', value: 'dm', default: tr.to === 'dm' }, { label: 'Both', value: 'both', default: tr.to === 'both' }]),
    menu('setup:tickets:tdays', 'How long transcripts are kept', [7, 30, 60, 90, 180, 365].map(v => ({ label: `${v} days`, value: String(v), default: tr.days === v }))),
    row(button('setup:tickets:tau', `Made on close: ${tr.auto ? 'on' : 'off'}`, tr.auto ? ButtonStyle.Success : ButtonStyle.Secondary), button('setup:tickets:rat', `Rating: ${st.rating ? 'on' : 'off'}`, st.rating ? ButtonStyle.Success : ButtonStyle.Secondary)),
    bar({ back: ['tickets:more', 'Back'] }),
  ] };
}

function viewEvents(guild, note) {
  const st = T.settings(guild.id);
  const embed = screen({ section: SECTION, title: 'Log events', state: st.logChannelId ? 'on' : 'setup', note, intro: 'Pick the events that are written to the log channel.',
    fields: [['Log channel', chan(st.logChannelId)], ['Recorded', list(Object.keys(T.EVENTS).filter(k => st.events[k] !== false).map(k => T.EVENTS[k]), 'Nothing')]] });
  return { embeds: [embed], components: [
    chanPick('setup:tickets:log:e', 'Which channel is the log?', st.logChannelId),
    menu('setup:tickets:evs', 'Which events are logged?', Object.entries(T.EVENTS).map(([value, label]) => ({ label, value, default: st.events[value] !== false })), { min: 0, max: Object.keys(T.EVENTS).length }),
    row(button('setup:tickets:mklog', 'Make a log channel for me', ButtonStyle.Primary, !!st.logChannelId)),
    bar({ back: ['tickets:more', 'Back'] }),
  ] };
}

function viewConfirm(what, yes, no, text) {
  return { embeds: [screen({ section: SECTION, title: what, state: null, intro: text, colour: kit.RED })], components: [row(button(yes, 'Yes, do it', ButtonStyle.Danger), button(no, 'No, keep it'))] };
}

const VIEWS = { tickets: (guild, user, note) => viewMain(guild, user, note) };

const sample = (guild, st) => {
  const cat = st.categories[0] || { key: 'support', label: 'Support', emoji: '🎫', desc: '' };
  const t = { id: 0, number: 1, category: cat.key, claimed_by: null };
  const answers = T.formsOf(cat).flat().slice(0, 3).map(q => ({ q: q.q, a: 'Your answer shows here.' }));
  return T.welcomeMessage(guild, st, cat, t, guild.members.me, answers, { user: 'Alex', category: cat.label, number: '0001', server: guild.name, id: '1' }, true);
};
const eph = (payload) => ({ ...payload, flags: (payload.flags || 0) | MessageFlags.Ephemeral });

async function previewPanel(interaction, guild, panel, first = true) {
  const st = T.settings(guild.id);
  const out = T.panelMessage(guild, st, panel, true);
  const payload = eph({ ...out.send, ...(out.container ? {} : { content: `**Preview.** The buttons do nothing here.` }) });
  return first ? interaction.reply(payload) : interaction.followUp(payload);
}

async function handle(interaction, { guild, by, action, arg }) {
  const done = (what, details) => audit({ action: `Setup: tickets, ${what}`, actor: by, guild, details });
  const st = () => T.settings(guild.id);
  const patch = (obj) => T.save(guild.id, obj);
  const main = async (note) => respond(interaction, await viewMain(guild, by, note));
  const text = (id) => interaction.fields.getTextInputValue(id).trim();
  const upd = () => interaction.deferUpdate();
  const setCat = (key, obj) => patch({ categories: st().categories.map(c => (c.key === key ? { ...c, ...obj } : c)) });
  const setPanel = (id, obj) => patch({ panels: st().panels.map(p => (p.id === id ? { ...p, ...obj } : p)) });
  const setButton = (id, catKey, obj) => setPanel(id, { buttons: (T.panelOf(st(), id)?.buttons || []).map(b => (b.category === catKey ? { ...b, ...obj } : b)) });
  const setBtnLook = (sel, obj) => { const closed = sel.startsWith('c-'), key = sel.slice(2), field = closed ? 'closedButtons' : 'buttons', cur = st()[field][key] || {}; patch({ [field]: { ...st()[field], [key]: { ...cur, ...obj } } }); };
  const cats = (key, note) => respond(interaction, viewCats(guild, key, note));
  const panels = (id, note) => respond(interaction, viewPanels(guild, id, note));

  if (!action) return main();

  // main
  if (action === 'tg') { await upd(); const now = st().on; patch({ on: !now }); done(`tickets ${!now ? 'on' : 'off'}`); return main(noteGood(!now ? 'Tickets are on.' : 'Tickets are off. Your settings and panels are kept.')); }
  if (action === 'staff') { await upd(); const ids = [...interaction.roles.values()].filter(r => r.id !== guild.id && !r.managed).map(r => r.id); patch({ staffRoleIds: ids }); done('staff roles', ids.join(',')); return main(noteGood(ids.length ? 'Staff roles saved.' : 'No staff roles. Only people with Manage Server can run tickets.')); }
  if (action === 'log') {
    await upd();
    const channel = interaction.channels.first();
    const back = arg === 'e' ? (note) => respond(interaction, viewEvents(guild, note)) : main;
    if (!channel) { patch({ logChannelId: null }); done('log cleared'); return back(noteGood('The log is off.')); }
    const missing = missingIn(channel, guild, [...POST_PERMS, 'AttachFiles']);
    if (missing.length) return back(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    patch({ logChannelId: channel.id }); done('log channel', `#${channel.name}`); return back(noteGood(`Ticket events are logged in ${channel}.`));
  }
  if (action === 'mode') { await upd(); const v = interaction.values[0]; if (['channels', 'threads'].includes(v)) { patch({ mode: v }); done('mode', v); } return main(noteGood(v === 'threads' ? 'Tickets will be private threads in the panel channel. Panels must be in a channel where I can make private threads.' : 'Tickets will be private channels.')); }
  if (action === 'cats') return cats(null);
  if (action === 'panels') return panels(arg || null);
  if (action === 'btns') return respond(interaction, viewBtns(guild, null));
  if (action === 'closing') return respond(interaction, viewClosing(guild));
  if (action === 'more') return respond(interaction, viewMore(guild));
  if (action === 'limits') return respond(interaction, viewLimits(guild));
  if (action === 'tr') return respond(interaction, viewTranscripts(guild));
  if (action === 'events') return respond(interaction, viewEvents(guild));
  if (action === 'rs') {
    await upd();
    patch({ mode: 'channels', closeStyle: 'archive', closeConfirm: true, creatorClose: true, namePattern: '{category}-{number}', limitPerUser: 3, limitPerStaff: 0, pingAfterMin: 0, pingRoleIds: [], transcript: { ...T.DEFAULTS.transcript }, rating: false, buttons: {}, closedButtons: {}, events: {}, welcomeFormat: null });
    done('settings reset'); return main(noteGood('Back to the defaults. Your staff roles, categories and panels were kept.'));
  }
  if (action === 'rm') return respond(interaction, viewConfirm('Remove Tickets?', 'setup:tickets:rmy', 'setup:tickets', 'This clears every ticket setting, category and panel. Panels already posted stay in their channels until you delete them, and tickets that are open keep working. To just pause tickets, use the On/Off button instead.'));
  if (action === 'rmy') { await upd(); setGuildConfig(guild.id, { tickets: null }); done('feature removed'); return main(noteGood('Tickets were removed from this server\'s setup.')); }
  if (action === 'pv') {
    const s = st(), panel = s.panels.find(p => (p.buttons || []).length) || null;
    if (panel) { await previewPanel(interaction, guild, panel, true); return interaction.followUp(eph({ ...sample(guild, s) })); }
    return interaction.reply(eph({ ...sample(guild, s) }));
  }
  if (action === 'wpv') return interaction.reply(eph({ ...sample(guild, st()) }));

  // categories
  if (action === 'cpick') { await upd(); return cats(interaction.values[0]); }
  if (action === 'cadd') {
    await upd();
    const s = st(), p = T.PRESETS[interaction.values[0]];
    if (s.categories.length >= T.MAX_CATEGORIES) return cats(null, noteBad(`A server can have ${T.MAX_CATEGORIES} categories.`));
    const label = p?.label || 'New category', key = T.newKey(s.categories, label);
    patch({ categories: [...s.categories, { key, label, emoji: p?.emoji || '', desc: p?.desc || '', hours: '', forms: p?.forms || [], open: true, staffRoleIds: [] }] });
    done('category added', label); return cats(key, noteGood(`Added **${label}**. Change its details, questions and staff below, then put it on a panel.`));
  }
  if (['cstaff', 'cdet', 'cq', 'cw', 'cop', 'crm', 'crmy', 'cpv', 'cdetm', 'cqm', 'cwm'].includes(action)) {
    const cat = T.categoryOf(st(), arg);
    if (!cat) return cats(null, noteBad('That category no longer exists.'));
    if (action === 'cstaff') { await upd(); setCat(arg, { staffRoleIds: [...interaction.roles.values()].filter(r => r.id !== guild.id && !r.managed).map(r => r.id) }); done('category staff', cat.label); return cats(arg, noteGood('Saved.')); }
    if (action === 'cdet') return interaction.showModal(detailsModal(cat));
    if (action === 'cq') return interaction.showModal(questionsModal(cat));
    if (action === 'cw') return interaction.showModal(welcomeModal(cat));
    if (action === 'cop') { await upd(); setCat(arg, { open: cat.open === false }); done(`category ${cat.open === false ? 'opened' : 'closed'}`, cat.label); return cats(arg); }
    if (action === 'crm') return respond(interaction, viewConfirm(`Remove ${cat.label}?`, `setup:tickets:crmy:${arg}`, `setup:tickets:cats`, 'It is taken off every panel. Tickets already open in this category keep working. Posted panels need Update post to lose the button.'));
    if (action === 'crmy') { await upd(); patch({ categories: st().categories.filter(c => c.key !== arg), panels: st().panels.map(p => ({ ...p, buttons: (p.buttons || []).filter(b => b.category !== arg) })) }); done('category removed', cat.label); return cats(null, noteGood(`Removed **${cat.label}**.`)); }
    if (action === 'cpv') {
      const q = T.formsOf(cat), shown = { ...sample(guild, { ...st(), categories: [cat, ...st().categories.filter(c => c.key !== cat.key)] }) };
      await interaction.reply(eph(shown));
      return q.length ? interaction.followUp({ content: `**The form** (${q.length} part${q.length === 1 ? '' : 's'}):\n${q.map((p, i) => `${q.length > 1 ? `*Part ${i + 1}*\n` : ''}${p.map(x => `• ${x.q}${x.long === false ? ' (one line)' : ''}${x.optional ? ' (optional)' : ''}`).join('\n')}`).join('\n')}`, flags: [MessageFlags.Ephemeral] }) : true;
    }
    if (action === 'cdetm') {
      const label = text('label'); if (!label) return cats(arg, noteBad('A category needs a name.'));
      const emoji = text('emoji');
      if (emoji && !okEmoji(emoji)) return cats(arg, noteBad('That is not an emoji I can use. Use a normal emoji or a custom one from this server.'));
      setCat(arg, { label, emoji, desc: text('desc'), hours: text('hours') }); done('category details', label); return cats(arg, noteGood('Saved.'));
    }
    if (action === 'cqm') { const r = parseQuestions(text('q')); if (r.error) return cats(arg, noteBad(r.error)); setCat(arg, { forms: r.forms }); done('category questions', cat.label); return cats(arg, noteGood(r.forms.length ? 'Questions saved.' : 'No questions: the ticket opens straight away.')); }
    if (action === 'cwm') { setCat(arg, { welcome: { ...(cat.welcome || {}), title: text('title'), text: text('text') } }); done('category welcome', cat.label); return cats(arg, noteGood('Saved. Press Preview to see it.')); }
  }

  // panels
  if (action === 'ppick') { await upd(); return panels(interaction.values[0]); }
  if (action === 'padd') {
    await upd();
    const s = st(); if (s.panels.length >= T.MAX_PANELS) return panels(null, noteBad(`A server can have ${T.MAX_PANELS} panels.`));
    const id = T.newKey(s.panels, 'panel');
    patch({ panels: [...s.panels, { id, channelId: null, messageId: null, format: 'container', layout: 'clean', title: 'Need help?', text: 'Press a button below to open a private ticket with the team.', buttons: s.categories.slice(0, T.MAX_PANEL_BUTTONS).map(c => ({ category: c.key })) }] });
    done('panel added', id); return panels(id, noteGood('Panel added. Pick the channel, then press **Post it**.'));
  }
  if (['pchn', 'pcats', 'ptx', 'look', 'pbtn', 'post', 'pdel', 'pdely', 'ppv', 'ptxm'].includes(action)) {
    const panel = T.panelOf(st(), arg);
    if (!panel) return panels(null, noteBad('That panel no longer exists.'));
    if (action === 'pchn') {
      await upd(); const channel = interaction.channels.first();
      if (!channel) { setPanel(arg, { channelId: null }); return panels(arg, noteGood('Channel cleared.')); }
      const missing = missingIn(channel, guild, [...POST_PERMS, ...(st().mode === 'threads' ? ['CreatePrivateThreads'] : [])]);
      if (missing.length) return panels(arg, noteBad(`I can't use ${channel}: missing **${missing.join(', ')}**.`));
      setPanel(arg, { channelId: channel.id, ...(panel.channelId !== channel.id ? { messageId: null } : {}) }); done('panel channel', `#${channel.name}`);
      return panels(arg, noteGood(`The panel goes in ${channel}. Press **Post it** when you are ready.`));
    }
    if (action === 'pcats') {
      await upd(); const keep = new Map((panel.buttons || []).map(b => [b.category, b]));
      setPanel(arg, { buttons: interaction.values.map(k => keep.get(k) || { category: k }) }); done('panel buttons', arg);
      return panels(arg, noteGood(panel.messageId ? 'Saved. Press **Update post** to change the posted panel.' : 'Saved.'));
    }
    if (action === 'ptx') return interaction.showModal(textModal(panel));
    if (action === 'ptxm') { setPanel(arg, { title: text('title'), text: text('text'), footer: text('footer'), placeholder: text('placeholder') }); done('panel wording', arg); return panels(arg, noteGood('Saved. Press Preview to see it.')); }
    if (action === 'look') return respond(interaction, viewLook(guild, arg));
    if (action === 'pbtn') return respond(interaction, viewPanelButtons(guild, arg));
    if (action === 'ppv') return previewPanel(interaction, guild, panel, true);
    if (action === 'post') {
      await upd();
      const r = await T.postPanel(guild, arg);
      if (!r.ok) return panels(arg, noteBad(r.text));
      done('panel posted', arg); return panels(arg, noteGood(`Posted in <#${panel.channelId}>.`));
    }
    if (action === 'pdel') return respond(interaction, viewConfirm('Delete this panel?', `setup:tickets:pdely:${arg}`, `setup:tickets:panels:${arg}`, 'The panel is removed from your settings and its posted message is deleted. Tickets that are open keep working.'));
    if (action === 'pdely') {
      await upd();
      const ch = panel.channelId && guild.channels.cache.get(panel.channelId);
      if (ch && panel.messageId) await ch.messages.delete(panel.messageId).catch(() => {});
      patch({ panels: st().panels.filter(p => p.id !== arg) }); done('panel deleted', arg); return panels(null, noteGood('Panel deleted.'));
    }
  }

  // look
  if (['lfmt', 'llay', 'lrow', 'lcol', 'lbn'].includes(action)) {
    await upd(); const look = (note) => respond(interaction, viewLook(guild, arg, note));
    if (!T.panelOf(st(), arg)) return panels(null, noteBad('That panel no longer exists.'));
    if (action === 'lfmt') { const v = looks.norm(interaction.values[0]); if (v) setPanel(arg, { format: v }); }
    if (action === 'llay') { const v = interaction.values[0]; if (pickable.includes(v)) setPanel(arg, { layout: v, dropdown: v === 'dropdown' }); }
    if (action === 'lrow') setPanel(arg, { buttonRows: { one: 1, two: 2, stack: 'stack' }[interaction.values[0]] || 1 });
    if (action === 'lcol') { const v = looks.COLOURS[interaction.values[0]]; if (v != null) setPanel(arg, { colour: v }); }
    if (action === 'lbn') setPanel(arg, { banner: !T.panelOf(st(), arg).banner });
    done('panel look', arg); return look(noteGood('Saved. Press Preview to see it. If the panel is already posted, press Update post.'));
  }
  if (['pbsel', 'pbcol', 'pbn', 'pbnm'].includes(action)) {
    const [pid, ck] = String(arg || '').split('.');
    if (action === 'pbsel') { await upd(); return respond(interaction, viewPanelButtons(guild, `${pid}.${interaction.values[0]}`)); }
    if (action === 'pbn') { const b = (T.panelOf(st(), pid)?.buttons || []).find(x => x.category === ck); if (!b) return respond(interaction, viewPanelButtons(guild, pid, noteBad('That button is gone.'))); return interaction.showModal(new ModalBuilder().setCustomId(`setup:tickets:pbnm:${pid}.${ck}`).setTitle('Button name and emoji').addComponents(input('label', 'Name (blank = the category name)', TextInputStyle.Short, b.label, 80, 'Support'), input('emoji', 'Emoji (blank = the category emoji)', TextInputStyle.Short, b.emoji, 50, '🎫'))); }
    if (action === 'pbnm') {
      const emoji = text('emoji');
      if (emoji && !okEmoji(emoji)) return respond(interaction, viewPanelButtons(guild, arg, noteBad('That is not an emoji I can use.')));
      setButton(pid, ck, { label: text('label'), emoji }); done('panel button', arg); return respond(interaction, viewPanelButtons(guild, arg, noteGood('Saved. Press Update post on the panel page to change the posted panel.')));
    }
    await upd(); if (T.COLOURS[interaction.values[0]]) setButton(pid, ck, { colour: interaction.values[0] });
    done('panel button colour', arg); return respond(interaction, viewPanelButtons(guild, arg, noteGood('Saved.')));
  }

  // ticket buttons
  if (action === 'bfmt') { await upd(); const v = looks.norm(interaction.values[0]); if (v && v !== 'fields') patch({ welcomeFormat: v }); done('ticket first message format', v); return respond(interaction, viewBtns(guild, null, noteGood('Saved. It applies to tickets opened from now on.'))); }
  if (action === 'bsel') { await upd(); return respond(interaction, viewBtns(guild, interaction.values[0])); }
  if (['bcol', 'bon', 'bnm', 'brs', 'bnmm'].includes(action)) {
    const sel = arg || 'o-claim', show = (note) => respond(interaction, viewBtns(guild, sel, note));
    if (action === 'bnm') { const look = T.buttonLook(st(), sel.slice(2), sel.startsWith('c-')); return interaction.showModal(new ModalBuilder().setCustomId(`setup:tickets:bnmm:${sel}`).setTitle('Button name and emoji').addComponents(input('label', 'Name', TextInputStyle.Short, look.label, 80, 'Close', true), input('emoji', 'Emoji (blank = none)', TextInputStyle.Short, look.emoji, 50, ''))); }
    if (action === 'bnmm') {
      const emoji = text('emoji'), label = text('label');
      if (emoji && !okEmoji(emoji)) return show(noteBad('That is not an emoji I can use.'));
      if (!label) return show(noteBad('A button needs a name.'));
      setBtnLook(sel, { label, emoji }); done('ticket button name', sel); return show(noteGood('Saved. Open tickets keep their old buttons; new ones use this.'));
    }
    await upd();
    if (action === 'bcol' && T.COLOURS[interaction.values[0]]) setBtnLook(sel, { style: interaction.values[0] });
    if (action === 'bon') { const look = T.buttonLook(st(), sel.slice(2), sel.startsWith('c-')); setBtnLook(sel, { on: !look.on }); }
    if (action === 'brs') { const closed = sel.startsWith('c-'), field = closed ? 'closedButtons' : 'buttons', next = { ...st()[field] }; delete next[sel.slice(2)]; patch({ [field]: next }); }
    done(`ticket button ${action}`, sel); return show(noteGood('Saved.'));
  }

  // closing
  if (action === 'cstyle') { await upd(); const v = interaction.values[0]; if (T.CLOSE_STYLES[v]) patch({ closeStyle: v }); done('close style', v); return respond(interaction, viewClosing(guild, noteGood('Saved.'))); }
  if (action === 'ocat' || action === 'ccat') {
    await upd(); const channel = interaction.channels.first(), key = action === 'ocat' ? 'openCategoryId' : 'closedCategoryId';
    patch({ [key]: channel?.id || null }); done(key, channel?.name || 'cleared');
    return respond(interaction, viewClosing(guild, noteGood(channel ? `Saved: **${channel.name}**.` : 'Cleared.')));
  }
  if (action === 'cnf') { await upd(); patch({ closeConfirm: !st().closeConfirm }); return respond(interaction, viewClosing(guild, noteGood('Saved.'))); }
  if (action === 'ccl') { await upd(); patch({ creatorClose: !st().creatorClose }); return respond(interaction, viewClosing(guild, noteGood('Saved.'))); }
  if (action === 'npm') return interaction.showModal(new ModalBuilder().setCustomId('setup:tickets:npmm').setTitle('Ticket name pattern').addComponents(input('p', 'Pattern', TextInputStyle.Short, st().namePattern, 60, '{category}-{number}', true)));
  if (action === 'npmm') {
    const p = text('p'); if (!p) return respond(interaction, viewClosing(guild, noteBad('The pattern can\'t be empty.')));
    if (/\{(?!user\}|category\}|number\}|server\}|id\})[^}]*\}/i.test(p)) return respond(interaction, viewClosing(guild, noteBad('Use only `{category}`, `{number}`, `{user}` and `{server}`.')));
    patch({ namePattern: p }); done('name pattern', p); return respond(interaction, viewClosing(guild, noteGood(`Tickets are named like \`${T.channelName(p, { user: 'alex', category: 'support', number: '0001', server: guild.name })}\`.`)));
  }

  // limits
  if (['lpu', 'lps', 'lpa', 'lpr'].includes(action)) {
    await upd();
    if (action === 'lpr') patch({ pingRoleIds: [...interaction.roles.values()].filter(r => r.id !== guild.id).map(r => r.id).slice(0, 5) });
    else { const n = Number(interaction.values[0]); if (Number.isInteger(n) && n >= 0 && n <= 1000) patch({ [{ lpu: 'limitPerUser', lps: 'limitPerStaff', lpa: 'pingAfterMin' }[action]]: n }); }
    done(`limits ${action}`); return respond(interaction, viewLimits(guild, noteGood('Saved.')));
  }

  // transcripts and ratings
  if (['tfmt', 'tto', 'tdays', 'tau', 'rat'].includes(action)) {
    await upd(); const tr = { ...st().transcript };
    if (action === 'tfmt' && ['html', 'text', 'off'].includes(interaction.values[0])) tr.format = interaction.values[0];
    if (action === 'tto' && ['log', 'dm', 'both'].includes(interaction.values[0])) tr.to = interaction.values[0];
    if (action === 'tdays') { const n = Number(interaction.values[0]); if (n >= 1 && n <= 365) tr.days = n; }
    if (action === 'tau') tr.auto = !tr.auto;
    if (action === 'rat') patch({ rating: !st().rating }); else patch({ transcript: tr });
    done(`transcripts ${action}`); return respond(interaction, viewTranscripts(guild, noteGood('Saved.')));
  }

  // events
  if (action === 'evs') {
    await upd(); const on = new Set(interaction.values), events = {};
    for (const k of Object.keys(T.EVENTS)) events[k] = on.has(k);
    patch({ events }); done('log events'); return respond(interaction, viewEvents(guild, noteGood('Saved.')));
  }
  if (action === 'mklog') {
    return require('./channelStep').open(interaction, {
      feature: 'tickets', title: 'The ticket log channel', intro: 'Only staff can see this channel. Ticket events and transcripts are posted here.',
      items: [{ key: 'tickets-log', name: 'ticket-log', kind: 'text', topic: 'Ticket events and transcripts', locked: true }],
      overwrites: (g) => [
        { id: g.id, deny: ['ViewChannel'] }, { id: g.members.me.id, allow: ['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles'] },
        ...T.settings(g.id).staffRoleIds.filter(id => g.roles.cache.has(id)).map(id => ({ id, allow: ['ViewChannel', 'ReadMessageHistory'], deny: ['SendMessages'] })),
      ],
      cancelled: async () => viewEvents(guild),
      onDone: async (i, created) => {
        const channel = guild.channels.cache.get(created[0]?.id);
        if (!channel) return viewEvents(guild, noteBad('The channel was made, but I can no longer see it.'));
        patch({ logChannelId: channel.id }); done('log channel made', `#${channel.name}`);
        return viewEvents(guild, noteGood(`Made ${channel}. Only staff can see it.`));
      },
    });
  }
  log('WARN', 'Unknown tickets setup action', { action });
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS, parseQuestions, formText };
