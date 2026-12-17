/**
 * Tickets: panels members press to open a private channel (or thread) with staff.
 *
 * Everything an admin can change is a setting, saved in the server's config under `tickets` (see DEFAULTS). Nothing here is
 * fixed: the buttons inside a ticket, the close style, the transcript, the form, the staff roles and the wording of every
 * category are all chosen in /setup > Tickets. The tickets themselves are rows in the `tickets` table, their transcripts rows
 * in `ticket_transcripts` (deleted after the number of days the server chose, 90 by default).
 *
 * customIds (all start with tk:)
 *   tk:open:<panel>:<category>   a panel button          tk:menu:<panel>   a panel drop-down
 *   tk:fm:<category>:<part>      a form part (modal)     tk:fc:<category>:<part>  Continue to the next part
 *   tk:claim · tk:close · tk:cy (confirm close) · tk:cn · tk:cr (close with a reason) · tk:ask (ask the opener to close)
 *   tk:rename · tk:add · tk:remove · tk:move (reassign) · tk:tr (transcript, then tk:trfmt picks the format) · tk:reopen · tk:del · tk:rate:<id>:<n> · tk:mine
 *   tk:esc (escalate, then tk:escpick picks where and tk:escm:<category> asks for a reason)
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, UserSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  EmbedBuilder, AttachmentBuilder, ChannelType, PermissionFlagsBits: P, MessageFlags,
} = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const database = require('./database');
const looks = require('./ui/looks');
const { log } = require('./logger');
const { sentFrom } = require('./serverButton');
const { duration } = require('./duration');
const FQ = require('./formQuestions');

const eph = [MessageFlags.Ephemeral];
const STYLE = { blue: ButtonStyle.Primary, grey: ButtonStyle.Secondary, green: ButtonStyle.Success, red: ButtonStyle.Danger };
const COLOURS = { blue: 'Blue', grey: 'Grey', green: 'Green', red: 'Red' };
const MAX_CATEGORIES = 25, MAX_PANELS = 10, MAX_PANEL_BUTTONS = 5, MAX_FORM_PARTS = 4, MAX_Q = 5;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const clip = (t, n) => { const s = String(t ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The buttons inside a ticket. Each one can be switched off, renamed, given another colour or an emoji. */
const BUTTONS = {
  claim:      { label: 'Claim',             style: 'green', on: true,  help: 'Staff take the ticket, so everyone can see who is dealing with it' },
  close:      { label: 'Close',             style: 'red',   on: true,  help: 'Close the ticket' },
  closeReason: { label: 'Close with reason', style: 'grey', on: true,  help: 'Close it and say why' },
  ask:        { label: 'Ask to close',      style: 'grey',  on: false, help: 'Staff ask the person who opened it if it can be closed' },
  move:       { label: 'Reassign',          style: 'grey',  on: false, help: 'Hand the ticket to another staff member' },
  add:        { label: 'Add person',        style: 'grey',  on: true,  help: 'Let someone else into the ticket' },
  remove:     { label: 'Remove person',     style: 'grey',  on: false, help: 'Take someone out of the ticket' },
  rename:     { label: 'Rename',            style: 'grey',  on: false, help: 'Change the ticket name' },
  escalate:   { label: 'Escalate',          style: 'grey',  on: false, help: 'Send the ticket on to another kind of ticket and its team, with a reason' },
  transcript: { label: 'Transcript',        style: 'grey',  on: false, help: 'Make a transcript of the chat so far' },
};
/** The bar under a closed ticket. */
const CLOSED_BUTTONS = {
  reopen:     { label: 'Reopen',     style: 'green', on: true, help: 'Open the ticket again' },
  transcript: { label: 'Transcript', style: 'grey',  on: true, help: 'Get a transcript of the chat' },
  delete:     { label: 'Delete',     style: 'red',   on: true, help: 'Delete the channel for good' },
};
const EVENTS = {
  opened: 'A ticket is opened', claimed: 'A ticket is claimed', reassigned: 'A ticket is reassigned', added: 'Someone is added or removed',
  closed: 'A ticket is closed', reopened: 'A ticket is reopened', deleted: 'A ticket is deleted', transcript: 'A transcript is saved', rated: 'A rating comes in',
};
const CLOSE_STYLES = {
  delete:  { label: 'Delete the channel', desc: 'The channel is deleted 10 seconds after closing' },
  archive: { label: 'Lock and keep it',   desc: 'Locked for the person who opened it, with Reopen, Transcript and Delete for staff' },
  rename:  { label: 'Rename and move',    desc: 'Renamed to closed-<number> and moved to the closed category, locked' },
};
/** The files a transcript can be made as. */
const FORMATS = {
  html: { label: 'HTML page',       desc: 'Looks like the chat, opens in a browser', ext: 'html' },
  text: { label: 'Plain text',      desc: 'A simple .txt file',                       ext: 'txt' },
  csv:  { label: 'CSV spreadsheet', desc: 'One row per message, opens in Excel or Sheets', ext: 'csv' },
  json: { label: 'JSON',            desc: 'Every message as data, for other tools',   ext: 'json' },
};
const PRESETS = {
  support: { label: 'Support', emoji: '🎫', desc: 'Get help from the team', forms: [[{ q: 'What do you need help with?', long: true }]] },
  bug:     { label: 'Bug report', emoji: '🐛', desc: 'Something is broken', forms: [[{ q: 'What happened?', long: true }, { q: 'How can we repeat it?', long: true }, { q: 'What did you expect?', long: false }]] },
  report:  { label: 'Report a member', emoji: '🚩', desc: 'Tell the team about someone', forms: [[{ q: 'Who are you reporting?', long: false }, { q: 'What happened?', long: true }]] },
  modmail: { label: 'Contact the team', emoji: '✉️', desc: 'A private line to the moderators', forms: [[{ q: 'What would you like to tell us?', long: true }]] },
  question: { label: 'Question', emoji: '❓', desc: 'Ask anything', forms: [[{ q: 'What is your question?', long: true }]] },
};

/** Priority of a ticket: shown at the front of the channel name and in the header. */
const PRIORITIES = {
  low:    { label: 'Low',    mark: '🟢' },
  normal: { label: 'Normal', mark: '' },
  high:   { label: 'High',   mark: '🟠' },
  urgent: { label: 'Urgent', mark: '🔴' },
};
const MAX_NOTES = 20;

const DEFAULTS = {
  on: false, mode: 'channels', staffRoleIds: [], logChannelId: null, openCategoryId: null, closedCategoryId: null,
  closeStyle: 'archive', closeConfirm: true, creatorClose: true, namePattern: '{category}-{number}',
  limitPerUser: 3, limitPerStaff: 0, pingAfterMin: 0, pingRoleIds: [],
  transcript: { format: 'html', to: 'log', days: 90, auto: true }, rating: false,
  buttons: {}, closedButtons: {}, events: {}, categories: [], panels: [],
  transcriptChannelId: null, replies: [], eventChannels: {}, deleteClosedDays: 0,
  escalate: { unclaim: true, rename: true, welcome: false, message: '' },
};

function settings(guildId) {
  const t = getGuildConfig(guildId).tickets || {};
  const merge = (def, own) => ({ ...def, ...(own && typeof own === 'object' ? own : {}) });
  const out = { ...DEFAULTS, ...t, transcript: merge(DEFAULTS.transcript, t.transcript), escalate: merge(DEFAULTS.escalate, t.escalate) };
  out.escalate.message = clip(String(out.escalate.message || ''), 1000);
  out.staffRoleIds = Array.isArray(t.staffRoleIds) ? t.staffRoleIds.slice(0, 10) : [];
  out.pingRoleIds = Array.isArray(t.pingRoleIds) ? t.pingRoleIds.slice(0, 5) : [];
  out.categories = Array.isArray(t.categories) ? t.categories : [];
  out.panels = Array.isArray(t.panels) ? t.panels : [];
  out.replies = Array.isArray(t.replies) ? t.replies.filter(r => r?.name && r?.text).slice(0, 25) : [];
  out.buttons = t.buttons || {}; out.closedButtons = t.closedButtons || {}; out.events = t.events || {};
  out.eventChannels = Object.fromEntries(Object.entries(t.eventChannels && typeof t.eventChannels === 'object' ? t.eventChannels : {}).filter(([k, v]) => EVENTS[k] && v));
  out.deleteClosedDays = Math.min(365, Math.max(0, Math.floor(Number(t.deleteClosedDays) || 0)));
  if (!CLOSE_STYLES[out.closeStyle]) out.closeStyle = 'archive';
  out.transcript.days = Math.min(365, Math.max(1, Number(out.transcript.days) || 90));
  if (out.transcript.format !== 'off' && !FORMATS[out.transcript.format]) out.transcript.format = 'html';
  return out;
}
const save = (guildId, patch) => setGuildConfig(guildId, { tickets: { ...(getGuildConfig(guildId).tickets || {}), ...patch } });
const eventOn = (st, key) => st.events[key] !== false;

/** A button's current look: the default with whatever the server changed. */
function buttonLook(st, key, closed = false) {
  const def = (closed ? CLOSED_BUTTONS : BUTTONS)[key], own = (closed ? st.closedButtons : st.buttons)[key] || {};
  return { on: own.on == null ? def.on : own.on !== false, label: clip(own.label || def.label, 80), style: STYLE[own.style] ? own.style : def.style, emoji: own.emoji || null };
}
function makeButton(id, look) {
  const b = new ButtonBuilder().setCustomId(id).setLabel(look.label).setStyle(STYLE[look.style]);
  if (look.emoji) { try { b.setEmoji(look.emoji); } catch { /* an emoji Discord does not accept is left out */ } }
  return b;
}

const categoryOf = (st, key) => st.categories.find(c => c.key === key) || null;
const panelOf = (st, id) => st.panels.find(p => p.id === id) || null;
const newKey = (list, base) => { let k = String(base).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'ticket', n = 1, key = k; while (list.some(x => (x.key || x.id) === key)) key = `${k}-${++n}`; return key; };

/** Fill {user} {category} {number} {server} {staff}. */
const fill = (text, v) => String(text ?? '').replace(/\{(user|category|number|server|staff|id)\}/gi, (_, k) => (v[k.toLowerCase()] ?? ''));

function isStaff(member, st, cat = null) {
  if (!member) return false;
  if (member.permissions?.has(P.Administrator) || member.permissions?.has(P.ManageGuild)) return true;
  const roles = new Set([...st.staffRoleIds, ...(cat?.staffRoleIds || [])]);
  return [...roles].some(id => member.roles?.cache?.has(id));
}
/**
 * May this person do one ticket action? The owner and Administrators always can. A bot manager role that says Not allowed blocks it, one that
 * says Allowed grants it (in every ticket), and otherwise the ticket's staff roles can (see Who can do what, tickets.* options).
 */
function may(member, st, cat, key, permissions = member?.permissions) {
  if (!member) return false;
  if (member.guild?.ownerId === member.id || permissions?.has?.(P.Administrator)) return true;
  const d = require('./featureAccess').decision(member.guild?.id, key, member.roles?.cache);
  if (d === 'deny') return false;
  if (d === 'allow') return true;
  return isStaff(member, st, cat);
}
const staffRolesFor = (st, cat) => [...new Set([...(cat?.staffRoleIds?.length ? cat.staffRoleIds : st.staffRoleIds)])];

/** The look of a panel: how it is drawn (message, embed, embed with fields, container) and the layout of what is in it. */
const LAYOUTS = {
  clean:    { label: 'Clean',    desc: 'A title, one line and the buttons' },
  classic:  { label: 'Classic',  desc: 'A title, text, a list of what each button is for, and the buttons' },
  compact:  { label: 'Compact',  desc: 'One line and the buttons, nothing else' },
  dropdown: { label: 'Drop-down', desc: 'The same text with a menu instead of buttons' },
  custom:   { label: 'Your own', desc: 'Built block by block in the message builder' },
};

function panelRows(st, panel, preview = false) {
  const cats = (panel.buttons || []).map(b => ({ b, c: categoryOf(st, b.category) })).filter(x => x.c);
  if (panel.layout === 'dropdown' || panel.dropdown) {
    const menu = new StringSelectMenuBuilder().setCustomId(`tk:menu:${panel.id}`).setPlaceholder(clip(panel.placeholder || 'Choose what you need help with', 150)).addOptions(cats.slice(0, 25).map(({ b, c }) => {
      const o = { label: clip(b.label || c.label, 100), value: c.key, description: clip(c.desc || '', 100) || undefined };
      if (b.emoji || c.emoji) o.emoji = b.emoji || c.emoji;
      return o;
    }));
    return cats.length ? [row(menu.setDisabled(preview))] : [];
  }
  const perRow = panel.buttonRows === 2 ? Math.ceil(cats.length / 2) : panel.buttonRows === 'stack' ? 1 : MAX_PANEL_BUTTONS;
  const buttons = cats.slice(0, MAX_PANEL_BUTTONS).map(({ b, c }) => makeButton(`tk:open:${panel.id}:${c.key}`, { label: b.label || c.label, style: b.colour || 'blue', emoji: b.emoji || c.emoji || null }).setDisabled(preview));
  const rows = [];
  for (let i = 0; i < buttons.length; i += Math.max(1, perRow)) rows.push(row(...buttons.slice(i, i + Math.max(1, perRow))));
  return rows.slice(0, 5);
}

