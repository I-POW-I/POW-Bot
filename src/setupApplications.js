/**
 * /setup > Applications (engine: src/applications.js).
 *
 *   main       on/off, staff roles, the way into every other page
 *   chans      where things go: the waiting, accepted and denied channels in one place
 *   pos        the positions: name, emoji, questions, role given on accept, form or direct messages, open or closed
 *   rules      one position's rules: minimum time in the server, cooldown, time limit, pings, discussion thread, withdraw
 *   panels     the messages members press to apply
 *   look/pbtn  how a panel looks, and each button on it
 *   review     how the review post looks and which buttons it has
 *   decisions  what happens to the post after a decision, and where it goes
 *   notices    messages to the applicant, the log, the Open ticket with user button, and the stats on the post
 *
 * customIds: setup:applications[:<action>[:<arg>]]   (arg is a position id, a panel id, or <panel>.<position>)
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, UserSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType, MessageFlags,
} = require('discord.js');
const kit = require('./setupKit');
const A = require('./applications');
const FQ = require('./formQuestions');
const tickets = require('./tickets');
const looks = require('./ui/looks');
const { setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const { chan, noteBad, noteGood, respond, screen, bar, missingIn, POST_PERMS } = kit;
const PAGES = ['applications'];
const owns = (page) => PAGES.includes(page);
const SECTION = 'Applications';
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const clip = (t, n) => { const s = String(t ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const short = (v, n = 60) => (v ? `\`${clip(v, n)}\`` : '*none*');
const list = (items, none = '*none*') => (items.length ? items.join(', ') : none);
const roles = (ids) => list(ids.map(id => `<@&${id}>`));
const okEmoji = (e) => /^(\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]️?⃣|<a?:\w+:\d+>)/u.test(e);
const COLOUR_OPTS = Object.entries(A.COLOURS).map(([value, label]) => ({ label, value }));

function menu(id, placeholder, options, { min = 1, max = 1 } = {}) {
  return row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(clip(placeholder, 150)).setMinValues(min).setMaxValues(Math.min(max, Math.max(1, options.length))).addOptions(options.slice(0, 25)));
}
const roleMulti = (id, placeholder, current, max = 10) => {
  const m = new RoleSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setMinValues(0).setMaxValues(max);
  if (current.length) m.setDefaultRoles(...current.slice(0, max));
  return row(m);
};
const roleOne = (id, placeholder, current) => {
  const m = new RoleSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setMinValues(0).setMaxValues(1);
  if (current) m.setDefaultRoles(current);
  return row(m);
};
const chanPick = (id, placeholder, current, types = [ChannelType.GuildText, ChannelType.GuildAnnouncement]) => {
  const m = new ChannelSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setChannelTypes(...types).setMinValues(0).setMaxValues(1);
  if (current) m.setDefaultChannels(current);
  return row(m);
};
const input = (id, label, style, value, max, placeholder = '', required = false) => row(new TextInputBuilder().setCustomId(id).setLabel(clip(label, 45)).setStyle(style).setRequired(required).setMaxLength(max).setPlaceholder(clip(placeholder, 100)).setValue(String(value || '').slice(0, max)));
const toggle = (id, label, on) => button(id, `${on ? 'Turn off' : 'Turn on'} ${String(label).replace(/^./, c => c.toLowerCase())}`, on ? ButtonStyle.Secondary : ButtonStyle.Success);
const hours = (h) => (h >= 24 && h % 24 === 0 ? `${h / 24} day${h === 24 ? '' : 's'}` : `${h} hour${h === 1 ? '' : 's'}`);
const mins = (m) => (m >= 60 && m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minutes`);
const label = (p) => `${p.emoji ? `${p.emoji} ` : ''}${p.label}`;
const pickable = Object.keys(A.LAYOUTS);
const roleOk = (guild, r) => (r ? require('./roleGuard').refusal(guild, r) : null);

const stateOf = (st, guild) => (!st.on ? 'off' : (A.isReady(guild, st) ? 'on' : 'setup'));

function viewMain(guild, user, note) {
  const st = A.settings(guild.id), review = st.reviewChannelId && guild.channels.cache.get(st.reviewChannelId);
  const lack = review ? missingIn(review, guild, [...POST_PERMS, 'CreatePublicThreads']).filter(p => p !== 'Create Public Threads' || st.positions.some(x => x.thread)) : [];
  const embed = screen({
    section: SECTION, title: 'Applications', state: stateOf(st, guild),
    note: [note, lack.length ? noteBad(`I am missing **${lack.join(', ')}** in the waiting channel.`) : null].filter(Boolean).join('\n') || null,
    intro: 'Members apply for the positions you set up. New applications wait in a waiting channel, your team accepts or denies each one, and the post then moves to the accepted or denied channel.',
    fields: [
      ['Staff roles', roles(st.staffRoleIds)], ['Waiting channel', chan(st.reviewChannelId)],
      ...(st.decided === 'move' ? [['Accepted and denied', `${chan(st.acceptedChannelId)} · ${chan(st.deniedChannelId)}`]] : []),
      ['Positions', st.positions.length ? clip(st.positions.map(label).join(', '), 300) : '*none yet*'],
      ['Panels', st.panels.length ? `${st.panels.filter(p => p.messageId).length} posted of ${st.panels.length}` : '*none yet*'],
      ['After a decision', A.DECIDED[st.decided].label],
    ],
  });
  const comps = [roleMulti('setup:applications:staff', 'Which roles review applications?', st.staffRoleIds)];
  comps.push(row(button('setup:applications:chans', 'Where things go', missingChannels(guild, st).length ? ButtonStyle.Success : ButtonStyle.Secondary), button('setup:applications:pos', 'Positions', ButtonStyle.Primary), button('setup:applications:panels', 'Panels', ButtonStyle.Primary)));
  comps.push(row(button('setup:applications:review', 'Review post'), button('setup:applications:dec', 'Decisions'), button('setup:applications:notices', 'Notices and more'), button('setup:applications:rm', 'Remove feature', ButtonStyle.Danger)));
  comps.push(bar({ toggle: { id: 'setup:applications:tg', on: st.on }, preview: 'setup:applications:pv', reset: 'setup:applications:rs', extra: [button('setup:applications:wiz:1', st.positions.length ? 'Guided setup' : 'Start here: guided setup', st.positions.length ? ButtonStyle.Secondary : ButtonStyle.Success)] }));
  return { embeds: [embed], components: comps.slice(0, 5) };
}

/** One screen for the channels: where waiting, accepted and denied applications go. */
function viewChannels(guild, note) {
  const st = A.settings(guild.id), move = st.decided === 'move', lack = missingChannels(guild, st);
  const own = st.positions.filter(p => p.reviewChannelId || p.acceptedChannelId || p.deniedChannelId);
  const embed = screen({ section: SECTION, title: 'Where things go', state: null, note,
    intro: move ? 'New applications land in the waiting channel. When staff decide, the post moves to the accepted or denied channel. Make sure only your staff can see these channels.' : `New applications land in the waiting channel. After a decision: ${A.DECIDED[st.decided].label.toLowerCase()}. Only the waiting channel is used.`,
    fields: [['Waiting channel', chan(st.reviewChannelId)], ['Accepted channel', move ? chan(st.acceptedChannelId) : '*not used*'], ['Denied channel', move ? chan(st.deniedChannelId) : '*not used*'],
      ['Positions with channels of their own', own.length ? own.map(label).join(', ') : 'None. Set them under Positions, then Channels.']] });
  return { embeds: [embed], components: [
    chanPick('setup:applications:wch:review.c', 'Waiting channel: where do new applications go?', st.reviewChannelId),
    ...(move ? [chanPick('setup:applications:wch:accepted.c', 'Accepted channel (blank = the post stays)', st.acceptedChannelId), chanPick('setup:applications:wch:denied.c', 'Denied channel (blank = the post stays)', st.deniedChannelId)] : []),
    row(button('setup:applications:mkrev:c', lack.length ? `Make the missing channels (${lack.length})` : 'Nothing to make', ButtonStyle.Success, !lack.length), button('setup:applications:wdec:c', move ? 'Keep posts in one channel instead' : 'Move decided posts to their own channels')),
    bar({ back: ['applications', 'Back'] }),
  ] };
}

const questionText = (pos) => A.questionsOf(pos).map(FQ.lineText).join('\n');
function parseQuestions(text, mode) {
  const lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean), max = mode === 'dm' ? A.MAX_DM_QUESTIONS : A.MAX_FORM_QUESTIONS;
  if (lines.length > max) return { error: `${mode === 'dm' ? 'Direct message' : 'Form'} applications can have at most ${max} questions.` };
  const r = FQ.parseLines(lines, { limit: 500, decline: true });
  if (r.error) return { error: r.error };
  if (mode !== 'dm') {
    const need = FQ.partCount(r.questions);
    if (need > A.MAX_FORM_PARTS) return { error: `With the conditions, this form would need ${need} parts, and the limit is ${A.MAX_FORM_PARTS}. A question that depends on an answer is asked in a later part than the one it depends on, so use fewer of them, or switch the position to direct messages.` };
  }
  return { questions: r.questions };
}

function viewPos(guild, id, note) {
  const st = A.settings(guild.id), pos = A.positionOf(st, id) || st.positions[0] || null, role = pos?.roleId && guild.roles.cache.get(pos.roleId);
  const embed = screen({
    section: SECTION, title: 'Positions', state: st.positions.length ? (pos?.open === false ? 'off' : 'on') : 'setup', note,
    intro: pos ? 'The things members can apply for. Pick one to change it.' : 'No positions yet. Press **Add position** to start from a preset.',
    fields: pos ? [
      ['Name', label(pos)], ['Description', pos.desc || '*none*'], ['Questions', A.questionsOf(pos).length ? `${A.questionsOf(pos).length} ${pos.mode === 'dm' ? 'by direct message' : 'in a form'}\n${FQ.listText(A.questionsOf(pos), 700)}` : `None ${pos.mode === 'dm' ? 'by direct message' : 'in a form'}`], ['Question options', FQ.syntaxHelp(true)],
      ['Role on accept', role ? `${role}` : '*none*'], ['More roles', [(pos.removeRoleIds || []).length ? `takes away ${(pos.removeRoleIds || []).length}` : null, pos.denyRoleId ? 'gives one on deny' : null].filter(Boolean).join(', ') || 'None'],
      ['Own channels', [pos.reviewChannelId ? 'waiting' : null, pos.acceptedChannelId ? 'accepted' : null, pos.deniedChannelId ? 'denied' : null].filter(Boolean).join(', ') || 'None, it uses the server\'s'],
      ['Status', pos.open === false ? 'Closed' : 'Open'], ['Rules', [pos.minDays ? `${pos.minDays} days in the server` : null, pos.cooldownHours ? `${hours(pos.cooldownHours)} between tries` : null, pos.thread ? 'discussion thread' : null].filter(Boolean).join(', ') || 'None'],
    ] : [],
  });
  const comps = [];
  if (st.positions.length) comps.push(menu('setup:applications:ppick', 'Which position?', st.positions.map(p => ({ label: clip(p.label, 100), value: p.id, emoji: p.emoji || undefined, default: pos && p.id === pos.id }))));
  if (pos) {
    comps.push(roleOne(`setup:applications:prole:${pos.id}`, 'Role given when accepted (optional)', pos.roleId));
    comps.push(row(button(`setup:applications:pdet:${pos.id}`, 'Details'), button(`setup:applications:pq:${pos.id}`, 'Questions'), button(`setup:applications:rules:${pos.id}`, 'Rules'),
      button(`setup:applications:pmode:${pos.id}`, pos.mode === 'dm' ? 'Direct messages' : 'In a form'), button(`setup:applications:pop:${pos.id}`, pos.open === false ? 'Closed' : 'Open', pos.open === false ? ButtonStyle.Secondary : ButtonStyle.Success)));
    comps.push(row(button(`setup:applications:proles:${pos.id}`, 'More roles'), button(`setup:applications:pch:${pos.id}`, 'Channels for this position')));
  }
  comps.push(bar({ preview: pos ? `setup:applications:ppv:${pos.id}` : null, back: ['applications', 'Back'], extra: [...(st.positions.length < A.MAX_POSITIONS ? [button('setup:applications:padd', 'Add position', ButtonStyle.Primary)] : []), ...(pos ? [button(`setup:applications:prm:${pos.id}`, 'Remove', ButtonStyle.Danger)] : [])] }));
  return { embeds: [embed], components: comps.slice(0, 5) };
}

