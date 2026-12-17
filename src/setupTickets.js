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
 *   chans     every channel in one place: ticket categories, log, transcripts, and making what is missing
 *   wiz       the guided setup, step by step
 *   ar        automatic replies for one category (keywords the bot answers inside a ticket)
 *   sr        saved replies staff send with /ticket reply
 *
 * customIds: setup:tickets[:<action>[:<arg>]]   (arg is a category key, a panel id, or <panel>.<category>)
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType, MessageFlags,
} = require('discord.js');
const kit = require('./setupKit');
const T = require('./tickets');
const FQ = require('./formQuestions');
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
      ['Transcript channel', st.transcriptChannelId ? chan(st.transcriptChannelId) : 'The log channel'],
      ['Tickets are', st.mode === 'threads' ? 'Private threads' : 'Private channels'],
      ['Categories', st.categories.length ? clip(st.categories.map(catLine).join(', '), 300) : '*none yet*'],
      ['Panels', st.panels.length ? `${st.panels.filter(p => p.messageId).length} posted of ${st.panels.length}` : '*none yet*'],
      ['Open now', String(open)],
    ],
  });
  return { embeds: [embed], components: [
    roleMulti('setup:tickets:staff', 'Which roles are ticket staff?', st.staffRoleIds),
    menu('setup:tickets:mode', 'Private channels or private threads?', [
      { label: 'Private channels', value: 'channels', description: 'One channel per ticket, in a category you choose', default: st.mode !== 'threads' },
      { label: 'Private threads', value: 'threads', description: 'A thread in the panel channel, so no extra channels are made', default: st.mode === 'threads' }]),
    row(button('setup:tickets:cats', 'Categories', ButtonStyle.Primary), button('setup:tickets:panels', 'Panels', ButtonStyle.Primary), button('setup:tickets:chans', 'Where things go', ButtonStyle.Primary), button('setup:tickets:closing', 'Closing'), button('setup:tickets:more', 'Limits and more')),
    row(button('setup:tickets:wiz:1', st.categories.length ? 'Guided setup' : 'Start here: guided setup', st.categories.length ? ButtonStyle.Secondary : ButtonStyle.Success), button('setup:tickets:rm', 'Remove feature', ButtonStyle.Danger)),
    bar({ toggle: { id: 'setup:tickets:tg', on: st.on }, preview: 'setup:tickets:pv', reset: 'setup:tickets:rs' }),
  ] };
}

function viewMore(guild, note) {
  const st = T.settings(guild.id);
  const embed = screen({ section: SECTION, title: 'More ticket settings', state: stateOf(st), note, intro: 'Limits, transcripts, ratings, the log, the buttons inside a ticket, Escalate and saved replies.', fields: [
    ['Per person', st.limitPerUser ? `${st.limitPerUser} open` : 'No limit'], ['Per staff member', st.limitPerStaff ? `${st.limitPerStaff} claimed` : 'No limit'], ['Ping staff after', st.pingAfterMin ? `${st.pingAfterMin} min` : 'Off'],
    ['Transcripts', st.transcript.format === 'off' ? 'Off' : `${T.FORMATS[st.transcript.format].label}, ${{ log: 'to the log', dm: 'to the opener', both: 'to both' }[st.transcript.to]}, ${st.transcript.days} days`], ['Rating', st.rating ? 'Asked after closing' : 'Off'],
    ['Logged events', `${Object.keys(T.EVENTS).filter(k => st.events[k] !== false).length} of ${Object.keys(T.EVENTS).length}`], ['Saved replies', String(st.replies.length)]] });
  return { embeds: [embed], components: [
    row(button('setup:tickets:limits', 'Limits and pings', ButtonStyle.Primary), button('setup:tickets:tr', 'Transcripts and ratings', ButtonStyle.Primary), button('setup:tickets:events', 'Log events', ButtonStyle.Primary), button('setup:tickets:btns', 'Ticket buttons'), button('setup:tickets:sr', 'Saved replies')),
    row(button('setup:tickets:esc', 'Escalate', ButtonStyle.Primary), button('setup:tickets:fmsg', 'First message look', ButtonStyle.Primary)),
    bar({ back: ['tickets', 'Back'] }),
  ] };
}

const formText = (cat) => {
  const parts = T.formsOf(cat);
  return parts.length ? parts.map(p => p.map(FQ.lineText).join('\n')).join('\n---\n') : '';
};

/** The questions numbered the way a condition counts them. */
const questionList = (parts) => `${parts.flat().length} in ${parts.length} part${parts.length === 1 ? '' : 's'}\n${FQ.listText(parts.flat())}`;