/** A spec (see src/ui/looks.js) for a panel, in its layout. */
function panelSpec(guild, st, panel, preview = false) {
  const cats = (panel.buttons || []).map(b => ({ b, c: categoryOf(st, b.category) })).filter(x => x.c);
  const title = fill(panel.title ?? 'Need help?', { server: guild.name });
  const text = fill(panel.text ?? 'Press a button below to open a private ticket with the team.', { server: guild.name });
  const blocks = [];
  if (panel.layout === 'custom' && Array.isArray(panel.blocks) && panel.blocks.length) {
    for (const b of panel.blocks) if (b?.text) blocks.push({ type: 'text', value: fill(b.text, { server: guild.name }) });
  } else if (panel.layout === 'compact') blocks.push({ type: 'text', value: text.split('\n')[0] });
  else {
    blocks.push({ type: 'text', value: text });
    if (panel.layout === 'classic' && cats.length) blocks.push({ type: 'text', value: cats.map(({ b, c }) => `${b.emoji || c.emoji ? `${b.emoji || c.emoji} ` : ''}**${b.label || c.label}**${c.desc ? `: ${c.desc}` : ''}${c.hours ? ` (${c.hours})` : ''}`).join('\n') });
  }
  if (!panel.layout || panel.layout === 'clean' || panel.layout === 'dropdown') {
    const hours = cats.filter(x => x.c.hours).map(x => `${x.b.label || x.c.label}: ${x.c.hours}`);
    if (hours.length) blocks.push({ type: 'text', value: `-# ${hours.join(' · ')}` });
  }
  return { title: panel.layout === 'compact' ? null : title, blocks, rows: panelRows(st, panel, preview), footer: panel.footer || undefined, label: guild.name };
}

const lookOf = (panel) => ({ style: panel.format || 'container', banner: panel.banner === true, colour: Number.isInteger(panel.colour) ? panel.colour : 0x5865F2 });

/** The message for a panel, ready to send. `forPreview` swaps the live buttons for ones that do nothing. */
function panelMessage(guild, st, panel, preview = false) {
  return looks.render(panelSpec(guild, st, panel, preview), lookOf(panel), guild);
}

/** Post a panel in its channel, or edit the one that is already there. Returns { ok, message?, text? }. */
async function postPanel(guild, panelId) {
  const st = settings(guild.id), panel = panelOf(st, panelId);
  if (!panel) return { ok: false, text: 'That panel no longer exists.' };
  if (!(panel.buttons || []).some(b => categoryOf(st, b.category))) return { ok: false, text: 'Add at least one category to the panel first.' };
  const channel = guild.channels.cache.get(panel.channelId);
  if (!channel?.isTextBased()) return { ok: false, text: 'Pick the channel the panel goes in first.' };
  const me = channel.permissionsFor(guild.members.me);
  const lacking = ['ViewChannel', 'SendMessages', 'EmbedLinks'].filter(f => !me?.has(P[f]));
  if (lacking.length) return { ok: false, text: `I am missing ${lacking.join(', ')} in ${channel}.` };
  const out = panelMessage(guild, st, panel);
  let message = null;
  if (panel.messageId) {
    const old = await channel.messages.fetch(panel.messageId).catch(() => null);
    if (old && old.author?.id === guild.client.user.id) {
      if (looks.isContainer(old) === out.container) message = await old.edit(out.edit).catch(() => null);
      else { await old.delete().catch(() => {}); }   // a container can never become an ordinary message, so the old one goes
    }
  }
  if (!message) message = await channel.send(out.send).catch(err => { log('WARN', 'Ticket panel not posted', { guild: guild.name, err }); return null; });
  if (!message) return { ok: false, text: 'Discord refused the message. Check my permissions in that channel.' };
  save(guild.id, { panels: st.panels.map(p => (p.id === panel.id ? { ...p, messageId: message.id } : p)) });
  return { ok: true, message };
}

const drafts = new Map();   // `${guild}:${user}:${category}` -> { answers: [], expires }
const DRAFT_TTL = 20 * 60_000;
const draftKey = (i, cat) => `${i.guild.id}:${i.user.id}:${cat}`;
const sweepDrafts = () => { const now = Date.now(); for (const [k, v] of drafts) if (v.expires < now) drafts.delete(k); };

const formsOf = (cat) => (Array.isArray(cat.forms) ? cat.forms : []).map(part => (Array.isArray(part) ? part : []).map(q => FQ.clean(q, 200)).filter(Boolean).slice(0, MAX_Q)).filter(p => p.length).slice(0, MAX_FORM_PARTS);
/** The form as one list of questions, plus where each typed part starts. Conditions count the questions from 1 across the whole list. */
function flatForm(cat) {
  const qs = [], breaks = new Set();
  for (const part of formsOf(cat)) { breaks.add(qs.length); qs.push(...part); }
  return { qs, breaks };
}
const formOpts = (form) => ({ breaks: form.breaks });

function formModal(cat, form, items, n, values) {
  return FQ.modal({ customId: `tk:fm:${cat.key}:${n}`, title: FQ.title(cat.label, n, form.qs, formOpts(form)), items, values, isLong: q => !!q.long, longMax: 1000, shortMax: 200 });
}

async function countOpen(guildId, userId, category = null) {
  const r = await database.selectOne(`SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND user_id = ? AND status = 'open'${category ? ' AND category = ?' : ''}`, category ? [guildId, userId, category] : [guildId, userId]);
  return Number(r?.n || 0);
}

/** May this person open a ticket in this category right now? */
async function canOpen(interaction, st, cat) {
  if (!st.on) return { ok: false, text: 'Tickets are switched off in this server right now.' };
  if (cat.open === false) return { ok: false, text: 'This kind of ticket is closed at the moment.' };
  if (cat.requireRoleIds?.length && !cat.requireRoleIds.some(id => interaction.member.roles.cache.has(id))) return { ok: false, text: `You need ${cat.requireRoleIds.map(id => `<@&${id}>`).join(' or ')} to open this kind of ticket.` };
  if (cat.blockRoleIds?.length && cat.blockRoleIds.some(id => interaction.member.roles.cache.has(id))) return { ok: false, text: 'You can\'t open this kind of ticket.' };
  if (st.limitPerUser && await countOpen(interaction.guild.id, interaction.user.id) >= st.limitPerUser) return { ok: false, text: `You already have ${st.limitPerUser} open ticket${st.limitPerUser === 1 ? '' : 's'}. Close one first.` };
  if (cat.limit && await countOpen(interaction.guild.id, interaction.user.id, cat.key) >= cat.limit) return { ok: false, text: `You already have ${cat.limit} open ${cat.label} ticket${cat.limit === 1 ? '' : 's'}.` };
  const me = interaction.guild.members.me;
  if (st.mode === 'channels' && !me.permissions.has(P.ManageChannels)) return { ok: false, text: 'I am missing the Manage Channels permission, so I can\'t make the ticket. Tell a server admin.' };
  return { ok: true };
}

/** A panel button or menu choice. Shows the form, or opens the ticket straight away. */
async function start(interaction, panelId, catKey) {
  const features = require('./features');
  if (!features.on('tickets', interaction.guild.id)) return interaction.reply({ ...features.offReply('tickets', interaction.guild.id, interaction.guild.name), flags: eph });
  const st = settings(interaction.guild.id), cat = categoryOf(st, catKey);
  if (!cat) return interaction.reply({ content: 'That kind of ticket was removed. Ask a server admin to repost the panel.', flags: eph });
  const can = await canOpen(interaction, st, cat);
  if (!can.ok) return interaction.reply({ content: `⚠️ ${can.text}`, flags: eph });
  const help = helpOf(cat);
  if (help.on && (help.text || help.entries.length)) return helpFirst(interaction, panelId, cat, help);
  return openFlow(interaction, st, cat, panelId);
}

/** Shows the form, or opens the ticket straight away. `fromMessage` is true when the person pressed a button on a help message. */
async function openFlow(interaction, st, cat, panelId, fromMessage = false) {
  sweepDrafts();
  const form = flatForm(cat), first = FQ.nextBatch(form.qs, [], 0, formOpts(form));
  drafts.set(draftKey(interaction, cat.key), { answers: [], form, items: first.items, next: first.next, n: 0, panel: panelId, expires: Date.now() + DRAFT_TTL });
  if (first.items.length) return interaction.showModal(formModal(cat, form, first.items, 0));
  if (fromMessage) await interaction.update({ content: 'Opening your ticket…', components: [] });
  else await interaction.deferReply({ flags: eph });
  return create(interaction, st, cat, panelId, []);
}

// ---------- help before a ticket opens ----------
const MAX_HELP_ENTRIES = 10;
/** What a category shows people before opening a ticket: a fixed message and/or answers matched to what they type. Off unless switched on. */
function helpOf(cat) {
  const h = cat?.help && typeof cat.help === 'object' ? cat.help : {}, n = (v) => Math.max(0, Math.floor(Number(v) || 0));
  return {
    on: h.on === true, text: clip(String(h.text || ''), 1500),
    entries: (Array.isArray(h.entries) ? h.entries : []).filter(e => e?.key && e.text && (e.words || []).length).slice(0, MAX_HELP_ENTRIES),
    stats: { shown: n(h.stats?.shown), solved: n(h.stats?.solved), opened: n(h.stats?.opened) },
  };
}
const helpPending = new Map();   // `${guild}\n${category}` -> { shown, solved, opened } not yet saved
let helpTimer = null;
/** Saves the counts that were waiting. They are kept for a short while and saved together, because every save writes the whole settings file. */
function helpFlush() {
  helpTimer = null;
  const batch = [...helpPending]; helpPending.clear();
  const byGuild = new Map();
  for (const [key, add] of batch) { const [g, c] = key.split('\n'); if (!byGuild.has(g)) byGuild.set(g, []); byGuild.get(g).push([c, add]); }
  for (const [guildId, list] of byGuild) {
    try {
      const st = settings(guildId);
      save(guildId, { categories: st.categories.map(c => {
        const add = list.find(([k]) => k === c.key)?.[1]; if (!add) return c;
        const now = helpOf(c).stats;
        return { ...c, help: { ...(c.help || {}), stats: { shown: now.shown + add.shown, solved: now.solved + add.solved, opened: now.opened + add.opened } } };
      }) });
    } catch (err) { log('WARN', 'Help counts not saved', { err }); }
  }
}
/** Counts one of shown, solved or opened for a category. Counting never stops anyone opening a ticket. */
function helpCount(guildId, catKey, what) {
  const key = `${guildId}\n${catKey}`, cur = helpPending.get(key) || { shown: 0, solved: 0, opened: 0 };
  cur[what]++; helpPending.set(key, cur);
  if (!helpTimer) { helpTimer = setTimeout(helpFlush, 30_000); helpTimer.unref?.(); }
}
const helpVars = (i, cat) => ({ user: i.member?.displayName || i.user.username, category: cat.label, server: i.guild.name, number: '', id: '', staff: '' });

function helpModal(cat, panelId) {
  return new ModalBuilder().setCustomId(`tk:hm:${cat.key}:${panelId}`).setTitle(clip(`${cat.label}: quick help`, 45)).addComponents(
    row(new TextInputBuilder().setCustomId('q').setLabel('What do you need help with?').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(300).setPlaceholder('A few words is enough')));
}

async function helpFirst(interaction, panelId, cat, help) {
  if (!help.text) return interaction.showModal(helpModal(cat, panelId));
  const buttons = [new ButtonBuilder().setCustomId(`tk:hc:${cat.key}:${panelId}`).setLabel('Continue').setStyle(ButtonStyle.Primary)];
  if (help.entries.length) buttons.push(new ButtonBuilder().setCustomId(`tk:hs:${cat.key}:${panelId}`).setLabel('Search for an answer').setStyle(ButtonStyle.Secondary));
  return interaction.reply({ content: clip(`**Before you open a ticket**\n${fill(help.text, helpVars(interaction, cat))}`, 1950), components: [row(...buttons)], flags: eph, allowedMentions: { parse: [] } });
}

/** Opens the ticket flow after the help message: checks the rules again, then shows the form or opens the ticket. */
async function helpContinue(interaction, catKey, panelId, counted = false) {
  const st = settings(interaction.guild.id), cat = categoryOf(st, catKey);
  if (!cat) return interaction.update({ content: 'That kind of ticket was removed. Ask a server admin to repost the panel.', components: [] });
  if (!require('./features').on('tickets', interaction.guild.id)) return interaction.update({ content: 'Tickets are switched off in this server right now.', components: [] });
  const can = await canOpen(interaction, st, cat);
  if (!can.ok) return interaction.update({ content: `⚠️ ${can.text}`, components: [] });
  if (counted) helpCount(interaction.guild.id, catKey, 'opened');
  return openFlow(interaction, st, cat, panelId, true);
}