function viewPresets(guild) {
  const embed = screen({ section: SECTION, title: 'Add a position', state: null, intro: 'Make your own position, or start from a preset. Everything can be changed afterwards.' });
  return { embeds: [embed], components: [
    row(button('setup:applications:pnew', 'Make your own', ButtonStyle.Success)),
    menu('setup:applications:padd2', 'Or start from a preset', Object.entries(A.PRESETS).map(([value, p]) => ({ label: p.label, value, description: p.desc, emoji: p.emoji }))),
    bar({ back: ['applications:pos', 'Back'] }),
  ] };
}

function viewRules(guild, id, note) {
  const st = A.settings(guild.id), pos = A.positionOf(st, id);
  if (!pos) return viewPos(guild, null, noteBad('That position no longer exists.'));
  const embed = screen({ section: SECTION, title: `Rules: ${pos.label}`, state: null, note, intro: 'Who can apply, how often, and what happens around it.',
    fields: [
      ['Who can apply', [`Time in the server: ${pos.minDays ? `${pos.minDays} days` : 'No minimum'}`, `Wait between tries: ${pos.cooldownHours ? hours(pos.cooldownHours) : 'No wait'}`, `One at a time: ${pos.oneOpen === false ? 'No' : 'Yes'}`, `Time limit (direct messages): ${mins(pos.timeLimitMin || 180)}`].join('\n')],
      ['When one comes in', [`Pings staff: ${pos.pingRoleIds?.length ? roles(pos.pingRoleIds) : '*nobody*'}`, `Withdraw button: ${pos.withdraw === false ? 'No' : 'Yes'}`, `Discussion thread: ${pos.thread ? 'Yes' : 'No'}`].join('\n')],
      ['After a decision', pos.decided ? A.DECIDED[pos.decided].label : 'Follows the server setting'],
    ] });
  return { embeds: [embed], components: [
    menu(`setup:applications:rdays:${id}`, 'How long must they be in the server?', [0, 1, 3, 7, 14, 30, 90].map(v => ({ label: v ? `${v} day${v === 1 ? '' : 's'}` : 'No minimum', value: String(v), default: (pos.minDays || 0) === v }))),
    menu(`setup:applications:rcool:${id}`, 'How long before they can apply again?', [0, 24, 72, 168, 336, 720].map(v => ({ label: v ? hours(v) : 'No wait', value: String(v), default: (pos.cooldownHours || 0) === v }))),
    roleMulti(`setup:applications:rping:${id}`, 'Which roles are pinged for a new application?', pos.pingRoleIds || [], 5),
    row(toggle(`setup:applications:rone:${id}`, 'One at a time', pos.oneOpen !== false), toggle(`setup:applications:rwd:${id}`, 'Withdraw', pos.withdraw !== false), toggle(`setup:applications:rth:${id}`, 'Thread', !!pos.thread), button(`setup:applications:rlim:${id}`, 'Time limit'), button(`setup:applications:rdec:${id}`, 'After a decision')),
    bar({ back: [`applications:pos`, 'Back'] }),
  ] };
}

const detailsModal = (pos) => new ModalBuilder().setCustomId(`setup:applications:pdetm:${pos.id}`).setTitle('Position details').addComponents(
  input('label', 'Name', TextInputStyle.Short, pos.label, 80, 'Moderator', true), input('emoji', 'Emoji (blank = none)', TextInputStyle.Short, pos.emoji, 50, '🛡️'), input('desc', 'Description (blank = none)', TextInputStyle.Short, pos.desc, 100, 'Help keep the server safe'));
const questionsModal = (pos) => new ModalBuilder().setCustomId(`setup:applications:pqm:${pos.id}`).setTitle('Questions').addComponents(
  input('q', 'One question per line', TextInputStyle.Paragraph, questionText(pos), 4000, 'Why join? (min 50) (optional)\nPlatform? (choice: PC / Xbox)\nAge? (number 16-99) (decline if <16)'));

function viewPanels(guild, id, note) {
  const st = A.settings(guild.id), panel = A.panelOf(st, id) || st.panels[0] || null;
  const items = panel ? (panel.buttons || []).map(b => A.positionOf(st, b.position)).filter(Boolean) : [];
  const embed = screen({ section: SECTION, title: 'Panels', state: !st.panels.length ? 'setup' : (panel?.messageId ? 'on' : 'setup'),
    note: [note, !st.positions.length ? noteBad('Add a position first, then put it on a panel.') : null].filter(Boolean).join('\n') || null,
    intro: panel ? 'A panel is the message with the buttons. Pick the channel and the positions, then post it.' : 'No panel yet. Press **Add panel** to make one.',
    fields: panel ? [['Channel', chan(panel.channelId)], ['Posted', panel.messageId ? `[Jump to it](https://discord.com/channels/${guild.id}/${panel.channelId}/${panel.messageId})` : 'Not posted yet'],
      ['Buttons', items.length ? items.map(label).join(', ') : '*none*'], ['Look', `${looks.STYLES[looks.norm(panel.format) || 'container']}, ${A.LAYOUTS[panel.layout || 'clean']?.label || 'Clean'}`], ['Title', short(panel.title ?? 'Applications', 50)], ['Text', short(panel.text ?? 'Press a button below to apply. You will be asked a few questions.', 80)]] : [] });
  const comps = [];
  if (st.panels.length) comps.push(menu('setup:applications:qpick', 'Which panel?', st.panels.map(p => ({ label: clip(p.title || p.id, 100), value: p.id, description: p.channelId ? `#${guild.channels.cache.get(p.channelId)?.name || 'unknown'}` : 'No channel yet', default: panel && p.id === panel.id }))));
  if (panel) {
    comps.push(chanPick(`setup:applications:qchn:${panel.id}`, 'Which channel does the panel go in?', panel.channelId));
    if (st.positions.length) comps.push(menu(`setup:applications:qpos:${panel.id}`, 'Which positions get a button? (up to 5)', st.positions.map(p => ({ label: clip(p.label, 100), value: p.id, emoji: p.emoji || undefined, default: (panel.buttons || []).some(b => b.position === p.id) })), { min: 0, max: A.MAX_PANEL_BUTTONS }));
    comps.push(row(button(`setup:applications:qtx:${panel.id}`, 'Wording'), button(`setup:applications:look:${panel.id}`, 'Look'), button(`setup:applications:pbtn:${panel.id}`, 'Button looks'), button(`setup:applications:post:${panel.id}`, panel.messageId ? 'Update post' : 'Post it', ButtonStyle.Success), button(`setup:applications:qdel:${panel.id}`, 'Delete', ButtonStyle.Danger)));
  }
  comps.push(bar({ preview: panel ? `setup:applications:qpv:${panel.id}` : null, back: ['applications', 'Back'], extra: st.panels.length < A.MAX_PANELS ? [button('setup:applications:qadd', 'Add panel', ButtonStyle.Primary)] : [] }));
  return { embeds: [embed], components: comps.slice(0, 5) };
}

const textModal = (panel) => new ModalBuilder().setCustomId(`setup:applications:qtxm:${panel.id}`).setTitle('Panel wording').addComponents(
  input('title', 'Title', TextInputStyle.Short, panel.title ?? 'Applications', 100, 'Applications'), input('text', 'Text', TextInputStyle.Paragraph, panel.text ?? 'Press a button below to apply. You will be asked a few questions.', 1800, ''),
  input('footer', 'Footer (blank = none)', TextInputStyle.Short, panel.footer, 100, 'When decisions are made'), input('placeholder', 'Drop-down hint (drop-down layout only)', TextInputStyle.Short, panel.placeholder, 100, 'Choose a position'));

function viewLook(guild, id, note) {
  const st = A.settings(guild.id), panel = A.panelOf(st, id);
  if (!panel) return viewPanels(guild, null, noteBad('That panel no longer exists.'));
  const style = looks.norm(panel.format) || 'container', layout = pickable.includes(panel.layout) ? panel.layout : 'clean', rows = panel.buttonRows === 2 ? 'two' : panel.buttonRows === 'stack' ? 'stack' : 'one';
  const embed = screen({ section: SECTION, title: 'Panel look', state: null, note, intro: 'How the panel is drawn, and what is in it. Press Preview to see it.',
    fields: [['Format', looks.STYLES[style]], ['Layout', A.LAYOUTS[layout].label], ['Buttons', { one: 'One row', two: 'Two rows', stack: 'One under another' }[rows]], ['Colour', looks.colourName(Number.isInteger(panel.colour) ? panel.colour : looks.COLOURS.blue)], ['Banner image', panel.banner ? 'On' : 'Off']] });
  return { embeds: [embed], components: [
    menu(`setup:applications:lfmt:${id}`, 'Format', Object.entries(looks.STYLES).map(([value, l]) => ({ label: l, value, description: looks.STYLE_HELP[value].slice(0, 100), default: style === value }))),
    menu(`setup:applications:llay:${id}`, 'Layout', pickable.map(value => ({ label: A.LAYOUTS[value].label, value, description: A.LAYOUTS[value].desc, default: layout === value }))),
    menu(`setup:applications:lrow:${id}`, 'How the buttons are arranged', [{ label: 'One row', value: 'one', default: rows === 'one' }, { label: 'Two rows', value: 'two', default: rows === 'two' }, { label: 'One under another', value: 'stack', default: rows === 'stack' }]),
    menu(`setup:applications:lcol:${id}`, 'Colour', Object.keys(looks.COLOURS).map(value => ({ label: value[0].toUpperCase() + value.slice(1), value, default: Number.isInteger(panel.colour) ? looks.COLOURS[value] === panel.colour : value === 'blue' }))),
    bar({ preview: `setup:applications:qpv:${id}`, back: [`applications:panels:${id}`, 'Back'], extra: [button(`setup:applications:lbn:${id}`, `${panel.banner ? 'Turn off' : 'Turn on'} banner`, panel.banner ? ButtonStyle.Secondary : ButtonStyle.Success)] }),
  ] };
}