function viewCats(guild, key, note) {
  const st = T.settings(guild.id), cat = T.categoryOf(st, key) || st.categories[0] || null;
  const parts = cat ? T.formsOf(cat) : [];
  const embed = screen({
    section: SECTION, title: 'Categories', state: st.categories.length ? (st.on ? 'on' : 'off') : 'setup', note,
    intro: cat ? 'The kinds of ticket members can open. Pick one to change it.' : 'Add the first kind of ticket: make your own, or start from a preset. You can change everything afterwards.',
    fields: cat ? [
      ['Checklist', [`${cat.desc ? '✅' : '⬜'} Description`, `${parts.length ? '✅' : '⬜'} Questions`, `${cat.welcome?.title || cat.welcome?.text ? '✅' : '⬜'} Welcome text`, `${(cat.staffRoleIds || []).length || st.staffRoleIds.length ? '✅' : '⬜'} Staff`, `${cat.openCategoryId ? '✅' : '⬜'} Its own category`].join(' · ')],
      ['Name', catLine(cat)], ['Description', cat.desc || '*none*'], ['Hours', cat.hours || '*not shown*'], ['Ticket names', cat.namePattern ? `\`${cat.namePattern}\`` : `The server's: \`${st.namePattern}\``],
      ['Questions', parts.length ? questionList(parts) : 'None, opens straight away'], ['Question options', FQ.syntaxHelp()],
      ['Staff', cat.staffRoleIds?.length ? roles(cat.staffRoleIds) : 'The server staff roles'], ['Status', cat.open === false ? 'Closed to new tickets' : 'Open'],
      ['Auto replies', (cat.autoReplies || []).length ? `${cat.autoReplies.length} set` : 'None'],
      ['Own channels', [cat.openCategoryId || cat.closedCategoryId ? 'its own categories' : null, cat.logChannelId ? 'a log' : null, cat.transcriptChannelId ? 'transcripts' : null].filter(Boolean).join(', ') || 'None, it uses the server\'s'],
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
  comps.push(bar({ preview: cat ? `setup:tickets:cpv:${cat.key}` : null, back: ['tickets', 'Back'], extra: cat ? [button(`setup:tickets:ar:${cat.key}`, `Auto replies${(cat.autoReplies || []).length ? ` (${cat.autoReplies.length})` : ''}`), button(`setup:tickets:cch:${cat.key}`, 'Channels'), button(`setup:tickets:hp:${cat.key}`, `Before opening${T.helpOf(cat).on ? ' (on)' : ''}`)] : [] }));
  return { embeds: [embed], components: comps.slice(0, 5) };
}

function detailsModal(cat) {
  return new ModalBuilder().setCustomId(`setup:tickets:cdetm:${cat.key}`).setTitle('Category details').addComponents(
    input('label', 'Name', TextInputStyle.Short, cat.label, 80, 'Support', true), input('emoji', 'Emoji (blank = none)', TextInputStyle.Short, cat.emoji, 50, '🎫'),
    input('desc', 'Description (blank = none)', TextInputStyle.Short, cat.desc, 100, 'Get help from the team'), input('hours', 'Support hours (blank = not shown)', TextInputStyle.Short, cat.hours, 60, 'Weekdays 9 AM to 6 PM'),
    input('pattern', 'Ticket names (blank = the server pattern)', TextInputStyle.Short, cat.namePattern, 60, '{category}-{number}'));
}
/** A new kind of ticket, made from scratch in the guided setup. */
function newKindModal() {
  return new ModalBuilder().setCustomId('setup:tickets:wnewm').setTitle('Make your own kind of ticket').addComponents(
    input('label', 'Name', TextInputStyle.Short, '', 80, 'Partnerships', true), input('emoji', 'Emoji (blank = none)', TextInputStyle.Short, '', 50, '🤝'),
    input('desc', 'Description (blank = none)', TextInputStyle.Short, '', 100, 'Work with us'),
    row(new TextInputBuilder().setCustomId('q').setLabel('Questions, one per line (blank = none)').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(600).setPlaceholder('What is your project?')));
}
const nameModal = (id, title, value) => new ModalBuilder().setCustomId(id).setTitle(clip(title, 45)).addComponents(input('p', 'Ticket names (blank = the server pattern)', TextInputStyle.Short, value, 60, '{category}-{number}'));
/** What is wrong with a ticket name pattern, or '' when it is fine (or blank). */
const badPattern = (p) => (p && /\{(?!user\}|category\}|number\}|server\}|id\})[^}]*\}/i.test(p) ? 'Use only `{category}`, `{number}`, `{user}` and `{server}`.' : '');
function questionsModal(cat) {
  return new ModalBuilder().setCustomId(`setup:tickets:cqm:${cat.key}`).setTitle('Questions').addComponents(
    input('q', 'One question per line', TextInputStyle.Paragraph, formText(cat), 4000, 'Platform? (choice: PC / Xbox)\nDetails (min 50) (optional)\nConsole? (choice: A / B) (if 1 = Xbox)'));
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
  for (const p of parts) if (p.length > T.MAX_Q) return { error: `A part can hold at most ${T.MAX_Q} questions. Start the next part with a line of three dashes.` };
  const r = FQ.parseLines(parts.flat(), { limit: 200 });
  if (r.error) return { error: r.error };
  const forms = [];
  let at = 0;
  for (const p of parts) { forms.push(r.questions.slice(at, at + p.length)); at += p.length; }
  const breaks = new Set(forms.map((_, k) => forms.slice(0, k).reduce((n, f) => n + f.length, 0)));
  const need = FQ.partCount(r.questions, { breaks });
  if (need > T.MAX_FORM_PARTS) return { error: `With the conditions, this form would need ${need} parts, and the limit is ${T.MAX_FORM_PARTS}. A question that depends on an answer is asked in a later part than the one it depends on, so use fewer of them or put them together.` };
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
    bar({ preview: `setup:tickets:ppv:${id}`, back: [`tickets:panels:${id}`, 'Back'], extra: [button(`setup:tickets:lbn:${id}`, `${panel.banner ? 'Turn off' : 'Turn on'} banner`, panel.banner ? ButtonStyle.Secondary : ButtonStyle.Success)] }),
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

/** /setup > Tickets > More > Escalate: what happens when staff send a ticket on to another kind of ticket. */
const ESCALATE_WORDS = '{staff} {from} {to} {reason} {user} {number}';
const escalateSample = { staff: '@Mia', from: 'Support', to: 'Report', reason: 'This needs a moderator.', user: '@Sam', number: '0042' };
function viewEscalate(guild, note) {
  const st = T.settings(guild.id), e = st.escalate, on = T.buttonLook(st, 'escalate').on;
  const embed = screen({ section: SECTION, title: 'Escalate', state: on ? 'on' : 'off', note,
    intro: 'Staff send a ticket on to another kind of ticket and its team, with a reason. It works from the Escalate button inside a ticket and from `/ticket escalate`.',
    fields: [['Escalate button', on ? 'Shown in tickets' : 'Hidden, so only `/ticket escalate` works'], ['Hand the ticket back', e.unclaim ? 'Yes, it is free to claim again' : 'No, whoever claimed it keeps it'],
      ['Rename the ticket', e.rename ? `Yes, using the name pattern \`${st.namePattern}\`` : 'No'], ['Post the new kind\'s welcome', e.welcome ? 'Yes, its welcome title and text are posted after the escalation message' : 'No'], ['Message in the ticket', e.message ? short(e.message, 300) : 'The default: who escalated it, where to, and the reason'], ['Words you can use', `\`${ESCALATE_WORDS}\``]] });
  return { embeds: [embed], components: [
    row(button('setup:tickets:esb', on ? 'Hide the Escalate button' : 'Show the Escalate button', on ? ButtonStyle.Secondary : ButtonStyle.Success), button('setup:tickets:esu', e.unclaim ? 'Turn off: free it for others to claim' : 'Turn on: free it for others to claim', e.unclaim ? ButtonStyle.Secondary : ButtonStyle.Success),
      button('setup:tickets:esr', e.rename ? 'Turn off: rename the ticket' : 'Turn on: rename the ticket', e.rename ? ButtonStyle.Secondary : ButtonStyle.Success), button('setup:tickets:esw', e.welcome ? 'Turn off: post the new welcome' : 'Turn on: post the new welcome', e.welcome ? ButtonStyle.Secondary : ButtonStyle.Success), button('setup:tickets:esm', 'Message wording')),
    bar({ preview: 'setup:tickets:espv', back: ['tickets:more', 'Back'] }),
  ] };
}

function viewBtns(guild, arg, note) {
  const st = T.settings(guild.id);
  const all = [...Object.keys(T.BUTTONS).map(k => `o-${k}`), ...Object.keys(T.CLOSED_BUTTONS).map(k => `c-${k}`)];
  const sel = all.includes(arg) ? arg : all[0], closed = sel.startsWith('c-'), key = sel.slice(2), look = T.buttonLook(st, key, closed), def = (closed ? T.CLOSED_BUTTONS : T.BUTTONS)[key];
  const embed = screen({ section: SECTION, title: 'Ticket buttons', state: null, note,
    intro: 'The buttons inside a ticket, and the bar under a closed one. Pick a button, then switch it on or off, rename it, or change its colour. How the first message looks is on its own screen.',
    fields: [['Button', `${closed ? 'After closing' : 'In a ticket'}: ${def.label}`], ['What it does', def.help], ['Shown', look.on ? 'Yes' : 'No'], ['Name', look.label], ['Emoji', look.emoji || '*none*'], ['Colour', T.COLOURS[look.style]]] });
  return { embeds: [embed], components: [
    menu('setup:tickets:bsel', 'Which button?', [...Object.entries(T.BUTTONS).map(([k, b]) => ({ label: `${b.label}${T.buttonLook(st, k).on ? '' : ' (off)'}`, value: `o-${k}`, description: 'In a ticket', default: sel === `o-${k}` })), ...Object.entries(T.CLOSED_BUTTONS).map(([k, b]) => ({ label: `${b.label}${T.buttonLook(st, k, true).on ? '' : ' (off)'}`, value: `c-${k}`, description: 'After closing', default: sel === `c-${k}` }))]),
    menu(`setup:tickets:bcol:${sel}`, 'Colour', COLOUR_OPTS.map(o => ({ ...o, default: look.style === o.value }))),
    row(button(`setup:tickets:bon:${sel}`, look.on ? 'Hide this button' : 'Show this button', look.on ? ButtonStyle.Secondary : ButtonStyle.Success), button(`setup:tickets:bnm:${sel}`, 'Name and emoji'), button(`setup:tickets:brs:${sel}`, 'Reset this button')),
    bar({ preview: 'setup:tickets:wpv', back: ['tickets:more', 'Back'] }),
  ] };
}

/** How the first message in a ticket looks (the buttons inside it are on their own screen). */
function viewFirstMessage(guild, note) {
  const st = T.settings(guild.id), fmt = looks.norm(st.welcomeFormat || 'container') || 'container';
  const embed = screen({ section: SECTION, title: 'First message in a ticket', state: null, note,
    intro: 'The look of the message the bot posts when a ticket opens. It applies to tickets opened from now on. Preview shows it with an example ticket.',
    fields: [['Look', looks.STYLES[fmt]], ['What it is', looks.STYLE_HELP[fmt]]] });
  return { embeds: [embed], components: [
    menu('setup:tickets:bfmt', 'How the first message in a ticket looks', Object.entries(looks.STYLES).filter(([v]) => v !== 'fields').map(([value, label]) => ({ label, value, description: looks.STYLE_HELP[value].slice(0, 100), default: fmt === value }))),
    bar({ preview: 'setup:tickets:wpv', back: ['tickets:more', 'Back'] }),
  ] };
}

const DELETE_DAYS = [0, 1, 3, 7, 14, 30, 90];
const deleteText = (st) => (st.closeStyle === 'delete' ? 'Straight away (the channel goes when the ticket closes)' : st.deleteClosedDays ? `${st.deleteClosedDays} day${st.deleteClosedDays === 1 ? '' : 's'} after closing` : 'Never, they are kept');
const deleteMenu = (id, st) => menu(id, 'Delete closed tickets after…', DELETE_DAYS.map(d => ({ label: d ? `${d} day${d === 1 ? '' : 's'} after closing` : 'Never, keep them', value: String(d), description: d ? 'The channel is deleted. The transcript stays for its own number of days.' : 'Closed tickets stay until staff delete them', default: st.deleteClosedDays === d })));
function viewClosing(guild, note) {
  const st = T.settings(guild.id), cat = (id) => (id && guild.channels.cache.get(id) ? `**${guild.channels.cache.get(id).name}**` : '*none*');
  const embed = screen({ section: SECTION, title: 'Closing tickets', state: null, note, intro: 'What happens when a ticket is closed, and where tickets live. Turning on deleting also removes closed tickets that are already older than that.',
    fields: [['On close', T.CLOSE_STYLES[st.closeStyle].label], ['Ask first', st.closeConfirm ? 'Yes, with a confirm button' : 'No'], ['Opener can close', st.creatorClose ? 'Yes' : 'Staff only'],
      ['Closed tickets are deleted', deleteText(st)], ['New tickets go in', cat(st.openCategoryId)], ['Closed tickets move to', st.closeStyle === 'rename' ? cat(st.closedCategoryId) : 'Not used'], ['Name pattern', `\`${st.namePattern}\``]] });
  return { embeds: [embed], components: [
    menu('setup:tickets:cstyle', 'What happens when a ticket is closed?', Object.entries(T.CLOSE_STYLES).map(([value, c]) => ({ label: c.label, value, description: c.desc.slice(0, 100), default: st.closeStyle === value }))),
    deleteMenu('setup:tickets:cdel', st),
    row(button('setup:tickets:cnf', `${st.closeConfirm ? 'Turn off' : 'Turn on'} ask first`, st.closeConfirm ? ButtonStyle.Secondary : ButtonStyle.Success), button('setup:tickets:ccl', `${st.creatorClose ? 'Turn off' : 'Turn on'} opener can close`, st.creatorClose ? ButtonStyle.Secondary : ButtonStyle.Success), button('setup:tickets:npm', 'Name pattern'), button('setup:tickets:chans', 'Channels')),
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
  const embed = screen({ section: SECTION, title: 'Transcripts and ratings', state: tr.format === 'off' ? 'off' : 'on', note, intro: 'A copy of the chat is saved when a ticket closes. It is deleted after the number of days you choose. Staff who press the Transcript button choose the file themselves.',
    fields: [['Format', tr.format === 'off' ? 'Off' : T.FORMATS[tr.format].label], ['Sent to', { log: 'The log channel', dm: 'The person who opened it', both: 'Both' }[tr.to]], ['Kept for', `${tr.days} days`], ['Made on close', tr.auto ? 'Automatically' : 'Only when a staff member asks'], ['Rating', st.rating ? 'Asked by DM after closing' : 'Off']] });
  return { embeds: [embed], components: [
    menu('setup:tickets:tfmt', 'Transcript format', [...Object.entries(T.FORMATS).map(([value, f]) => ({ label: f.label, value, description: f.desc, default: tr.format === value })), { label: 'Off', value: 'off', description: 'No transcripts', default: tr.format === 'off' }]),
    menu('setup:tickets:tto', 'Where the transcript goes', [{ label: 'The log channel', value: 'log', default: tr.to === 'log' }, { label: 'The person who opened the ticket', value: 'dm', default: tr.to === 'dm' }, { label: 'Both', value: 'both', default: tr.to === 'both' }]),
    menu('setup:tickets:tdays', 'How long transcripts are kept', [7, 30, 60, 90, 180, 365].map(v => ({ label: `${v} days`, value: String(v), default: tr.days === v }))),
    row(button('setup:tickets:tau', `${tr.auto ? 'Turn off' : 'Turn on'} made on close`, tr.auto ? ButtonStyle.Secondary : ButtonStyle.Success), button('setup:tickets:rat', `${st.rating ? 'Turn off' : 'Turn on'} rating`, st.rating ? ButtonStyle.Secondary : ButtonStyle.Success)),
    bar({ back: ['tickets:more', 'Back'] }),
  ] };
}

function viewEvents(guild, note) {
  const st = T.settings(guild.id);
  const embed = screen({ section: SECTION, title: 'Log events', state: st.logChannelId ? 'on' : 'setup', note, intro: 'Pick the events that are written to the log. The log channel itself is chosen on **Where things go**.',
    fields: [['Log channel', chan(st.logChannelId)], ['Recorded', list(Object.keys(T.EVENTS).filter(k => st.events[k] !== false).map(k => T.EVENTS[k]), 'Nothing')], ['Own channels', Object.keys(st.eventChannels).length ? `${Object.keys(st.eventChannels).length} of ${Object.keys(T.EVENTS).length} events` : 'None, everything goes to the log channel']] });
  return { embeds: [embed], components: [
    menu('setup:tickets:evs', 'Which events are logged?', Object.entries(T.EVENTS).map(([value, label]) => ({ label, value, default: st.events[value] !== false })), { min: 0, max: Object.keys(T.EVENTS).length }),
    row(button('setup:tickets:mklog', 'Make a log channel for me', ButtonStyle.Primary, !!st.logChannelId), button('setup:tickets:evch:e', 'Log channels by event'), button('setup:tickets:chans', 'Where things go')),
    bar({ back: ['tickets:more', 'Back'] }),
  ] };
}

function viewConfirm(what, yes, no, text) {
  return { embeds: [screen({ section: SECTION, title: what, state: null, intro: text, colour: kit.RED })], components: [row(button(yes, 'Yes, do it', ButtonStyle.Danger), button(no, 'No, keep it'))] };
}

// ---------- channels: every channel the tickets use, in one place ----------
const inCat = (guild, id) => (id && guild.channels.cache.get(id) ? `<#${id}>` : '*not set*');
const missingChannels = (guild, st) => {
  const have = (id) => !!(id && guild.channels.cache.get(id));
  const out = [];
  if (st.mode === 'channels' && !have(st.openCategoryId)) out.push({ key: 'open', name: 'Tickets', kind: 'category', topic: 'Where new tickets are made' });
  if (st.mode === 'channels' && st.closeStyle === 'rename' && !have(st.closedCategoryId)) out.push({ key: 'closed', name: 'Closed tickets', kind: 'category', topic: 'Where closed tickets are kept' });
  if (!have(st.logChannelId)) out.push({ key: 'log', name: 'ticket-log', kind: 'text', topic: 'Ticket events', locked: false });
  if (!have(st.transcriptChannelId) && st.transcript.format !== 'off') out.push({ key: 'transcripts', name: 'ticket-transcripts', kind: 'text', topic: 'Saved copies of closed tickets' });
  return out;
};

/** One line each for the events that have a log channel of their own. */
function ownEvents(guild, st) {
  const lines = Object.entries(T.EVENTS).filter(([k]) => eventHave(guild, st, k)).map(([k, label]) => `${label}: <#${st.eventChannels[k]}>`);
  return lines.length ? clip(lines.join('\n'), 900) : 'None. Every event goes to the log channel.';
}
/** The ticket types that have a category, log or transcript channel of their own, and which of those. */
function ownCategories(st) {
  const lines = st.categories.map(c => [c.label, [c.openCategoryId || c.closedCategoryId ? 'categories' : null, c.logChannelId ? 'log' : null, c.transcriptChannelId ? 'transcripts' : null].filter(Boolean)]).filter(([, w]) => w.length).map(([l, w]) => `${l}: ${w.join(', ')}`);
  return lines.length ? `${clip(lines.join('\n'), 800)}\n-# Change these under Categories, then the ticket type, then Channels.` : 'None. Every ticket type uses the channels above.';
}

function viewChannels(guild, note, back = 'c') {
  const st = T.settings(guild.id), wiz = /^w\d$/.test(back);
  const lack = missingChannels(guild, st);
  const embed = screen({
    section: SECTION, title: 'Where things go', state: null, note,
    intro: st.mode === 'threads' ? 'Tickets are private threads inside each panel channel, so there is no ticket category. Pick where the log and transcripts go.' : 'Pick where tickets are made, where closed ones are kept, and where the log and transcripts go. Or let me make what is missing: you see the names first and can change them.',
    fields: [
      ['New tickets go in', st.mode === 'threads' ? 'Threads in the panel channel' : inCat(guild, st.openCategoryId)],
      ['Closed tickets move to', st.closeStyle === 'rename' ? inCat(guild, st.closedCategoryId) : `Not used (closing is set to ${T.CLOSE_STYLES[st.closeStyle].label.toLowerCase()})`],
      ['Log channel', inCat(guild, st.logChannelId)],
      ['Transcript channel', st.transcriptChannelId ? inCat(guild, st.transcriptChannelId) : 'The log channel'],
      ['Panels', st.panels.length ? st.panels.map(p => `${p.title || p.id}: ${inCat(guild, p.channelId)}`).join('\n').slice(0, 900) : '*none yet*'],
      ['Log by event', ownEvents(guild, st)],
      ['Ticket types with their own places', ownCategories(st)],
    ],
  });
  const comps = [];
  if (st.mode !== 'threads') comps.push(chanPick(`setup:tickets:ocat:${back}`, 'Category for new tickets', st.openCategoryId, [ChannelType.GuildCategory]));
  if (st.mode !== 'threads' && st.closeStyle === 'rename') comps.push(chanPick(`setup:tickets:ccat:${back}`, 'Category closed tickets move to', st.closedCategoryId, [ChannelType.GuildCategory]));
  comps.push(chanPick(`setup:tickets:log:${back}`, 'Log channel', st.logChannelId));
  comps.push(chanPick(`setup:tickets:tchan:${back}`, 'Transcript channel (blank = the log channel)', st.transcriptChannelId));
  const make = button(`setup:tickets:mkall:${back}`, lack.length ? `Make what is missing (${lack.length})` : 'Nothing is missing', ButtonStyle.Success, !lack.length);
  const byEvent = button(`setup:tickets:evch:${back}`, 'Log channels by event');
  if (wiz) comps.push(row(make, byEvent, button(`setup:tickets:wiz:${Number(back[1]) - 1}`, 'Previous'), button(`setup:tickets:wiz:${Number(back[1]) + 1}`, 'Next', ButtonStyle.Primary)));
  else comps.push(bar({ extra: [make, byEvent], back: ['tickets', 'Back'] }));
  return { embeds: [embed], components: comps.slice(0, 5) };
}

// ---------- log channels, one for each kind of event ----------
const EVENT_GROUPS = {
  opened:   { name: 'ticket-opened',   topic: 'Tickets that were opened', events: ['opened'] },
  closed:   { name: 'ticket-closed',   topic: 'Tickets that were closed, reopened or deleted, and their transcripts', events: ['closed', 'reopened', 'deleted', 'transcript'] },
  activity: { name: 'ticket-activity', topic: 'Tickets that were claimed or handed over, and people added or removed', events: ['claimed', 'reassigned', 'added'] },
  rated:    { name: 'ticket-ratings',  topic: 'The ratings people give after a ticket closes', events: ['rated'] },
};
const eventHave = (guild, st, ev) => !!(st.eventChannels[ev] && guild.channels.cache.get(st.eventChannels[ev]));
const missingEventChannels = (guild, st) => Object.entries(EVENT_GROUPS).filter(([, g]) => !g.events.some(e => eventHave(guild, st, e)))
  .map(([key, g]) => ({ key: `ev-${key}`, name: g.name, kind: 'text', topic: g.topic, on: key !== 'rated' || st.rating }));
const eventBack = (back) => (back === 'e' ? 'tickets:events' : /^w\d$/.test(back) ? `tickets:wiz:${back[1]}` : 'tickets:chans');
/** Staff can read these channels, nobody else can see them, and only the bot writes in them. */
const logOverwrites = (g, staffIds) => [
  { id: g.id, deny: ['ViewChannel'] }, { id: g.members.me.id, allow: ['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles'] },
  ...staffIds.filter(id => g.roles.cache.has(id)).map(id => ({ id, allow: ['ViewChannel', 'ReadMessageHistory'], deny: ['SendMessages'] })),
];

function viewEventChannels(guild, evIn, back = 'c', note) {
  const st = T.settings(guild.id), ev = T.EVENTS[evIn] ? evIn : Object.keys(T.EVENTS)[0], lack = missingEventChannels(guild, st);
  const where = (e) => (eventHave(guild, st, e) ? `<#${st.eventChannels[e]}>` : 'Main log');
  const embed = screen({ section: SECTION, title: 'Log channels by event', state: null, note,
    intro: 'Send each kind of event to a channel of its own. An event without one goes to the log channel of its category if that has one, and otherwise to the main log channel.',
    fields: [['Main log', inCat(guild, st.logChannelId)], ...Object.entries(T.EVENTS).map(([k, label]) => [label, where(k)])] });
  return { embeds: [embed], components: [
    menu(`setup:tickets:evsel:${back}`, 'Pick an event…', Object.entries(T.EVENTS).map(([value, label]) => ({ label, value, description: eventHave(guild, st, value) ? clip(`Its own channel: #${guild.channels.cache.get(st.eventChannels[value]).name}`, 100) : 'Goes to the main log', default: value === ev }))),
    chanPick(`setup:tickets:evset:${back}.${ev}`, `Channel for: ${T.EVENTS[ev]} (blank = the main log)`, eventHave(guild, st, ev) ? st.eventChannels[ev] : null),
    row(button(`setup:tickets:evmk:${back}.${ev}`, lack.length ? `Make channels for me (${lack.length})` : 'Nothing is missing', ButtonStyle.Success, !lack.length), button(`setup:tickets:evclr:${back}.${ev}`, 'Use the main log for all', ButtonStyle.Secondary, !Object.keys(st.eventChannels).length)),
    bar({ back: [eventBack(back), 'Back'] }),
  ] };
}

// ---------- the channels of one category ----------
const CAT_CHANNEL_FIELDS = { cocat: 'openCategoryId', cccat: 'closedCategoryId', clog: 'logChannelId', ctr: 'transcriptChannelId' };
function viewCatChannels(guild, key, note) {
  const st = T.settings(guild.id), cat = T.categoryOf(st, key);
  if (!cat) return viewCats(guild, null, noteBad('That category no longer exists.'));
  const threads = st.mode === 'threads', renames = st.closeStyle === 'rename';
  const own = (id, fallback) => (id && guild.channels.cache.get(id) ? `<#${id}>` : fallback);
  const server = (id, none = '*not set*') => `The server's: ${id && guild.channels.cache.get(id) ? `<#${id}>` : none}`;
  const embed = screen({ section: SECTION, title: `Channels · ${cat.label}`, state: null, note,
    intro: 'Give this kind of ticket places of its own. Anything left blank uses the server\'s channels from **Where things go**.',
    fields: [
      ...(threads ? [] : [['New tickets go in', own(cat.openCategoryId, server(st.openCategoryId))]]),
      ...(!threads && renames ? [['Closed tickets move to', own(cat.closedCategoryId, server(st.closedCategoryId))]] : []),
      ['Log channel', own(cat.logChannelId, server(st.logChannelId))],
      ['Transcript channel', own(cat.transcriptChannelId, st.transcriptChannelId ? server(st.transcriptChannelId) : 'The log channel')],
    ] });
  const comps = [];
  if (!threads) comps.push(chanPick(`setup:tickets:cocat:${key}`, 'Category for new tickets (blank = the server\'s)', cat.openCategoryId, [ChannelType.GuildCategory]));
  if (!threads && renames) comps.push(chanPick(`setup:tickets:cccat:${key}`, 'Category closed tickets move to (blank = the server\'s)', cat.closedCategoryId, [ChannelType.GuildCategory]));
  comps.push(chanPick(`setup:tickets:clog:${key}`, 'Log channel (blank = the server\'s)', cat.logChannelId));
  comps.push(chanPick(`setup:tickets:ctr:${key}`, 'Transcript channel (blank = the server\'s)', cat.transcriptChannelId));
  const lack = catChannelItems(guild, st, cat);
  comps.push(bar({ extra: [button(`setup:tickets:cmk:${key}`, lack.length ? `Make channels for this category (${lack.length})` : 'Nothing to make', ButtonStyle.Success, !lack.length),
    button(`setup:tickets:cclr:${key}`, 'Use the server\'s', ButtonStyle.Secondary, !Object.values(CAT_CHANNEL_FIELDS).some(f => cat[f])), button('setup:tickets:chans', 'Where things go')], back: [`tickets:cats:${key}`, 'Back'] }));
  return { embeds: [embed], components: comps.slice(0, 5) };
}
const slugOf = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'tickets';
/** What "make channels for this category" would create: only what the category does not have yet. */
function catChannelItems(guild, st, cat) {
  const have = (id) => !!(id && guild.channels.cache.get(id)), slug = slugOf(cat.label), out = [];
  if (st.mode === 'channels' && !have(cat.openCategoryId)) out.push({ key: 'open', name: `${cat.label} tickets`, kind: 'category', topic: `Where ${cat.label} tickets are made` });
  if (st.mode === 'channels' && st.closeStyle === 'rename' && !have(cat.closedCategoryId)) out.push({ key: 'closed', name: `Closed ${cat.label}`, kind: 'category', topic: `Where closed ${cat.label} tickets are kept` });
  if (!have(cat.logChannelId)) out.push({ key: 'log', name: `${slug}-log`, kind: 'text', topic: `${cat.label} ticket events` });
  if (!have(cat.transcriptChannelId) && st.transcript.format !== 'off') out.push({ key: 'transcripts', name: `${slug}-transcripts`, kind: 'text', topic: `Saved copies of closed ${cat.label} tickets` });
  return out;
}

// ---------- the guided setup ----------
const WIZ_STEPS = 7;
function viewWiz(guild, stepIn, note) {
  const [stepRaw, kindRaw] = String(stepIn ?? 1).split('.');
  const st = T.settings(guild.id), step = Math.min(WIZ_STEPS, Math.max(1, Number(stepRaw) || 1));
  const nav = (next = 'Next', extra = []) => row(button(step > 1 ? `setup:tickets:wiz:${step - 1}` : 'setup:tickets', step > 1 ? 'Previous' : 'Exit'), ...extra, ...(step < WIZ_STEPS ? [button(`setup:tickets:wiz:${step + 1}`, next, ButtonStyle.Primary)] : [button('setup:tickets', 'Done', ButtonStyle.Success)]));
  const mk = (title, intro, fields, comps) => ({ embeds: [screen({ section: SECTION, title: `Guided setup · ${title}`, state: null, note, intro: `**Step ${step} of ${WIZ_STEPS}.** ${intro}`, fields })], components: comps.slice(0, 5) });
  if (step === 1) return mk('Staff', 'Pick the roles that run tickets. They can see every ticket, claim it, close it and add people. Everything saves as you go.',
    [['Staff roles', roles(st.staffRoleIds)]], [roleMulti('setup:tickets:wstaff', 'Which roles are ticket staff?', st.staffRoleIds), nav()]);
  if (step === 2) {
    const v = viewChannels(guild, note, 'w2');
    return { embeds: [screen({ section: SECTION, title: 'Guided setup · Where things go', state: null, note, intro: `**Step 2 of ${WIZ_STEPS}.** ${st.mode === 'threads' ? 'Tickets are private threads.' : 'Pick the channels, or let me make what is missing.'}`, fields: v.embeds[0].data.fields.map(f => [f.name, f.value]).slice(0, 4) })],
      components: [menu('setup:tickets:mode:w2', 'Private channels or private threads?', [{ label: 'Private channels', value: 'channels', description: 'One channel per ticket, in a category', default: st.mode !== 'threads' }, { label: 'Private threads', value: 'threads', description: 'A thread in the panel channel', default: st.mode === 'threads' }]), ...v.components.slice(0, -1)].slice(0, 4).concat(v.components.slice(-1)) };
  }
  if (step === 3) return mk('Kinds of ticket', 'Make your own kinds of ticket (Support, Bug reports, Partnerships, anything), or add presets to start from. Every name, emoji and question can be changed afterwards.',
    [['Now', st.categories.length ? st.categories.map(catLine).join('\n') : '*none yet*'], ['Presets', Object.values(T.PRESETS).map(p => `${p.emoji} ${p.label}`).join(' · ')]],
    [menu('setup:tickets:wcats', 'Or add presets…', Object.entries(T.PRESETS).map(([value, p]) => ({ label: p.label, value, description: p.desc, emoji: p.emoji, default: st.categories.some(c => c.label === p.label) })), { min: 0, max: Object.keys(T.PRESETS).length }),
      nav('Next', [button('setup:tickets:wnew', 'Make your own', ButtonStyle.Success, st.categories.length >= T.MAX_CATEGORIES), ...(st.categories.length ? [button('setup:tickets:cats', 'Rename or edit')] : [])])]);
  if (step === 4) {
    const kind = T.categoryOf(st, kindRaw) || st.categories[0] || null, threads = st.mode === 'threads', renames = st.closeStyle === 'rename';
    const own = (id, fallback) => (id && guild.channels.cache.get(id) ? `<#${id}>` : fallback), shared = (id) => (id && guild.channels.cache.get(id) ? `the server's: <#${id}>` : 'the server\'s (not set)');
    const where = (c) => (threads ? '' : `${own(c.openCategoryId, shared(st.openCategoryId))}${renames ? ` → ${own(c.closedCategoryId, shared(st.closedCategoryId))}` : ''}`);
    if (!kind) return mk('Categories and names', 'Add a kind of ticket in the previous step first.', [], [nav()]);
    const fields = [
      ['All kinds', st.categories.map(c => `${catLine(c)}: ${threads ? '*private thread*' : where(c)}${c.namePattern ? ` · named \`${c.namePattern}\`` : ''}`).join('\n').slice(0, 1000)],
      [`Now editing: ${clip(kind.label, 60)}`, threads ? 'Tickets are private threads, so there are no categories. You can still give this kind its own ticket names.' : `New tickets: ${own(kind.openCategoryId, shared(st.openCategoryId))}\n${renames ? `Closed tickets: ${own(kind.closedCategoryId, shared(st.closedCategoryId))}` : 'Closed tickets are not moved (see the closing step).'}`],
      ['Ticket names', kind.namePattern ? `\`${kind.namePattern}\` → ${T.channelName(kind.namePattern, { user: 'alex', category: kind.label, number: '0001', server: guild.name })}` : `The server's pattern: \`${st.namePattern}\``],
    ];
    const comps = [menu('setup:tickets:wkind', 'Which kind of ticket?', st.categories.slice(0, 25).map(c => ({ label: clip(c.label, 100), value: c.key, emoji: c.emoji || undefined, default: c.key === kind.key })))];
    if (!threads) comps.push(chanPick(`setup:tickets:cocat:${kind.key}.w4`, 'Category for new tickets of this kind (blank = the server\'s)', kind.openCategoryId, [ChannelType.GuildCategory]));
    if (!threads && renames) comps.push(chanPick(`setup:tickets:cccat:${kind.key}.w4`, 'Category closed tickets move to (blank = the server\'s)', kind.closedCategoryId, [ChannelType.GuildCategory]));
    comps.push(nav('Next', [...(!threads ? [button(`setup:tickets:wmk:${kind.key}`, 'Make for this kind'), ...(st.categories.length > 1 ? [button('setup:tickets:wmkall', 'Make for every kind')] : [])] : []), button(`setup:tickets:wnm:${kind.key}`, 'Ticket names')].slice(0, 3)));
    return mk('Categories and names', 'Give each kind of ticket its own category, so Support, Bug reports and the rest each have a home. Blank means the server\'s. Closed tickets can have their own category too.', fields, comps);
  }
  if (step === 5) {
    const panel = st.panels[0] || null;
    return mk('Panel', 'The panel is the message people press to open a ticket. Pick the channel for it. I add a button for each category.',
      [['Channel', panel ? chan(panel.channelId) : '*not set*'], ['Buttons', panel ? (panel.buttons || []).map(b => T.categoryOf(st, b.category)).filter(Boolean).map(catLine).join(', ') || '*none*' : '*none yet*'], ['Look', panel ? looks.STYLES[looks.norm(panel.format) || 'container'] : 'Container']],
      [chanPick('setup:tickets:wpchn', 'Which channel does the panel go in?', panel?.channelId),
        menu('setup:tickets:wpfmt', 'How the panel looks', Object.entries(looks.STYLES).filter(([v]) => v !== 'fields').map(([value, label]) => ({ label, value, description: looks.STYLE_HELP[value].slice(0, 100), default: (looks.norm(panel?.format) || 'container') === value }))), nav()]);
  }
  if (step === 6) return mk('Closing and transcripts', 'What happens when a ticket is closed, how long closed tickets are kept, and whether a copy of the chat is saved.',
    [['On close', T.CLOSE_STYLES[st.closeStyle].label], ['Closed tickets are deleted', deleteText(st)], ['Transcripts', st.transcript.format === 'off' ? 'Off' : `${T.FORMATS[st.transcript.format].label} for ${st.transcript.days} days`], ['Rating', st.rating ? 'Asked after closing' : 'Off']],
    [menu('setup:tickets:cstyle:w6', 'What happens when a ticket is closed?', Object.entries(T.CLOSE_STYLES).map(([value, c]) => ({ label: c.label, value, description: c.desc.slice(0, 100), default: st.closeStyle === value }))),
      deleteMenu('setup:tickets:cdel:w6', st),
      menu('setup:tickets:tfmt:w6', 'Transcript format', [...Object.entries(T.FORMATS).map(([value, f]) => ({ label: f.label, value, default: st.transcript.format === value })), { label: 'Off', value: 'off', default: st.transcript.format === 'off' }]),
      nav()]);
  const panel = st.panels.find(p => p.channelId && (p.buttons || []).length) || null;
  const ready = [st.staffRoleIds.length ? '✅ Staff roles' : '⬜ Staff roles', st.categories.length ? '✅ Categories' : '⬜ Categories', panel ? '✅ A panel with a channel' : '⬜ A panel with a channel', st.on ? '✅ Tickets are on' : '⬜ Tickets are off'];
  return mk('Finish', 'Post the panel and switch tickets on. Everything can be changed later from the Tickets page.', [['Checklist', ready.join('\n')]],
    [row(button('setup:tickets:wpost', panel?.messageId ? 'Update the panel post' : 'Post the panel', ButtonStyle.Success, !panel), button('setup:tickets:wtg', st.on ? 'Tickets are on' : 'Switch tickets on', st.on ? ButtonStyle.Secondary : ButtonStyle.Primary, st.on)), nav()]);
}

// ---------- automatic replies ----------
const MAX_RULES = 10;
const rulesOf = (cat) => (Array.isArray(cat?.autoReplies) ? cat.autoReplies.filter(r => r?.key) : []);
const wordsText = (r) => (r.words || []).join('\n');
const parseWords = (t) => [...new Set(String(t || '').split(/[\n,]+/).map(w => w.trim().toLowerCase()).filter(Boolean))].slice(0, 20).map(w => w.slice(0, 60));
const repeatText = (r) => (r.once === false ? `every ${r.gapMin || 10} min at most` : 'once per ticket');

function viewAuto(guild, catKey, ruleKey, note) {
  const st = T.settings(guild.id), cat = T.categoryOf(st, catKey);
  if (!cat) return viewCats(guild, null, noteBad('That category no longer exists.'));
  const rules = rulesOf(cat), rule = rules.find(r => r.key === ruleKey) || null;
  const embed = screen({
    section: SECTION, title: `Auto replies · ${cat.label}`, state: rules.length ? 'on' : 'off', note,
    intro: 'When the person who opened a ticket writes one of your words or phrases, I answer with your message. Staff still read the ticket.',
    fields: [
      ['Stops when staff reply', cat.autoStop === false ? 'No, keeps answering' : 'Yes'],
      ...(rules.length ? rules.map(r => [r.name || 'Reply', `${(r.words || []).slice(0, 6).map(w => `\`${w}\``).join(' ')}${(r.words || []).length > 6 ? ' …' : ''}\n${repeatText(r)}${r.buttons === false ? ' · no buttons' : ''}`]) : [['Replies', 'None yet. Press **Add auto reply**.']]),
    ].slice(0, 24),
  });
  const comps = [];
  if (rules.length) comps.push(menu(`setup:tickets:arpick:${catKey}`, 'Pick one to change…', rules.map(r => ({ label: clip(r.name || 'Reply', 100), value: r.key, description: clip((r.words || []).join(', '), 100) || undefined, default: rule?.key === r.key }))));
  comps.push(row(button(`setup:tickets:aradd:${catKey}`, 'Add auto reply', ButtonStyle.Primary, rules.length >= MAX_RULES),
    button(`setup:tickets:ared:${catKey}.${rule?.key || ''}`, 'Edit', ButtonStyle.Secondary, !rule), button(`setup:tickets:arbt:${catKey}.${rule?.key || ''}`, rule ? `Buttons: ${rule.buttons === false ? 'off' : 'on'}` : 'Buttons', ButtonStyle.Secondary, !rule),
    button(`setup:tickets:ardel:${catKey}.${rule?.key || ''}`, 'Delete', ButtonStyle.Danger, !rule)));
  const others = st.categories.filter(c => c.key !== catKey && rulesOf(c).length);
  if (others.length) comps.push(menu(`setup:tickets:arcopy:${catKey}`, 'Copy the replies from another category…', others.map(c => ({ label: clip(c.label, 100), value: c.key, description: `${rulesOf(c).length} repl${rulesOf(c).length === 1 ? 'y' : 'ies'}`, emoji: c.emoji || undefined }))));
  comps.push(bar({ preview: rule ? `setup:tickets:arpv:${catKey}.${rule.key}` : null, back: [`tickets:cats:${catKey}`, 'Back'], extra: [button(`setup:tickets:arstop:${catKey}`, `Stop when staff reply: ${cat.autoStop === false ? 'off' : 'on'}`, cat.autoStop === false ? ButtonStyle.Secondary : ButtonStyle.Success), button(`setup:tickets:artest:${catKey}`, 'Try a message')] }));
  return { embeds: [embed], components: comps.slice(0, 5) };
}

const ruleModal = (id, title, r = {}) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(
  input('name', 'Name (only you see it)', TextInputStyle.Short, r.name, 40, 'Verification help', true),
  input('words', 'Words or phrases, one per line', TextInputStyle.Paragraph, wordsText(r), 600, 'verify\nverification\nrole missing', true),
  input('text', 'What I answer', TextInputStyle.Paragraph, r.text, 1500, 'Roles come back once you finish verification. If it has been more than 5 minutes, press the verify button again.', true),
  input('repeat', 'Repeat: once, or minutes between answers', TextInputStyle.Short, r.once === false ? String(r.gapMin || 10) : 'once', 4, 'once'));

// ---------- help before a ticket opens ----------
const helpModalOf = (id, title, e = {}) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(
  input('name', 'Name (only you see it)', TextInputStyle.Short, e.name, 40, 'Verification help', true),
  input('words', 'Words or phrases, one per line', TextInputStyle.Paragraph, wordsText(e), 600, 'verify\nverification\nrole missing', true),
  input('text', 'The answer people get', TextInputStyle.Paragraph, e.text, 1500, 'Roles come back once you finish verification. Press the verify button again if it has been a few minutes.', true));

function viewHelp(guild, catKey, entryKey, note) {
  const st = T.settings(guild.id), cat = T.categoryOf(st, catKey);
  if (!cat) return viewCats(guild, null, noteBad('That category no longer exists.'));
  const h = T.helpOf(cat), entry = h.entries.find(e => e.key === entryKey) || null, usable = !!(h.text || h.entries.length);
  const embed = screen({
    section: SECTION, title: `Before opening · ${cat.label}`, state: h.on && usable ? 'on' : 'off', note,
    intro: 'Shown to a member after they press this category\'s button and before the form. They can read it, or type a few words to get an answer, and they can always carry on to open the ticket.',
    fields: [
      ['Status', h.on ? (usable ? 'On' : 'On, but there is nothing to show yet') : 'Off'],
      ['Message', h.text ? clip(h.text, 500) : '*none. Without one, members go straight to typing a few words.*'],
      ...(h.entries.length ? h.entries.map(e => [e.name || 'Answer', `${(e.words || []).slice(0, 6).map(w => `\`${w}\``).join(' ')}${(e.words || []).length > 6 ? ' …' : ''}`]) : [['Answers', 'None yet. Press **Add answer**.']]),
      ['So far', `Answers shown: **${h.stats.shown}** · solved without a ticket: **${h.stats.solved}** · opened a ticket anyway: **${h.stats.opened}**`],
    ].slice(0, 24),
  });
  const comps = [];
  if (h.entries.length) comps.push(menu(`setup:tickets:hppick:${catKey}`, 'Pick an answer to change…', h.entries.map(e => ({ label: clip(e.name || 'Answer', 100), value: e.key, description: clip((e.words || []).join(', '), 100) || undefined, default: entry?.key === e.key }))));
  comps.push(row(button(`setup:tickets:hpon:${catKey}`, h.on ? 'Turn off' : 'Turn on', h.on ? ButtonStyle.Secondary : ButtonStyle.Success), button(`setup:tickets:hpmsg:${catKey}`, 'Message', ButtonStyle.Primary),
    button(`setup:tickets:hpadd:${catKey}`, 'Add answer', ButtonStyle.Primary, h.entries.length >= T.MAX_HELP_ENTRIES), button(`setup:tickets:hped:${catKey}.${entry?.key || ''}`, 'Edit', ButtonStyle.Secondary, !entry),
    button(`setup:tickets:hpdel:${catKey}.${entry?.key || ''}`, 'Delete', ButtonStyle.Danger, !entry)));
  comps.push(bar({ preview: usable ? `setup:tickets:hppv:${catKey}` : null, back: [`tickets:cats:${catKey}`, 'Back'], extra: [button(`setup:tickets:hptest:${catKey}`, 'Try a message', ButtonStyle.Secondary, !h.entries.length), button(`setup:tickets:hpclr:${catKey}`, 'Reset counts', ButtonStyle.Secondary, !(h.stats.shown || h.stats.solved || h.stats.opened))] }));
  return { embeds: [embed], components: comps.slice(0, 5) };
}

// ---------- saved replies ----------
const MAX_SAVED = 25;
function viewSaved(guild, key, note) {
  const st = T.settings(guild.id), cur = st.replies.find(r => r.key === key) || null;
  const embed = screen({
    section: SECTION, title: 'Saved replies', state: null, note,
    intro: 'Messages staff send inside a ticket with `/ticket reply`. Write the answers you give most often once.',
    fields: st.replies.length ? st.replies.slice(0, 24).map(r => [r.name, clip(r.text, 200)]) : [['Replies', 'None yet. Press **Add saved reply**.']],
  });
  const comps = [];
  if (st.replies.length) comps.push(menu('setup:tickets:srpick', 'Pick one to change…', st.replies.map(r => ({ label: clip(r.name, 100), value: r.key, description: clip(r.text, 100), default: cur?.key === r.key }))));
  comps.push(row(button('setup:tickets:sradd', 'Add saved reply', ButtonStyle.Primary, st.replies.length >= MAX_SAVED), button(`setup:tickets:sred:${cur?.key || ''}`, 'Edit', ButtonStyle.Secondary, !cur), button(`setup:tickets:srdel:${cur?.key || ''}`, 'Delete', ButtonStyle.Danger, !cur)));
  comps.push(bar({ back: ['tickets:more', 'Back'] }));
  return { embeds: [embed], components: comps };
}
const savedModal = (id, title, r = {}) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(
  input('name', 'Name (what staff pick)', TextInputStyle.Short, r.name, 40, 'Refund policy', true),
  input('text', 'The message ({user} is the person who opened it)', TextInputStyle.Paragraph, r.text, 1500, 'Hi {user}, refunds take up to 5 working days.', true));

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
  const done = (what, details, content) => audit({ action: `Setup: tickets, ${what}`, actor: by, guild, details, content });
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
  // where a channel picker returns to: the channels page (c), a wizard step (w2), the log events page (e) or the closing page (x)
  const viewFor = (a, note) => { const w = /^w(\d)$/.exec(a || ''); if (w) return viewWiz(guild, Number(w[1]), note); if (a === 'e') return viewEvents(guild, note); if (a === 'x') return viewClosing(guild, note); return viewChannels(guild, note); };
  const chBack = (a, note) => respond(interaction, viewFor(a, note));

  if (!action) return main();

  // main
  if (action === 'tg') { await upd(); const now = st().on; patch({ on: !now }); done(`tickets ${!now ? 'on' : 'off'}`); return main(noteGood(!now ? 'Tickets are on.' : 'Tickets are off. Your settings and panels are kept.')); }
  if (action === 'staff') { await upd(); const ids = [...interaction.roles.values()].filter(r => r.id !== guild.id && !r.managed).map(r => r.id); patch({ staffRoleIds: ids }); done('staff roles', ids.join(',')); return main(noteGood(ids.length ? 'Staff roles saved.' : 'No staff roles. Only people with Manage Server can run tickets.')); }
  if (action === 'log') {
    await upd();
    const channel = interaction.channels.first();
    const back = arg ? (note) => chBack(arg, note) : main;
    if (!channel) { patch({ logChannelId: null }); done('log cleared'); return back(noteGood('The log is off.')); }
    const missing = missingIn(channel, guild, [...POST_PERMS, 'AttachFiles']);
    if (missing.length) return back(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    patch({ logChannelId: channel.id }); done('log channel', `#${channel.name}`); return back(noteGood(`Ticket events are logged in ${channel}.`));
  }
  if (action === 'mode') { await upd(); const v = interaction.values[0]; if (['channels', 'threads'].includes(v)) { patch({ mode: v }); done('mode', v); } if (arg) return chBack(arg, noteGood(v === 'threads' ? 'Tickets will be private threads in the panel channel.' : 'Tickets will be private channels.')); return main(noteGood(v === 'threads' ? 'Tickets will be private threads in the panel channel. Panels must be in a channel where I can make private threads.' : 'Tickets will be private channels.')); }
  if (action === 'cats') return cats(arg || null);
  if (action === 'panels') return panels(arg || null);
  if (action === 'btns') return respond(interaction, viewBtns(guild, null));
  if (action === 'closing') return respond(interaction, viewClosing(guild));
  if (action === 'more') return respond(interaction, viewMore(guild));
  if (action === 'esc') return respond(interaction, viewEscalate(guild));
  if (['esu', 'esr', 'esw', 'esb'].includes(action)) {
    await upd();
    const field = { esu: 'unclaim', esr: 'rename', esw: 'welcome' }[action];
    if (action === 'esb') setBtnLook('o-escalate', { on: !T.buttonLook(st(), 'escalate').on });
    else patch({ escalate: { ...st().escalate, [field]: !st().escalate[field] } });
    done(`escalate ${action}`); return respond(interaction, viewEscalate(guild, noteGood('Saved.')));
  }
  if (action === 'esm') return interaction.showModal(new ModalBuilder().setCustomId('setup:tickets:esmm').setTitle('Escalate message').addComponents(
    input('text', 'Message (blank = the default)', TextInputStyle.Paragraph, st().escalate.message, 1000, '{staff} sent this ticket on to {to}. {reason}')));
  if (action === 'esmm') { patch({ escalate: { ...st().escalate, message: text('text') } }); done('escalate message', null, text('text')); return respond(interaction, viewEscalate(guild, noteGood(text('text') ? 'Message saved.' : 'Back to the default message.'))); }
  if (action === 'espv') return interaction.reply(eph({ content: `**Preview.**\n${T.escalateMessage(st(), escalateSample)}`, allowedMentions: { parse: [] } }));
  if (action === 'limits') return respond(interaction, viewLimits(guild));
  if (action === 'tr') return respond(interaction, viewTranscripts(guild));
  if (action === 'events') return respond(interaction, viewEvents(guild));
  if (action === 'rs') {
    await upd();
    patch({ mode: 'channels', closeStyle: 'archive', closeConfirm: true, creatorClose: true, namePattern: '{category}-{number}', limitPerUser: 3, limitPerStaff: 0, pingAfterMin: 0, pingRoleIds: [], transcript: { ...T.DEFAULTS.transcript }, escalate: { ...T.DEFAULTS.escalate }, rating: false, buttons: {}, closedButtons: {}, events: {}, welcomeFormat: null });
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
      const pattern = text('pattern'), bad = badPattern(pattern); if (bad) return cats(arg, noteBad(bad));
      setCat(arg, { label, emoji, desc: text('desc'), hours: text('hours'), namePattern: pattern }); done('category details', label); return cats(arg, noteGood('Saved.'));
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
    if (action === 'ptxm') { setPanel(arg, { title: text('title'), text: text('text'), footer: text('footer'), placeholder: text('placeholder') }); done('panel wording', arg, [text('title') && `**${text('title')}**`, text('text'), text('footer') && `-# ${text('footer')}`].filter(Boolean).join('\n')); return panels(arg, noteGood('Saved. Press Preview to see it.')); }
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
  if (action === 'bfmt') { await upd(); const v = looks.norm(interaction.values[0]); if (v && v !== 'fields') patch({ welcomeFormat: v }); done('ticket first message format', v); return respond(interaction, viewFirstMessage(guild, noteGood('Saved. It applies to tickets opened from now on.'))); }
  if (action === 'fmsg') return respond(interaction, viewFirstMessage(guild));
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
  if (action === 'cstyle') { await upd(); const v = interaction.values[0]; if (T.CLOSE_STYLES[v]) patch({ closeStyle: v }); done('close style', v); return arg ? chBack(arg, noteGood('Saved.')) : respond(interaction, viewClosing(guild, noteGood('Saved.'))); }
  if (action === 'ocat' || action === 'ccat') {
    await upd(); const channel = interaction.channels.first(), key = action === 'ocat' ? 'openCategoryId' : 'closedCategoryId';
    patch({ [key]: channel?.id || null }); done(key, channel?.name || 'cleared');
    return chBack(arg || 'x', noteGood(channel ? `Saved: **${channel.name}**.` : 'Cleared.'));
  }
  // log channels by event
  if (action === 'evch') return respond(interaction, viewEventChannels(guild, null, arg || 'c'));
  if (action === 'evsel') { await upd(); return respond(interaction, viewEventChannels(guild, interaction.values[0], arg || 'c')); }
  if (['evset', 'evclr', 'evmk'].includes(action)) {
    const [back, ev] = String(arg || 'c.').split('.');
    if (action === 'evset') {
      await upd(); const channel = interaction.channels.first(), next = { ...st().eventChannels };
      if (!T.EVENTS[ev]) return respond(interaction, viewEventChannels(guild, null, back, noteBad('That event no longer exists.')));
      if (!channel) { delete next[ev]; patch({ eventChannels: next }); done('event log channel cleared', ev); return respond(interaction, viewEventChannels(guild, ev, back, noteGood(`**${T.EVENTS[ev]}** goes to the main log.`))); }
      const missing = missingIn(channel, guild, [...POST_PERMS, 'AttachFiles']);
      if (missing.length) return respond(interaction, viewEventChannels(guild, ev, back, noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`)));
      next[ev] = channel.id; patch({ eventChannels: next }); done('event log channel', `${ev}: #${channel.name}`);
      return respond(interaction, viewEventChannels(guild, ev, back, noteGood(`**${T.EVENTS[ev]}** goes to ${channel}.`)));
    }
    if (action === 'evclr') { await upd(); patch({ eventChannels: {} }); done('event log channels cleared'); return respond(interaction, viewEventChannels(guild, ev, back, noteGood('Every event goes to the main log again.'))); }
    const items = missingEventChannels(guild, st());
    if (!items.length) return respond(interaction, viewEventChannels(guild, ev, back, noteGood('Nothing is missing.')));
    return require('./channelStep').open(interaction, {
      feature: 'tickets', title: 'Ticket log channels', intro: 'One channel for each kind of event. Untick any you do not want and rename the rest. Only staff can see them.',
      items, categoryName: 'Ticket logs', overwrites: (g, item) => (item.kind === 'category' ? undefined : logOverwrites(g, T.settings(g.id).staffRoleIds)),
      cancelled: async () => viewEventChannels(guild, ev, back),
      onDone: async (i, created) => {
        const next = { ...st().eventChannels };
        for (const c of created) { const group = EVENT_GROUPS[String(c.key).replace(/^ev-/, '')]; if (group) for (const e of group.events) next[e] = c.id; }
        patch({ eventChannels: next }); done('event log channels made', created.map(c => `#${c.name}`).join(', '));
        return viewEventChannels(guild, ev, back, noteGood(`Made ${created.map(c => `<#${c.id}>`).join(', ')}. Only staff can see them.`));
      },
    });
  }

  // the channels of one category
  if (action === 'cch') return respond(interaction, viewCatChannels(guild, arg));
  if (CAT_CHANNEL_FIELDS[action] || action === 'cclr' || action === 'cmk') {
    const [catKey, cameFrom] = String(arg).split('.');   // "<kind>.w4" = the picker sits in the guided setup
    const cat = T.categoryOf(st(), catKey);
    if (!cat) return respond(interaction, viewCats(guild, null, noteBad('That category no longer exists.')));
    if (CAT_CHANNEL_FIELDS[action]) {
      await upd(); const channel = interaction.channels.first(), field = CAT_CHANNEL_FIELDS[action];
      const goBack = (note) => respond(interaction, cameFrom === 'w4' ? viewWiz(guild, `4.${catKey}`, note) : viewCatChannels(guild, catKey, note));
      if (channel && action !== 'cocat' && action !== 'cccat') {
        const missing = missingIn(channel, guild, [...POST_PERMS, 'AttachFiles']);
        if (missing.length) return goBack(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
      }
      if (channel && (action === 'cocat' || action === 'cccat')) {
        const lacks = missingIn(channel, guild, ['ViewChannel', 'ManageChannels']);
        if (lacks.length) return goBack(noteBad(`I can't use ${channel}: missing **${lacks.join(', ')}** there.`));
      }
      setCat(catKey, { [field]: channel?.id || null }); done(`category ${field}`, `${cat.label}: ${channel ? require('./channelName').labelOf(channel) : 'cleared'}`);
      return goBack(noteGood(channel ? `Saved: **${channel.name}**.` : 'Cleared. It uses the server\'s again.'));
    }
    if (action === 'cclr') { await upd(); setCat(arg, Object.fromEntries(Object.values(CAT_CHANNEL_FIELDS).map(f => [f, null]))); done('category channels cleared', cat.label); return respond(interaction, viewCatChannels(guild, arg, noteGood('This category uses the server\'s channels again.'))); }
    const items = catChannelItems(guild, st(), cat);
    if (!items.length) return respond(interaction, viewCatChannels(guild, arg, noteGood('Nothing to make.')));
    return require('./channelStep').open(interaction, {
      feature: 'tickets', title: `Channels for ${cat.label}`, intro: 'Untick what you do not want and rename the rest. The log and transcript channels are only visible to staff.',
      items, overwrites: (g, item) => (item.kind === 'category' ? undefined : logOverwrites(g, (cat.staffRoleIds?.length ? cat.staffRoleIds : T.settings(g.id).staffRoleIds))),
      cancelled: async () => viewCatChannels(guild, arg),
      onDone: async (i, created) => {
        const by = Object.fromEntries(created.map(c => [c.key, c.id])), next = {};
        if (by.open) next.openCategoryId = by.open;
        if (by.closed) next.closedCategoryId = by.closed;
        if (by.log) next.logChannelId = by.log;
        if (by.transcripts) next.transcriptChannelId = by.transcripts;
        setCat(arg, next); done('category channels made', `${cat.label}: ${created.map(c => `#${c.name}`).join(', ')}`);
        return viewCatChannels(guild, arg, noteGood(`Made ${created.map(c => `<#${c.id}>`).join(', ')} for **${cat.label}**.`));
      },
    });
  }
  if (action === 'cdel') { await upd(); const n = Number(interaction.values[0]); if (DELETE_DAYS.includes(n)) { patch({ deleteClosedDays: n }); done('delete closed tickets', n ? `${n} days` : 'never'); } return arg ? chBack(arg, noteGood('Saved.')) : respond(interaction, viewClosing(guild, noteGood(st().closeStyle === 'delete' ? 'Saved. Your tickets are deleted as they close, so this only applies if you change that.' : 'Saved.'))); }

  if (action === 'cnf') { await upd(); patch({ closeConfirm: !st().closeConfirm }); return respond(interaction, viewClosing(guild, noteGood('Saved.'))); }
  if (action === 'ccl') { await upd(); patch({ creatorClose: !st().creatorClose }); return respond(interaction, viewClosing(guild, noteGood('Saved.'))); }
  if (action === 'npm') return interaction.showModal(new ModalBuilder().setCustomId('setup:tickets:npmm').setTitle('Ticket name pattern').addComponents(input('p', 'Pattern', TextInputStyle.Short, st().namePattern, 60, '{category}-{number}', true)));
  if (action === 'npmm') {
    const p = text('p'); if (!p) return respond(interaction, viewClosing(guild, noteBad('The pattern can\'t be empty.')));
    if (badPattern(p)) return respond(interaction, viewClosing(guild, noteBad(badPattern(p))));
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
    if (action === 'tfmt' && [...Object.keys(T.FORMATS), 'off'].includes(interaction.values[0])) tr.format = interaction.values[0];
    if (action === 'tto' && ['log', 'dm', 'both'].includes(interaction.values[0])) tr.to = interaction.values[0];
    if (action === 'tdays') { const n = Number(interaction.values[0]); if (n >= 1 && n <= 365) tr.days = n; }
    if (action === 'tau') tr.auto = !tr.auto;
    if (action === 'rat') patch({ rating: !st().rating }); else patch({ transcript: tr });
    done(`transcripts ${action}`); return arg ? chBack(arg, noteGood('Saved.')) : respond(interaction, viewTranscripts(guild, noteGood('Saved.')));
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

  // channels
  if (action === 'chans') return respond(interaction, viewChannels(guild));
  if (action === 'tchan') {
    await upd();
    const channel = interaction.channels.first();
    if (!channel) { patch({ transcriptChannelId: null }); done('transcript channel cleared'); return chBack(arg || 'c', noteGood('Transcripts go to the log channel.')); }
    const missing = missingIn(channel, guild, [...POST_PERMS, 'AttachFiles']);
    if (missing.length) return chBack(arg || 'c', noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    patch({ transcriptChannelId: channel.id }); done('transcript channel', `#${channel.name}`); return chBack(arg || 'c', noteGood(`Transcripts go to ${channel}.`));
  }
  if (action === 'mkall') {
    const items = missingChannels(guild, st());
    if (!items.length) return chBack(arg || 'c', noteGood('Nothing is missing.'));
    const staffOnly = (g, item) => (item.kind === 'category' ? undefined : [
      { id: g.id, deny: ['ViewChannel'] }, { id: g.members.me.id, allow: ['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles'] },
      ...T.settings(g.id).staffRoleIds.filter(id => g.roles.cache.has(id)).map(id => ({ id, allow: ['ViewChannel', 'ReadMessageHistory'], deny: ['SendMessages'] })),
    ]);
    return require('./channelStep').open(interaction, {
      feature: 'tickets', title: 'Ticket channels', intro: 'These are the channels tickets use. Untick what you do not want and rename anything. Log and transcript channels are only visible to staff.',
      items, overwrites: staffOnly, cancelled: async () => viewFor(arg || 'c'),
      onDone: async (i, created) => {
        const by = Object.fromEntries(created.map(c => [c.key, c.id])), next = {};
        if (by.open) next.openCategoryId = by.open;
        if (by.closed) next.closedCategoryId = by.closed;
        if (by.log) next.logChannelId = by.log;
        if (by.transcripts) next.transcriptChannelId = by.transcripts;
        patch(next); done('channels made', created.map(c => `#${c.name}`).join(', '));
        return viewFor(arg || 'c', noteGood(`Made ${created.map(c => `<#${c.id}>`).join(', ')} and set them up.`));
      },
    });
  }

  // guided setup
  if (action === 'wiz') return respond(interaction, viewWiz(guild, arg));
  if (action === 'wkind') return respond(interaction, viewWiz(guild, `4.${interaction.values[0]}`));
  if (action === 'wnew') return interaction.showModal(newKindModal());
  if (action === 'wnewm') {
    const s = st(), label = text('label'); if (!label) return respond(interaction, viewWiz(guild, 3, noteBad('A kind of ticket needs a name.')));
    const emoji = text('emoji');
    if (emoji && !okEmoji(emoji)) return respond(interaction, viewWiz(guild, 3, noteBad('That is not an emoji I can use. Use a normal emoji or a custom one from this server.')));
    if (s.categories.length >= T.MAX_CATEGORIES) return respond(interaction, viewWiz(guild, 3, noteBad(`A server can have ${T.MAX_CATEGORIES} kinds of ticket.`)));
    if (s.categories.some(c => c.label.toLowerCase() === label.toLowerCase())) return respond(interaction, viewWiz(guild, 3, noteBad(`There is already a kind called **${label}**.`)));
    const q = text('q'), parsed = q ? parseQuestions(q) : { forms: [] };
    if (parsed.error) return respond(interaction, viewWiz(guild, 3, noteBad(parsed.error)));
    patch({ categories: [...s.categories, { key: T.newKey(s.categories, label), label, emoji, desc: text('desc'), hours: '', forms: parsed.forms, open: true, staffRoleIds: [] }] });
    done('category added', label); return respond(interaction, viewWiz(guild, 3, noteGood(`Added **${label}**. Add another, or press Next to give each kind its own category.`)));
  }
  if (action === 'wnm') { const kind = T.categoryOf(st(), arg); if (!kind) return respond(interaction, viewWiz(guild, 4, noteBad('That kind no longer exists.'))); return interaction.showModal(nameModal(`setup:tickets:wnmm:${arg}`, `Ticket names · ${clip(kind.label, 30)}`, kind.namePattern)); }
  if (action === 'wnmm') {
    const kind = T.categoryOf(st(), arg); if (!kind) return respond(interaction, viewWiz(guild, 4, noteBad('That kind no longer exists.')));
    const p = text('p'), bad = badPattern(p); if (bad) return respond(interaction, viewWiz(guild, `4.${arg}`, noteBad(bad)));
    setCat(arg, { namePattern: p }); done('category ticket names', `${kind.label}: ${p || 'the server pattern'}`);
    return respond(interaction, viewWiz(guild, `4.${arg}`, noteGood(p ? `**${kind.label}** tickets are named like \`${T.channelName(p, { user: 'alex', category: kind.label, number: '0001', server: guild.name })}\`.` : `**${kind.label}** tickets use the server's pattern again.`)));
  }
  if (action === 'wmk' || action === 'wmkall') {
    const s = st(), pool = action === 'wmk' ? s.categories.filter(c => c.key === arg) : s.categories;
    const have = (id) => !!(id && guild.channels.cache.get(id)), items = [];
    for (const c of pool) {
      if (!have(c.openCategoryId)) items.push({ key: `open:${c.key}`, name: `${c.label} tickets`, kind: 'category', topic: `Where ${c.label} tickets are made` });
      if (s.closeStyle === 'rename' && !have(c.closedCategoryId)) items.push({ key: `closed:${c.key}`, name: `Closed ${c.label}`, kind: 'category', topic: `Where closed ${c.label} tickets are kept` });
    }
    const back = action === 'wmk' ? `4.${arg}` : 4;
    if (!items.length) return respond(interaction, viewWiz(guild, back, noteGood('Everything here already has a category.')));
    return require('./channelStep').open(interaction, {
      feature: 'tickets', title: 'Categories for tickets', intro: 'Untick what you do not want and rename the rest. Each kind of ticket gets its own category, so tickets are sorted by kind.',
      items, cancelled: async () => viewWiz(guild, back),
      onDone: async (i, created) => {
        const next = {};
        for (const c of created) { const [which, key] = String(c.key).split(':'); (next[key] ||= {})[which === 'open' ? 'openCategoryId' : 'closedCategoryId'] = c.id; }
        patch({ categories: st().categories.map(c => (next[c.key] ? { ...c, ...next[c.key] } : c)) });
        done('ticket categories made', created.map(c => `#${c.name}`).join(', '));
        return viewWiz(guild, back, noteGood(`Made ${created.map(c => `<#${c.id}>`).join(', ')}.`));
      },
    });
  }
  if (action === 'wstaff') {
    await upd(); const ids = [...interaction.roles.values()].filter(r => r.id !== guild.id && !r.managed).map(r => r.id);
    patch({ staffRoleIds: ids }); done('staff roles', ids.join(',')); return respond(interaction, viewWiz(guild, 1, noteGood(ids.length ? 'Saved.' : 'No staff roles yet. Only people with Manage Server can run tickets.')));
  }
  if (action === 'wcats') {
    await upd(); const s = st(), added = [];
    let list = s.categories;
    for (const v of interaction.values) {
      const p = T.PRESETS[v]; if (!p || list.some(c => c.label === p.label) || list.length >= T.MAX_CATEGORIES) continue;
      list = [...list, { key: T.newKey(list, p.label), label: p.label, emoji: p.emoji, desc: p.desc, hours: '', forms: p.forms || [], open: true, staffRoleIds: [] }]; added.push(p.label);
    }
    patch({ categories: list }); done('categories added', added.join(', '));
    return respond(interaction, viewWiz(guild, 3, noteGood(added.length ? `Added ${added.join(', ')}.` : 'Nothing new to add. Anything already there is kept.')));
  }
  if (action === 'wpchn' || action === 'wpfmt') {
    await upd(); const s = st();
    if (!s.categories.length) return respond(interaction, viewWiz(guild, 5, noteBad('Add a kind of ticket in step 3 first.')));
    let panel = s.panels[0];
    if (!panel) {
      panel = { id: T.newKey(s.panels, 'panel'), channelId: null, messageId: null, format: 'container', layout: 'clean', title: 'Need help?', text: 'Press a button below to open a private ticket with the team.', buttons: s.categories.slice(0, T.MAX_PANEL_BUTTONS).map(c => ({ category: c.key })) };
      patch({ panels: [panel] });
    }
    if (action === 'wpchn') {
      const channel = interaction.channels.first();
      if (!channel) { setPanel(panel.id, { channelId: null, messageId: null }); return respond(interaction, viewWiz(guild, 5, noteGood('Channel cleared.'))); }
      const missing = missingIn(channel, guild, [...POST_PERMS, ...(s.mode === 'threads' ? ['CreatePrivateThreads'] : [])]);
      if (missing.length) return respond(interaction, viewWiz(guild, 5, noteBad(`I can't use ${channel}: missing **${missing.join(', ')}**.`)));
      setPanel(panel.id, { channelId: channel.id, ...(panel.channelId !== channel.id ? { messageId: null } : {}) }); done('panel channel', `#${channel.name}`);
      return respond(interaction, viewWiz(guild, 5, noteGood(`The panel goes in ${channel}.`)));
    }
    const v = looks.norm(interaction.values[0]); if (v && v !== 'fields') setPanel(panel.id, { format: v });
    return respond(interaction, viewWiz(guild, 5, noteGood('Saved.')));
  }
  if (action === 'wpost') {
    await upd(); const panel = st().panels.find(p => p.channelId && (p.buttons || []).length);
    if (!panel) return respond(interaction, viewWiz(guild, 7, noteBad('Set a panel channel first (step 5).')));
    const r = await T.postPanel(guild, panel.id);
    if (!r.ok) return respond(interaction, viewWiz(guild, 7, noteBad(r.text)));
    done('panel posted', panel.id); return respond(interaction, viewWiz(guild, 7, noteGood(`Posted in <#${panel.channelId}>.`)));
  }
  if (action === 'wtg') { await upd(); patch({ on: true }); done('tickets on'); return respond(interaction, viewWiz(guild, 7, noteGood('Tickets are on.'))); }

  // help before a ticket opens
  if (action === 'hp') return respond(interaction, viewHelp(guild, arg));
  if (action === 'hppick') { await upd(); return respond(interaction, viewHelp(guild, arg, interaction.values[0])); }
  if (['hpon', 'hpmsg', 'hpmsgm', 'hpadd', 'hped', 'hpdel', 'hppv', 'hptest', 'hptestm', 'hpclr', 'hpadm', 'hpem'].includes(action)) {
    const [catKey, entryKey] = String(arg || '').split('.'), cat = T.categoryOf(st(), catKey);
    if (!cat) return cats(null, noteBad('That category no longer exists.'));
    const h = T.helpOf(cat), entry = h.entries.find(e => e.key === entryKey) || null;
    const view = (note, key) => respond(interaction, viewHelp(guild, catKey, key === undefined ? entryKey : key, note));
    // the stored help keeps the counts and any entry that was not valid, so only the part being changed is replaced
    const saveHelp = (obj) => setCat(catKey, { help: { ...(cat.help || {}), ...obj } });
    if (action === 'hpon') {
      if (!h.on && !h.text && !h.entries.length) return view(noteBad('Add a message or an answer first.'));
      await upd(); saveHelp({ on: !h.on }); done(`help before opening ${h.on ? 'off' : 'on'}`, cat.label);
      return view(noteGood(h.on ? 'Off. Members go straight to the form.' : 'On.'));
    }
    if (action === 'hpmsg') return interaction.showModal(new ModalBuilder().setCustomId(`setup:tickets:hpmsgm:${catKey}`).setTitle('Message before opening').addComponents(
      input('text', 'Message (blank = none)', TextInputStyle.Paragraph, h.text, 1500, 'Check #faq first. Most questions are answered there.\nYou can use {user}, {category} and {server}.')));
    if (action === 'hpmsgm') { saveHelp({ text: text('text') }); done('help message', cat.label, text('text')); return view(noteGood(text('text') ? 'Saved.' : 'Message removed.')); }
    if (action === 'hpadd') return interaction.showModal(helpModalOf(`setup:tickets:hpadm:${catKey}`, 'Add answer'));
    if (['hpadm', 'hpem'].includes(action)) {
      const name = text('name'), words = parseWords(text('words')), body = text('text');
      if (!name || !words.length || !body) return view(noteBad('An answer needs a name, at least one word and a message.'), action === 'hpem' ? entryKey : null);
      if (action === 'hpadm') {
        if (h.entries.length >= T.MAX_HELP_ENTRIES) return view(noteBad(`A category can have ${T.MAX_HELP_ENTRIES} answers.`), null);
        const key = T.newKey(h.entries, name); saveHelp({ entries: [...h.entries, { key, name, words, text: body }] }); done('help answer added', `${cat.label}: ${name}`);
        return view(noteGood('Added. Try it with **Try a message**.'), key);
      }
      if (!entry) return view(noteBad('That answer no longer exists.'), null);
      saveHelp({ entries: h.entries.map(e => (e.key === entry.key ? { ...e, name, words, text: body } : e)) }); done('help answer changed', `${cat.label}: ${name}`);
      return view(noteGood('Saved.'), entry.key);
    }
    if (action === 'hptest') return interaction.showModal(new ModalBuilder().setCustomId(`setup:tickets:hptestm:${catKey}`).setTitle('Try a message').addComponents(input('msg', 'What the person writes', TextInputStyle.Paragraph, '', 300, 'how do i get my role back', true)));
    if (action === 'hptestm') { const hit = h.entries.find(e => T.hits(e, text('msg'))); return view(hit ? noteGood(`That would show **${hit.name}**.`) : noteBad('No answer matches that, so the member would be offered the ticket.'), null); }
    if (action === 'hpclr') { await upd(); saveHelp({ stats: { shown: 0, solved: 0, opened: 0 } }); done('help counts reset', cat.label); return view(noteGood('Counts reset.')); }
    if (action === 'hppv') {
      const body = [h.text ? `**Before you open a ticket**\n${T.fill(h.text, { user: 'Alex', category: cat.label, server: guild.name })}` : null, h.entries.length ? '*Members can type a few words to get an answer.*' : null].filter(Boolean).join('\n\n').slice(0, 1900);
      return interaction.reply(eph({ content: body || 'Nothing to show yet.' }));
    }
    if (!entry) return view(noteBad('Pick an answer first.'), null);
    if (action === 'hped') return interaction.showModal(helpModalOf(`setup:tickets:hpem:${catKey}.${entry.key}`, 'Edit answer', entry));
    if (action === 'hpdel') { await upd(); saveHelp({ entries: h.entries.filter(e => e.key !== entry.key) }); done('help answer deleted', `${cat.label}: ${entry.name}`); return view(noteGood('Deleted.'), null); }
  }

  // automatic replies
  if (action === 'ar') return respond(interaction, viewAuto(guild, arg));
  if (action === 'arpick') { await upd(); return respond(interaction, viewAuto(guild, arg, interaction.values[0])); }
  if (['aradd', 'ared', 'arbt', 'ardel', 'arstop', 'arcopy', 'artest', 'arpv', 'aradm', 'arem', 'artestm'].includes(action)) {
    const [catKey, ruleKey] = String(arg || '').split('.'), cat = T.categoryOf(st(), catKey);
    if (!cat) return cats(null, noteBad('That category no longer exists.'));
    const rules = rulesOf(cat), rule = rules.find(r => r.key === ruleKey) || null;
    const auto = (note, key) => respond(interaction, viewAuto(guild, catKey, key === undefined ? ruleKey : key, note));
    const saveRules = (list) => setCat(catKey, { autoReplies: list });
    if (action === 'aradd') return interaction.showModal(ruleModal(`setup:tickets:aradm:${catKey}`, 'Add auto reply'));
    if (['aradm', 'arem'].includes(action)) {
      const name = text('name'), words = parseWords(text('words')), body = text('text'), rep = text('repeat').toLowerCase();
      if (!name || !words.length || !body) return auto(noteBad('A reply needs a name, at least one word and a message.'), action === 'arem' ? ruleKey : null);
      const mins = Number(rep), once = !rep || rep === 'once' || !Number.isFinite(mins) || mins <= 0, patchRule = { name, words, text: body, once, ...(once ? {} : { gapMin: Math.min(1440, Math.round(mins)) }) };
      if (action === 'aradm') {
        if (rules.length >= MAX_RULES) return auto(noteBad(`A category can have ${MAX_RULES} auto replies.`), null);
        const key = T.newKey(rules, name); saveRules([...rules, { key, buttons: true, ...patchRule }]); done('auto reply added', `${cat.label}: ${name}`);
        return auto(noteGood('Added. Try it with **Try a message**.'), key);
      }
      if (!rule) return auto(noteBad('That reply no longer exists.'), null);
      saveRules(rules.map(r => (r.key === rule.key ? { ...r, ...patchRule, ...(once ? { gapMin: undefined } : {}) } : r))); done('auto reply changed', `${cat.label}: ${name}`);
      return auto(noteGood('Saved.'), rule.key);
    }
    if (action === 'arstop') { await upd(); setCat(catKey, { autoStop: cat.autoStop === false }); return auto(noteGood(cat.autoStop === false ? 'I stop answering once a staff member replies.' : 'I keep answering even after staff reply.'), ruleKey || null); }
    if (action === 'arcopy') {
      await upd(); const from = T.categoryOf(st(), interaction.values[0]); if (!from) return auto(noteBad('That category is gone.'), null);
      let list = [...rules];
      for (const r of rulesOf(from)) { if (list.length >= MAX_RULES) break; list.push({ ...r, key: T.newKey(list, r.name || 'reply') }); }
      saveRules(list); done('auto replies copied', `${from.label} → ${cat.label}`);
      return auto(noteGood(`Copied from ${from.label}. ${list.length >= MAX_RULES ? `A category holds ${MAX_RULES}, so some may have been left out.` : ''}`.trim()), null);
    }
    if (action === 'artest') return interaction.showModal(new ModalBuilder().setCustomId(`setup:tickets:artestm:${catKey}`).setTitle('Try a message').addComponents(input('msg', 'What the person writes', TextInputStyle.Paragraph, '', 500, 'how do i get my role back after the verification', true)));
    if (action === 'artestm') {
      const hit = rules.find(r => T.hits(r, text('msg')));
      return auto(hit ? noteGood(`That would trigger **${hit.name}**.`) : noteBad('No reply matches that message.'), null);
    }
    if (!rule) return auto(noteBad('Pick a reply first.'), null);
    if (action === 'ared') return interaction.showModal(ruleModal(`setup:tickets:arem:${catKey}.${rule.key}`, 'Edit auto reply', rule));
    if (action === 'arbt') { await upd(); saveRules(rules.map(r => (r.key === rule.key ? { ...r, buttons: r.buttons === false } : r))); return auto(noteGood('Saved.')); }
    if (action === 'ardel') { await upd(); saveRules(rules.filter(r => r.key !== rule.key)); done('auto reply deleted', `${cat.label}: ${rule.name}`); return auto(noteGood('Deleted.'), null); }
    if (action === 'arpv') {
      const vars = { user: 'Alex', category: cat.label, number: '0001', server: guild.name, id: '1', staff: T.staffRolesFor(st(), cat).map(id => `<@&${id}>`).join(' ') };
      return interaction.reply(eph({ ...T.autoReplyView(guild, st(), cat, rule, vars).send }));
    }
  }

  // saved replies
  if (action === 'sr') return respond(interaction, viewSaved(guild, null));
  if (action === 'srpick') { await upd(); return respond(interaction, viewSaved(guild, interaction.values[0])); }
  if (action === 'sradd') return interaction.showModal(savedModal('setup:tickets:sradm', 'Add saved reply'));
  if (['sradm', 'sred', 'srem', 'srdel'].includes(action)) {
    const list = st().replies, cur = list.find(r => r.key === arg) || null;
    const show = (note, key) => respond(interaction, viewSaved(guild, key === undefined ? arg : key, note));
    if (action === 'sradm' || action === 'srem') {
      const name = text('name'), body = text('text');
      if (!name || !body) return show(noteBad('A saved reply needs a name and a message.'), null);
      if (action === 'sradm') {
        if (list.length >= MAX_SAVED) return show(noteBad(`A server can have ${MAX_SAVED} saved replies.`), null);
        const key = T.newKey(list, name); patch({ replies: [...list, { key, name, text: body }] }); done('saved reply added', name, body); return show(noteGood('Added. Staff use it with `/ticket reply`.'), key);
      }
      if (!cur) return show(noteBad('That reply no longer exists.'), null);
      patch({ replies: list.map(r => (r.key === cur.key ? { ...r, name, text: body } : r)) }); done('saved reply changed', name, body); return show(noteGood('Saved.'));
    }
    if (!cur) return show(noteBad('Pick a reply first.'), null);
    if (action === 'sred') return interaction.showModal(savedModal(`setup:tickets:srem:${cur.key}`, 'Edit saved reply', cur));
    await upd(); patch({ replies: list.filter(r => r.key !== cur.key) }); done('saved reply deleted', cur.name); return show(noteGood('Deleted.'), null);
  }
  log('WARN', 'Unknown tickets setup action', { action });
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS, parseQuestions, formText };