async function helpSearch(interaction, catKey, panelId) {
  const st = settings(interaction.guild.id), cat = categoryOf(st, catKey);
  if (!cat) return interaction.update({ content: 'That kind of ticket was removed. Ask a server admin to repost the panel.', components: [] });
  return interaction.showModal(helpModal(cat, panelId));
}

/** What the person typed in the help window: show the first answer that matches, or offer to open the ticket. */
async function helpAnswer(interaction, catKey, panelId) {
  const st = settings(interaction.guild.id), cat = categoryOf(st, catKey);
  if (!cat) return interaction.reply({ content: 'That kind of ticket was removed. Ask a server admin to repost the panel.', flags: eph });
  const text = interaction.fields.getTextInputValue('q'), entry = helpOf(cat).entries.find(e => hits(e, text));
  if (!entry) {
    return interaction.reply({ content: 'I could not find a quick answer for that. You can open a ticket and the team will help.', components: [row(new ButtonBuilder().setCustomId(`tk:hn:${cat.key}:${panelId}`).setLabel('Open a ticket').setStyle(ButtonStyle.Primary))], flags: eph });
  }
  helpCount(interaction.guild.id, cat.key, 'shown');
  return interaction.reply({ content: clip(`**${entry.name || 'Help'}**\n${fill(entry.text, helpVars(interaction, cat))}`, 1950), allowedMentions: { parse: [] }, flags: eph,
    components: [row(new ButtonBuilder().setCustomId(`tk:hy:${cat.key}:${entry.key}`).setLabel('That solved it').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId(`tk:ha:${cat.key}:${panelId}`).setLabel('Open a ticket anyway').setStyle(ButtonStyle.Secondary))] });
}

async function helpSolved(interaction, catKey) {
  helpCount(interaction.guild.id, catKey, 'solved');
  return interaction.update({ content: 'Glad that helped. No ticket was opened.', components: [] });
}

/** The answers given so far, in question order, leaving out the questions that were not asked. */
const givenAnswers = (d) => d.form.qs.map((q, i) => (d.answers[i] === null || d.answers[i] === undefined ? null : { q: q.q, a: d.answers[i] })).filter(Boolean);

const tryAgainRow = (catKey, n) => row(new ButtonBuilder().setCustomId(`tk:fr:${catKey}:${n}`).setLabel('Try again').setStyle(ButtonStyle.Primary));

async function formPart(interaction, catKey, n) {
  const st = settings(interaction.guild.id), cat = categoryOf(st, catKey);
  const d = drafts.get(draftKey(interaction, catKey));
  if (!cat || !d || d.expires < Date.now() || d.n !== n) return interaction.reply({ content: 'That form expired. Press the button on the panel again.', flags: eph });
  const values = FQ.read(interaction, d.items);
  d.expires = Date.now() + DRAFT_TTL;
  const bad = FQ.checkBatch(d.items, values);
  if (bad.length) {
    d.retry = values;
    return interaction.reply({ content: `⚠️ Some answers need a change:\n${bad.map(b => `• ${b.text}`).join('\n')}\n\nPress **Try again** and your answers will still be there.`, components: [tryAgainRow(catKey, n)], flags: eph });
  }
  d.retry = null;
  d.items.forEach(({ i }, j) => { d.answers[i] = values[j]; });
  const more = FQ.nextBatch(d.form.qs, d.answers, d.next, formOpts(d.form));
  for (const i of more.skipped) d.answers[i] = null;
  if (more.items.length) {
    d.items = more.items; d.next = more.next; d.n = n + 1;
    return interaction.reply({ content: `Part ${n + 1} saved. Press Continue for the next questions.`, components: [row(new ButtonBuilder().setCustomId(`tk:fc:${catKey}:${n + 1}`).setLabel('Continue').setStyle(ButtonStyle.Primary))], flags: eph });
  }
  await interaction.deferReply({ flags: eph });
  drafts.delete(draftKey(interaction, catKey));
  return create(interaction, st, cat, d.panel, givenAnswers(d));
}

async function formContinue(interaction, catKey, n) {
  const st = settings(interaction.guild.id), cat = categoryOf(st, catKey);
  const d = drafts.get(draftKey(interaction, catKey));
  if (!cat || !d || d.expires < Date.now() || d.n !== n) return interaction.update({ content: 'That form expired. Press the button on the panel again.', components: [] });
  return interaction.showModal(formModal(cat, d.form, d.items, n));
}

/** Reopens the window with the answers that were given, after one did not pass its check. */
async function formRetry(interaction, catKey, n) {
  const st = settings(interaction.guild.id), cat = categoryOf(st, catKey);
  const d = drafts.get(draftKey(interaction, catKey));
  if (!cat || !d || d.expires < Date.now() || d.n !== n) return interaction.update({ content: 'That form expired. Press the button on the panel again.', components: [] });
  return interaction.showModal(formModal(cat, d.form, d.items, n, d.retry || []));
}

async function nextNumber(guildId) {
  const r = await database.selectOne('SELECT MAX(number) AS n FROM tickets WHERE guild_id = ?', [guildId]);
  return Number(r?.n || 0) + 1;
}

const channelName = (pattern, v) => fill(pattern || '{category}-{number}', v).toLowerCase().replace(/[^a-z0-9À-￿ _-]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-').slice(0, 90) || `ticket-${v.number}`;

function overwritesFor(guild, st, cat, opener) {
  const me = guild.members.me.id;
  const see = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];
  const list = [
    { id: guild.id, deny: [P.ViewChannel] },
    { id: opener.id, allow: see },
    { id: me, allow: [...see, P.ManageChannels, P.ManageMessages] },
  ];
  for (const id of staffRolesFor(st, cat)) if (guild.roles.cache.has(id)) list.push({ id, allow: [...see, P.ManageMessages] });
  return list;
}

const locks = new Map();   // one ticket is made at a time per server, so numbers never repeat and the limits hold when a button is pressed twice
async function create(interaction, st, cat, panelId, answers) {
  const gid = interaction.guild.id, prev = locks.get(gid) || Promise.resolve();
  const run = prev.then(() => make(interaction, st, cat, panelId, answers)).catch(err => { log('ERROR', 'Ticket creation failed', { err }); return interaction.editReply({ content: '⚠️ Something went wrong making your ticket. Try again in a moment.' }).catch(() => {}); });
  locks.set(gid, run.finally(() => { if (locks.get(gid) === run) locks.delete(gid); }));
  return run;
}

/** Make the ticket for a person who pressed a button or a form: checks the limits again, then builds it. */
async function make(interaction, st, cat, panelId, answers) {
  const again = await canOpen(interaction, st, cat);
  if (!again.ok) return interaction.editReply({ content: `⚠️ ${again.text}` });
  const r = await build({ guild: interaction.guild, member: interaction.member, st, cat, panelId, answers, host: interaction.channel });
  if (!r.ok) return interaction.editReply({ content: `⚠️ ${r.text}` });
  return interaction.editReply({ content: `Your ticket is ready: ${r.channel}`, components: [row(new ButtonBuilder().setLabel('Go to your ticket').setStyle(ButtonStyle.Link).setURL(r.channel.url))] });
}

/**
 * Make a ticket for someone without a button press (used by the Open ticket with user button in applications). Runs in the same queue as
 * ordinary tickets. Returns { ok, channel } or { ok: false, text }.
 */
function openFor({ guild, member, cat, answers = [], host = null, intro = null }) {
  const st = settings(guild.id), prev = locks.get(guild.id) || Promise.resolve();
  const run = prev.then(() => build({ guild, member, st, cat, panelId: null, answers, host, intro })).catch(err => { log('ERROR', 'Ticket creation failed', { err }); return { ok: false, text: 'Something went wrong making the ticket.' }; });
  locks.set(guild.id, run.finally(() => { if (locks.get(guild.id) === run) locks.delete(guild.id); }));
  return run;
}