function viewPanelButtons(guild, arg, note) {
  const st = A.settings(guild.id), [id, key] = String(arg || '').split('.'), panel = A.panelOf(st, id);
  if (!panel) return viewPanels(guild, null, noteBad('That panel no longer exists.'));
  const buttons = (panel.buttons || []).filter(b => A.positionOf(st, b.position)), cur = buttons.find(b => b.position === key) || buttons[0] || null, pos = cur ? A.positionOf(st, cur.position) : null;
  const embed = screen({ section: SECTION, title: 'Panel button looks', state: null, note, intro: buttons.length ? 'Pick a button, then change its name, emoji or colour.' : 'Put a position on the panel first.',
    fields: cur ? [['Name', cur.label || pos.label], ['Emoji', cur.emoji || pos.emoji || '*none*'], ['Colour', A.COLOURS[cur.colour] || 'Blue']] : [] });
  const comps = [];
  if (buttons.length) comps.push(menu(`setup:applications:pbsel:${id}`, 'Which button?', buttons.map(b => ({ label: clip(b.label || A.positionOf(st, b.position).label, 100), value: b.position, default: cur && b.position === cur.position }))));
  if (cur) { comps.push(menu(`setup:applications:pbcol:${id}.${cur.position}`, 'Colour', COLOUR_OPTS.map(o => ({ ...o, default: (cur.colour || 'blue') === o.value })))); comps.push(row(button(`setup:applications:pbn:${id}.${cur.position}`, 'Name and emoji'))); }
  comps.push(bar({ preview: `setup:applications:qpv:${id}`, back: [`applications:panels:${id}`, 'Back'] }));
  return { embeds: [embed], components: comps };
}

function viewReview(guild, arg, note) {
  const st = A.settings(guild.id), keys = Object.keys(A.REVIEW), sel = keys.includes(arg) ? arg : keys[0], look = A.buttonLook(st, sel), def = A.REVIEW[sel];
  const embed = screen({ section: SECTION, title: 'Review post', state: null, note, intro: 'What staff see for each application, and the buttons under it.',
    fields: [['Format', looks.STYLES[looks.norm(st.format) || 'container']], ['Stats on the post', st.stats ? 'Shown' : 'Hidden'], ['Button', def.label], ['What it does', def.help], ['Shown', look.on ? 'Yes' : 'No'], ['Name', look.label], ['Colour', A.COLOURS[look.style]]] });
  return { embeds: [embed], components: [
    menu('setup:applications:rfmt', 'How the review post looks', Object.entries(looks.STYLES).filter(([v]) => v !== 'fields').map(([value, l]) => ({ label: l, value, description: looks.STYLE_HELP[value].slice(0, 100), default: (looks.norm(st.format) || 'container') === value }))),
    menu('setup:applications:rsel', 'Which button?', keys.map(k => ({ label: `${A.REVIEW[k].label}${A.buttonLook(st, k).on ? '' : ' (off)'}`, value: k, default: sel === k }))),
    menu(`setup:applications:rcol:${sel}`, 'Colour', COLOUR_OPTS.map(o => ({ ...o, default: look.style === o.value }))),
    row(button(`setup:applications:ron:${sel}`, look.on ? 'Hide this button' : 'Show this button', look.on ? ButtonStyle.Secondary : ButtonStyle.Success), button(`setup:applications:rnm:${sel}`, 'Name and emoji'), button(`setup:applications:rrs:${sel}`, 'Reset this button'), toggle('setup:applications:rst', 'Stats', st.stats)),
    bar({ preview: 'setup:applications:rpv', back: ['applications', 'Back'] }),
  ] };
}

function viewDecisions(guild, note) {
  const st = A.settings(guild.id), name = (id) => (id && guild.channels.cache.get(id) ? `<#${id}>` : '*not set*');
  const embed = screen({ section: SECTION, title: 'Decisions', state: null, note, intro: 'Staff always decide by hand. This is what happens to the review post afterwards.',
    fields: [['The post', A.DECIDED[st.decided].label], ...(st.decided === 'move' ? [['Accepted channel', name(st.acceptedChannelId)], ['Denied channel', name(st.deniedChannelId)]] : []), ['Delete after', st.decided === 'delete' ? mins(st.deleteAfterMin) : '*only when deleting*'],
      ['Saved reasons', st.reasons.length ? `${st.reasons.length}` : 'None'], ['Reminders', st.remind.afterHours || st.remind.expireDays ? [st.remind.afterHours ? `after ${hours(st.remind.afterHours)}` : null, st.remind.expireDays ? `expire after ${st.remind.expireDays} days` : null].filter(Boolean).join(', ') : 'Off']] });
  return { embeds: [embed], components: [
    menu('setup:applications:dstyle', 'What happens to the post?', Object.entries(A.DECIDED).map(([value, d]) => ({ label: d.label, value, description: d.desc.slice(0, 100), default: st.decided === value }))),
    ...(st.decided === 'delete' ? [menu('setup:applications:ddel', 'How long before the post is deleted?', [10, 60, 360, 1440, 4320, 10080].map(v => ({ label: mins(v), value: String(v), default: st.deleteAfterMin === v })))] : []),
    bar({ back: ['applications', 'Back'], extra: [button('setup:applications:chans', 'Where things go', st.decided === 'move' ? ButtonStyle.Primary : ButtonStyle.Secondary), button('setup:applications:rsn', 'Saved reasons'), button('setup:applications:rmd', 'Reminders')] }),
  ] };
}

// ---------- more roles, own channels, saved reasons and reminders ----------
function viewPosRoles(guild, id, note) {
  const st = A.settings(guild.id), pos = A.positionOf(st, id);
  if (!pos) return viewPos(guild, null, noteBad('That position no longer exists.'));
  const one = (rid) => (rid && guild.roles.cache.get(rid) ? `${guild.roles.cache.get(rid)}` : '*none*'), take = (pos.removeRoleIds || []).filter(r => guild.roles.cache.has(r));
  const embed = screen({ section: SECTION, title: `Roles: ${pos.label}`, state: null, note,
    intro: 'What happens to the applicant\'s roles when you decide. I need Manage Roles, and my role has to sit above every role named here.',
    fields: [['Given when accepted', one(pos.roleId)], ['Taken away when accepted', take.length ? roles(take) : '*none*'], ['Given when denied', one(pos.denyRoleId)]] });
  return { embeds: [embed], components: [
    roleOne(`setup:applications:rgive:${id}`, 'Role given when accepted (optional)', pos.roleId),
    roleMulti(`setup:applications:rtake:${id}`, 'Roles taken away when accepted, such as Applicant (optional)', take, 5),
    roleOne(`setup:applications:rdeny:${id}`, 'Role given when denied (optional)', pos.denyRoleId),
    bar({ back: [`applications:pos:${id}`, 'Back'] }),
  ] };
}

const slugOf = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'position';
const POS_CHANNEL_FIELDS = { prch: 'reviewChannelId', pach: 'acceptedChannelId', pdch: 'deniedChannelId' };
const moves = (st, pos) => (pos.decided && A.DECIDED[pos.decided] ? pos.decided : st.decided) === 'move';
/** What "make channels for this position" would create: only the channels it does not have of its own yet. */
function posChannelItems(guild, st, pos) {
  const have = (id) => !!(id && guild.channels.cache.get(id)), slug = slugOf(pos.label);
  return [
    ...(have(pos.reviewChannelId) ? [] : [{ key: 'review', name: `${slug}-waiting`, kind: 'text', topic: `New ${pos.label} applications waiting for the team`, on: true }]),
    ...(moves(st, pos) && !have(pos.acceptedChannelId) ? [{ key: 'accepted', name: `${slug}-accepted`, kind: 'text', topic: `Accepted ${pos.label} applications`, on: true }] : []),
    ...(moves(st, pos) && !have(pos.deniedChannelId) ? [{ key: 'denied', name: `${slug}-denied`, kind: 'text', topic: `Denied ${pos.label} applications`, on: true }] : []),
  ];
}
function viewPosChannels(guild, id, note) {
  const st = A.settings(guild.id), pos = A.positionOf(st, id);
  if (!pos) return viewPos(guild, null, noteBad('That position no longer exists.'));
  const own = (v, fb) => (v && guild.channels.cache.get(v) ? `<#${v}>` : `The server's: ${fb}`), move = moves(st, pos), lack = posChannelItems(guild, st, pos);
  const embed = screen({ section: SECTION, title: `Channels: ${pos.label}`, state: null, note,
    intro: move ? 'Give this position channels of its own. Anything left blank uses the server\'s channels.' : 'Give this position a waiting channel of its own. Its decided posts stay in that channel, because this position does not move them.',
    fields: [['Waiting', own(pos.reviewChannelId, chan(st.reviewChannelId))], ...(move ? [['Accepted', own(pos.acceptedChannelId, chan(st.acceptedChannelId))], ['Denied', own(pos.deniedChannelId, chan(st.deniedChannelId))]] : [])] });
  const comps = [chanPick(`setup:applications:prch:${id}`, 'Waiting channel (blank = the server\'s)', pos.reviewChannelId)];
  if (move) comps.push(chanPick(`setup:applications:pach:${id}`, 'Accepted channel (blank = the server\'s)', pos.acceptedChannelId), chanPick(`setup:applications:pdch:${id}`, 'Denied channel (blank = the server\'s)', pos.deniedChannelId));
  comps.push(bar({ extra: [button(`setup:applications:pcmk:${id}`, lack.length ? `Make channels for this position (${lack.length})` : 'Nothing to make', ButtonStyle.Success, !lack.length),
    button(`setup:applications:pcclr:${id}`, 'Use the server\'s', ButtonStyle.Secondary, !Object.values(POS_CHANNEL_FIELDS).some(f => pos[f]))], back: [`applications:pos:${id}`, 'Back'] }));
  return { embeds: [embed], components: comps };
}

function viewReasons(guild, key, note) {
  const st = A.settings(guild.id), cur = st.reasons.find(r => r.id === key) || null;
  const embed = screen({ section: SECTION, title: 'Saved reasons', state: null, note,
    intro: 'Ready-made reasons for Accept with reason and Deny with reason. A reviewer picks one, can change the wording, and the applicant sees it.',
    fields: st.reasons.length ? st.reasons.slice(0, 24).map(r => [`${r.name} (${A.REASON_KINDS[r.kind].toLowerCase()})`, clip(r.text, 200)]) : [['Reasons', 'None yet. Press **Add accept reason** or **Add deny reason**.']] });
  const comps = [];
  if (st.reasons.length) comps.push(menu('setup:applications:rsnpick', 'Pick one to change…', st.reasons.map(r => ({ label: clip(r.name, 100), value: r.id, description: clip(`${A.REASON_KINDS[r.kind]}: ${r.text}`, 100), default: cur?.id === r.id }))));
  const full = st.reasons.length >= A.MAX_REASONS;
  comps.push(row(button('setup:applications:rsnadd:accept', 'Add accept reason', ButtonStyle.Success, full), button('setup:applications:rsnadd:deny', 'Add deny reason', ButtonStyle.Danger, full),
    button(`setup:applications:rsned:${cur?.id || ''}`, 'Edit', ButtonStyle.Secondary, !cur), button(`setup:applications:rsndel:${cur?.id || ''}`, 'Delete', ButtonStyle.Secondary, !cur)));
  comps.push(bar({ back: ['applications:dec', 'Back'] }));
  return { embeds: [embed], components: comps };
}
const reasonFormModal = (id, title, r = {}) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(
  input('name', 'Name (what reviewers pick)', TextInputStyle.Short, r.name, 40, 'Great answers', true),
  input('text', 'The reason the applicant sees', TextInputStyle.Paragraph, r.text, 800, 'Your answers were thoughtful and showed you know the community.', true));

const REMIND_HOURS = [0, 6, 12, 24, 48, 72, 168], EXPIRE_DAYS = [0, 3, 7, 14, 30, 60, 90];
function viewReminders(guild, note) {
  const st = A.settings(guild.id), r = st.remind, clash = r.afterHours && r.expireDays && r.expireDays * 24 <= r.afterHours;
  const embed = screen({ section: SECTION, title: 'Reminders and expiry', state: null, note: [note, clash ? noteBad('Applications expire before the reminder is due, so nobody is reminded.') : null].filter(Boolean).join('\n') || null,
    intro: 'Tell the team about applications nobody has decided, and close the ones that wait too long. Staff still decide every application by hand. Turning expiry on also closes applications that are already waiting longer than that.',
    fields: [['Remind the team after', r.afterHours ? hours(r.afterHours) : 'Never'], ['Expire after', r.expireDays ? `${r.expireDays} day${r.expireDays === 1 ? '' : 's'}, the applicant is told` : 'Never, they wait until decided'], ['Who is reminded', r.roleIds.length ? roles(r.roleIds) : 'The position\'s ping roles, or the staff roles']] });
  return { embeds: [embed], components: [
    menu('setup:applications:rmh', 'Remind the team when an application has waited…', REMIND_HOURS.map(v => ({ label: v ? hours(v) : 'Never remind', value: String(v), default: r.afterHours === v }))),
    menu('setup:applications:rme', 'Expire an application after…', EXPIRE_DAYS.map(v => ({ label: v ? `${v} days` : 'Never expire', value: String(v), description: v ? 'It is closed as expired and the applicant is told' : undefined, default: r.expireDays === v }))),
    roleMulti('setup:applications:rmr', 'Who is reminded? (blank = ping roles, then staff roles)', r.roleIds, 5),
    bar({ back: ['applications:dec', 'Back'] }),
  ] };
}

function viewNotices(guild, note) {
  const st = A.settings(guild.id), tk = tickets.settings(guild.id), cat = tk.categories.find(c => c.key === st.interview.category);
  const embed = screen({ section: SECTION, title: 'Notices and more', state: null, note, intro: 'Messages to the applicant, the log, and the Open ticket with user button.',
    fields: [['Log channel', chan(st.logChannelId)], ['Logged', list(Object.keys(A.EVENTS).filter(k => st.events[k] !== false).map(k => A.EVENTS[k]), 'Nothing')],
      ['Applicant is told when', list([st.dm.submitted ? 'it is received' : null, st.dm.accepted ? 'it is accepted' : null, st.dm.declined ? 'it is declined' : null].filter(Boolean), 'never')],
      ['Open ticket with user button', st.interview.on ? `On, opens ${cat ? `a **${cat.label}** ticket` : 'an Applicant ticket'}` : 'Off'], ['Stats on the post', st.stats ? 'Shown' : 'Hidden'], ['Blocked from applying', st.blocked.length ? `${st.blocked.length}. Press **Blocked people** to change the list.` : 'Nobody. Press **Blocked people** to block someone.']] });
  return { embeds: [embed], components: [
    chanPick('setup:applications:log', 'Where should events be logged?', st.logChannelId),
    menu('setup:applications:evs', 'Which events are logged?', Object.entries(A.EVENTS).map(([value, l]) => ({ label: l, value, default: st.events[value] !== false })), { min: 0, max: Object.keys(A.EVENTS).length }),
    menu('setup:applications:icat', 'Which ticket category does Open ticket with user use?', [{ label: 'A built-in Applicant ticket', value: '-', description: 'Staff roles of this page, no questions', default: !cat }, ...tk.categories.slice(0, 24).map(c => ({ label: clip(c.label, 100), value: c.key, emoji: c.emoji || undefined, default: cat?.key === c.key }))]),
    row(toggle('setup:applications:dms', 'Received', st.dm.submitted), toggle('setup:applications:dma', 'Accepted', st.dm.accepted), toggle('setup:applications:dmd', 'Declined', st.dm.declined), toggle('setup:applications:ion', 'Open ticket button', st.interview.on)),
    bar({ back: ['applications', 'Back'], extra: [button('setup:applications:mklog', 'Make a log channel', ButtonStyle.Primary, !!st.logChannelId), button('setup:applications:blocked', 'Blocked people')] }),
  ] };
}

/** People who cannot apply: block one with a user picker, unblock from a list. */
function viewBlocked(guild, note) {
  const st = A.settings(guild.id);
  const embed = screen({ section: SECTION, title: 'Blocked people', state: null, note, intro: 'People on this list cannot apply. Pick someone to block, or pick a blocked person to let them apply again.',
    fields: [['Blocked', st.blocked.length ? st.blocked.slice(0, 20).map(b => `<@${b.id}>${b.reason ? `: ${clip(b.reason, 60)}` : ''}`).join('\n') : 'Nobody']] });
  const comps = [row(new UserSelectMenuBuilder().setCustomId('setup:applications:blk').setPlaceholder('Block someone from applying…').setMinValues(1).setMaxValues(1))];
  if (st.blocked.length) comps.push(menu('setup:applications:unb', 'Let someone apply again…', st.blocked.slice(0, 25).map(b => ({ label: clip(guild.members.cache.get(b.id)?.displayName || b.id, 100), value: b.id, description: clip(b.reason || '', 100) || undefined }))));
  comps.push(bar({ back: ['applications:notices', 'Back'] }));
  return { embeds: [embed], components: comps };
}

function viewConfirm(what, yes, no, text) {
  return { embeds: [screen({ section: SECTION, title: what, state: null, intro: text, colour: kit.RED })], components: [row(button(yes, 'Yes, do it', ButtonStyle.Danger), button(no, 'No, keep it'))] };
}

/** The channels this feature uses that do not exist yet. Waiting applications go to the first; decided ones move to the others. */
function missingChannels(guild, st) {
  const there = (id) => !!(id && guild.channels.cache.get(id));
  return [
    ...(there(st.reviewChannelId) ? [] : [{ key: 'review', name: 'applications-waiting', kind: 'text', topic: 'New applications waiting for the team', on: true }]),
    ...(st.decided === 'move' && !there(st.acceptedChannelId) ? [{ key: 'accepted', name: 'applications-accepted', kind: 'text', topic: 'Accepted applications', on: true }] : []),
    ...(st.decided === 'move' && !there(st.deniedChannelId) ? [{ key: 'denied', name: 'applications-denied', kind: 'text', topic: 'Denied applications', on: true }] : []),
  ];
}

const WIZ_STEPS = 5;
function viewWiz(guild, stepIn, note) {
  const st = A.settings(guild.id), step = Math.min(WIZ_STEPS, Math.max(1, Number(stepIn) || 1));
  const nav = (next = 'Next', extra = []) => row(button(step > 1 ? `setup:applications:wiz:${step - 1}` : 'setup:applications', step > 1 ? 'Previous' : 'Exit'), ...extra, ...(step < WIZ_STEPS ? [button(`setup:applications:wiz:${step + 1}`, next, ButtonStyle.Primary)] : [button('setup:applications', 'Done', ButtonStyle.Success)]));
  const mk = (title, intro, fields, comps) => ({ embeds: [screen({ section: SECTION, title: `Guided setup · ${title}`, state: null, note, intro: `**Step ${step} of ${WIZ_STEPS}.** ${intro}`, fields })], components: comps.slice(0, 5) });
  if (step === 1) return mk('Staff', 'Pick the roles that review applications. They can accept and deny. Everything saves as you go.', [['Staff roles', roles(st.staffRoleIds)]], [roleMulti('setup:applications:staff:w1', 'Which roles review applications?', st.staffRoleIds), nav()]);
  if (step === 2) {
    const flow = st.decided === 'move' ? 'New applications land in the waiting channel. When staff decide, the post moves to the accepted or denied channel.' : `After a decision: ${A.DECIDED[st.decided].label.toLowerCase()}. You can change this later under Decisions.`;
    return mk('Channels', `${flow} Pick the channels, or let me make what is missing.`,
      [['Waiting', chan(st.reviewChannelId)], ['Accepted', st.decided === 'move' ? chan(st.acceptedChannelId) : '*not used*'], ['Denied', st.decided === 'move' ? chan(st.deniedChannelId) : '*not used*']],
      [chanPick('setup:applications:wch:review', 'Where do waiting applications go?', st.reviewChannelId), ...(st.decided === 'move' ? [chanPick('setup:applications:wch:accepted', 'Where do accepted ones go?', st.acceptedChannelId), chanPick('setup:applications:wch:denied', 'Where do denied ones go?', st.deniedChannelId)] : []),
        row(button('setup:applications:mkrev:w2', 'Make the missing channels', ButtonStyle.Primary, !missingChannels(guild, st).length), button('setup:applications:wdec', st.decided === 'move' ? 'Keep it in one channel instead' : 'Move decided posts to their own channels')), nav()].slice(0, 5));
  }
  if (step === 3) return mk('Positions', 'Make your own positions, or add presets to start from. Each preset comes with ready-made questions you can change later.',
    [['Now', st.positions.length ? clip(st.positions.map(label).join(', '), 300) : '*none yet*']],
    [menu('setup:applications:wpos', 'Add positions…', Object.entries(A.PRESETS).map(([value, p]) => ({ label: p.label, value, description: p.desc, emoji: p.emoji, default: st.positions.some(x => x.label === p.label) })), { min: 0, max: Object.keys(A.PRESETS).length }), nav('Next', [button('setup:applications:pnew:w', 'Make your own', ButtonStyle.Success, st.positions.length >= A.MAX_POSITIONS)])]);
  if (step === 4) {
    const panel = st.panels[0] || null;
    return mk('Panel', 'The panel is the message with the buttons people press to apply. Pick its channel. I add a button for each position.',
      [['Channel', panel ? chan(panel.channelId) : '*not set*'], ['Buttons', panel ? (panel.buttons || []).map(b => A.positionOf(st, b.position)).filter(Boolean).map(label).join(', ') || '*none*' : '*none yet*'], ['Look', looks.STYLES[looks.norm(panel?.format) || 'container']]],
      [chanPick('setup:applications:wpchn', 'Which channel does the panel go in?', panel?.channelId),
        menu('setup:applications:wpfmt', 'How the panel looks', Object.entries(looks.STYLES).filter(([v]) => v !== 'fields').map(([value, l]) => ({ label: l, value, description: looks.STYLE_HELP[value].slice(0, 100), default: (looks.norm(panel?.format) || 'container') === value }))), nav()]);
  }
  const panel = st.panels.find(p => p.channelId && (p.buttons || []).length) || null;
  const ready = [st.staffRoleIds.length ? '✅ Staff roles' : '⬜ Staff roles', (st.positions.length ? st.positions.every(p => A.channelFor(guild, st, p, 'review')) : guild.channels.cache.has(st.reviewChannelId)) ? '✅ Waiting channel' : '⬜ Waiting channel', st.positions.length ? '✅ Positions' : '⬜ Positions', panel ? '✅ A panel with a channel' : '⬜ A panel with a channel', st.on ? '✅ Applications are on' : '⬜ Applications are off'];
  return mk('Finish', 'Post the panel and switch applications on. Everything can be changed later from the Applications page.', [['Checklist', ready.join('\n')]],
    [row(button('setup:applications:wpost', panel?.messageId ? 'Update the panel post' : 'Post the panel', ButtonStyle.Success, !panel), button('setup:applications:wtg', st.on ? 'Applications are on' : 'Switch applications on', st.on ? ButtonStyle.Secondary : ButtonStyle.Primary, st.on)), nav()]);
}