async function build({ guild, member, st, cat, panelId, answers, host = null, intro = null }) {
  const number = await nextNumber(guild.id);
  const vars = { user: member.displayName, category: cat.label, number: String(number).padStart(4, '0'), server: guild.name, id: String(number) };
  let channel = null, thread = 0;
  try {
    if (st.mode === 'threads') {
      const panel = panelOf(st, panelId), place = guild.channels.cache.get(panel?.channelId) || host;
      if (!place?.threads) throw new Error('no thread host');
      channel = await place.threads.create({ name: channelName(cat.namePattern || st.namePattern, vars), type: ChannelType.PrivateThread, invitable: false, autoArchiveDuration: 10080, reason: `Ticket ${number}` });
      await channel.members.add(member.id).catch(() => {});
      thread = 1;
    } else {
      const parentId = [cat.openCategoryId, st.openCategoryId].find(id => id && guild.channels.cache.get(id)?.type === ChannelType.GuildCategory);
      channel = await guild.channels.create({ name: channelName(cat.namePattern || st.namePattern, vars), type: ChannelType.GuildText, parent: parentId || undefined, topic: clip(`${cat.label} ticket for ${member.user.tag} (${member.id})`, 1000), permissionOverwrites: overwritesFor(guild, st, cat, member), reason: `Ticket ${number} opened for ${member.user.tag}` });
    }
  } catch (err) {
    log('WARN', 'Could not make a ticket', { guild: guild.name, err });
    return { ok: false, text: 'I could not make the ticket. I may be missing permissions (Manage Channels, or Create Private Threads). Tell a server admin.' };
  }
  const saved = await database.run('INSERT INTO tickets (guild_id, number, category, channel_id, user_id, status, opened_at, answers, panel_id, thread) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [guild.id, number, cat.key, channel.id, member.id, 'open', Date.now(), JSON.stringify(answers), panelId || null, thread]);
  if (!saved) { await channel.delete('Ticket could not be saved').catch(() => {}); return { ok: false, text: 'I could not save the ticket. Try again in a moment.' }; }
  const t = await database.selectOne('SELECT * FROM tickets WHERE channel_id = ?', [channel.id]);
  openIds.add(channel.id);
  const staffPing = staffRolesFor(st, cat).map(id => `<@&${id}>`).join(' ');
  const welcome = await channel.send({ ...welcomeMessage(guild, st, cat, t, member, answers, vars), allowedMentions: { users: [member.id] } }).catch(() => null);
  if (welcome) {
    if (intro) await channel.send({ content: clip(intro, 1900), allowedMentions: { parse: [] } }).catch(() => {});
    if (thread && staffPing) await channel.send({ content: staffPing, allowedMentions: { roles: staffRolesFor(st, cat) } }).catch(() => {});
    if (cat.pinWelcome !== false && !thread) welcome.pin().catch(() => {});
  }
  await logEvent(guild, st, 'opened', { ticket: t, text: `${member} opened ${channel} (${cat.label}).`, colour: 0x57F287 });
  return { ok: true, channel, ticket: t };
}

const priorityOf = (t) => (PRIORITIES[t?.priority] ? t.priority : 'normal');

/**
 * The first message in a ticket: a title, the welcome text, a block of ticket details (who opened it, the category, who has it,
 * the priority, the staff) and one block for every answer to the form, then the buttons. Each block is its own section so the
 * answers have room around them.
 */
const WELCOME_TEXT = 'Thanks for opening a ticket, {user}. Someone from the team will be with you soon. Tell us as much as you can while you wait.';
function welcomeRender(guild, st, cat, t, member, answers, vars, preview = false) {
  const w = cat.welcome || {};
  const staff = staffRolesFor(st, cat).filter(id => guild.roles.cache.has(id));
  const pr = PRIORITIES[priorityOf(t)];
  const details = [
    `**Opened by** ${member}`,
    `**Category** ${cat.emoji ? `${cat.emoji} ` : ''}${cat.label}`,
    `**Handled by** ${t?.claimed_by ? `<@${t.claimed_by}>` : 'nobody yet'}`,
    ...(priorityOf(t) !== 'normal' ? [`**Priority** ${pr.mark} ${pr.label}`] : []),
    ...(staff.length ? [`**Staff** ${staff.map(id => `<@&${id}>`).join(' ')}`] : []),
  ].join('\n');
  const spec = {
    title: fill(w.title || '{category} ticket', vars),
    blocks: [
      { type: 'text', value: fill(w.text || WELCOME_TEXT, vars) },
      { type: 'section', name: 'Ticket details', value: details },
      ...answers.map(a => ({ type: 'section', name: clip(a.q, 200), value: clip(a.a, 900) || '​' })),
    ],
    rows: ticketBar(st, t, preview),
    footer: `Ticket ${vars.number}`,
  };
  const out = looks.render(spec, { style: w.format || st.welcomeFormat || 'container', banner: false, colour: Number.isInteger(w.colour) ? w.colour : 0x5865F2 }, guild);
  return { out, content: out.container ? undefined : `${member}` };
}
function welcomeMessage(guild, st, cat, t, member, answers, vars, preview = false) {
  const r = welcomeRender(guild, st, cat, t, member, answers, vars, preview);
  return r.out.container ? r.out.send : { ...r.out.send, content: r.content };
}
/** The same message as an edit, for changing the one already in the ticket (claimed, priority, moved). */
function welcomeEdit(guild, st, cat, t, member, answers, vars) {
  const r = welcomeRender(guild, st, cat, t, member, answers, vars);
  return r.out.container ? r.out.edit : { ...r.out.edit, content: r.content };
}
const varsOf = (guild, t, cat, opener) => ({ user: opener?.displayName || 'there', category: cat.label, number: String(t.number).padStart(4, '0'), server: guild.name, id: String(t.number) });
async function welcomeEditFor(guild, st, t) {
  const cat = categoryOf(st, t.category) || { label: t.category || 'Ticket', key: t.category };
  const opener = await guild.members.fetch(t.user_id).catch(() => null);
  if (!opener) return null;
  return welcomeEdit(guild, st, cat, t, opener, safeJson(t.answers), varsOf(guild, t, cat, opener));
}
/** Redraw the first message of a ticket after something in it changed. Quietly does nothing if it cannot be found. */
async function refreshWelcome(channel, st, t) {
  try {
    const view = await welcomeEditFor(channel.guild, st, t);
    if (!view) return;
    const first = (await channel.messages.fetch({ limit: 1, after: '0' }).catch(() => null))?.first();
    if (first && first.author?.id === channel.client.user.id && first.components?.length) await first.edit(view).catch(() => {});
  } catch { /* the header is a nicety: the change itself already happened */ }
}

const BAR_IDS = { closeReason: 'cr', transcript: 'tr', escalate: 'esc' };   // the customId of the buttons whose key is not the id
/** The buttons inside a ticket, as the server set them. */
function ticketBar(st, t, preview = false) {
  const keys = Object.keys(BUTTONS).filter(k => buttonLook(st, k).on);
  const claimed = t.claimed_by;
  const buttons = keys.map(k => {
    const look = buttonLook(st, k);
    if (k === 'claim' && claimed) return makeButton('tk:claim', { ...look, label: 'Claimed', style: 'grey' }).setDisabled(true);
    return makeButton(`tk:${BAR_IDS[k] || k}`, look).setDisabled(preview);
  });
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push(row(...buttons.slice(i, i + 5)));
  return rows;
}

const openIds = new Set();   // channel ids of open tickets, so a message in any other channel costs nothing
const ticketOf = (channelId) => database.selectOne('SELECT * FROM tickets WHERE channel_id = ?', [channelId]);

async function loadOpen() {
  openIds.clear();
  for (const r of await database.selectAll("SELECT channel_id FROM tickets WHERE status = 'open'")) if (r.channel_id) openIds.add(r.channel_id);
}

/**
 * Where an event is written: the channel chosen for that kind of event, else the log channel of the ticket's category, else the main log channel.
 * A channel that no longer exists is skipped, so the next one in that order is used.
 */
function logChannelFor(guild, st, event, ticket = null) {
  const ids = [st.eventChannels?.[event], ticket ? categoryOf(st, ticket.category)?.logChannelId : null, st.logChannelId];
  for (const id of ids) { const ch = id && guild.channels.cache.get(id); if (ch?.isTextBased()) return ch; }
  return null;
}
/** Where the transcript of a closed ticket is kept: its category's channel, else the transcript channel, else none (the log channel is used then). */
function transcriptChannelFor(guild, st, cat = null) {
  for (const id of [cat?.transcriptChannelId, st.transcriptChannelId]) { const ch = id && guild.channels.cache.get(id); if (ch?.isTextBased()) return ch; }
  return null;
}

async function logEvent(guild, st, event, { ticket, text, colour = 0x5865F2, files = [], by = null }) {
  require('./botLog').note(guild, 'useTicket', { title: `Ticket ${ticket ? String(ticket.number).padStart(4, '0') : ''} ${EVENTS[event] || event}`.replace(/\s+/g, ' ').trim(), text: clip(text, 1500) });   // the Bot activity log, if the server switched it on
  if (!eventOn(st, event) || !require('./logs').enabled(guild.id, 'useTicket')) return;   // the Bot activity switch also covers this page's log
  const ch = logChannelFor(guild, st, event, ticket);
  if (!ch) return;
  const e = new EmbedBuilder().setColor(colour).setAuthor({ name: `Tickets · ${EVENTS[event] || event}` }).setDescription(clip(text, 3000)).setTimestamp();
  if (ticket) e.setFooter({ text: `Ticket ${String(ticket.number).padStart(4, '0')}${ticket.category ? ` · ${ticket.category}` : ''}` });
  if (by) e.addFields({ name: 'By', value: `${by}`, inline: true });
  await ch.send({ embeds: [e], files, allowedMentions: { parse: [] } }).catch(err => log('WARN', 'Ticket log not sent', { guild: guild.name, err }));
}

async function guard(interaction) {
  const t = await ticketOf(interaction.channelId);
  if (!t) { await interaction.reply({ content: 'This isn\'t a ticket.', flags: eph }); return null; }
  const st = settings(interaction.guild.id), cat = categoryOf(st, t.category);
  return { t, st, cat, staff: isStaff(interaction.member, st, cat), may: (key) => may(interaction.member, st, cat, key, interaction.memberPermissions), owner: interaction.user.id === t.user_id };
}

async function claim(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.claim')) return interaction.reply({ content: 'Only staff can claim a ticket.', flags: eph });
  if (g.t.status !== 'open') return interaction.reply({ content: 'This ticket is closed.', flags: eph });
  if (g.t.claimed_by) return interaction.reply({ content: `<@${g.t.claimed_by}> already claimed this ticket.`, flags: eph, allowedMentions: { parse: [] } });
  if (g.st.limitPerStaff) {
    const n = Number((await database.selectOne("SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND claimed_by = ? AND status = 'open'", [interaction.guild.id, interaction.user.id]))?.n || 0);
    if (n >= g.st.limitPerStaff) return interaction.reply({ content: `You already have ${n} claimed tickets. Close one before you take another.`, flags: eph });
  }
  await database.run('UPDATE tickets SET claimed_by = ?, staff_replied_at = ? WHERE id = ?', [interaction.user.id, Date.now(), g.t.id]);
  const fresh = await ticketOf(interaction.channelId);
  if (interaction.isMessageComponent()) {
    const view = await welcomeEditFor(interaction.guild, g.st, fresh);
    await interaction.update(view || { components: ticketBar(g.st, fresh) }).catch(async () => { await interaction.deferUpdate().catch(() => {}); });
  } else {
    await interaction.reply({ content: 'You claimed this ticket.', flags: eph });
    await refreshWelcome(interaction.channel, g.st, fresh);
  }
  await interaction.channel.send({ content: `${interaction.member} will look after this ticket.`, allowedMentions: { users: [interaction.user.id] } }).catch(() => {});
  await logEvent(interaction.guild, g.st, 'claimed', { ticket: fresh, text: `${interaction.member} claimed <#${fresh.channel_id}>.`, colour: 0x57F287 });
  return true;
}

async function unclaim(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.claim')) return interaction.reply({ content: 'Only staff can do that.', flags: eph });
  if (g.t.status !== 'open') return interaction.reply({ content: 'This ticket is closed.', flags: eph });
  if (!g.t.claimed_by) return interaction.reply({ content: 'Nobody has claimed this ticket.', flags: eph });
  if (g.t.claimed_by !== interaction.user.id && !g.may('tickets.edit')) return interaction.reply({ content: `Only <@${g.t.claimed_by}> or a staff member who can manage tickets can hand it back.`, flags: eph, allowedMentions: { parse: [] } });
  await database.run('UPDATE tickets SET claimed_by = NULL WHERE id = ?', [g.t.id]);
  const fresh = await ticketOf(interaction.channelId);
  await interaction.reply({ content: 'The ticket is free to claim again.', flags: eph });
  await refreshWelcome(interaction.channel, g.st, fresh);
  await interaction.channel.send({ content: `${interaction.member} handed this ticket back. Anyone on the team can claim it.`, allowedMentions: { parse: [] } }).catch(() => {});
  await logEvent(interaction.guild, g.st, 'claimed', { ticket: fresh, text: `${interaction.member} handed back <#${fresh.channel_id}>.`, colour: 0xFAA61A });
  return true;
}

const safeJson = (s) => { try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

async function askClose(interaction, reason = null) {
  const g = await guard(interaction); if (!g) return true;
  if (g.t.status !== 'open') return interaction.reply({ content: 'This ticket is already closed.', flags: eph });
  if (!g.may('tickets.close') && !(g.owner && g.st.creatorClose)) return interaction.reply({ content: 'You can\'t close this ticket.', flags: eph });
  if (g.st.closeConfirm && !reason) {
    return interaction.reply({ content: 'Close this ticket?', components: [row(
      new ButtonBuilder().setCustomId('tk:cy').setLabel('Yes, close it').setStyle(ButtonStyle.Danger), new ButtonBuilder().setCustomId('tk:cn').setLabel('No').setStyle(ButtonStyle.Secondary))], flags: eph });
  }
  await interaction.deferReply({ flags: eph });
  return closeTicket(interaction, g, reason);
}

async function reasonForm(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.close') && !(g.owner && g.st.creatorClose)) return interaction.reply({ content: 'You can\'t close this ticket.', flags: eph });
  return interaction.showModal(new ModalBuilder().setCustomId('tk:crm').setTitle('Close this ticket').addComponents(row(
    new TextInputBuilder().setCustomId('reason').setLabel('Why is it being closed?').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500))));
}

/** Everything that happens when a ticket closes: transcript, DM, log, rating, and the close style. */
async function closeTicket(interaction, g, reason = null) {
  const { st } = g, guild = interaction.guild;
  let t = g.t;
  const claimedFirst = await database.run("UPDATE tickets SET status = 'closed', closed_at = ?, closed_by = ?, close_reason = ? WHERE id = ? AND status = 'open'", [Date.now(), interaction.user.id, reason ? clip(reason, 500) : null, t.id]);
  if (!claimedFirst) return interaction.editReply({ content: 'This ticket is already closed.' });
  t = await ticketOf(t.channel_id);
  openIds.delete(t.channel_id);
  const channel = interaction.channel;
  await interaction.editReply({ content: 'Closing the ticket…' }).catch(() => {});
  let transcript = null;
  if (st.transcript.auto && st.transcript.format !== 'off') transcript = await makeTranscript(channel, t, st).catch(err => { log('WARN', 'Transcript failed', { guild: guild.name, err }); return null; });
  const files = transcript ? [new AttachmentBuilder(Buffer.from(transcript.body, 'utf8'), { name: transcript.name })] : [];
  const opener = await guild.members.fetch(t.user_id).catch(() => null);
  const summary = `${interaction.member} closed <#${t.channel_id}>${reason ? `\n**Reason:** ${clip(reason, 500)}` : ''}\n**Opened by:** <@${t.user_id}>${t.claimed_by ? ` · **Claimed by:** <@${t.claimed_by}>` : ''}`;
  const transcriptChannel = transcriptChannelFor(guild, st, g.cat);
  if (transcript && ['log', 'both'].includes(st.transcript.to) && transcriptChannel) {
    // a transcript channel of its own: the log gets the summary, the channel gets the file
    await logEvent(guild, st, 'closed', { ticket: t, text: `${summary}\nThe transcript is in ${transcriptChannel}.`, colour: 0xED4245 });
    await transcriptChannel.send({ embeds: [new EmbedBuilder().setColor(0xED4245).setAuthor({ name: `Tickets · Transcript ${String(t.number).padStart(4, '0')}` }).setDescription(clip(summary, 3000)).setTimestamp()], files, allowedMentions: { parse: [] } }).catch(err => log('WARN', 'Ticket transcript not sent', { guild: guild.name, err }));
  } else if (transcript && ['log', 'both'].includes(st.transcript.to)) await logEvent(guild, st, 'closed', { ticket: t, text: `${summary}\nA transcript is attached.`, colour: 0xED4245, files });
  else await logEvent(guild, st, 'closed', { ticket: t, text: summary, colour: 0xED4245 });
  if (opener) {
    const dm = { embeds: [new EmbedBuilder().setColor(0xED4245).setTitle('Your ticket was closed').setDescription(clip(`Your ${g.cat?.label || ''} ticket (${String(t.number).padStart(4, '0')}) in **${guild.name}** was closed.${reason ? `\n\n**Reason:** ${clip(reason, 500)}` : ''}${transcript && ['dm', 'both'].includes(st.transcript.to) ? '\n\nThe transcript is attached.' : ''}`, 3000))], components: sentFrom(guild), files: transcript && ['dm', 'both'].includes(st.transcript.to) ? files : [] };
    const sent = await opener.send(dm).catch(() => null);
    if (st.rating && sent) await opener.send({ content: 'How was the help you got?', components: [row(...[1, 2, 3, 4, 5].map(n => new ButtonBuilder().setCustomId(`tk:rate:${t.id}:${n}`).setLabel(`${n}`).setStyle(ButtonStyle.Secondary)))] }).catch(() => {});
  }
  return afterClose(channel, st, g.cat, t, interaction);
}

async function afterClose(channel, st, cat, t, interaction) {
  const guild = channel.guild;
  const sendBar = () => channel.send({ ...closedMessage(st, t), allowedMentions: { parse: [] } }).catch(() => {});
  if (t.thread) {
    if (st.closeStyle === 'delete') {
      await channel.send('This ticket will be deleted in 10 seconds.').catch(() => {});
      setTimeout(() => { channel.delete('Ticket closed').then(() => logEvent(guild, st, 'deleted', { ticket: t, text: `Ticket ${String(t.number).padStart(4, '0')} was deleted after closing.`, colour: 0x95A5A6 })).catch(() => {}); }, 10_000).unref?.();
      return;
    }
    await sendBar();
    await channel.setLocked(true).catch(() => {});   // stays unarchived so Reopen, Transcript and Delete can still be pressed; Discord archives it by itself later
    return;
  }
  if (st.closeStyle === 'delete') {
    await channel.send('This ticket will be deleted in 10 seconds.').catch(() => {});
    setTimeout(() => { channel.delete('Ticket closed').then(() => logEvent(guild, st, 'deleted', { ticket: t, text: `Ticket ${String(t.number).padStart(4, '0')} was deleted after closing.`, colour: 0x95A5A6 })).catch(() => {}); }, 10_000).unref?.();
    return;
  }
  for (const id of [t.user_id, ...safeJson(t.added)]) await channel.permissionOverwrites.edit(id, { SendMessages: false, AddReactions: false }).catch(() => {});
  if (st.closeStyle === 'rename') {
    const parentId = [cat?.closedCategoryId, st.closedCategoryId].find(id => id && guild.channels.cache.get(id)?.type === ChannelType.GuildCategory);
    await channel.setName(`closed-${String(t.number).padStart(4, '0')}`).catch(() => {});
    if (parentId) await channel.setParent(parentId, { lockPermissions: false }).catch(() => {});
  }
  await sendBar();
}

function closedMessage(st, t) {
  const buttons = Object.keys(CLOSED_BUTTONS).filter(k => buttonLook(st, k, true).on).map(k => makeButton(`tk:${k === 'transcript' ? 'tr' : k === 'delete' ? 'del' : k}`, buttonLook(st, k, true)));
  return { content: `Ticket ${String(t.number).padStart(4, '0')} is closed.`, components: buttons.length ? [row(...buttons)] : [] };
}

async function reopen(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.close')) return interaction.reply({ content: 'Only staff can reopen a ticket.', flags: eph });
  if (g.t.status === 'open') return interaction.reply({ content: 'This ticket is already open.', flags: eph });
  const ch = interaction.channel;
  if (g.t.thread) { await ch.setLocked(false).catch(() => {}); await ch.setArchived(false).catch(() => {}); }
  else {
    for (const id of [g.t.user_id, ...safeJson(g.t.added)]) await ch.permissionOverwrites.edit(id, { SendMessages: true, ViewChannel: true, ReadMessageHistory: true, AttachFiles: true }).catch(() => {});
    const parentId = [g.cat?.openCategoryId, g.st.openCategoryId].find(id => id && interaction.guild.channels.cache.get(id)?.type === ChannelType.GuildCategory);
    await ch.setName(channelName(g.cat?.namePattern || g.st.namePattern, { user: '', category: g.cat?.label || g.t.category || 'ticket', number: String(g.t.number).padStart(4, '0'), server: interaction.guild.name, id: String(g.t.number) })).catch(() => {});
    if (parentId) await ch.setParent(parentId, { lockPermissions: false }).catch(() => {});
  }
  await database.run("UPDATE tickets SET status = 'open', closed_at = NULL, closed_by = NULL, close_reason = NULL, pinged = 0 WHERE id = ?", [g.t.id]);
  openIds.add(g.t.channel_id);
  const text = `Ticket ${String(g.t.number).padStart(4, '0')} was reopened by ${interaction.member}.`;
  if (interaction.isMessageComponent()) await interaction.update({ content: text, components: [], allowedMentions: { parse: [] } });
  else { await interaction.reply({ content: 'Reopened.', flags: eph }); await ch.send({ content: text, allowedMentions: { parse: [] } }).catch(() => {}); }
  await logEvent(interaction.guild, g.st, 'reopened', { ticket: g.t, text: `${interaction.member} reopened <#${g.t.channel_id}>.`, colour: 0x57F287 });
  return true;
}

async function deleteTicket(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.delete')) return interaction.reply({ content: 'Only staff can delete a ticket.', flags: eph });
  if (g.t.status === 'open') return interaction.reply({ content: 'Close the ticket first.', flags: eph });
  await interaction.reply({ content: 'Deleting this ticket in 5 seconds.', flags: eph });
  await logEvent(interaction.guild, g.st, 'deleted', { ticket: g.t, text: `${interaction.member} deleted ticket ${String(g.t.number).padStart(4, '0')}.`, colour: 0x95A5A6 });
  setTimeout(() => interaction.channel.delete(`Ticket deleted by ${interaction.user.tag}`).catch(() => {}), 5_000).unref?.();
  return true;
}

async function userPicker(interaction, mode) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may(mode === 'move' ? 'tickets.edit' : 'tickets.people')) return interaction.reply({ content: 'Only staff can do that.', flags: eph });
  if (g.t.status !== 'open') return interaction.reply({ content: 'This ticket is closed.', flags: eph });
  const label = { add: 'Who should be added?', remove: 'Who should be removed?', move: 'Who should take over this ticket?' }[mode];
  return interaction.reply({ content: label, components: [row(new UserSelectMenuBuilder().setCustomId(`tk:${mode}pick`).setPlaceholder('Pick a person').setMinValues(1).setMaxValues(mode === 'move' ? 1 : 5))], flags: eph });
}

async function userPicked(interaction, mode, idsIn = null) {
  const answer = (content) => (interaction.isMessageComponent() ? interaction.update({ content, components: [], allowedMentions: { parse: [] } }) : interaction.reply({ content, flags: eph, allowedMentions: { parse: [] } }));
  const t = await ticketOf(interaction.channelId);
  if (!t) return answer('This isn\'t a ticket.');
  const st = settings(interaction.guild.id), cat = categoryOf(st, t.category);
  if (!may(interaction.member, st, cat, mode === 'move' ? 'tickets.edit' : 'tickets.people', interaction.memberPermissions)) return answer('Only staff can do that.');
  if (t.status !== 'open') return answer('This ticket is closed.');
  const ids = [...(idsIn || interaction.values)].filter(id => id !== t.user_id || mode === 'move');
  const added = safeJson(t.added);
  const ch = interaction.channel;
  const members = [];
  for (const id of ids) { const m = await interaction.guild.members.fetch(id).catch(() => null); if (m && !m.user.bot) members.push(m); }
  if (!members.length) return answer('I can\'t use that person (a bot, or someone who isn\'t in the server).');
  if (mode === 'add') {
    for (const m of members) { if (t.thread) await ch.members.add(m.id).catch(() => {}); else await ch.permissionOverwrites.edit(m.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true }).catch(() => {}); if (!added.includes(m.id)) added.push(m.id); }
    await database.run('UPDATE tickets SET added = ? WHERE id = ?', [JSON.stringify(added), t.id]);
    await ch.send({ content: `${members.join(' ')} ${members.length === 1 ? 'was' : 'were'} added by ${interaction.member}.`, allowedMentions: { users: members.map(m => m.id) } }).catch(() => {});
    await logEvent(interaction.guild, st, 'added', { ticket: t, text: `${interaction.member} added ${members.join(', ')} to <#${t.channel_id}>.`, colour: 0x5865F2 });
  } else if (mode === 'remove') {
    for (const m of members) { if (t.thread) await ch.members.remove(m.id).catch(() => {}); else await ch.permissionOverwrites.delete(m.id).catch(() => {}); }
    await database.run('UPDATE tickets SET added = ? WHERE id = ?', [JSON.stringify(added.filter(id => !members.some(m => m.id === id))), t.id]);
    await ch.send({ content: `${members.join(' ')} ${members.length === 1 ? 'was' : 'were'} removed by ${interaction.member}.`, allowedMentions: { parse: [] } }).catch(() => {});
    await logEvent(interaction.guild, st, 'added', { ticket: t, text: `${interaction.member} removed ${members.join(', ')} from <#${t.channel_id}>.`, colour: 0xFAA61A });
  } else {
    const to = members[0];
    if (!may(to, st, cat, 'tickets.claim')) return answer(`${to} isn't on the staff for this ticket.`);
    await database.run('UPDATE tickets SET claimed_by = ? WHERE id = ?', [to.id, t.id]);
    await ch.send({ content: `${to} now has this ticket (handed over by ${interaction.member}).`, allowedMentions: { users: [to.id] } }).catch(() => {});
    await logEvent(interaction.guild, st, 'reassigned', { ticket: t, text: `${interaction.member} gave <#${t.channel_id}> to ${to}.`, colour: 0x5865F2 });
  }
  return answer('Done.');
}

async function renameForm(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.edit')) return interaction.reply({ content: 'Only staff can rename a ticket.', flags: eph });
  return interaction.showModal(new ModalBuilder().setCustomId('tk:rnm').setTitle('Rename this ticket').addComponents(row(new TextInputBuilder().setCustomId('name').setLabel('New name').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(90).setValue(clip(interaction.channel.name, 90)))));
}

/** Discord only allows two renames per ten minutes for a channel, and the call then waits. Give it a few seconds, then carry on. */
async function setNameSoon(channel, name) {
  let done = false;
  await Promise.race([channel.setName(name).then(() => { done = true; }).catch(() => {}), new Promise(r => setTimeout(r, 4000).unref?.())]);
  return done;
}

async function renameDone(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.edit')) return interaction.reply({ content: 'Only staff can rename a ticket.', flags: eph });
  const name = channelName('{user}', { user: interaction.fields.getTextInputValue('name'), number: g.t.number });
  const done = await setNameSoon(interaction.channel, name);
  return interaction.reply({ content: done ? `Renamed to **${name}**.` : `Discord only allows two renames every ten minutes, so **${name}** will show up shortly.`, flags: eph });
}

/** /ticket rename */
async function renameTo(interaction, text) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.edit')) return interaction.reply({ content: 'Only staff can rename a ticket.', flags: eph });
  const name = channelName('{user}', { user: text, number: g.t.number });
  const done = await setNameSoon(interaction.channel, name);
  return interaction.reply({ content: done ? `Renamed to **${name}**.` : `Discord only allows two renames every ten minutes, so **${name}** will show up shortly.`, flags: eph });
}

async function askOpener(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.close')) return interaction.reply({ content: 'Only staff can do that.', flags: eph });
  await interaction.reply({ content: 'Asked.', flags: eph });
  return interaction.channel.send({ content: `<@${g.t.user_id}>, ${interaction.member} would like to close this ticket. Is there anything else you need?`, components: [row(new ButtonBuilder().setCustomId('tk:close').setLabel('Close it').setStyle(ButtonStyle.Danger))], allowedMentions: { users: [g.t.user_id] } }).catch(() => {});
}

async function collect(channel, max = 1500) {
  const all = []; let before;
  while (all.length < max) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch?.size) break;
    all.push(...batch.values()); before = batch.last().id;
    if (batch.size < 100) break;
  }
  return all.reverse();
}