const VIEWS = { applications: (guild, user, note) => viewMain(guild, user, note) };

const eph = (payload) => ({ ...payload, flags: (payload.flags || 0) | MessageFlags.Ephemeral });
async function reviewPreview(guild, st, by) {
  const pos = st.positions[0] || { id: 'sample', label: 'Moderator', roleId: null };
  const questions = A.questionsOf(pos).slice(0, 3), sample = questions.length ? questions.map(q => ({ q: q.q, a: 'This is where the answer shows.' })) : [{ q: 'Why do you want this position?', a: 'This is where the answer shows.' }];
  const app = { id: 0, user_id: by.id, position: pos.id, status: 'pending', answers: JSON.stringify(sample), took: 12 * 60_000 };
  const member = await guild.members.fetch(by.id).catch(() => null);
  const out = await A.reviewMessage(guild, st, app, pos, member);
  return eph({ ...out.send, ...(out.container ? {} : { content: '**Preview.** The buttons do nothing here.' }) });
}

async function handle(interaction, { guild, by, action, arg }) {
  const done = (what, details, content) => audit({ action: `Setup: applications, ${what}`, actor: by, guild, details, content });
  const st = () => A.settings(guild.id);
  const patch = (obj) => A.save(guild.id, obj);
  const main = async (note) => respond(interaction, viewMain(guild, by, note));
  const text = (id) => interaction.fields.getTextInputValue(id).trim();
  const upd = () => interaction.deferUpdate();
  const setPos = (id, obj) => patch({ positions: st().positions.map(p => (p.id === id ? { ...p, ...obj } : p)) });
  const setPanel = (id, obj) => patch({ panels: st().panels.map(p => (p.id === id ? { ...p, ...obj } : p)) });
  const setButton = (id, posId, obj) => setPanel(id, { buttons: (A.panelOf(st(), id)?.buttons || []).map(b => (b.position === posId ? { ...b, ...obj } : b)) });
  const setReviewBtn = (key, obj) => patch({ buttons: { ...st().buttons, [key]: { ...(st().buttons[key] || {}), ...obj } } });
  const pos = (id, note) => respond(interaction, viewPos(guild, id, note));
  const panels = (id, note) => respond(interaction, viewPanels(guild, id, note));
  const rules = (id, note) => respond(interaction, viewRules(guild, id, note));

  if (!action) return main();

  // main
  if (action === 'tg') { await upd(); const now = st().on; patch({ on: !now }); done(`applications ${!now ? 'on' : 'off'}`); return main(noteGood(!now ? 'Applications are on.' : 'Applications are off. Your settings and panels are kept.')); }
  if (action === 'staff') { await upd(); const ids = [...interaction.roles.values()].filter(r => r.id !== guild.id && !r.managed).map(r => r.id); patch({ staffRoleIds: ids }); done('staff roles'); if (arg === 'w1') return respond(interaction, viewWiz(guild, 1, noteGood(ids.length ? 'Saved.' : 'No staff roles yet. Only people with Manage Server can review.'))); return main(noteGood(ids.length ? 'Staff roles saved.' : 'No staff roles. Only people with Manage Server can review.')); }
  if (action === 'rev') {
    await upd(); const channel = interaction.channels.first();
    if (!channel) { patch({ reviewChannelId: null }); return main(noteGood('Waiting channel cleared. Nobody can apply until you pick one.')); }
    const missing = missingIn(channel, guild, POST_PERMS); if (missing.length) return main(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    patch({ reviewChannelId: channel.id }); done('review channel', `#${channel.name}`); return main(noteGood(`Applications go to ${channel}. Make sure only your staff can see it.`));
  }
  if (action === 'mkrev') {
    const items = missingChannels(guild, st());
    const back = (note) => (arg === 'c' ? respond(interaction, viewChannels(guild, note)) : arg === 'd' ? respond(interaction, viewDecisions(guild, note)) : arg === 'w2' ? respond(interaction, viewWiz(guild, 2, note)) : main(note));
    if (!items.length) return back(noteGood('Nothing is missing.'));
    const staffOnly = (g) => [{ id: g.id, deny: ['ViewChannel'] }, { id: g.members.me.id, allow: ['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles', 'CreatePublicThreads', 'SendMessagesInThreads'] },
      ...A.settings(g.id).staffRoleIds.filter(id => g.roles.cache.has(id)).map(id => ({ id, allow: ['ViewChannel', 'ReadMessageHistory', 'SendMessages'] }))];
    return require('./channelStep').open(interaction, {
      feature: 'applications', title: 'Application channels', intro: 'Only staff can see these channels. New applications are posted in the waiting channel for your team to accept or deny. Decided ones move to the accepted or denied channel.',
      items, overwrites: staffOnly, cancelled: async () => (arg === 'c' ? viewChannels(guild) : arg === 'd' ? viewDecisions(guild) : arg === 'w2' ? viewWiz(guild, 2) : viewMain(guild, by)),
      onDone: async (i, created) => {
        const by2 = Object.fromEntries(created.map(c => [c.key, c.id])), next = {};
        if (by2.review) next.reviewChannelId = by2.review;
        if (by2.accepted) next.acceptedChannelId = by2.accepted;
        if (by2.denied) next.deniedChannelId = by2.denied;
        patch(next); done('channels made', created.map(c => `#${c.name}`).join(', '));
        const note = noteGood(`Made ${created.map(c => `<#${c.id}>`).join(', ')}. Only staff can see them.`);
        return arg === 'c' ? viewChannels(guild, note) : arg === 'd' ? viewDecisions(guild, note) : arg === 'w2' ? viewWiz(guild, 2, note) : viewMain(guild, by, note);
      },
    });
  }
  // guided setup
  if (action === 'wiz') return respond(interaction, viewWiz(guild, arg));
  if (action === 'wch') {
    await upd(); const [which, from] = String(arg).split('.'), channel = interaction.channels.first(), key = { review: 'reviewChannelId', accepted: 'acceptedChannelId', denied: 'deniedChannelId' }[which];
    const back = (note) => respond(interaction, from === 'c' ? viewChannels(guild, note) : viewWiz(guild, 2, note));
    if (!key) return back();
    if (!channel) { patch({ [key]: null }); return back(noteGood('Channel cleared.')); }
    const missing = missingIn(channel, guild, POST_PERMS); if (missing.length) return back(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    patch({ [key]: channel.id }); done(`${which} channel`, `#${channel.name}`); return back(noteGood(`Saved ${channel}. Make sure only your staff can see it.`));
  }
  if (action === 'chans') return respond(interaction, viewChannels(guild));
  if (action === 'wdec') { await upd(); patch({ decided: st().decided === 'move' ? 'edit' : 'move' }); done('after a decision', st().decided); return respond(interaction, (arg === 'c' ? (n) => viewChannels(guild, n) : (n) => viewWiz(guild, 2, n))(noteGood(st().decided === 'move' ? 'Decided posts move to their own channels.' : 'Everything stays in the waiting channel and the post is edited.'))); }
  if (action === 'wpos') {
    await upd(); let list = st().positions; const added = [];
    for (const v of interaction.values) {
      const p = A.PRESETS[v]; if (!p || list.some(x => x.label === p.label) || list.length >= A.MAX_POSITIONS) continue;
      const id = A.newKey(list, p.label);
      list = [...list, { id, label: p.label, emoji: p.emoji, desc: p.desc, open: true, mode: 'form', questions: p.qs.slice(0, A.MAX_FORM_QUESTIONS).map(q => ({ q, long: !/^how old|^how many/i.test(q) })), roleId: null, oneOpen: true, withdraw: true }]; added.push(p.label);
    }
    patch({ positions: list }); done('positions added', added.join(', '));
    return respond(interaction, viewWiz(guild, 3, noteGood(added.length ? `Added ${added.join(', ')}. Pick the role each one gives under Positions later.` : 'Nothing new to add. Anything already there is kept.')));
  }
  if (action === 'wpchn' || action === 'wpfmt') {
    await upd(); const s = st();
    if (!s.positions.length) return respond(interaction, viewWiz(guild, 4, noteBad('Add a position in the previous step first.')));
    let panel = s.panels[0];
    if (!panel) { panel = { id: A.newKey(s.panels, 'panel'), channelId: null, messageId: null, format: 'container', layout: 'clean', title: 'Applications', text: 'Press a button below to apply. You will be asked a few questions.', buttons: s.positions.slice(0, A.MAX_PANEL_BUTTONS).map(p => ({ position: p.id })) }; patch({ panels: [panel] }); }
    if (action === 'wpchn') {
      const channel = interaction.channels.first();
      if (!channel) { setPanel(panel.id, { channelId: null, messageId: null }); return respond(interaction, viewWiz(guild, 4, noteGood('Channel cleared.'))); }
      const missing = missingIn(channel, guild, POST_PERMS); if (missing.length) return respond(interaction, viewWiz(guild, 4, noteBad(`I can't use ${channel}: missing **${missing.join(', ')}**.`)));
      setPanel(panel.id, { channelId: channel.id, ...(panel.channelId !== channel.id ? { messageId: null } : {}) }); done('panel channel', `#${channel.name}`);
      return respond(interaction, viewWiz(guild, 4, noteGood(`The panel goes in ${channel}.`)));
    }
    const v = looks.norm(interaction.values[0]); if (v && v !== 'fields') setPanel(panel.id, { format: v });
    return respond(interaction, viewWiz(guild, 4, noteGood('Saved.')));
  }
  if (action === 'wpost') {
    await upd(); const panel = st().panels.find(p => p.channelId && (p.buttons || []).length);
    if (!panel) return respond(interaction, viewWiz(guild, 5, noteBad('Set a panel channel first (step 4).')));
    const r = await A.postPanel(guild, panel.id);
    if (!r.ok) return respond(interaction, viewWiz(guild, 5, noteBad(r.text)));
    done('panel posted', panel.id); return respond(interaction, viewWiz(guild, 5, noteGood(`Posted in <#${panel.channelId}>.`)));
  }
  if (action === 'wtg') { await upd(); patch({ on: true }); done('applications on'); return respond(interaction, viewWiz(guild, 5, noteGood('Applications are on.'))); }
  if (action === 'pos') return pos(arg || null);
  if (action === 'panels') return panels(arg || null);
  if (action === 'review') return respond(interaction, viewReview(guild, null));
  if (action === 'dec') return respond(interaction, viewDecisions(guild));
  if (action === 'notices') return respond(interaction, viewNotices(guild));
  if (action === 'blocked') return respond(interaction, viewBlocked(guild));
  if (action === 'blk') {
    await upd(); const user = interaction.users?.first?.() || null;
    if (!user) return respond(interaction, viewBlocked(guild));
    if (user.bot) return respond(interaction, viewBlocked(guild, noteBad('A bot cannot apply anyway.')));
    const r = A.block(guild, user, '', by); done('blocked from applying', user.id);
    return respond(interaction, viewBlocked(guild, r.ok ? noteGood(r.text) : noteBad(r.text)));
  }
  if (action === 'unb') {
    await upd(); const id = interaction.values?.[0];
    const r = A.unblock(guild, { id, toString: () => `<@${id}>` }); done('unblocked', id);
    return respond(interaction, viewBlocked(guild, r.ok ? noteGood(r.text) : noteBad(r.text)));
  }
  if (action === 'rs') { await upd(); patch({ decided: 'move', deleteAfterMin: 60, format: 'container', stats: true, dm: { ...A.DEFAULTS.dm }, interview: { on: false, category: null }, buttons: {}, events: {} }); done('settings reset'); return main(noteGood('Back to the defaults. Your staff roles, channels, positions and panels were kept.')); }
  if (action === 'rm') return respond(interaction, viewConfirm('Remove Applications?', 'setup:applications:rmy', 'setup:applications', 'This clears every application setting, position and panel. Panels already posted stay in their channels until you delete them. Applications that were already sent stay in your review channel. To just pause applications, use the On/Off button instead.'));
  if (action === 'rmy') { await upd(); setGuildConfig(guild.id, { applications: null }); done('feature removed'); return main(noteGood('Applications were removed from this server\'s setup.')); }
  if (action === 'pv') {
    const s = st(), panel = s.panels.find(p => (p.buttons || []).length) || null;
    if (panel) { const out = A.panelMessage(guild, s, panel, true); await interaction.reply(eph({ ...out.send, ...(out.container ? {} : { content: '**Preview.** The buttons do nothing here.' }) })); return interaction.followUp(await reviewPreview(guild, s, by)); }
    return interaction.reply(await reviewPreview(guild, s, by));
  }
  if (action === 'rpv') return interaction.reply(await reviewPreview(guild, st(), by));

  // positions
  if (action === 'ppick') { await upd(); return pos(interaction.values[0]); }
  if (action === 'padd') return respond(interaction, viewPresets(guild));
  if (action === 'pnew') {
    return interaction.showModal(new ModalBuilder().setCustomId(`setup:applications:pnewm:${arg || ''}`).setTitle('Make your own position').addComponents(
      input('label', 'Name', TextInputStyle.Short, '', 80, 'Moderator', true), input('emoji', 'Emoji (blank = none)', TextInputStyle.Short, '', 50, '🛡️'), input('desc', 'Description (blank = none)', TextInputStyle.Short, '', 100, 'Help keep the server safe'),
      row(new TextInputBuilder().setCustomId('qs').setLabel('Questions, one per line (blank = none)').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(1000).setPlaceholder('Why do you want to join the team?'))));
  }
  if (action === 'pnewm') {
    const s = st(), lab = text('label'), emoji = text('emoji'), wiz = arg === 'w';
    const back = (note, id) => (wiz ? respond(interaction, viewWiz(guild, 3, note)) : pos(id || null, note));
    if (!lab) return back(noteBad('A position needs a name.'));
    if (emoji && !okEmoji(emoji)) return back(noteBad('That is not an emoji I can use. Use a normal emoji or a custom one from this server.'));
    if (s.positions.length >= A.MAX_POSITIONS) return back(noteBad(`A server can have ${A.MAX_POSITIONS} positions.`));
    if (s.positions.some(x => x.label.toLowerCase() === lab.toLowerCase())) return back(noteBad(`There is already a position called **${lab}**.`));
    const r = text('qs') ? parseQuestions(text('qs'), 'form') : { questions: [] };
    if (r.error) return back(noteBad(r.error));
    const id = A.newKey(s.positions.map(x => ({ key: x.id, id: x.id })), lab);
    patch({ positions: [...s.positions, { id, label: lab, emoji, desc: text('desc'), open: true, mode: 'form', questions: r.questions, roleId: null, oneOpen: true, withdraw: true }] });
    done('position added', lab); return back(noteGood(wiz ? `Added **${lab}**. Add another, or press Next.` : `Added **${lab}**. Change the questions, pick the role it gives, then put it on a panel.`), id);
  }
  if (action === 'padd2') {
    await upd(); const s = st(), p = A.PRESETS[interaction.values[0]];
    if (s.positions.length >= A.MAX_POSITIONS) return pos(null, noteBad(`A server can have ${A.MAX_POSITIONS} positions.`));
    const lab = p?.label || 'New position', id = A.newKey(s.positions.map(x => ({ key: x.id, id: x.id })), lab);
    patch({ positions: [...s.positions, { id, label: lab, emoji: p?.emoji || '', desc: p?.desc || '', open: true, mode: 'form', questions: (p?.qs || []).slice(0, A.MAX_FORM_QUESTIONS).map(q => ({ q, long: !/^how old|^how many/i.test(q) })), roleId: null, oneOpen: true, withdraw: true }] });
    done('position added', lab); return pos(id, noteGood(`Added **${lab}**. Change the questions, pick the role it gives, then put it on a panel.`));
  }
  if (['prole', 'proles', 'rgive', 'rtake', 'rdeny', 'pch', 'prch', 'pach', 'pdch', 'pcclr', 'pcmk', 'pdet', 'pq', 'pmode', 'pop', 'prm', 'prmy', 'ppv', 'pdetm', 'pqm', 'rules', 'rdays', 'rcool', 'rping', 'rone', 'rwd', 'rth', 'rlim', 'rlimm', 'rdec'].includes(action)) {
    const p = A.positionOf(st(), arg);
    if (!p) return pos(null, noteBad('That position no longer exists.'));
    if (action === 'prole') {
      await upd(); const r = interaction.roles.first();
      if (!r) { setPos(arg, { roleId: null }); return pos(arg, noteGood('No role is given on accept.')); }
      const refused = roleOk(guild, r); if (refused) return pos(arg, noteBad(refused));
      setPos(arg, { roleId: r.id }); done('position role', p.label); return pos(arg, noteGood(`${r} is given when someone is accepted.`));
    }
    if (action === 'proles') return respond(interaction, viewPosRoles(guild, arg));
    if (action === 'rgive' || action === 'rdeny') {
      await upd(); const r = interaction.roles.first(), field = action === 'rgive' ? 'roleId' : 'denyRoleId', back = (n) => respond(interaction, viewPosRoles(guild, arg, n));
      if (!r) { setPos(arg, { [field]: null }); return back(noteGood('Cleared.')); }
      const refused = roleOk(guild, r); if (refused) return back(noteBad(refused));
      setPos(arg, { [field]: r.id }); done(`position ${field}`, `${p.label}: ${r.name}`); return back(noteGood(`${r} is given when someone is ${action === 'rgive' ? 'accepted' : 'denied'}.`));
    }
    if (action === 'rtake') {
      await upd(); const rs = [...interaction.roles.values()].filter(r => r.id !== guild.id), back = (n) => respond(interaction, viewPosRoles(guild, arg, n));
      const bad = rs.find(r => r.managed || r.editable === false);
      if (bad) return back(noteBad(`I can't take away ${bad}: it is above my own role, or it belongs to a bot. Move my role higher in Server Settings > Roles.`));
      setPos(arg, { removeRoleIds: rs.map(r => r.id).slice(0, 5) }); done('position roles taken away', p.label); return back(noteGood(rs.length ? `${rs.map(r => `${r}`).join(', ')} ${rs.length === 1 ? 'is' : 'are'} taken away when someone is accepted.` : 'No roles are taken away.'));
    }
    if (action === 'pch') return respond(interaction, viewPosChannels(guild, arg));
    if (POS_CHANNEL_FIELDS[action]) {
      await upd(); const channel = interaction.channels.first(), field = POS_CHANNEL_FIELDS[action];
      const missing = channel ? missingIn(channel, guild, [...POST_PERMS, ...(action === 'prch' && p.thread ? ['CreatePublicThreads'] : [])]) : [];
      if (missing.length) return respond(interaction, viewPosChannels(guild, arg, noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`)));
      setPos(arg, { [field]: channel?.id || null }); done(`position ${field}`, `${p.label}: ${channel?.name || 'cleared'}`);
      return respond(interaction, viewPosChannels(guild, arg, noteGood(channel ? `Saved: ${channel}. Make sure only your staff can see it.` : 'Cleared. It uses the server\'s again.')));
    }
    if (action === 'pcclr') { await upd(); setPos(arg, Object.fromEntries(Object.values(POS_CHANNEL_FIELDS).map(f => [f, null]))); done('position channels cleared', p.label); return respond(interaction, viewPosChannels(guild, arg, noteGood('This position uses the server\'s channels again.'))); }
    if (action === 'pcmk') {
      const items = posChannelItems(guild, st(), p);
      if (!items.length) return respond(interaction, viewPosChannels(guild, arg, noteGood('Nothing to make.')));
      const staffOnly = (g, item) => (item.kind === 'category' ? undefined : [{ id: g.id, deny: ['ViewChannel'] }, { id: g.members.me.id, allow: ['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles', 'CreatePublicThreads', 'SendMessagesInThreads'] },
        ...A.settings(g.id).staffRoleIds.filter(id => g.roles.cache.has(id)).map(id => ({ id, allow: ['ViewChannel', 'ReadMessageHistory', 'SendMessages'] }))]);
      return require('./channelStep').open(interaction, {
        feature: 'applications', title: `Channels for ${p.label}`, intro: 'Untick what you do not want and rename the rest. Only staff can see these channels.',
        items, categoryName: `${p.label} applications`, overwrites: staffOnly, cancelled: async () => viewPosChannels(guild, arg),
        onDone: async (i, created) => {
          const by2 = Object.fromEntries(created.map(c => [c.key, c.id])), next = {};
          if (by2.review) next.reviewChannelId = by2.review;
          if (by2.accepted) next.acceptedChannelId = by2.accepted;
          if (by2.denied) next.deniedChannelId = by2.denied;
          setPos(arg, next); done('position channels made', `${p.label}: ${created.map(c => `#${c.name}`).join(', ')}`);
          return viewPosChannels(guild, arg, noteGood(`Made ${created.map(c => `<#${c.id}>`).join(', ')}. Only staff can see them.`));
        },
      });
    }
    if (action === 'pdet') return interaction.showModal(detailsModal(p));
    if (action === 'pq') return interaction.showModal(questionsModal(p));
    if (action === 'pmode') {
      await upd(); const next = p.mode === 'dm' ? 'form' : 'dm', n = A.questionsOf({ ...p, mode: next }).length;
      setPos(arg, { mode: next, ...(next === 'form' ? { questions: (p.questions || []).slice(0, A.MAX_FORM_QUESTIONS) } : {}) }); done('position mode', next);
      return pos(arg, noteGood(next === 'dm' ? 'Applicants now answer by direct message, one question at a time. They must allow direct messages from the server.' : `Applicants now fill in a form in the server (${n} question${n === 1 ? '' : 's'}, five to a part).`));
    }
    if (action === 'pop') { await upd(); setPos(arg, { open: p.open === false }); done(`position ${p.open === false ? 'opened' : 'closed'}`, p.label); return pos(arg); }
    if (action === 'prm') return respond(interaction, viewConfirm(`Remove ${p.label}?`, `setup:applications:prmy:${arg}`, 'setup:applications:pos', 'It is taken off every panel. Applications already sent stay in your review channel. Posted panels need Update post to lose the button.'));
    if (action === 'prmy') { await upd(); patch({ positions: st().positions.filter(x => x.id !== arg), panels: st().panels.map(x => ({ ...x, buttons: (x.buttons || []).filter(b => b.position !== arg) })) }); done('position removed', p.label); return pos(null, noteGood(`Removed **${p.label}**.`)); }
    if (action === 'ppv') {
      const qs = A.questionsOf(p), head = p.mode === 'dm' ? `**Direct message application: ${p.label}**` : `**Form: ${p.label}** (${FQ.partCount(qs)} part${FQ.partCount(qs) === 1 ? '' : 's'})`;
      return interaction.reply(eph({ content: `${head}\n${qs.length ? FQ.listText(qs, 1700) : 'No questions yet.'}`.slice(0, 1900) }));
    }
    if (action === 'pdetm') {
      const lab = text('label'); if (!lab) return pos(arg, noteBad('A position needs a name.'));
      const emoji = text('emoji'); if (emoji && !okEmoji(emoji)) return pos(arg, noteBad('That is not an emoji I can use. Use a normal emoji or a custom one from this server.'));
      setPos(arg, { label: lab, emoji, desc: text('desc') }); done('position details', lab); return pos(arg, noteGood('Saved.'));
    }
    if (action === 'pqm') { const r = parseQuestions(text('q'), p.mode); if (r.error) return pos(arg, noteBad(r.error)); setPos(arg, { questions: r.questions }); done('position questions', p.label); return pos(arg, noteGood(r.questions.length ? `${r.questions.length} question${r.questions.length === 1 ? '' : 's'} saved.` : 'No questions. Nobody can apply until you add some.')); }
    if (action === 'rules') return rules(arg);
    if (action === 'rdays' || action === 'rcool') { await upd(); const n = Number(interaction.values[0]); if (Number.isInteger(n) && n >= 0) setPos(arg, { [action === 'rdays' ? 'minDays' : 'cooldownHours']: n }); done(`position rule ${action}`, p.label); return rules(arg, noteGood('Saved.')); }
    if (action === 'rping') { await upd(); setPos(arg, { pingRoleIds: [...interaction.roles.values()].filter(r => r.id !== guild.id).map(r => r.id).slice(0, 5) }); return rules(arg, noteGood('Saved.')); }
    if (action === 'rone') { await upd(); setPos(arg, { oneOpen: p.oneOpen === false }); return rules(arg); }
    if (action === 'rwd') { await upd(); setPos(arg, { withdraw: p.withdraw === false }); return rules(arg); }
    if (action === 'rth') { await upd(); setPos(arg, { thread: !p.thread }); return rules(arg, noteGood(!p.thread ? 'Each application gets a discussion thread. I need Create Public Threads in the review channel.' : 'No automatic thread.')); }
    if (action === 'rdec') { await upd(); const order = [undefined, 'edit', 'move', 'delete'], next = order[(order.indexOf(p.decided) + 1) % order.length]; setPos(arg, { decided: next || null }); return rules(arg, noteGood(next ? `This position: ${A.DECIDED[next].label.toLowerCase()}.` : 'This position follows the server setting.')); }
    if (action === 'rlim') return interaction.showModal(new ModalBuilder().setCustomId(`setup:applications:rlimm:${arg}`).setTitle('Time limit').addComponents(input('m', 'Minutes to finish a direct message application', TextInputStyle.Short, String(p.timeLimitMin || 180), 5, '180', true)));
    if (action === 'rlimm') { const n = Number(text('m')); if (!Number.isInteger(n) || n < 5 || n > 10080) return rules(arg, noteBad('Use a whole number of minutes between 5 and 10080 (one week).')); setPos(arg, { timeLimitMin: n }); return rules(arg, noteGood(`They have ${mins(n)}.`)); }
  }

  // panels
  if (action === 'qpick') { await upd(); return panels(interaction.values[0]); }
  if (action === 'qadd') {
    await upd(); const s = st(); if (s.panels.length >= A.MAX_PANELS) return panels(null, noteBad(`A server can have ${A.MAX_PANELS} panels.`));
    const id = A.newKey(s.panels, 'panel');
    patch({ panels: [...s.panels, { id, channelId: null, messageId: null, format: 'container', layout: 'clean', title: 'Applications', text: 'Press a button below to apply. You will be asked a few questions.', buttons: s.positions.slice(0, A.MAX_PANEL_BUTTONS).map(p => ({ position: p.id })) }] });
    done('panel added', id); return panels(id, noteGood('Panel added. Pick the channel, then press **Post it**.'));
  }
  if (['qchn', 'qpos', 'qtx', 'look', 'pbtn', 'post', 'qdel', 'qdely', 'qpv', 'qtxm'].includes(action)) {
    const panel = A.panelOf(st(), arg);
    if (!panel) return panels(null, noteBad('That panel no longer exists.'));
    if (action === 'qchn') {
      await upd(); const channel = interaction.channels.first();
      if (!channel) { setPanel(arg, { channelId: null }); return panels(arg, noteGood('Channel cleared.')); }
      const missing = missingIn(channel, guild, POST_PERMS); if (missing.length) return panels(arg, noteBad(`I can't use ${channel}: missing **${missing.join(', ')}**.`));
      setPanel(arg, { channelId: channel.id, ...(panel.channelId !== channel.id ? { messageId: null } : {}) }); done('panel channel', `#${channel.name}`); return panels(arg, noteGood(`The panel goes in ${channel}. Press **Post it** when you are ready.`));
    }
    if (action === 'qpos') {
      await upd(); const keep = new Map((panel.buttons || []).map(b => [b.position, b]));
      setPanel(arg, { buttons: interaction.values.map(k => keep.get(k) || { position: k }) }); done('panel buttons', arg); return panels(arg, noteGood(panel.messageId ? 'Saved. Press **Update post** to change the posted panel.' : 'Saved.'));
    }
    if (action === 'qtx') return interaction.showModal(textModal(panel));
    if (action === 'qtxm') { setPanel(arg, { title: text('title'), text: text('text'), footer: text('footer'), placeholder: text('placeholder') }); done('panel wording', arg, [text('title') && `**${text('title')}**`, text('text'), text('footer') && `-# ${text('footer')}`].filter(Boolean).join('\n')); return panels(arg, noteGood('Saved. Press Preview to see it.')); }
    if (action === 'look') return respond(interaction, viewLook(guild, arg));
    if (action === 'pbtn') return respond(interaction, viewPanelButtons(guild, arg));
    if (action === 'qpv') { const out = A.panelMessage(guild, st(), panel, true); return interaction.reply(eph({ ...out.send, ...(out.container ? {} : { content: '**Preview.** The buttons do nothing here.' }) })); }
    if (action === 'post') { await upd(); const r = await A.postPanel(guild, arg); if (!r.ok) return panels(arg, noteBad(r.text)); done('panel posted', arg); return panels(arg, noteGood(`Posted in <#${panel.channelId}>.`)); }
    if (action === 'qdel') return respond(interaction, viewConfirm('Delete this panel?', `setup:applications:qdely:${arg}`, `setup:applications:panels:${arg}`, 'The panel is removed from your settings and its posted message is deleted. Applications already sent are not affected.'));
    if (action === 'qdely') {
      await upd(); const ch = panel.channelId && guild.channels.cache.get(panel.channelId);
      if (ch && panel.messageId) await ch.messages.delete(panel.messageId).catch(() => {});
      patch({ panels: st().panels.filter(p => p.id !== arg) }); done('panel deleted', arg); return panels(null, noteGood('Panel deleted.'));
    }
  }
  if (['lfmt', 'llay', 'lrow', 'lcol', 'lbn'].includes(action)) {
    await upd(); if (!A.panelOf(st(), arg)) return panels(null, noteBad('That panel no longer exists.'));
    if (action === 'lfmt') { const v = looks.norm(interaction.values[0]); if (v) setPanel(arg, { format: v }); }
    if (action === 'llay' && pickable.includes(interaction.values[0])) setPanel(arg, { layout: interaction.values[0] });
    if (action === 'lrow') setPanel(arg, { buttonRows: { one: 1, two: 2, stack: 'stack' }[interaction.values[0]] || 1 });
    if (action === 'lcol') { const v = looks.COLOURS[interaction.values[0]]; if (v != null) setPanel(arg, { colour: v }); }
    if (action === 'lbn') setPanel(arg, { banner: !A.panelOf(st(), arg).banner });
    done('panel look', arg); return respond(interaction, viewLook(guild, arg, noteGood('Saved. Press Preview to see it. If the panel is already posted, press Update post.')));
  }
  if (['pbsel', 'pbcol', 'pbn', 'pbnm'].includes(action)) {
    const [pid, pk] = String(arg || '').split('.');
    if (action === 'pbsel') { await upd(); return respond(interaction, viewPanelButtons(guild, `${pid}.${interaction.values[0]}`)); }
    if (action === 'pbn') { const b = (A.panelOf(st(), pid)?.buttons || []).find(x => x.position === pk); if (!b) return respond(interaction, viewPanelButtons(guild, pid, noteBad('That button is gone.'))); return interaction.showModal(new ModalBuilder().setCustomId(`setup:applications:pbnm:${pid}.${pk}`).setTitle('Button name and emoji').addComponents(input('label', 'Name (blank = the position name)', TextInputStyle.Short, b.label, 80), input('emoji', 'Emoji (blank = the position emoji)', TextInputStyle.Short, b.emoji, 50))); }
    if (action === 'pbnm') { const emoji = text('emoji'); if (emoji && !okEmoji(emoji)) return respond(interaction, viewPanelButtons(guild, arg, noteBad('That is not an emoji I can use.'))); setButton(pid, pk, { label: text('label'), emoji }); done('panel button', arg); return respond(interaction, viewPanelButtons(guild, arg, noteGood('Saved. Press Update post on the panel page to change the posted panel.'))); }
    await upd(); if (A.COLOURS[interaction.values[0]]) setButton(pid, pk, { colour: interaction.values[0] }); done('panel button colour', arg); return respond(interaction, viewPanelButtons(guild, arg, noteGood('Saved.')));
  }

  // review post
  if (action === 'rfmt') { await upd(); const v = looks.norm(interaction.values[0]); if (v && v !== 'fields') patch({ format: v }); done('review post format', v); return respond(interaction, viewReview(guild, null, noteGood('Saved. It applies to applications sent from now on.'))); }
  if (action === 'rsel') { await upd(); return respond(interaction, viewReview(guild, interaction.values[0])); }
  if (['rcol', 'ron', 'rnm', 'rnmm', 'rrs', 'rst'].includes(action)) {
    const sel = A.REVIEW[arg] ? arg : 'accept', show = (note) => respond(interaction, viewReview(guild, sel, note));
    if (action === 'rnm') { const look = A.buttonLook(st(), sel); return interaction.showModal(new ModalBuilder().setCustomId(`setup:applications:rnmm:${sel}`).setTitle('Button name and emoji').addComponents(input('label', 'Name', TextInputStyle.Short, look.label, 80, '', true), input('emoji', 'Emoji (blank = none)', TextInputStyle.Short, look.emoji, 50))); }
    if (action === 'rnmm') { const emoji = text('emoji'), lab = text('label'); if (emoji && !okEmoji(emoji)) return show(noteBad('That is not an emoji I can use.')); if (!lab) return show(noteBad('A button needs a name.')); setReviewBtn(sel, { label: lab, emoji }); done('review button name', sel); return show(noteGood('Saved. Posts already sent keep their old buttons.')); }
    await upd();
    if (action === 'rcol' && A.COLOURS[interaction.values[0]]) setReviewBtn(sel, { style: interaction.values[0] });
    if (action === 'ron') setReviewBtn(sel, { on: !A.buttonLook(st(), sel).on });
    if (action === 'rrs') { const next = { ...st().buttons }; delete next[sel]; patch({ buttons: next }); }
    if (action === 'rst') patch({ stats: !st().stats });
    done(`review ${action}`, sel); return show(noteGood('Saved.'));
  }

  // decisions
  if (['dstyle', 'dacc', 'dden', 'ddel'].includes(action)) {
    await upd(); let note = 'Saved.';
    if (action === 'dstyle' && A.DECIDED[interaction.values[0]]) patch({ decided: interaction.values[0] });
    if (action === 'ddel') { const n = Number(interaction.values[0]); if (n >= 1 && n <= 10080) patch({ deleteAfterMin: n }); }
    if (action === 'dacc' || action === 'dden') {
      const channel = interaction.channels.first(), key = action === 'dacc' ? 'acceptedChannelId' : 'deniedChannelId';
      const missing = channel ? missingIn(channel, guild, POST_PERMS) : [];
      if (missing.length) note = noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`); else patch({ [key]: channel?.id || null });
    }
    done(`decisions ${action}`); return respond(interaction, viewDecisions(guild, note.startsWith('⚠') ? note : noteGood(note)));
  }

  // saved reasons
  if (action === 'rsn') return respond(interaction, viewReasons(guild, null));
  if (action === 'rsnpick') { await upd(); return respond(interaction, viewReasons(guild, interaction.values[0])); }
  if (action === 'rsnadd') { if (!A.REASON_KINDS[arg]) return respond(interaction, viewReasons(guild, null)); if (st().reasons.length >= A.MAX_REASONS) return respond(interaction, viewReasons(guild, null, noteBad(`You can keep ${A.MAX_REASONS} saved reasons.`))); return interaction.showModal(reasonFormModal(`setup:applications:rsnaddm:${arg}`, `New ${A.REASON_KINDS[arg].toLowerCase()} reason`)); }
  if (action === 'rsnaddm') {
    if (!A.REASON_KINDS[arg]) return respond(interaction, viewReasons(guild, null));
    const name = text('name'), body = text('text'); if (!name || !body) return respond(interaction, viewReasons(guild, null, noteBad('A reason needs a name and some text.')));
    const id = A.newKey(st().reasons, name); patch({ reasons: [...st().reasons, { id, kind: arg, name, text: body }] }); done('saved reason added', name);
    return respond(interaction, viewReasons(guild, id, noteGood(`Saved **${name}**. Reviewers see it under ${A.REASON_KINDS[arg] === 'Accept' ? 'Accept with reason' : 'Deny with reason'}.`)));
  }
  if (action === 'rsned') { const r = st().reasons.find(x => x.id === arg); if (!r) return respond(interaction, viewReasons(guild, null, noteBad('That reason no longer exists.'))); return interaction.showModal(reasonFormModal(`setup:applications:rsnedm:${arg}`, 'Change this reason', r)); }
  if (action === 'rsnedm') {
    const name = text('name'), body = text('text'); if (!st().reasons.some(x => x.id === arg)) return respond(interaction, viewReasons(guild, null, noteBad('That reason no longer exists.')));
    if (!name || !body) return respond(interaction, viewReasons(guild, arg, noteBad('A reason needs a name and some text.')));
    patch({ reasons: st().reasons.map(x => (x.id === arg ? { ...x, name, text: body } : x)) }); done('saved reason changed', name); return respond(interaction, viewReasons(guild, arg, noteGood('Saved.')));
  }
  if (action === 'rsndel') { await upd(); patch({ reasons: st().reasons.filter(x => x.id !== arg) }); done('saved reason removed', arg); return respond(interaction, viewReasons(guild, null, noteGood('Removed.'))); }

  // reminders and expiry
  if (action === 'rmd') return respond(interaction, viewReminders(guild));
  if (action === 'rmh' || action === 'rme') {
    await upd(); const n = Number(interaction.values[0]), list2 = action === 'rmh' ? REMIND_HOURS : EXPIRE_DAYS;
    if (list2.includes(n)) { patch({ remind: { ...st().remind, [action === 'rmh' ? 'afterHours' : 'expireDays']: n } }); done(`reminders ${action}`, String(n)); }
    return respond(interaction, viewReminders(guild, noteGood('Saved.')));
  }
  if (action === 'rmr') { await upd(); patch({ remind: { ...st().remind, roleIds: [...interaction.roles.values()].filter(r => r.id !== guild.id).map(r => r.id).slice(0, 5) } }); done('reminder roles'); return respond(interaction, viewReminders(guild, noteGood('Saved.'))); }

  // notices
  if (action === 'log') {
    await upd(); const channel = interaction.channels.first();
    if (!channel) { patch({ logChannelId: null }); return respond(interaction, viewNotices(guild, noteGood('The log is off.'))); }
    const missing = missingIn(channel, guild, POST_PERMS); if (missing.length) return respond(interaction, viewNotices(guild, noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`)));
    patch({ logChannelId: channel.id }); done('log channel', `#${channel.name}`); return respond(interaction, viewNotices(guild, noteGood(`Events are logged in ${channel}.`)));
  }
  if (action === 'evs') { await upd(); const on = new Set(interaction.values), events = {}; for (const k of Object.keys(A.EVENTS)) events[k] = on.has(k); patch({ events }); done('log events'); return respond(interaction, viewNotices(guild, noteGood('Saved.'))); }
  if (action === 'icat') { await upd(); const v = interaction.values[0]; patch({ interview: { ...st().interview, category: v === '-' ? null : v } }); done('interview category', v); return respond(interaction, viewNotices(guild, noteGood('Saved.'))); }
  if (['dms', 'dma', 'dmd', 'ion'].includes(action)) {
    await upd();
    if (action === 'ion') { const on = !st().interview.on; patch({ interview: { ...st().interview, on }, buttons: { ...st().buttons, interview: { ...(st().buttons.interview || {}), on } } }); }
    else { const key = { dms: 'submitted', dma: 'accepted', dmd: 'declined' }[action]; patch({ dm: { ...st().dm, [key]: !st().dm[key] } }); }
    done(`notices ${action}`); return respond(interaction, viewNotices(guild, noteGood('Saved.')));
  }
  if (action === 'mklog') {
    return require('./channelStep').open(interaction, {
      feature: 'applications-log', title: 'The applications log channel', intro: 'Only staff can see this channel. Application events are posted here.',
      items: [{ key: 'applications-log', name: 'application-log', kind: 'text', topic: 'Application events', locked: true }],
      overwrites: (g) => [{ id: g.id, deny: ['ViewChannel'] }, { id: g.members.me.id, allow: ['ViewChannel', 'SendMessages', 'EmbedLinks'] }, ...A.settings(g.id).staffRoleIds.filter(id => g.roles.cache.has(id)).map(id => ({ id, allow: ['ViewChannel', 'ReadMessageHistory'], deny: ['SendMessages'] }))],
      cancelled: async () => viewNotices(guild),
      onDone: async (i, created) => { const c = guild.channels.cache.get(created[0]?.id); if (!c) return viewNotices(guild, noteBad('The channel was made, but I can no longer see it.')); patch({ logChannelId: c.id }); done('log channel made', `#${c.name}`); return viewNotices(guild, noteGood(`Made ${c}. Only staff can see it.`)); },
    });
  }
  log('WARN', 'Unknown applications setup action', { action });
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS, parseQuestions };