const csvCell = (v) => { let t = String(v ?? '').replace(/\r?\n/g, ' '); if (/^[=+\-@\t]/.test(t)) t = `'${t}`; return /[",]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };

/** What a transcript says about each message, whatever file it ends up in. */
const MAX_BODY = 900_000;
function transcriptBody(fmt, head, tz, lines, t) {
  if (fmt === 'text') return `${head}\nTimes are in ${tz}.\n\n${lines.map(l => `[${l.at}] ${l.who}: ${l.text}${l.files.length ? `\n  Files: ${l.files.join(' ')}` : ''}`).join('\n')}\n`;
  if (fmt === 'csv') return `${['Time', 'Author', 'Author id', 'Bot', 'Message', 'Files'].join(',')}\n${lines.map(l => [l.iso, l.who, l.id, l.bot ? 'yes' : 'no', l.text, l.files.join(' ')].map(csvCell).join(',')).join('\n')}\n`;
  if (fmt === 'json') return `${JSON.stringify({ ticket: t.number, category: t.category || null, openedBy: t.user_id, timeZone: tz, messages: lines.map(l => ({ at: l.iso, author: l.who, authorId: l.id, bot: l.bot, content: l.text, files: l.files })) }, null, 2)}\n`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(head)}</title><style>body{font:14px system-ui,sans-serif;background:#313338;color:#dbdee1;margin:0;padding:24px}h1{font-size:16px;color:#fff}.m{padding:6px 0;border-bottom:1px solid #3f4147}.w{font-weight:600;color:#fff}.b{background:#5865f2;color:#fff;border-radius:3px;padding:0 4px;font-size:11px;margin-left:4px}.t{color:#949ba4;font-size:12px;margin-left:8px}.c{white-space:pre-wrap;word-break:break-word}a{color:#00a8fc}</style></head><body><h1>${esc(head)}</h1><p class="t">Times are in ${esc(tz)}.</p>${lines.map(l => `<div class="m"><span class="w">${esc(l.who)}</span>${l.bot ? '<span class="b">BOT</span>' : ''}<span class="t">${esc(l.at)}</span><div class="c">${esc(l.text)}</div>${l.files.map(u => `<div><a href="${esc(u)}">${esc(u)}</a></div>`).join('')}</div>`).join('')}</body></html>`;
}

/** Build the transcript of a ticket (HTML, text, CSV or JSON) and store it. Returns { name, body } or null when transcripts are off. */
async function makeTranscript(channel, t, st, format = null) {
  const fmt = format || st.transcript.format;
  if (fmt === 'off' || !FORMATS[fmt]) return null;
  const tz = require('./timezone').zoneOf(channel.guild.id);
  const when = (ms) => new Date(ms).toLocaleString('en-GB', { timeZone: tz, hour12: true, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const msgs = await collect(channel);
  let lines = msgs.map(m => ({ at: when(m.createdTimestamp), iso: new Date(m.createdTimestamp).toISOString(), id: m.author?.id || '', who: m.author?.tag || 'unknown', bot: !!m.author?.bot, text: [m.content, ...m.embeds.map(e => [e.title, e.description].filter(Boolean).join(' — '))].filter(Boolean).join('\n'), files: [...m.attachments.values()].map(a => a.url) }));
  const head = (n, cut) => `Ticket ${String(t.number).padStart(4, '0')} · ${t.category || ''} · opened by ${t.user_id} · ${n} message${n === 1 ? '' : 's'}${cut ? ' (the oldest were left out to fit)' : msgs.length >= 1500 ? ' (the latest 1500)' : ''}`;
  let body = transcriptBody(fmt, head(lines.length, false), tz, lines, t);
  // a JSON or CSV file cut in the middle is no use: drop the oldest tenth until the rest fits
  while (body.length > MAX_BODY && lines.length > 1 && (fmt === 'json' || fmt === 'csv')) { lines = lines.slice(Math.ceil(lines.length / 10)); body = transcriptBody(fmt, head(lines.length, true), tz, lines, t); }
  if (body.length > MAX_BODY) body = `${body.slice(0, MAX_BODY)}\n[cut: too long]`;
  const name = `ticket-${String(t.number).padStart(4, '0')}.${FORMATS[fmt].ext}`;
  const now = Date.now();
  await database.run('INSERT INTO ticket_transcripts (guild_id, ticket_id, format, body, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', [channel.guild.id, t.id, fmt, body, now, now + st.transcript.days * 86_400_000]);
  return { name, body };
}

/**
 * The Transcript button and /ticket transcript. A button asks which file to make (HTML, text, CSV or JSON); the command uses
 * the one it was given, or the server's own choice.
 */
async function transcriptNow(interaction, format = null) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.transcript')) return interaction.reply({ content: 'Only staff can get a transcript.', flags: eph });
  if (!format && interaction.isButton()) {
    return interaction.reply({ content: 'Which file do you want?', components: [row(new StringSelectMenuBuilder().setCustomId('tk:trfmt').setPlaceholder('Pick a format').addOptions(Object.entries(FORMATS).map(([value, f]) => ({ label: f.label, value, description: f.desc }))))], flags: eph });
  }
  const fmt = FORMATS[format] ? format : (FORMATS[g.st.transcript.format] ? g.st.transcript.format : 'html');
  if (interaction.isStringSelectMenu()) await interaction.update({ content: 'Making the transcript…', components: [] });
  else await interaction.deferReply({ flags: eph });
  const tr = await makeTranscript(interaction.channel, g.t, g.st, fmt).catch(() => null);
  if (!tr) return interaction.editReply({ content: 'I could not make the transcript.', components: [] });
  const file = new AttachmentBuilder(Buffer.from(tr.body, 'utf8'), { name: tr.name });
  await logEvent(interaction.guild, g.st, 'transcript', { ticket: g.t, text: `${interaction.member} saved a ${FORMATS[fmt].label} transcript of <#${g.t.channel_id}>.`, files: ['log', 'both'].includes(g.st.transcript.to) ? [file] : [] });
  return interaction.editReply({ content: `Here is the transcript. It is kept for ${g.st.transcript.days} days.`, components: [], files: [new AttachmentBuilder(Buffer.from(tr.body, 'utf8'), { name: tr.name })] });
}

async function rate(interaction, id, n) {
  const t = await database.selectOne('SELECT * FROM tickets WHERE id = ?', [Number(id)]);
  const score = Number(n);
  if (!t || t.user_id !== interaction.user.id || !(score >= 1 && score <= 5)) return interaction.reply({ content: 'That rating can\'t be saved.', flags: eph });
  if (t.rating) return interaction.update({ content: `Thanks, you already rated this ${t.rating} out of 5.`, components: [] });
  await database.run('UPDATE tickets SET rating = ? WHERE id = ?', [score, t.id]);
  await interaction.update({ content: `Thanks. You gave ${score} out of 5.`, components: [] });
  const guild = interaction.client.guilds.cache.get(t.guild_id);
  if (guild) await logEvent(guild, settings(guild.id), 'rated', { ticket: t, text: `<@${t.user_id}> rated ticket ${String(t.number).padStart(4, '0')}: **${score} out of 5**.`, colour: 0xFAA61A });
  return true;
}

/** Every minute: ping staff in tickets nobody has answered. */
async function pingSweep(client) {
  for (const guild of client.guilds.cache.values()) {
    const st = settings(guild.id);
    if (!st.on || !st.pingAfterMin || !require('./features').on('tickets', guild.id)) continue;
    const due = await database.selectAll("SELECT * FROM tickets WHERE guild_id = ? AND status = 'open' AND pinged = 0 AND staff_replied_at IS NULL AND opened_at < ?", [guild.id, Date.now() - st.pingAfterMin * 60_000]);
    for (const t of due) {
      const ch = guild.channels.cache.get(t.channel_id) || await guild.channels.fetch(t.channel_id).catch(() => null);
      await database.run('UPDATE tickets SET pinged = 1 WHERE id = ?', [t.id]);
      if (!ch) { await database.run("UPDATE tickets SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'open'", [Date.now(), t.id]); openIds.delete(t.channel_id); continue; }
      const roles = st.pingRoleIds.length ? st.pingRoleIds : staffRolesFor(st, categoryOf(st, t.category));
      await ch.send({ content: `${roles.map(id => `<@&${id}>`).join(' ')} nobody has answered this ticket yet.`.trim(), allowedMentions: { roles } }).catch(() => {});
    }
  }
}

/** Every minute: remove the channels of closed tickets once they are older than the server chose (the transcript was saved when they closed). */
async function cleanSweep(client) {
  for (const guild of client.guilds.cache.values()) {
    const st = settings(guild.id);
    if (!st.deleteClosedDays || !require('./features').on('tickets', guild.id)) continue;
    const due = await database.selectAll("SELECT * FROM tickets WHERE guild_id = ? AND status = 'closed' AND deleted_at IS NULL AND closed_at IS NOT NULL AND closed_at < ? ORDER BY closed_at LIMIT 10", [guild.id, Date.now() - st.deleteClosedDays * 86_400_000]);
    for (const t of due) {
      const ch = t.channel_id ? (guild.channels.cache.get(t.channel_id) || await guild.channels.fetch(t.channel_id).catch(() => null)) : null;
      await database.run('UPDATE tickets SET deleted_at = ? WHERE id = ?', [Date.now(), t.id]);
      if (!ch) continue;
      const ok = await ch.delete(`Ticket ${String(t.number).padStart(4, '0')} was closed more than ${st.deleteClosedDays} day${st.deleteClosedDays === 1 ? '' : 's'} ago`).then(() => true).catch(err => { log('WARN', 'Closed ticket not deleted', { guild: guild.name, err }); return false; });
      if (ok) await logEvent(guild, st, 'deleted', { ticket: t, text: `Ticket ${String(t.number).padStart(4, '0')} was deleted ${st.deleteClosedDays} day${st.deleteClosedDays === 1 ? '' : 's'} after it was closed.`, colour: 0x95A5A6 });
    }
  }
}

/** A ticket channel (or thread) was deleted by hand: the ticket is closed in the records so it stops counting toward limits. */
async function onChannelDelete(channel) {
  if (!channel?.id || !openIds.has(channel.id)) return;
  openIds.delete(channel.id);
  await database.run("UPDATE tickets SET status = 'closed', closed_at = ?, close_reason = COALESCE(close_reason, 'Channel deleted') WHERE channel_id = ? AND status = 'open'", [Date.now(), channel.id]);
}

/** A staff message in a ticket counts as the first answer. Called from the message event. */
async function noteMessage(message) {
  if (!message.guild || message.author?.bot || !openIds.has(message.channelId)) return;
  const st = settings(message.guild.id);
  const t = await ticketOf(message.channelId);
  if (!t) return;
  if (message.author.id === t.user_id) { await autoReply(message, t, st, categoryOf(st, t.category)).catch(err => log('WARN', 'Ticket automatic reply failed', { err })); return; }
  if (t.staff_replied_at) return;
  if (may(message.member, st, categoryOf(st, t.category), 'tickets.claim')) await database.run('UPDATE tickets SET staff_replied_at = ? WHERE id = ?', [Date.now(), t.id]);
}

async function mine(guild, user) {
  const rows = await database.selectAll('SELECT * FROM tickets WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 15', [guild.id, user.id]);
  const e = new EmbedBuilder().setColor(0x5865F2).setAuthor({ name: 'Tickets · Your tickets' }).setTitle('Your tickets');
  e.setDescription(rows.length ? rows.map(r => `**${String(r.number).padStart(4, '0')}** · ${r.category || 'ticket'} · ${r.status === 'open' ? (guild.channels.cache.has(r.channel_id) ? `open: <#${r.channel_id}>` : 'open') : `closed <t:${Math.floor((r.closed_at || r.opened_at) / 1000)}:R>`}`).join('\n') : 'You haven\'t opened a ticket in this server.');
  return { embeds: [e], flags: eph };
}

/**
 * How quickly tickets are answered and closed. A first response is the first message from staff, or the ticket being claimed,
 * whichever comes first. Rows need opened_at, staff_replied_at, closed_at and category.
 */
function timing(rows) {
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const median = (a) => { if (!a.length) return null; const v = [...a].sort((x, y) => x - y), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
  const spans = (list, from, to) => list.map(r => [Number(r[from]), Number(r[to])]).filter(([a, b]) => a > 0 && b >= a).map(([a, b]) => b - a);
  const first = spans(rows.filter(r => r.staff_replied_at), 'opened_at', 'staff_replied_at'), closed = spans(rows.filter(r => r.closed_at), 'opened_at', 'closed_at');
  const byCategory = new Map();
  for (const r of rows.filter(x => x.staff_replied_at)) {
    const ms = Number(r.staff_replied_at) - Number(r.opened_at);
    if (!(ms >= 0)) continue;
    const list = byCategory.get(r.category) || []; list.push(ms); byCategory.set(r.category, list);
  }
  return {
    first: { n: first.length, mean: mean(first), median: median(first), withinHour: first.length ? first.filter(x => x <= 3_600_000).length / first.length : null },
    close: { n: closed.length, mean: mean(closed), median: median(closed) },
    byCategory: [...byCategory.entries()].map(([key, list]) => ({ key, n: list.length, mean: mean(list) })).sort((a, b) => b.n - a.n),
  };
}
const spanText = (ms) => (ms == null ? 'n/a' : ms < 60_000 ? 'under a minute' : duration(Math.round(ms / 60_000) * 60_000));

async function stats(guild) {
  const one = async (sql, args = []) => Number((await database.selectOne(sql, [guild.id, ...args]))?.n || 0);
  const open = await one("SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND status = 'open'");
  const total = await one('SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ?');
  const week = await one('SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND opened_at > ?', [Date.now() - 7 * 86_400_000]);
  const avg = (await database.selectOne('SELECT AVG(rating) AS a, COUNT(rating) AS n FROM tickets WHERE guild_id = ? AND rating IS NOT NULL', [guild.id])) || {};
  const top = await database.selectAll('SELECT claimed_by AS id, COUNT(*) AS n FROM tickets WHERE guild_id = ? AND claimed_by IS NOT NULL GROUP BY claimed_by ORDER BY n DESC LIMIT 5', [guild.id]);
  const recent = await database.selectAll('SELECT category, opened_at, staff_replied_at, closed_at FROM tickets WHERE guild_id = ? AND opened_at > ? ORDER BY id DESC LIMIT 5000', [guild.id, Date.now() - 30 * 86_400_000]);
  const waiting = await database.selectOne("SELECT COUNT(*) AS n, MIN(opened_at) AS oldest FROM tickets WHERE guild_id = ? AND status = 'open' AND staff_replied_at IS NULL", [guild.id]);
  const tm = timing(recent), cats = T_categories(guild.id);
  const e = new EmbedBuilder().setColor(0x5865F2).setAuthor({ name: 'Tickets · Stats' }).setTitle('Ticket stats').addFields(
    { name: 'Open now', value: String(open), inline: true }, { name: 'Last 7 days', value: String(week), inline: true }, { name: 'All time', value: String(total), inline: true },
    { name: 'Ratings', value: avg.n ? `${Number(avg.a).toFixed(1)} out of 5 (${avg.n})` : 'None yet', inline: true },
    { name: 'Most tickets claimed', value: top.length ? top.map((r, i) => `${i + 1}. <@${r.id}> · ${r.n}`).join('\n') : 'Nobody yet' },
    { name: 'First response, last 30 days', value: tm.first.n ? `Average **${spanText(tm.first.mean)}** · median **${spanText(tm.first.median)}**\n${Math.round(tm.first.withinHour * 100)}% within an hour · ${tm.first.n} ticket${tm.first.n === 1 ? '' : 's'}` : 'No answered tickets yet' },
    { name: 'Time to close, last 30 days', value: tm.close.n ? `Average **${spanText(tm.close.mean)}** · median **${spanText(tm.close.median)}** · ${tm.close.n} ticket${tm.close.n === 1 ? '' : 's'}` : 'No closed tickets yet' },
    { name: 'Waiting for a first response', value: Number(waiting?.n) ? `${waiting.n} open · the oldest has waited **${spanText(Date.now() - Number(waiting.oldest))}**` : 'Nothing is waiting' });
  if (tm.byCategory.length) e.addFields({ name: 'First response by kind of ticket', value: clip(tm.byCategory.slice(0, 6).map(c => `**${cats.get(c.key) || c.key}** · ${spanText(c.mean)} (${c.n})`).join('\n'), 1000) });
  e.setFooter({ text: 'A first response is the first message from staff, or the ticket being claimed.' });
  return { embeds: [e], flags: eph, allowedMentions: { parse: [] } };
}
const T_categories = (guildId) => new Map(settings(guildId).categories.map(c => [c.key, c.label]));


// ---------- staff commands: priority, notes, info, move, assign, saved replies, people and roles ----------
const MARKS = Object.values(PRIORITIES).map(p => p.mark).filter(Boolean);
const withoutMark = (name) => { let n = String(name); for (const m of MARKS) if (n.startsWith(m)) n = n.slice(m.length).replace(/^-+/, ''); return n; };

async function setPriority(interaction, key) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.edit')) return interaction.reply({ content: 'Only staff can change the priority.', flags: eph });
  if (g.t.status !== 'open') return interaction.reply({ content: 'This ticket is closed.', flags: eph });
  if (!PRIORITIES[key]) return interaction.reply({ content: 'Pick low, normal, high or urgent.', flags: eph });
  await database.run('UPDATE tickets SET priority = ? WHERE id = ?', [key === 'normal' ? null : key, g.t.id]);
  const fresh = await ticketOf(interaction.channelId);
  await interaction.reply({ content: `Priority is now **${PRIORITIES[key].label}**.`, flags: eph });
  await refreshWelcome(interaction.channel, g.st, fresh);
  const mark = PRIORITIES[key].mark, base = withoutMark(interaction.channel.name);
  await setNameSoon(interaction.channel, mark ? `${mark}-${base}`.slice(0, 100) : base.slice(0, 100));
  await logEvent(interaction.guild, g.st, 'added', { ticket: fresh, text: `${interaction.member} set the priority of <#${fresh.channel_id}> to ${PRIORITIES[key].label}.`, colour: 0x5865F2 });
  return true;
}

const notesOf = (t) => { try { const v = JSON.parse(t.notes || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

async function addNote(interaction, text) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.edit')) return interaction.reply({ content: 'Only staff can add notes.', flags: eph });
  const notes = notesOf(g.t);
  if (notes.length >= MAX_NOTES) return interaction.reply({ content: `A ticket can have ${MAX_NOTES} notes. Delete the ticket or start a new one.`, flags: eph });
  notes.push({ by: interaction.user.id, at: Date.now(), text: clip(text, 500) });
  await database.run('UPDATE tickets SET notes = ? WHERE id = ?', [JSON.stringify(notes), g.t.id]);
  return interaction.reply({ content: `Note ${notes.length} saved. Only staff can read notes with \`/ticket notes\`.`, flags: eph });
}

async function showNotes(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.edit')) return interaction.reply({ content: 'Only staff can read notes.', flags: eph });
  const notes = notesOf(g.t);
  const e = new EmbedBuilder().setColor(0x5865F2).setAuthor({ name: 'Tickets · Notes' }).setTitle(`Notes for ticket ${String(g.t.number).padStart(4, '0')}`)
    .setDescription(notes.length ? notes.map((n, i) => `**${i + 1}.** ${n.text}\n-# <@${n.by}> · <t:${Math.floor(n.at / 1000)}:R>`).join('\n\n').slice(0, 4000) : 'No notes yet. Add one with `/ticket note`.');
  return interaction.reply({ embeds: [e], flags: eph, allowedMentions: { parse: [] } });
}

async function showInfo(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.edit') && !g.owner) return interaction.reply({ content: 'Only staff and the person who opened it can see this.', flags: eph });
  const t = g.t, pr = PRIORITIES[priorityOf(t)], added = safeJson(t.added);
  const e = new EmbedBuilder().setColor(0x5865F2).setAuthor({ name: 'Tickets · Info' }).setTitle(`Ticket ${String(t.number).padStart(4, '0')}`).addFields(
    { name: 'Status', value: t.status === 'open' ? 'Open' : `Closed${t.closed_by ? ` by <@${t.closed_by}>` : ''}`, inline: true },
    { name: 'Category', value: g.cat?.label || t.category || 'Ticket', inline: true },
    { name: 'Priority', value: `${pr.mark ? `${pr.mark} ` : ''}${pr.label}`, inline: true },
    { name: 'Opened by', value: `<@${t.user_id}>`, inline: true },
    { name: 'Handled by', value: t.claimed_by ? `<@${t.claimed_by}>` : 'Nobody yet', inline: true },
    { name: 'Opened', value: `<t:${Math.floor(t.opened_at / 1000)}:R>`, inline: true },
    ...(added.length ? [{ name: 'Added people and roles', value: added.map(id => (interaction.guild.roles.cache.has(id) ? `<@&${id}>` : `<@${id}>`)).join(' ').slice(0, 1000) }] : []),
    ...(t.close_reason ? [{ name: 'Closed because', value: clip(t.close_reason, 500) }] : []),
    ...(g.may('tickets.edit') ? [{ name: 'Notes', value: String(notesOf(t).length), inline: true }] : []));
  return interaction.reply({ embeds: [e], flags: eph, allowedMentions: { parse: [] } });
}

/**
 * /ticket move: change the kind of ticket (and with it the Discord category and the staff who can see it).
 * Called with `up` ({ reason }) by the Escalate button and /ticket escalate: the same move, plus what the server chose under
 * Escalate in /setup (hand the ticket back to the team, give it the new kind's name, and a message of its own).
 */
async function moveCategory(interaction, catKey, up = null) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.edit')) return interaction.reply({ content: `Only staff can ${up ? 'escalate' : 'move'} a ticket.`, flags: eph });
  if (g.t.status !== 'open') return interaction.reply({ content: 'This ticket is closed.', flags: eph });
  const to = categoryOf(g.st, catKey);
  if (!to) return interaction.reply({ content: 'I don\'t know that kind of ticket. Pick one from the list.', flags: eph });
  if (to.key === g.t.category) return interaction.reply({ content: `This ticket is already a ${to.label} ticket.`, flags: eph });
  await interaction.deferReply({ flags: eph });
  const ch = interaction.channel, guild = interaction.guild;
  if (!g.t.thread) {
    const before = new Set(staffRolesFor(g.st, g.cat)), after = new Set(staffRolesFor(g.st, to));
    for (const id of before) if (!after.has(id) && guild.roles.cache.has(id)) await ch.permissionOverwrites.delete(id).catch(() => {});
    const see = { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true, ManageMessages: true };
    for (const id of after) if (guild.roles.cache.has(id)) await ch.permissionOverwrites.edit(id, see).catch(() => {});
    const parentId = [to.openCategoryId, g.st.openCategoryId].find(id => id && guild.channels.cache.get(id)?.type === ChannelType.GuildCategory);
    if (parentId) await ch.setParent(parentId, { lockPermissions: false }).catch(() => {});
  }
  const handBack = !!(up && g.st.escalate.unclaim && g.t.claimed_by);
  await database.run(`UPDATE tickets SET category = ?${handBack ? ', claimed_by = NULL' : ''} WHERE id = ?`, [to.key, g.t.id]);
  const fresh = await ticketOf(interaction.channelId);
  await refreshWelcome(ch, g.st, fresh);
  const reason = up?.reason ? clip(up.reason, 500) : '';
  const staff = staffRolesFor(g.st, to);
  const said = up ? escalateMessage(g.st, { staff: `${interaction.member}`, from: g.cat?.label || g.t.category || 'Ticket', to: to.label, reason, user: `<@${g.t.user_id}>`, number: String(g.t.number).padStart(4, '0') }) : `${interaction.member} moved this ticket to **${to.label}**.`;
  const teams = staff.map(id => `<@&${id}>`).join(' ');
  await ch.send({ content: up ? `${clip(said, 1500)}${teams ? `\n${teams}` : ''}${handBack ? `\n-# <@${g.t.claimed_by}> had this ticket. It is free to claim again.` : ''}` : `${said}${teams ? ` ${teams}` : ''}`, allowedMentions: { roles: staff, users: [] } }).catch(() => {});
  if (up && g.st.escalate.welcome) {
    // the new kind's own welcome words, as a new message, so the new team sees what that kind of ticket is for
    const opener = await guild.members.fetch(g.t.user_id).catch(() => null), vars = varsOf(guild, fresh, to, opener), w = to.welcome || {};
    const out = looks.render({ title: fill(w.title || '{category} ticket', vars), blocks: [{ type: 'text', value: fill(w.text || WELCOME_TEXT, vars) }], rows: [], footer: `Ticket ${vars.number}` },
      { style: w.format || g.st.welcomeFormat || 'container', banner: false, colour: Number.isInteger(w.colour) ? w.colour : 0x5865F2 }, guild);
    await ch.send({ ...(out.container ? out.send : { ...out.send, content: `<@${g.t.user_id}>` }), allowedMentions: { users: [g.t.user_id] } }).catch(err => log('WARN', 'Escalate welcome not sent', { guild: guild.name, err }));
  }
  if (up && g.st.escalate.rename) {
    const opener = await guild.members.fetch(g.t.user_id).catch(() => null);
    const base = channelName(to.namePattern || g.st.namePattern, varsOf(guild, fresh, to, opener)), mark = PRIORITIES[priorityOf(fresh)].mark;
    await setNameSoon(ch, mark ? `${mark}-${base}`.slice(0, 100) : base);
  }
  await logEvent(guild, g.st, 'reassigned', { ticket: fresh, text: `${interaction.member} ${up ? 'escalated' : 'moved'} <#${fresh.channel_id}> to ${to.label}${reason ? `\n**Reason:** ${clip(reason, 300)}` : '.'}`, colour: up ? 0xFAA61A : 0x5865F2 });
  return interaction.editReply({ content: `${up ? 'Escalated' : 'Moved'} to **${to.label}**.` });
}

/** The line posted in a ticket when it is escalated: the server's own wording, or the default. */
function escalateMessage(st, v) {
  const own = String(st.escalate.message || '').trim();
  if (!own) return `${v.staff} escalated this ticket from **${v.from}** to **${v.to}**.${v.reason ? `\n**Reason:** ${v.reason}` : ''}`;
  return own.replace(/\{(staff|from|to|reason|user|number)\}/gi, (_, k) => v[k.toLowerCase()] ?? '');
}

/** The Escalate button: pick where the ticket goes. */
async function escalatePicker(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.edit')) return interaction.reply({ content: 'Only staff can escalate a ticket.', flags: eph });
  if (g.t.status !== 'open') return interaction.reply({ content: 'This ticket is closed.', flags: eph });
  const options = g.st.categories.filter(c => c.key !== g.t.category).slice(0, 25).map(c => {
    const o = { label: clip(c.label, 100), value: c.key };
    if (c.desc) o.description = clip(c.desc, 100);
    if (c.emoji) o.emoji = c.emoji;
    return o;
  });
  if (!options.length) return interaction.reply({ content: 'There is no other kind of ticket to escalate to. Add one in /setup > Tickets.', flags: eph });
  let menu;
  try { menu = new StringSelectMenuBuilder().setCustomId('tk:escpick').setPlaceholder('Where should this ticket go?').addOptions(options); menu.toJSON(); }
  catch { menu = new StringSelectMenuBuilder().setCustomId('tk:escpick').setPlaceholder('Where should this ticket go?').addOptions(options.map(({ emoji, ...o }) => { void emoji; return o; })); }
  return interaction.reply({ content: 'Escalate this ticket to…', components: [row(menu)], flags: eph });
}

/** A kind of ticket was picked: ask for the reason (optional), then move it. */
async function escalateReason(interaction, catKey) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.edit')) return interaction.reply({ content: 'Only staff can escalate a ticket.', flags: eph });
  const to = categoryOf(g.st, catKey);
  if (!to) return interaction.update({ content: 'I don\'t know that kind of ticket any more. Press Escalate again.', components: [] });
  return interaction.showModal(new ModalBuilder().setCustomId(`tk:escm:${to.key}`).setTitle(clip(`Escalate to ${to.label}`, 45)).addComponents(row(
    new TextInputBuilder().setCustomId('reason').setLabel('Why is it being escalated?').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500))));
}

/** /ticket reply: post one of the saved replies. */
async function sayReply(interaction, key) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.claim')) return interaction.reply({ content: 'Only staff can send saved replies.', flags: eph });
  const r = g.st.replies.find(x => x.key === key || x.name.toLowerCase() === String(key).toLowerCase());
  if (!r) return interaction.reply({ content: 'I don\'t have a saved reply with that name. Staff can add them in /setup, Tickets.', flags: eph });
  const opener = await interaction.guild.members.fetch(g.t.user_id).catch(() => null);
  const text = fill(r.text, { user: `<@${g.t.user_id}>`, category: g.cat?.label || '', number: String(g.t.number).padStart(4, '0'), server: interaction.guild.name, id: String(g.t.number), staff: `${interaction.member}` });
  await interaction.reply({ content: `Sent **${r.name}**.`, flags: eph });
  await interaction.channel.send({ content: `${clip(text, 1800)}\n-# ${interaction.member.displayName} · ${r.name}`, allowedMentions: { users: opener ? [opener.id] : [] } }).catch(() => {});
  if (!g.t.staff_replied_at) await database.run('UPDATE tickets SET staff_replied_at = ? WHERE id = ?', [Date.now(), g.t.id]);
  return true;
}

/** /ticket add and /ticket remove with a role. */
async function peopleRole(interaction, mode, role) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.people')) return interaction.reply({ content: 'Only staff can do that.', flags: eph });
  if (g.t.status !== 'open') return interaction.reply({ content: 'This ticket is closed.', flags: eph });
  if (g.t.thread) return interaction.reply({ content: 'A ticket thread can\'t take a whole role. Add the people one by one.', flags: eph });
  if (role.id === interaction.guild.id) return interaction.reply({ content: 'I won\'t add everyone to a ticket.', flags: eph });
  const ch = interaction.channel, added = safeJson(g.t.added);
  if (mode === 'add') {
    await ch.permissionOverwrites.edit(role.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true }).catch(() => {});
    if (!added.includes(role.id)) added.push(role.id);
  } else {
    await ch.permissionOverwrites.delete(role.id).catch(() => {});
    added.splice(0, added.length, ...added.filter(id => id !== role.id));
  }
  await database.run('UPDATE tickets SET added = ? WHERE id = ?', [JSON.stringify(added), g.t.id]);
  await ch.send({ content: `${role} was ${mode === 'add' ? 'added' : 'removed'} by ${interaction.member}.`, allowedMentions: { parse: [] } }).catch(() => {});
  await logEvent(interaction.guild, g.st, 'added', { ticket: g.t, text: `${interaction.member} ${mode === 'add' ? 'added' : 'removed'} ${role} ${mode === 'add' ? 'to' : 'from'} <#${g.t.channel_id}>.`, colour: mode === 'add' ? 0x5865F2 : 0xFAA61A });
  return interaction.reply({ content: 'Done.', flags: eph });
}

/** /panel */
async function postPanelFor(interaction, panelId) {
  const st = settings(interaction.guild.id);
  const panel = panelOf(st, panelId);
  if (!panel) return interaction.reply({ content: 'I don\'t know that panel. Pick one from the list, or make one in /setup, Tickets.', flags: eph });
  await interaction.deferReply({ flags: eph });
  const r = await postPanel(interaction.guild, panel.id);
  return interaction.editReply({ content: r.ok ? `Posted in <#${panel.channelId}>: ${r.message.url}` : `⚠️ ${r.text}` });
}

// ---------- automatic replies ----------
const asked = require('./expiry').track('tickets.autoreplies', new Map(), { max: 5000, stale: (v, _k, now) => now - (v.at || 0) > 6 * 3_600_000 });
const plain = (t) => ` ${String(t || '').toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim()} `;
/** Does the message contain one of the rule's words or phrases (whole words, not part of another word)? */
const hits = (rule, text) => { const hay = plain(text); return (rule.words || []).some(w => { const n = plain(w); return n.trim() && hay.includes(n); }); };
const AUTO_BUTTONS = { solved: 'That solved it, close the ticket', person: 'I still need a person' };

async function autoReply(message, t, st, cat) {
  const rules = (cat?.autoReplies || []).filter(r => r?.text && (r.words || []).length);
  if (!rules.length || t.status !== 'open' || message.author.id !== t.user_id) return;
  if (cat.autoStop !== false && t.staff_replied_at) return;
  const rule = rules.find(r => hits(r, message.content));
  if (!rule) return;
  const mark = `${message.channelId}:${rule.key}`, seen = asked.get(mark), now = Date.now();
  if (seen && (rule.once !== false || now - seen.at < (Number(rule.gapMin) || 10) * 60_000)) return;
  const recent = asked.get(`${message.channelId}:*`);
  if (recent && now - recent.at < 15_000) return;   // never more than one automatic reply every 15 seconds in a ticket
  asked.set(mark, { at: now }); asked.set(`${message.channelId}:*`, { at: now });
  const vars = { user: message.member?.displayName || message.author.username, category: cat.label, number: String(t.number).padStart(4, '0'), server: message.guild.name, id: String(t.number), staff: staffRolesFor(st, cat).map(id => `<@&${id}>`).join(' ') };
  await message.channel.send({ ...autoReplyView(message.guild, st, cat, rule, vars).send, allowedMentions: { parse: [] } }).catch(err => log('WARN', 'Ticket automatic reply not sent', { guild: message.guild.name, err }));
}

/** The message an automatic reply is sent as (also used for the preview in /setup). */
function autoReplyView(guild, st, cat, rule, vars) {
  const rows = rule.buttons === false ? [] : [row(
    new ButtonBuilder().setCustomId('tk:ars').setLabel(AUTO_BUTTONS.solved).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('tk:arh').setLabel(AUTO_BUTTONS.person).setStyle(ButtonStyle.Secondary))];
  const w = cat.welcome || {};
  return looks.render({ title: rule.title || rule.name || 'Automatic reply', blocks: [{ type: 'text', value: fill(rule.text, vars) }], rows, footer: 'Automatic reply. A team member will still read this ticket.' },
    { style: w.format || st.welcomeFormat || 'container', banner: false, colour: Number.isInteger(w.colour) ? w.colour : 0x5865F2 }, guild);
}

async function autoSolved(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.may('tickets.close') && !(g.owner && g.st.creatorClose)) return interaction.reply({ content: 'Only the person who opened this ticket can say that.', flags: eph });
  if (g.t.status !== 'open') return interaction.reply({ content: 'This ticket is already closed.', flags: eph });
  await interaction.deferReply({ flags: eph });
  return closeTicket(interaction, g, 'Solved by an automatic reply');
}

async function autoPerson(interaction) {
  const g = await guard(interaction); if (!g) return true;
  if (!g.owner && !g.staff) return interaction.reply({ content: 'Only the person who opened this ticket can ask for that.', flags: eph });
  const roles = staffRolesFor(g.st, g.cat);
  await interaction.update({ components: [] }).catch(() => {});
  await interaction.channel.send({ content: `${roles.map(id => `<@&${id}>`).join(' ')} <@${g.t.user_id}> still needs a person for this ticket.`.trim(), allowedMentions: { roles, users: [g.t.user_id] } }).catch(() => {});
  return true;
}

async function handle(interaction) {
  const id = interaction.customId;
  if (!id?.startsWith('tk:')) return false;
  const [, action, a, b] = id.split(':');
  if (action === 'rate') { try { await rate(interaction, a, b); } catch (err) { log('ERROR', 'Ticket rating failed', { err }); } return true; }
  if (!interaction.guild) return false;
  try {
    if (action === 'open') { await start(interaction, a, b); return true; }
    if (action === 'menu' && interaction.isStringSelectMenu()) { await start(interaction, a, interaction.values[0]); return true; }
    if (action === 'fm' && interaction.isModalSubmit()) { await formPart(interaction, a, Number(b) || 0); return true; }
    if (action === 'fc') { await formContinue(interaction, a, Number(b) || 0); return true; }
    if (action === 'fr') { await formRetry(interaction, a, Number(b) || 0); return true; }
    if (action === 'hc' || action === 'hn') { await helpContinue(interaction, a, b); return true; }
    if (action === 'ha') { await helpContinue(interaction, a, b, true); return true; }
    if (action === 'hs') { await helpSearch(interaction, a, b); return true; }
    if (action === 'hm' && interaction.isModalSubmit()) { await helpAnswer(interaction, a, b); return true; }
    if (action === 'hy') { await helpSolved(interaction, a); return true; }
    if (action === 'claim') { await claim(interaction); return true; }
    if (action === 'close') { await askClose(interaction); return true; }
    if (action === 'cr') { await reasonForm(interaction); return true; }
    if (action === 'crm') {
      const g = await guard(interaction); if (!g) return true;
      if (!g.may('tickets.close') && !(g.owner && g.st.creatorClose)) { await interaction.reply({ content: 'You can\'t close this ticket.', flags: eph }); return true; }
      await interaction.deferReply({ flags: eph });
      await closeTicket(interaction, g, interaction.fields.getTextInputValue('reason').trim() || null);
      return true;
    }
    if (action === 'cy') {
      const g = await guard(interaction); if (!g) return true;
      if (!g.may('tickets.close') && !(g.owner && g.st.creatorClose)) { await interaction.update({ content: 'You can\'t close this ticket.', components: [] }); return true; }
      await interaction.deferUpdate();
      await closeTicket(interaction, g, null);
      return true;
    }
    if (action === 'cn') { await interaction.update({ content: 'Okay, it stays open.', components: [] }); return true; }
    if (['add', 'remove', 'move'].includes(action)) { await userPicker(interaction, action); return true; }
    if (['addpick', 'removepick', 'movepick'].includes(action)) { await userPicked(interaction, action.replace('pick', '')); return true; }
    if (action === 'rename') { await renameForm(interaction); return true; }
    if (action === 'rnm') { await renameDone(interaction); return true; }
    if (action === 'ask') { await askOpener(interaction); return true; }
    if (action === 'tr') { await transcriptNow(interaction); return true; }
    if (action === 'trfmt' && interaction.isStringSelectMenu()) { await transcriptNow(interaction, interaction.values[0]); return true; }
    if (action === 'esc') { await escalatePicker(interaction); return true; }
    if (action === 'escpick' && interaction.isStringSelectMenu()) { await escalateReason(interaction, interaction.values[0]); return true; }
    if (action === 'escm' && interaction.isModalSubmit()) { await moveCategory(interaction, a, { reason: interaction.fields.getTextInputValue('reason').trim() }); return true; }
    if (action === 'reopen') { await reopen(interaction); return true; }
    if (action === 'del') { await deleteTicket(interaction); return true; }
    if (action === 'ars') { await autoSolved(interaction); return true; }
    if (action === 'arh') { await autoPerson(interaction); return true; }
    if (action === 'mine') { await interaction.reply(await mine(interaction.guild, interaction.user)); return true; }
  } catch (err) {
    log('ERROR', 'Ticket interaction failed', { id, err });
    const msg = { content: '⚠️ Something went wrong with that ticket action. Try again, or tell a server admin.', flags: eph };
    try { if (interaction.deferred || interaction.replied) await interaction.followUp(msg); else await interaction.reply(msg); } catch { /* nothing more can be done */ }
    return true;
  }
  return false;
}

function startTicker(client) {
  loadOpen().catch(err => log('WARN', 'Could not load open tickets', { err }));
  require('./jobs').every('tickets', 60_000, async () => { await pingSweep(client).catch(err => log('WARN', 'Ticket ping sweep failed', { err })); await cleanSweep(client).catch(err => log('WARN', 'Ticket clean-up failed', { err })); });
}

module.exports = {
  BUTTONS, CLOSED_BUTTONS, EVENTS, CLOSE_STYLES, FORMATS, PRESETS, LAYOUTS, COLOURS, STYLE, DEFAULTS, MAX_CATEGORIES, MAX_PANELS, MAX_PANEL_BUTTONS, MAX_FORM_PARTS, MAX_Q,
  settings, save, buttonLook, categoryOf, panelOf, newKey, formsOf, fill, isStaff, staffRolesFor,
  panelMessage, postPanel, panelRows, panelSpec, welcomeMessage, ticketBar, makeTranscript, stats, mine, noteMessage, pingSweep, cleanSweep, logChannelFor, transcriptChannelFor,
  PRIORITIES, autoReplyView, may, guard, claim, unclaim, reopen, deleteTicket, askOpener, transcriptNow, renameTo, setPriority, addNote, showNotes, showInfo, moveCategory, sayReply, peopleRole, postPanelFor, autoReply, hits, notesOf, refreshWelcome,
  timing, escalateMessage, escalatePicker, givenAnswers, helpOf, helpFlush, MAX_HELP_ENTRIES, userPicked, askClose, openFor, handle, startTicker, onChannelDelete, loadOpen, openIds, channelName, drafts,
};
