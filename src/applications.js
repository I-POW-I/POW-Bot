/**
 * Applications: positions members apply for, review posts for staff, and the decision.
 *
 * Settings live in the server's config under `applications` (see DEFAULTS); the applications themselves are rows in the
 * `applications` table. Staff always decide by hand: nothing is accepted or denied automatically.
 *
 * A position asks its questions in one of two ways: a form in the server (five questions to a part, parts chained with a
 * Continue button), or by direct message (any number of questions, one at a time, with a Cancel button and a time limit).
 *
 * customIds (all start with ap:)
 *   ap:start:<panel>:<position> · ap:menu:<panel> · ap:fm:<position>:<part> · ap:fc:<position>:<part>
 *   ap:dmgo:<user> · ap:dmno:<user>                    start or cancel a direct message application
 *   ap:a / ap:d / ap:ar / ap:dr / ap:arm / ap:drm      accept, deny, with a reason (+ the reason forms), each :<id>
 *   ap:h:<id> history · ap:i:<id> open ticket with user · ap:t:<id> discussion thread · ap:full:<id> every answer · ap:wd:<id> withdraw
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  EmbedBuilder, AttachmentBuilder, MessageFlags, PermissionFlagsBits: P,
} = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const database = require('./database');
const looks = require('./ui/looks');
const { log } = require('./logger');
const { sentFrom } = require('./serverButton');
const { stamp } = require('./timezone');
const FQ = require('./formQuestions');

const eph = [MessageFlags.Ephemeral];
const STYLE = { blue: ButtonStyle.Primary, grey: ButtonStyle.Secondary, green: ButtonStyle.Success, red: ButtonStyle.Danger };
const COLOURS = { blue: 'Blue', grey: 'Grey', green: 'Green', red: 'Red' };
const REASON_KINDS = { accept: 'Accept', deny: 'Deny' }, MAX_REASONS = 25;
const MAX_POSITIONS = 25, MAX_PANELS = 10, MAX_PANEL_BUTTONS = 5, MAX_FORM_QUESTIONS = 20, MAX_FORM_PARTS = 5, MAX_DM_QUESTIONS = 50, MAX_BLOCKED = 200;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const clip = (t, n) => { const s = String(t ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/** The buttons on a review post. Each can be switched off, renamed or recoloured. */
const REVIEW = {
  accept:       { label: 'Accept',             style: 'green', on: true,  help: 'Accept the application' },
  deny:         { label: 'Deny',               style: 'red',   on: true,  help: 'Deny the application' },
  acceptReason: { label: 'Accept with reason', style: 'green', on: true,  help: 'Accept and say why. The reason goes to the applicant' },
  denyReason:   { label: 'Deny with reason',   style: 'red',   on: true,  help: 'Deny and say why. The reason goes to the applicant' },
  history:      { label: 'History',            style: 'grey',  on: true,  help: 'Every earlier application from this person in this server' },
  full:         { label: 'All answers',        style: 'grey',  on: true,  help: 'Every answer in full, when the post had to shorten them' },
  interview:    { label: 'Open ticket with user', style: 'blue', on: false, help: 'Open a private ticket with the applicant' },
  discuss:      { label: 'Discuss',            style: 'grey',  on: false, help: 'Start a thread under the post for staff to talk it over' },
};
const EVENTS = { submitted: 'An application comes in', accepted: 'An application is accepted', denied: 'An application is denied', withdrawn: 'An application is withdrawn', expired: 'An application expires', interview: 'A ticket is opened with an applicant' };
const DECIDED = {
  edit:   { label: 'Edit the post', desc: 'The same post turns green or red and says who decided and when' },
  move:   { label: 'Move the post', desc: 'The post moves to your Accepted or Denied channel' },
  delete: { label: 'Delete the post', desc: 'The post is deleted after the delay you choose' },
};
const PRESETS = {
  moderator: { label: 'Moderator', emoji: '🛡️', desc: 'Help keep the server safe', qs: ['How old are you?', 'Why do you want to be a moderator?', 'Have you moderated before? Where?', 'How would you handle two members arguing in chat?', 'How many hours a week can you be online?'] },
  helper:    { label: 'Helper', emoji: '🤝', desc: 'Help members find their way', qs: ['Why do you want to help?', 'How active are you in the server?', 'What would you do if a new member asked a question you do not know?'] },
  host:      { label: 'Event host', emoji: '🎉', desc: 'Run events for the community', qs: ['What kind of events would you run?', 'Have you hosted events before?', 'How often could you host?'] },
};

const DEFAULTS = {
  on: false, staffRoleIds: [], reviewChannelId: null, acceptedChannelId: null, deniedChannelId: null, logChannelId: null,
  decided: 'move', deleteAfterMin: 60, format: 'container', stats: true, blocked: [],
  dm: { submitted: true, accepted: true, declined: true }, interview: { on: false, category: null },
  buttons: {}, events: {}, positions: [], panels: [],
  remind: { afterHours: 0, expireDays: 0, roleIds: [] }, reasons: [],
};

function settings(guildId) {
  const a = getGuildConfig(guildId).applications || {};
  const out = { ...DEFAULTS, ...a, dm: { ...DEFAULTS.dm, ...(a.dm || {}) }, interview: { ...DEFAULTS.interview, ...(a.interview || {}) }, remind: { ...DEFAULTS.remind, ...(a.remind && typeof a.remind === 'object' ? a.remind : {}) } };
  out.remind.afterHours = Math.min(720, Math.max(0, Math.floor(Number(out.remind.afterHours) || 0)));
  out.remind.expireDays = Math.min(365, Math.max(0, Math.floor(Number(out.remind.expireDays) || 0)));
  out.remind.roleIds = Array.isArray(out.remind.roleIds) ? out.remind.roleIds.slice(0, 5) : [];
  out.reasons = (Array.isArray(a.reasons) ? a.reasons : []).filter(r => r?.id && r?.name && r?.text && REASON_KINDS[r.kind]).slice(0, MAX_REASONS);
  out.staffRoleIds = Array.isArray(a.staffRoleIds) ? a.staffRoleIds.slice(0, 10) : [];
  out.positions = Array.isArray(a.positions) ? a.positions : [];
  out.panels = Array.isArray(a.panels) ? a.panels : [];
  out.buttons = a.buttons || {}; out.events = a.events || {};
  out.blocked = Array.isArray(a.blocked) ? a.blocked.filter(b => b?.id).slice(0, MAX_BLOCKED) : [];
  if (!DECIDED[out.decided]) out.decided = 'edit';
  out.deleteAfterMin = Math.min(10080, Math.max(1, Number(out.deleteAfterMin) || 60));
  return out;
}
const save = (guildId, patch) => setGuildConfig(guildId, { applications: { ...(getGuildConfig(guildId).applications || {}), ...patch } });
const eventOn = (st, key) => st.events[key] !== false;
/** Ready to take applications: staff roles, positions, a waiting channel for every position (its own or the server's), and a posted panel. */
function isReady(guild, st) {
  return !!(st.staffRoleIds.length && st.positions.length && st.positions.every(p => channelFor(guild, st, p, 'review')) && st.panels.some(p => p.messageId));
}
/** The channel for a kind of post: the position's own, else the server's. A channel that no longer exists is skipped. kind: review | accepted | denied */
function channelFor(guild, st, pos, kind) {
  for (const id of [pos?.[`${kind}ChannelId`], st[`${kind}ChannelId`]]) { const ch = id && guild.channels.cache.get(id); if (ch?.isTextBased()) return ch; }
  return null;
}
const positionOf = (st, id) => st.positions.find(p => p.id === id) || null;
const panelOf = (st, id) => st.panels.find(p => p.id === id) || null;
const newKey = (list, base) => { const k = String(base).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'position'; let n = 1, key = k; while (list.some(x => x.id === key)) key = `${k}-${++n}`; return key; };

function buttonLook(st, key) {
  const def = REVIEW[key], own = st.buttons[key] || {};
  return { on: own.on == null ? def.on : own.on !== false, label: clip(own.label || def.label, 80), style: STYLE[own.style] ? own.style : def.style, emoji: own.emoji || null };
}
function makeButton(id, look) {
  const b = new ButtonBuilder().setCustomId(id).setLabel(look.label).setStyle(STYLE[look.style]);
  if (look.emoji) { try { b.setEmoji(look.emoji); } catch { /* an emoji Discord does not accept is left out */ } }
  return b;
}

const isStaff = (member, st) => !!member && (member.permissions?.has(P.Administrator) || member.permissions?.has(P.ManageGuild) || st.staffRoleIds.some(id => member.roles?.cache?.has(id)));
/** May this member do this to applications? A bot manager role can allow or block it; otherwise the staff roles and Manage Server decide. */
function may(member, st, key) {
  if (!member) return false;
  if (member.guild?.ownerId === member.id || member.permissions?.has?.(P.Administrator)) return true;
  const d = require('./featureAccess').decision(member.guild?.id, key, member.roles?.cache);
  if (d === 'deny') return false;
  if (d === 'allow') return true;
  return isStaff(member, st);
}
const safeJson = (s) => { try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const questionsOf = (pos) => (Array.isArray(pos.questions) ? pos.questions : []).map(q => FQ.clean(q, 500)).filter(Boolean).slice(0, pos.mode === 'dm' ? MAX_DM_QUESTIONS : MAX_FORM_QUESTIONS);

const LAYOUTS = {
  clean:    { label: 'Clean',     desc: 'A title, one line and the buttons' },
  classic:  { label: 'Classic',   desc: 'A title, text, a list of the positions and the buttons' },
  compact:  { label: 'Compact',   desc: 'One line and the buttons' },
  dropdown: { label: 'Drop-down', desc: 'The same text with a menu instead of buttons' },
};

function panelRows(st, panel, preview = false) {
  const items = (panel.buttons || []).map(b => ({ b, p: positionOf(st, b.position) })).filter(x => x.p);
  if (panel.layout === 'dropdown') {
    const m = new StringSelectMenuBuilder().setCustomId(`ap:menu:${panel.id}`).setPlaceholder(clip(panel.placeholder || 'Choose a position', 150)).setDisabled(preview)
      .addOptions(items.slice(0, 25).map(({ b, p }) => ({ label: clip(b.label || p.label, 100), value: p.id, description: clip(p.desc || '', 100) || undefined, ...(b.emoji || p.emoji ? { emoji: b.emoji || p.emoji } : {}) })));
    return items.length ? [row(m)] : [];
  }
  const per = panel.buttonRows === 2 ? Math.ceil(items.length / 2) : panel.buttonRows === 'stack' ? 1 : MAX_PANEL_BUTTONS;
  const buttons = items.slice(0, MAX_PANEL_BUTTONS).map(({ b, p }) => makeButton(`ap:start:${panel.id}:${p.id}`, { label: b.label || p.label, style: b.colour || 'blue', emoji: b.emoji || p.emoji || null }).setDisabled(preview));
  const rows = [];
  for (let i = 0; i < buttons.length; i += Math.max(1, per)) rows.push(row(...buttons.slice(i, i + Math.max(1, per))));
  return rows.slice(0, 5);
}

function panelMessage(guild, st, panel, preview = false) {
  const items = (panel.buttons || []).map(b => ({ b, p: positionOf(st, b.position) })).filter(x => x.p);
  const text = panel.text ?? 'Press a button below to apply. You will be asked a few questions.';
  const blocks = [];
  if (panel.layout === 'compact') blocks.push({ type: 'text', value: String(text).split('\n')[0] });
  else {
    blocks.push({ type: 'text', value: text });
    if (panel.layout === 'classic' && items.length) blocks.push({ type: 'text', value: items.map(({ b, p }) => `${b.emoji || p.emoji ? `${b.emoji || p.emoji} ` : ''}**${b.label || p.label}**${p.desc ? `: ${p.desc}` : ''}${p.open === false ? ' (closed)' : ''}`).join('\n') });
  }
  const spec = { title: panel.layout === 'compact' ? null : (panel.title ?? 'Applications'), blocks, rows: panelRows(st, panel, preview), footer: panel.footer || undefined, label: guild.name };
  return looks.render(spec, { style: panel.format || 'container', banner: panel.banner === true, colour: Number.isInteger(panel.colour) ? panel.colour : 0x5865F2 }, guild);
}

async function postPanel(guild, panelId) {
  const st = settings(guild.id), panel = panelOf(st, panelId);
  if (!panel) return { ok: false, text: 'That panel no longer exists.' };
  if (!(panel.buttons || []).some(b => positionOf(st, b.position))) return { ok: false, text: 'Add at least one position to the panel first.' };
  const channel = guild.channels.cache.get(panel.channelId);
  if (!channel?.isTextBased()) return { ok: false, text: 'Pick the channel the panel goes in first.' };
  const me = channel.permissionsFor(guild.members.me), lacking = ['ViewChannel', 'SendMessages', 'EmbedLinks'].filter(f => !me?.has(P[f]));
  if (lacking.length) return { ok: false, text: `I am missing ${lacking.join(', ')} in ${channel}.` };
  const out = panelMessage(guild, st, panel);
  let message = null;
  if (panel.messageId) {
    const old = await channel.messages.fetch(panel.messageId).catch(() => null);
    if (old && old.author?.id === guild.client.user.id) {
      if (looks.isContainer(old) === out.container) message = await old.edit(out.edit).catch(() => null);
      else await old.delete().catch(() => {});
    }
  }
  if (!message) message = await channel.send(out.send).catch(err => { log('WARN', 'Application panel not posted', { guild: guild.name, err }); return null; });
  if (!message) return { ok: false, text: 'Discord refused the message. Check my permissions in that channel.' };
  save(guild.id, { panels: st.panels.map(p => (p.id === panel.id ? { ...p, messageId: message.id } : p)) });
  return { ok: true, message };
}

const drafts = new Map();     // `${guild}:${user}:${position}` -> { answers, started, panel, expires }
const sessions = new Map();   // user id -> a direct message application in progress
const DRAFT_TTL = 30 * 60_000;
const draftKey = (i, pos) => `${i.guild.id}:${i.user.id}:${pos}`;
const sweepDrafts = () => { const now = Date.now(); for (const [k, v] of drafts) if (v.expires < now) drafts.delete(k); };

async function pendingFor(guildId, userId, position = null) {
  const rows = await database.selectAll(`SELECT * FROM applications WHERE guild_id = ? AND user_id = ? AND status = 'pending'${position ? ' AND position = ?' : ''}`, position ? [guildId, userId, position] : [guildId, userId]);
  return rows;
}

/** May this member apply for this position right now? */
async function canApply(guild, member, st, pos) {
  if (!require('./features').on('applications', guild.id)) return { ok: false, text: 'Applications are switched off here right now.' };
  if (!st.on) return { ok: false, text: 'Applications are switched off in this server right now.' };
  if (pos.open === false) return { ok: false, text: `**${pos.label}** is not taking applications right now.` };
  if (!channelFor(guild, st, pos, 'review')) return { ok: false, text: 'Applications are not fully set up yet. Tell a server admin.' };
  if (st.blocked.some(b => b.id === member.id)) return { ok: false, text: 'You can\'t apply in this server right now.' };
  if (pos.minDays && member.joinedTimestamp && Date.now() - member.joinedTimestamp < pos.minDays * 86_400_000) {
    const left = Math.ceil((pos.minDays * 86_400_000 - (Date.now() - member.joinedTimestamp)) / 86_400_000);
    return { ok: false, text: `You need to be in the server for ${pos.minDays} day${pos.minDays === 1 ? '' : 's'} first. Try again in ${left} day${left === 1 ? '' : 's'}.` };
  }
  if (pos.roleId && member.roles.cache.has(pos.roleId)) return { ok: false, text: `You already have the role for **${pos.label}**.` };
  if (pos.oneOpen !== false && (await pendingFor(guild.id, member.id, pos.id)).length) return { ok: false, text: `You already have a **${pos.label}** application waiting for a decision.` };
  if (pos.cooldownHours) {
    const last = await database.selectOne("SELECT MAX(submitted_at) AS t FROM applications WHERE guild_id = ? AND user_id = ? AND position = ? AND status NOT IN ('withdrawn', 'expired')", [guild.id, member.id, pos.id]);
    const wait = Number(last?.t || 0) + pos.cooldownHours * 3_600_000 - Date.now();
    if (wait > 0) return { ok: false, text: `You can apply for **${pos.label}** again <t:${Math.ceil((Date.now() + wait) / 1000)}:R>.` };
  }
  if (sessions.has(member.id)) return { ok: false, text: 'You are already answering an application by direct message. Finish it or press Cancel there first.' };
  return { ok: true };
}

async function start(interaction, panelId, posId) {
  const st = settings(interaction.guild.id), pos = positionOf(st, posId);
  // a direct message position is answered with a deferral first: checking the person and sending the message can take longer than the three seconds Discord allows
  const dm = pos?.mode === 'dm';
  if (dm) await interaction.deferReply({ flags: eph });
  const say = (content) => (dm ? interaction.editReply({ content }) : interaction.reply({ content, flags: eph }));
  if (!pos) return say('That position was removed. Ask a server admin to repost the panel.');
  const can = await canApply(interaction.guild, interaction.member, st, pos);
  if (!can.ok) return say(`⚠️ ${can.text}`);
  if (!questionsOf(pos).length) return say('⚠️ This position has no questions yet. Tell a server admin.');
  if (dm) return startDm(interaction, st, pos);
  sweepDrafts();
  const qs = questionsOf(pos), first = FQ.nextBatch(qs, [], 0);
  drafts.set(draftKey(interaction, pos.id), { answers: [], qs, items: first.items, next: first.next, n: 0, started: Date.now(), panel: panelId, expires: Date.now() + DRAFT_TTL });
  return interaction.showModal(formModal(pos, qs, first.items, 0));
}

function formModal(pos, qs, items, n, values) {
  return FQ.modal({ customId: `ap:fm:${pos.id}:${n}`, title: FQ.title(pos.label, n, qs), items, values, isLong: q => q.long !== false, longMax: 1000, shortMax: 300 });
}

/** The answers given so far, in question order, leaving out the questions that were not asked. */
const givenAnswers = (d) => d.qs.map((q, i) => (d.answers[i] === null || d.answers[i] === undefined ? null : { q: q.q, a: d.answers[i] })).filter(Boolean);

const tryAgainRow = (posId, n) => row(new ButtonBuilder().setCustomId(`ap:fr:${posId}:${n}`).setLabel('Try again').setStyle(ButtonStyle.Primary));

/**
 * An answer failed a "decline if" rule. The application is saved as denied and posted where decided applications go, with the message the applicant saw,
 * so the team can still see who was turned away and why. It never reaches the waiting list and nobody is pinged. Returns the message for the applicant.
 */
async function autoDecline(guild, member, pos, answers, started, mode, message) {
  const st = settings(guild.id), now = Date.now();
  // someone who keeps sending the same failing answer is told every time, but only the first is posted for the team in an hour
  const lately = await database.selectOne("SELECT id FROM applications WHERE guild_id = ? AND user_id = ? AND position = ? AND status = 'denied' AND decided_by IS NULL AND submitted_at > ?", [guild.id, member.id, pos.id, now - 3_600_000]);
  const saved = lately ? false : await database.run('INSERT INTO applications (guild_id, position, user_id, status, answers, submitted_at, decided_at, reason, mode, took) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [guild.id, pos.id, member.id, 'denied', JSON.stringify(answers), now, now, clip(message, 800), mode, started ? now - started : null]);
  if (saved) {
    try {
      const app = await database.selectOne('SELECT * FROM applications WHERE guild_id = ? AND user_id = ? AND submitted_at = ? ORDER BY id DESC LIMIT 1', [guild.id, member.id, now]);
      const style = pos.decided && DECIDED[pos.decided] ? pos.decided : st.decided;
      const channel = (style === 'move' ? channelFor(guild, st, pos, 'denied') : null) || channelFor(guild, st, pos, 'review');
      if (app && channel) {
        const out = await reviewMessage(guild, st, app, pos, member);
        const posted = await channel.send({ ...out.send, allowedMentions: { parse: [] } }).catch(err => { log('WARN', 'Declined application post failed', { guild: guild.name, err }); return null; });
        if (posted) await database.run('UPDATE applications SET review_channel_id = ?, review_message_id = ? WHERE id = ?', [channel.id, posted.id, app.id]);
      }
      await logEvent(guild, st, 'denied', { text: `${member} was declined automatically for **${pos.label}** (application ${app?.id}).\n**Message the applicant saw:** ${clip(message, 600)}`, colour: 0xED4245 });
    } catch (err) { log('WARN', 'Declined application not recorded', { guild: guild.name, err }); }
  }
  return `Your **${pos.label}** application was declined. ${message}`;
}

async function formPart(interaction, posId, n) {
  const st = settings(interaction.guild.id), pos = positionOf(st, posId);
  const d = drafts.get(draftKey(interaction, posId));
  if (!pos || !d || d.expires < Date.now() || d.n !== n) return interaction.reply({ content: 'That form expired. Press the button on the panel again.', flags: eph });
  const values = FQ.read(interaction, d.items);
  d.expires = Date.now() + DRAFT_TTL;
  const bad = FQ.checkBatch(d.items, values);
  if (bad.length) {
    d.retry = values;
    return interaction.reply({ content: `⚠️ Some answers need a change:\n${bad.map(b => `• ${b.text}`).join('\n')}\n\nPress **Try again** and your answers will still be there.`, components: [tryAgainRow(posId, n)], flags: eph });
  }
  const no = FQ.firstDecline(d.items, values);
  d.retry = null;
  d.items.forEach(({ i }, j) => { d.answers[i] = values[j]; });
  if (no) {
    await interaction.deferReply({ flags: eph });
    drafts.delete(draftKey(interaction, posId));
    return interaction.editReply({ content: await autoDecline(interaction.guild, interaction.member, pos, givenAnswers(d), d.started, 'form', no) });
  }
  const more = FQ.nextBatch(d.qs, d.answers, d.next);
  for (const i of more.skipped) d.answers[i] = null;
  if (more.items.length) {
    d.items = more.items; d.next = more.next; d.n = n + 1;
    return interaction.reply({ content: `Part ${n + 1} saved. Press Continue for the next questions.`, components: [row(new ButtonBuilder().setCustomId(`ap:fc:${posId}:${n + 1}`).setLabel('Continue').setStyle(ButtonStyle.Primary))], flags: eph });
  }
  await interaction.deferReply({ flags: eph });
  drafts.delete(draftKey(interaction, posId));
  const can = await canApply(interaction.guild, interaction.member, st, pos);
  if (!can.ok) return interaction.editReply({ content: `⚠️ ${can.text}` });
  const r = await submit(interaction.guild, interaction.member, pos, givenAnswers(d), d.started, 'form');
  return interaction.editReply({ content: r.ok ? `Your **${pos.label}** application was sent. You will hear back by direct message.` : `⚠️ ${r.text}` });
}

async function formContinue(interaction, posId, n) {
  const st = settings(interaction.guild.id), pos = positionOf(st, posId);
  const d = drafts.get(draftKey(interaction, posId));
  if (!pos || !d || d.expires < Date.now() || d.n !== n) return interaction.update({ content: 'That form expired. Press the button on the panel again.', components: [] });
  return interaction.showModal(formModal(pos, d.qs, d.items, n));
}

/** Reopens the window with the answers that were given, after one did not pass its check. */
async function formRetry(interaction, posId, n) {
  const st = settings(interaction.guild.id), pos = positionOf(st, posId);
  const d = drafts.get(draftKey(interaction, posId));
  if (!pos || !d || d.expires < Date.now() || d.n !== n) return interaction.update({ content: 'That form expired. Press the button on the panel again.', components: [] });
  return interaction.showModal(formModal(pos, d.qs, d.items, n, d.retry || []));
}

async function startDm(interaction, st, pos) {
  const limit = pos.timeLimitMin || 180, n = questionsOf(pos).length;
  const intro = new EmbedBuilder().setColor(0x5865F2).setTitle(`${pos.label} application`)
    .setDescription(clip(`You are applying in **${interaction.guild.name}**. I will ask ${questionsOf(pos).some(q => q.cond) ? 'up to ' : ''}${n} question${n === 1 ? '' : 's'}, one at a time. Answer each one with a message. You have ${limit >= 60 ? `${limit / 60} hour${limit === 60 ? '' : 's'}` : `${limit} minutes`} to finish. Say **skip** for a question that is marked optional.`, 3000));
  const sent = await interaction.user.send({ embeds: [intro], components: [row(new ButtonBuilder().setCustomId(`ap:dmgo:${interaction.user.id}:${interaction.guild.id}:${pos.id}`).setLabel('Start').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId(`ap:dmno:${interaction.user.id}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary))] }).catch(() => null);
  if (!sent) return interaction.editReply({ content: '⚠️ I could not send you a direct message. Turn on direct messages from this server (Server menu > Privacy settings), then try again.' });
  return interaction.editReply({ content: 'Check your direct messages. I sent you the questions there.' });
}

async function dmGo(interaction, userId, guildId, posId) {
  if (interaction.user.id !== userId) return interaction.reply({ content: 'This is not your application.', flags: eph });
  const guild = interaction.client.guilds.cache.get(guildId), st = guild ? settings(guild.id) : null, pos = st ? positionOf(st, posId) : null;
  if (!pos) return interaction.update({ content: 'That position is gone.', embeds: [], components: [] });
  if (sessions.has(userId)) return interaction.reply({ content: 'You are already answering an application.', flags: eph });
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return interaction.update({ content: 'You are no longer in that server.', embeds: [], components: [] });
  const can = await canApply(guild, member, st, pos);
  if (!can.ok && !/already answering/.test(can.text)) return interaction.update({ content: `⚠️ ${can.text}`, embeds: [], components: [] });
  await interaction.update({ components: [] });
  runSession(interaction.user, guild, pos).catch(err => log('ERROR', 'Application session failed', { err }));
  return true;
}

async function dmNo(interaction, userId) {
  if (interaction.user.id !== userId) return interaction.reply({ content: 'This is not your application.', flags: eph });
  const s = sessions.get(userId);
  if (s) { s.cancelled = true; s.collector?.stop('cancel'); }
  return interaction.update({ content: 'Application cancelled. Nothing was sent.', embeds: [], components: [] });
}

async function runSession(user, guild, pos) {
  const qs = questionsOf(pos), session = { cancelled: false, collector: null, guildId: guild.id };
  const limit = (pos.timeLimitMin || 180) * 60_000, started = Date.now(), deadline = started + limit;
  sessions.set(user.id, session);
  const answers = [];
  try {
    const dm = await user.createDM();
    const conditional = qs.some(q => q.cond), cancel = () => new ButtonBuilder().setCustomId(`ap:dmno:${user.id}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary);
    const given = [];   // by question number; null when the question was left out because of an earlier answer
    let asked = 0;
    for (let i = 0; i < qs.length; i++) {
      if (session.cancelled) return;
      const q = qs[i];
      if (q.cond && !FQ.condMet(q.cond, given[q.cond.q - 1])) { given[i] = null; continue; }
      asked++;
      const head = `**Question ${asked}${conditional ? '' : ` of ${qs.length}`}**${q.optional ? (q.options ? ' (optional)' : ' (optional, say **skip** to pass)') : ''}`;
      let a;
      for (;;) {   // asks again until the answer passes its check
        const prompt = clip(`${head}\n${q.q}${q.options ? (q.type === 'multi' ? '\nPick one or more from the menu.' : '\nPick one from the menu.') : ''}`, 1900);
        let components = [row(cancel())];
        if (q.options) {
          const menu = new StringSelectMenuBuilder().setCustomId(`ap:dmsel:${user.id}:${i}`).setPlaceholder(q.type === 'multi' ? 'Choose one or more' : 'Choose one')
            .setMinValues(1).setMaxValues(q.type === 'multi' ? q.options.length : 1).addOptions(q.options.map(o => ({ label: o, value: o })));
          components = [row(menu), row(...(q.optional ? [new ButtonBuilder().setCustomId(`ap:dmskip:${user.id}:${i}`).setLabel('Skip').setStyle(ButtonStyle.Secondary)] : []), cancel())];
        }
        await dm.send({ content: prompt, components });
        const reply = await new Promise((resolve) => {
          const left = deadline - Date.now();
          if (left <= 0) return resolve(null);
          if (q.options) {
            session.collector = dm.createMessageComponentCollector({ filter: c => c.user.id === user.id && /^ap:dm(sel|skip):/.test(c.customId), max: 1, time: left });
            session.collector.on('collect', c => { c.update({ content: `${prompt}\n**Your answer:** ${c.isStringSelectMenu() ? c.values.join(', ') : 'skipped'}`, components: [] }).catch(() => {}); });
          } else session.collector = dm.createMessageCollector({ filter: m => m.author.id === user.id, max: 1, time: left });
          session.collector.on('end', (c, why) => resolve(why === 'limit' ? c.first() : null));
        });
        if (session.cancelled) return;
        if (!reply) { await dm.send('Time ran out, so the application was cancelled. Press the button in the server to start again.').catch(() => {}); return; }
        if (q.options) a = reply.isStringSelectMenu() ? reply.values.filter(v => q.options.includes(v)).join(', ') : '';
        else {
          const files = [...reply.attachments.values()].map(x => x.url).join('\n');
          a = [reply.content, files].filter(Boolean).join('\n').trim();
          if (!a) a = q.optional ? '' : '(no text)';
          if (q.optional && a.toLowerCase() === 'skip') a = '';
          a = clip(a, 1500);
        }
        const wrong = FQ.problem(q, a);
        if (!wrong) break;
        await dm.send(`⚠️ This answer ${wrong}. Please answer again.`).catch(() => {});
      }
      const no = FQ.declined(q, a);
      given[i] = a;
      answers.push({ q: q.q, a });
      if (no) {
        const member = await guild.members.fetch(user.id).catch(() => null);
        const said = member ? await autoDecline(guild, member, positionOf(settings(guild.id), pos.id) || pos, answers, started, 'dm', no) : `Your **${pos.label}** application was declined. ${no}`;
        await dm.send({ content: said }).catch(() => {});
        return;
      }
    }
    const st = settings(guild.id), fresh = positionOf(st, pos.id) || pos, member = await guild.members.fetch(user.id).catch(() => null);
    if (!member) { await dm.send('You are no longer in that server, so the application was not sent.').catch(() => {}); return; }
    const can = await canApply(guild, member, st, fresh);
    if (!can.ok && !/already answering/.test(can.text)) { await dm.send(`⚠️ ${can.text}`).catch(() => {}); return; }
    const r = await submit(guild, member, fresh, answers, started, 'dm', { skipDm: true });
    await dm.send(r.ok ? { content: `Thanks. Your **${pos.label}** application was sent to the team of **${guild.name}**. You will hear back here.`, components: [...sentFrom(guild), ...(r.withdraw ? [r.withdraw] : [])].slice(0, 5) } : { content: `⚠️ ${r.text}` }).catch(() => {});
  } finally { sessions.delete(user.id); }
}

const locks = new Map();
function submit(...args) {
  const guild = args[0], prev = locks.get(guild.id) || Promise.resolve();
  const run = prev.then(() => doSubmit(...args)).catch(err => { log('ERROR', 'Application not saved', { err }); return { ok: false, text: 'Something went wrong sending your application. Try again in a moment.' }; });
  locks.set(guild.id, run.finally(() => { if (locks.get(guild.id) === run) locks.delete(guild.id); }));
  return run;
}

async function doSubmit(guild, member, pos, answers, started, mode, { skipDm = false } = {}) {
  const st = settings(guild.id);
  if (pos.oneOpen !== false && (await pendingFor(guild.id, member.id, pos.id)).length) return { ok: false, text: `You already have a **${pos.label}** application waiting.` };
  const now = Date.now();
  const took = started ? now - started : null;
  const saved = await database.run('INSERT INTO applications (guild_id, position, user_id, status, answers, submitted_at, mode, took) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [guild.id, pos.id, member.id, 'pending', JSON.stringify(answers), now, mode, took]);
  if (!saved) return { ok: false, text: 'I could not save your application. Try again in a moment.' };
  const app = await database.selectOne('SELECT * FROM applications WHERE guild_id = ? AND user_id = ? AND submitted_at = ? ORDER BY id DESC LIMIT 1', [guild.id, member.id, now]);
  const review = channelFor(guild, st, pos, 'review');
  const out = await reviewMessage(guild, st, app, pos, member);
  const pings = (pos.pingRoleIds || []).filter(id => guild.roles.cache.has(id));
  const payload = { ...out.send, ...(!out.container && pings.length ? { content: pings.map(id => `<@&${id}>`).join(' ') } : {}), allowedMentions: { roles: pings, users: [] } };
  const message = await review.send(payload).catch(err => { log('WARN', 'Application review post failed', { guild: guild.name, err }); return null; });
  if (!message) { await database.run('DELETE FROM applications WHERE id = ?', [app.id]); return { ok: false, text: 'The team could not be reached. Tell a server admin that I cannot post in the review channel.' }; }
  let thread = null;
  if (pos.thread) thread = await message.startThread({ name: clip(`${pos.label}: ${member.displayName}`, 100), autoArchiveDuration: 1440 }).catch(() => null);
  await database.run('UPDATE applications SET review_channel_id = ?, review_message_id = ?, thread_id = ? WHERE id = ?', [review.id, message.id, thread?.id || null, app.id]);
  if (thread && pings.length) await thread.send({ content: pings.map(id => `<@&${id}>`).join(' '), allowedMentions: { roles: pings } }).catch(() => {});
  await logEvent(guild, st, 'submitted', { text: `${member} applied for **${pos.label}** (application ${app.id}).`, colour: 0x5865F2 });
  let withdraw = null;
  if (pos.withdraw !== false) withdraw = row(new ButtonBuilder().setCustomId(`ap:wd:${app.id}`).setLabel('Withdraw').setStyle(ButtonStyle.Secondary));
  if (!skipDm && st.dm.submitted) member.send({ content: `Your **${pos.label}** application in **${guild.name}** was received. You will hear back here.`, components: [...sentFrom(guild), ...(withdraw ? [withdraw] : [])] }).catch(() => {});
  return { ok: true, app, withdraw: skipDm ? withdraw : null };
}

/** Each answer in a block of its own, so the post is easy to read. A long form shares its answers between a few blocks so the post still fits in one message. */
function answerBlocks(answers, budget = 2800) {
  if (!answers.length) return [{ type: 'section', name: 'Answers', value: '*none*' }];
  const per = Math.max(100, Math.floor(budget / answers.length) - 40), value = (a) => (a.a ? clip(a.a, per) : '*skipped*');
  if (answers.length <= 12) return answers.map(a => ({ type: 'section', name: clip(a.q, 200), value: value(a) }));
  const size = Math.ceil(answers.length / 12), out = [];
  for (let i = 0; i < answers.length; i += size) out.push({ type: 'entries', items: answers.slice(i, i + size).map(a => ({ name: clip(a.q, 200), value: value(a) })) });
  return out;
}

function reviewBar(st, app) {
  const keys = Object.keys(REVIEW).filter(k => buttonLook(st, k).on);
  const code = { accept: 'a', deny: 'd', acceptReason: 'ar', denyReason: 'dr', history: 'h', full: 'full', interview: 'i', discuss: 't' };
  const decided = app.status !== 'pending';
  const use = keys.filter(k => !decided || ['history', 'full', 'discuss'].includes(k));
  const buttons = use.map(k => makeButton(`ap:${code[k]}:${app.id}`, buttonLook(st, k)));
  const rows = [];
  for (let i = 0; i < buttons.length; i += 4) rows.push(row(...buttons.slice(i, i + 4)));
  return rows.slice(0, 5);
}

async function pastCount(guildId, userId, excludeId) {
  return Number((await database.selectOne('SELECT COUNT(*) AS n FROM applications WHERE guild_id = ? AND user_id = ? AND id != ?', [guildId, userId, excludeId]))?.n || 0);
}

async function reviewMessage(guild, st, app, pos, member) {
  const took = Number(app.took) || null, answers = safeJson(app.answers), decided = app.status !== 'pending';
  const who = member?.user?.tag || `<@${app.user_id}>`;
  const lines = [`<@${app.user_id}> (${who})`];
  if (st.stats) {
    const past = await pastCount(guild.id, app.user_id, app.id);
    lines.push([
      member?.joinedTimestamp ? `Joined ${stamp(guild.id, member.joinedTimestamp).split(',')[0]}` : null,
      member?.user?.createdTimestamp ? `Account made ${stamp(guild.id, member.user.createdTimestamp).split(',')[0]}` : null,
      `${past} earlier application${past === 1 ? '' : 's'}`,
      took ? `Took ${took >= 3_600_000 ? `${Math.round(took / 360_000) / 10} hours` : `${Math.max(1, Math.round(took / 60_000))} minutes`}` : null,
      decided ? `Application ${app.id}` : null,
    ].filter(Boolean).join(' · '));
  }
  const blocks = [{ type: 'text', value: lines.join('\n') }, ...answerBlocks(answers)];
  if (decided) {
    const auto = app.status === 'denied' && !app.decided_by;
    const word = auto ? 'Declined automatically' : { accepted: 'Accepted', denied: 'Denied', withdrawn: 'Withdrawn', expired: 'Expired' }[app.status] || app.status;
    blocks.push({ type: 'text', value: `**${word}** ${auto ? 'by a rule of this position' : app.status === 'withdrawn' ? 'by the applicant' : app.status === 'expired' ? 'with no decision' : `by <@${app.decided_by}>`} on ${stamp(guild.id, app.decided_at || Date.now())}${app.reason ? `\n**${auto ? 'Message the applicant saw' : 'Reason'}:** ${clip(app.reason, 600)}` : ''}` });
  }
  const colour = { accepted: 0x57F287, denied: 0xED4245, withdrawn: 0x95A5A6, expired: 0x95A5A6 }[app.status] ?? 0x5865F2;
  return looks.render({ title: `${pos?.label || app.position} application`, hint: decided ? null : `Application ${app.id}`, blocks, rows: reviewBar(st, app), label: guild.name }, { style: st.format || 'container', banner: false, colour }, guild);
}

const appOf = (id) => database.selectOne('SELECT * FROM applications WHERE id = ?', [Number(id)]);
/** Answers a staff member privately, whether Discord has been answered already or not. */
const tell = (interaction, payload) => (interaction.deferred || interaction.replied ? interaction.followUp(payload) : interaction.reply(payload));

async function loadFor(interaction, id, key = 'apps.review') {
  const app = await appOf(id);
  if (!app || app.guild_id !== interaction.guild.id) { await tell(interaction, { content: 'That application no longer exists.', flags: eph }); return null; }
  const st = settings(interaction.guild.id);
  if (!may(interaction.member, st, key)) { await tell(interaction, { content: 'Only the application staff can do that.', flags: eph }); return null; }
  return { app, st, pos: positionOf(st, app.position) || { id: app.position, label: app.position } };
}

function reasonModal(kind, id, prefill = '') {
  const input = new TextInputBuilder().setCustomId('reason').setLabel('Reason (the applicant sees this)').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(800);
  if (prefill) input.setValue(clip(prefill, 800));
  return new ModalBuilder().setCustomId(`ap:${kind}m:${id}`).setTitle(kind === 'ar' ? 'Accept with a reason' : 'Deny with a reason').addComponents(row(input));
}

/** Accept or deny. `reply` is how to answer the staff member; the status change is atomic, so two people pressing at once decide once. */
async function decide(interaction, id, status, reason = null) {
  await interaction.deferUpdate().catch(() => {});          // answer Discord first: the lookups and role changes below can take longer than its 3 seconds
  const g = await loadFor(interaction, id); if (!g) return true;
  const { app, st, pos } = g, guild = interaction.guild;
  if (app.status !== 'pending') return tell(interaction, { content: `This application was already ${app.status}.`, flags: eph });
  const member = await guild.members.fetch(app.user_id).catch(() => null);
  const give = status === 'accepted' ? pos.roleId : pos.denyRoleId;
  const take = status === 'accepted' ? (pos.removeRoleIds || []).filter(id => guild.roles.cache.has(id)) : [];
  if (give) {
    const role = guild.roles.cache.get(give);
    const refused = role ? require('./roleGuard').refusal(guild, role) : 'The role for this position was deleted. Pick another in /setup > Applications.';
    if (refused) return tell(interaction, { content: `⚠️ ${refused}`, flags: eph });
  }
  for (const id of take) {
    const role = guild.roles.cache.get(id);
    if (role.managed || role.editable === false) return tell(interaction, { content: `⚠️ I can't take away ${role}: it is above my own role, or I am missing Manage Roles. Move my role higher in Server Settings > Roles.`, flags: eph });
  }
  const changed = await database.run("UPDATE applications SET status = ?, decided_by = ?, decided_at = ?, reason = ? WHERE id = ? AND status = 'pending'", [status, interaction.user.id, Date.now(), reason ? clip(reason, 800) : null, app.id]);
  if (!changed) return tell(interaction, { content: 'Someone else just decided this application.', flags: eph });
  const done = await appOf(app.id);
  let note = '';
  if (member) {
    const why = `Application ${app.id} ${status} by ${interaction.user.tag}`;
    if (give && !await member.roles.add(give, why).then(() => true).catch(() => false)) note += '\n⚠️ I could not give the role. Check that my role is above it and that I have Manage Roles.';
    if (take.length && !await member.roles.remove(take, why).then(() => true).catch(() => false)) note += '\n⚠️ I could not take away a role. Check that my role is above it and that I have Manage Roles.';
  } else if (give || take.length) note = '\nThe applicant has left the server, so no roles were changed.';
  await placeDecided(guild, st, done, pos, member);
  const wants = status === 'accepted' ? st.dm.accepted : st.dm.declined;
  if (wants) {
    const user = member?.user || await interaction.client.users.fetch(app.user_id).catch(() => null);
    const e = new EmbedBuilder().setColor(status === 'accepted' ? 0x57F287 : 0xED4245).setTitle(`Your ${pos.label} application was ${status === 'accepted' ? 'accepted' : 'declined'}`)
      .setDescription(clip(`${status === 'accepted' ? `Congratulations. The team of **${guild.name}** accepted your application.${pos.roleId && member ? ' Your new role has been added.' : ''}` : `The team of **${guild.name}** decided not to go ahead this time.`}${reason ? `\n\n**Reason:** ${clip(reason, 800)}` : ''}`, 3000));
    await user?.send({ embeds: [e], components: sentFrom(guild) }).catch(() => {});
  }
  await logEvent(guild, st, status === 'accepted' ? 'accepted' : 'denied', { text: `${interaction.member} ${status} application ${app.id} from <@${app.user_id}> for **${pos.label}**.${reason ? `\n**Reason:** ${clip(reason, 600)}` : ''}${note}`, colour: status === 'accepted' ? 0x57F287 : 0xED4245 });
  if (note) await interaction.followUp({ content: note.trim(), flags: eph }).catch(() => {});
  return true;
}

/** Show the outcome on the review post: edit it, move it to the Accepted or Denied channel, or leave it for the delete sweep. */
async function placeDecided(guild, st, app, pos, member) {
  const style = pos.decided && DECIDED[pos.decided] ? pos.decided : st.decided;
  const channel = guild.channels.cache.get(app.review_channel_id);
  if (!channel?.isTextBased() || !app.review_message_id) return;
  const old = await channel.messages.fetch(app.review_message_id).catch(() => null);
  const out = await reviewMessage(guild, st, app, pos, member);
  if (style === 'move') {
    const target = app.status === 'accepted' ? channelFor(guild, st, pos, 'accepted') : app.status === 'denied' ? channelFor(guild, st, pos, 'denied') : null;
    if (target && target.id !== channel.id) {
      const moved = await target.send({ ...out.send, allowedMentions: { parse: [] } }).catch(() => null);
      if (moved) { await database.run('UPDATE applications SET review_channel_id = ?, review_message_id = ? WHERE id = ?', [target.id, moved.id, app.id]); await old?.delete().catch(() => {}); return; }
    }
  }
  if (!old) return;
  if (looks.isContainer(old) === out.container) await old.edit({ ...out.edit, allowedMentions: { parse: [] } }).catch(() => {});
  else { const fresh = await channel.send({ ...out.send, allowedMentions: { parse: [] } }).catch(() => null); if (fresh) { await database.run('UPDATE applications SET review_message_id = ? WHERE id = ?', [fresh.id, app.id]); await old.delete().catch(() => {}); } }
}

async function withdraw(interaction, id) {
  const app = await appOf(id);
  if (!app || app.user_id !== interaction.user.id) return interaction.reply({ content: 'That application can\'t be withdrawn.', flags: eph });
  const changed = await database.run("UPDATE applications SET status = 'withdrawn', decided_at = ? WHERE id = ? AND status = 'pending'", [Date.now(), app.id]);
  if (!changed) return interaction.update({ content: 'This application was already decided.', components: [] });
  await interaction.update({ content: 'Your application was withdrawn.', embeds: [], components: [] }).catch(() => {});
  const guild = interaction.client.guilds.cache.get(app.guild_id);
  if (guild) {
    const st = settings(guild.id), pos = positionOf(st, app.position) || { id: app.position, label: app.position }, member = await guild.members.fetch(app.user_id).catch(() => null);
    await placeDecided(guild, st, await appOf(app.id), pos, member);
    await logEvent(guild, st, 'withdrawn', { text: `<@${app.user_id}> withdrew application ${app.id} for **${pos.label}**.`, colour: 0x95A5A6 });
  }
  return true;
}

async function history(interaction, id) {
  const g = await loadFor(interaction, id, 'apps.history'); if (!g) return true;
  const rows = await database.selectAll('SELECT * FROM applications WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 15', [interaction.guild.id, g.app.user_id]);
  const e = new EmbedBuilder().setColor(0x5865F2).setAuthor({ name: 'Applications · History' }).setTitle('Earlier applications')
    .setDescription(rows.map(r => `**${r.id}** · ${positionOf(g.st, r.position)?.label || r.position} · ${r.status} · ${stamp(interaction.guild.id, r.submitted_at).split(',')[0]}${r.reason ? `\n> ${clip(r.reason, 120)}` : ''}`).join('\n') || 'None.');
  return interaction.reply({ embeds: [e], flags: eph, allowedMentions: { parse: [] } });
}

async function fullAnswers(interaction, id) {
  const g = await loadFor(interaction, id); if (!g) return true;
  const text = safeJson(g.app.answers).map(a => `${a.q}\n${a.a || '(skipped)'}`).join('\n\n');
  if (text.length <= 1800) return interaction.reply({ content: `**Application ${g.app.id}**\n${text}`, flags: eph, allowedMentions: { parse: [] } });
  return interaction.reply({ content: `Application ${g.app.id}`, files: [new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: `application-${g.app.id}.txt` })], flags: eph });
}

async function discuss(interaction, id) {
  const g = await loadFor(interaction, id); if (!g) return true;
  if (g.app.thread_id) { const t = interaction.guild.channels.cache.get(g.app.thread_id) || await interaction.guild.channels.fetch(g.app.thread_id).catch(() => null); if (t) return interaction.reply({ content: `The discussion is here: ${t}`, flags: eph }); }
  const msg = interaction.message;
  const t = await msg.startThread({ name: clip(`${g.pos.label}: ${g.app.user_id}`, 100), autoArchiveDuration: 1440 }).catch(() => null);
  if (!t) return interaction.reply({ content: '⚠️ I could not start a thread here. I need Create Public Threads in the review channel.', flags: eph });
  await database.run('UPDATE applications SET thread_id = ? WHERE id = ?', [t.id, g.app.id]);
  return interaction.reply({ content: `Started ${t}.`, flags: eph });
}

async function interview(interaction, id) {
  const g = await loadFor(interaction, id); if (!g) return true;
  const { st, app, pos } = g, guild = interaction.guild, tickets = require('./tickets');
  const tk = tickets.settings(guild.id);
  if (!require('./features').on('tickets', guild.id) || !tk.on) return interaction.reply({ content: '⚠️ This button opens a ticket, and Tickets are switched off. Turn them on in /setup > Tickets first.', flags: eph });
  const member = await guild.members.fetch(app.user_id).catch(() => null);
  if (!member) return interaction.reply({ content: 'The applicant has left the server.', flags: eph });
  const cat = tickets.categoryOf(tk, st.interview.category) || { key: 'interview', label: 'Applicant', emoji: '', desc: '', staffRoleIds: st.staffRoleIds, forms: [], open: true };
  const existing = await database.selectOne("SELECT channel_id FROM tickets WHERE guild_id = ? AND user_id = ? AND category = ? AND status = 'open'", [guild.id, member.id, cat.key]);
  if (existing) return interaction.reply({ content: `A ticket with this applicant is already open: <#${existing.channel_id}>`, flags: eph });
  await interaction.deferReply({ flags: eph });
  const r = await tickets.openFor({ guild, member, cat, host: interaction.channel, answers: [], intro: `Ticket for the ${pos.label} application (${app.id}), opened by ${interaction.user.tag}.` });
  if (!r.ok) return interaction.editReply({ content: `⚠️ ${r.text}` });
  await logEvent(guild, st, 'interview', { text: `${interaction.member} opened a ticket with <@${member.id}> for application ${app.id}: ${r.channel}.`, colour: 0x5865F2 });
  return interaction.editReply({ content: `Ticket opened: ${r.channel}` });
}

// ---------- staff commands (/application) ----------
const when = (guildId, ts) => stamp(guildId, ts).split(',')[0];
const posName = (st, id) => positionOf(st, id)?.label || id;
const jump = (a) => (a.review_channel_id && a.review_message_id ? `https://discord.com/channels/${a.guild_id}/${a.review_channel_id}/${a.review_message_id}` : null);
const embedOf = (title, description, colour = 0x5865F2) => new EmbedBuilder().setColor(colour).setAuthor({ name: 'Applications' }).setTitle(title).setDescription(clip(description, 4000));

async function pendingList(guild, position = null) {
  const st = settings(guild.id);
  const rows = await database.selectAll(`SELECT * FROM applications WHERE guild_id = ? AND status = 'pending'${position ? ' AND position = ?' : ''} ORDER BY id ASC LIMIT 25`, position ? [guild.id, position] : [guild.id]);
  const total = Number((await database.selectOne(`SELECT COUNT(*) AS n FROM applications WHERE guild_id = ? AND status = 'pending'${position ? ' AND position = ?' : ''}`, position ? [guild.id, position] : [guild.id]))?.n || 0);
  const lines = rows.map(a => `**${a.id}** · <@${a.user_id}> · ${posName(st, a.position)} · <t:${Math.floor(a.submitted_at / 1000)}:R>${jump(a) ? ` · [post](${jump(a)})` : ''}`);
  const e = embedOf(position ? `Waiting: ${posName(st, position)}` : 'Waiting for a decision', lines.length ? lines.join('\n') : 'Nothing is waiting.');
  if (total > rows.length) e.setFooter({ text: `Showing the oldest ${rows.length} of ${total}` });
  return { embeds: [e], flags: eph, allowedMentions: { parse: [] } };
}

/** One application with its buttons, only for the person who asked. */
async function reviewOne(interaction, id) {
  const app = await appOf(id);
  if (!app || app.guild_id !== interaction.guild.id) return interaction.reply({ content: `There is no application ${id} in this server.`, flags: eph });
  const st = settings(interaction.guild.id), pos = positionOf(st, app.position) || { id: app.position, label: app.position };
  const member = await interaction.guild.members.fetch(app.user_id).catch(() => null);
  const out = await reviewMessage(interaction.guild, st, app, pos, member);
  const link = jump(app);
  const payload = out.container ? { ...out.send } : { ...out.send, content: link ? `[Go to the post](${link})` : undefined };
  return interaction.reply({ ...payload, flags: (payload.flags || 0) | MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

async function historyOf(guild, user) {
  const st = settings(guild.id);
  const rows = await database.selectAll('SELECT * FROM applications WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 20', [guild.id, user.id]);
  const lines = rows.map(r => `**${r.id}** · ${posName(st, r.position)} · ${r.status} · ${when(guild.id, r.submitted_at)}${r.reason ? `\n> ${clip(r.reason, 140)}` : ''}`);
  const blocked = st.blocked.find(b => b.id === user.id);
  return { embeds: [embedOf(`Applications from ${user.tag || user.username}`, `${blocked ? `**Blocked from applying**${blocked.reason ? `: ${clip(blocked.reason, 200)}` : ''}\n\n` : ''}${lines.join('\n') || 'They have not applied here.'}`)], flags: eph, allowedMentions: { parse: [] } };
}

const span = (ms) => { if (!ms || ms < 0) return 'n/a'; const m = ms / 60_000; return m < 90 ? `${Math.max(1, Math.round(m))} minutes` : m < 2880 ? `${Math.round(m / 6) / 10} hours` : `${Math.round(m / 144) / 10} days`; };
async function statsOf(guild, position = null) {
  const st = settings(guild.id), arg = position ? [guild.id, position] : [guild.id], where = `guild_id = ?${position ? ' AND position = ?' : ''}`;
  const by = await database.selectAll(`SELECT position, status, COUNT(*) AS n FROM applications WHERE ${where} GROUP BY position, status`, arg);
  if (!by.length) return { embeds: [embedOf('Application numbers', 'No applications yet.')], flags: eph };
  const per = new Map();
  for (const r of by) { const cur = per.get(r.position) || { pending: 0, accepted: 0, denied: 0, withdrawn: 0, expired: 0 }; cur[r.status] = Number(r.n); per.set(r.position, cur); }
  const decided = await database.selectOne(`SELECT AVG(decided_at - submitted_at) AS t FROM applications WHERE ${where} AND status IN ('accepted', 'denied') AND decided_at IS NOT NULL AND decided_by IS NOT NULL`, arg);
  const took = await database.selectOne(`SELECT AVG(took) AS t FROM applications WHERE ${where} AND took IS NOT NULL`, arg);
  const recent = (await database.selectAll(`SELECT submitted_at, decided_at FROM applications WHERE ${where} AND status IN ('accepted', 'denied') AND decided_at IS NOT NULL AND decided_by IS NOT NULL AND decided_at > ? ORDER BY id DESC LIMIT 5000`, [...arg, Date.now() - 30 * 86_400_000]))
    .map(r => Number(r.decided_at) - Number(r.submitted_at)).filter(ms => ms >= 0).sort((x, y) => x - y);
  const oldest = await database.selectOne(`SELECT COUNT(*) AS n, MIN(submitted_at) AS first FROM applications WHERE ${where} AND status = 'pending'`, arg);
  const all = { pending: 0, accepted: 0, denied: 0, withdrawn: 0, expired: 0 };
  const lines = [...per.entries()].map(([id, c]) => { for (const k of Object.keys(all)) all[k] += c[k]; const done = c.accepted + c.denied; return `**${posName(st, id)}** · ${c.pending} waiting · ${c.accepted} accepted · ${c.denied} denied · ${c.withdrawn} withdrawn${c.expired ? ` · ${c.expired} expired` : ''}${done ? ` · ${Math.round(c.accepted / done * 100)}% accepted` : ''}`; });
  const done = all.accepted + all.denied;
  const head = `**${all.pending + done + all.withdrawn + all.expired}** in total · **${all.pending}** waiting · ${done ? `**${Math.round(all.accepted / done * 100)}%** of decided ones accepted` : 'none decided yet'}\nAverage time to a decision: **${span(Number(decided?.t))}** · Average time to fill in: **${span(Number(took?.t))}**${recent.length ? `\nLast 30 days: average **${span(recent.reduce((x, y) => x + y, 0) / recent.length)}** to decide · median **${span(recent.length % 2 ? recent[recent.length >> 1] : (recent[recent.length / 2 - 1] + recent[recent.length / 2]) / 2)}** · **${Math.round(recent.filter(ms => ms <= 86_400_000).length / recent.length * 100)}%** within a day (${recent.length} decided)` : ''}${Number(oldest?.n) ? `\nWaiting now: **${oldest.n}** · the oldest has waited **${span(Date.now() - Number(oldest.first))}**` : ''}`;
  return { embeds: [embedOf(position ? `Numbers: ${posName(st, position)}` : 'Application numbers', `${head}\n\n${lines.join('\n')}`)], flags: eph };
}

function block(guild, user, reason, by) {
  const st = settings(guild.id);
  if (st.blocked.some(b => b.id === user.id)) return { ok: false, text: `${user} is already blocked.` };
  if (st.blocked.length >= MAX_BLOCKED) return { ok: false, text: `The block list is full (${MAX_BLOCKED}).` };
  save(guild.id, { blocked: [...st.blocked, { id: user.id, reason: clip(reason || '', 200) || null, by: by.id, at: Date.now() }] });
  return { ok: true, text: `${user} can no longer apply.` };
}
function unblock(guild, user) {
  const st = settings(guild.id);
  if (!st.blocked.some(b => b.id === user.id)) return { ok: false, text: `${user} is not blocked.` };
  save(guild.id, { blocked: st.blocked.filter(b => b.id !== user.id) });
  return { ok: true, text: `${user} can apply again.` };
}
function blockedList(guild) {
  const st = settings(guild.id);
  return { embeds: [embedOf('Blocked from applying', st.blocked.length ? st.blocked.map(b => `<@${b.id}> · ${when(guild.id, b.at)}${b.reason ? ` · ${clip(b.reason, 100)}` : ''}`).join('\n') : 'Nobody is blocked.')], flags: eph, allowedMentions: { parse: [] } };
}

const csv = (v) => { const t = String(v ?? '').replace(/\r?\n/g, ' '); return /[",]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
async function exportOf(guild, { position = null, status = null } = {}) {
  const st = settings(guild.id), arg = [guild.id], where = ['guild_id = ?'];
  if (position) { where.push('position = ?'); arg.push(position); }
  if (status) { where.push('status = ?'); arg.push(status); }
  const rows = await database.selectAll(`SELECT * FROM applications WHERE ${where.join(' AND ')} ORDER BY id ASC LIMIT 5000`, arg);
  if (!rows.length) return { content: 'There is nothing to export for that.', flags: eph };
  const head = ['id', 'position', 'user id', 'status', 'applied', 'decided by', 'decided', 'reason', 'answers'];
  const lines = rows.map(a => [a.id, posName(st, a.position), a.user_id, a.status, stamp(guild.id, a.submitted_at), a.decided_by || '', a.decided_at ? stamp(guild.id, a.decided_at) : '', a.reason || '', safeJson(a.answers).map(x => `${x.q}: ${x.a || '(skipped)'}`).join(' | ')].map(csv).join(','));
  return { content: `${rows.length} application${rows.length === 1 ? '' : 's'}.`, files: [new AttachmentBuilder(Buffer.from(`\uFEFF${[head.join(','), ...lines].join('\n')}`, 'utf8'), { name: 'applications.csv' })], flags: eph };
}

async function logEvent(guild, st, event, { text, colour = 0x5865F2 }) {
  require('./botLog').note(guild, 'useApply', { title: `Application ${event}`, text: String(text || '').slice(0, 1500) });   // the Bot activity log, if the server switched it on
  if (!eventOn(st, event) || !st.logChannelId || !require('./logs').enabled(guild.id, 'useApply')) return;   // the Bot activity switch also covers this page's log
  const ch = guild.channels.cache.get(st.logChannelId);
  if (!ch?.isTextBased()) return;
  await ch.send({ embeds: [new EmbedBuilder().setColor(colour).setAuthor({ name: `Applications · ${EVENTS[event] || event}` }).setDescription(clip(text, 3000)).setTimestamp()], allowedMentions: { parse: [] } }).catch(err => log('WARN', 'Application log not sent', { guild: guild.name, err }));
}

/** Every minute: delete decided posts for servers (or positions) that chose "Delete the post" once their delay is over. */
async function sweep(client) {
  for (const guild of client.guilds.cache.values()) {
    const st = settings(guild.id);
    if (!st.positions.length || !(st.decided === 'delete' || st.positions.some(p => p.decided === 'delete'))) continue;
    const rows = await database.selectAll("SELECT * FROM applications WHERE guild_id = ? AND status != 'pending' AND review_message_id IS NOT NULL AND decided_at < ?", [guild.id, Date.now() - st.deleteAfterMin * 60_000]);
    for (const a of rows) {
      const pos = positionOf(st, a.position), style = pos?.decided && DECIDED[pos.decided] ? pos.decided : st.decided;
      if (style !== 'delete') continue;
      const ch = guild.channels.cache.get(a.review_channel_id);
      if (ch?.isTextBased()) await ch.messages.delete(a.review_message_id).catch(() => {});
      await database.run('UPDATE applications SET review_message_id = NULL WHERE id = ?', [a.id]);
    }
  }
}

async function mine(guild, user) {
  const st = settings(guild.id), rows = await database.selectAll('SELECT * FROM applications WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 15', [guild.id, user.id]);
  const e = new EmbedBuilder().setColor(0x5865F2).setAuthor({ name: 'Applications · Yours' }).setTitle('Your applications')
    .setDescription(rows.length ? rows.map(r => `**${positionOf(st, r.position)?.label || r.position}** · ${r.status} · ${stamp(guild.id, r.submitted_at).split(',')[0]}${r.reason && r.status !== 'pending' ? `\n> ${clip(r.reason, 140)}` : ''}`).join('\n') : 'You haven\'t applied for anything in this server.');
  return { embeds: [e], flags: eph };
}

/** The positions a member can pick from with /apply. */
async function chooser(guild, member) {
  const st = settings(guild.id), open = st.positions.filter(p => p.open !== false);
  if (!open.length) return { content: 'There is nothing to apply for right now.', flags: eph };
  return { content: 'Which position would you like to apply for?', components: [row(new StringSelectMenuBuilder().setCustomId('ap:menu:cmd').setPlaceholder('Choose a position').addOptions(open.slice(0, 25).map(p => ({ label: clip(p.label, 100), value: p.id, description: clip(p.desc || '', 100) || undefined, ...(p.emoji ? { emoji: p.emoji } : {}) }))))], flags: eph };
}

async function handle(interaction) {
  const id = interaction.customId;
  if (!id?.startsWith('ap:')) return false;
  const [, action, a, b, c] = id.split(':');
  try {
    if (action === 'dmgo') { await dmGo(interaction, a, b, c); return true; }
    if (action === 'dmno') { await dmNo(interaction, a); return true; }
    if (action === 'dmsel' || action === 'dmskip') return true;   // answered by the running application, which is listening for these
    if (action === 'wd') { await withdraw(interaction, a); return true; }
    if (!interaction.guild) return false;
    const features = require('./features');
    if (!features.on('applications', interaction.guild.id)) { await interaction.reply({ ...features.offReply('applications', interaction.guild.id, interaction.guild.name), flags: eph }); return true; }
    if (action === 'start') { await start(interaction, a, b); return true; }
    if (action === 'menu' && interaction.isStringSelectMenu()) { await start(interaction, a, interaction.values[0]); return true; }
    if (action === 'fm' && interaction.isModalSubmit()) { await formPart(interaction, a, Number(b) || 0); return true; }
    if (action === 'fc') { await formContinue(interaction, a, Number(b) || 0); return true; }
    if (action === 'fr') { await formRetry(interaction, a, Number(b) || 0); return true; }
    if (action === 'a') { await decide(interaction, a, 'accepted'); return true; }
    if (action === 'd') { await decide(interaction, a, 'denied'); return true; }
    if (action === 'ar' || action === 'dr') {
      const g = await loadFor(interaction, a); if (!g) return true;
      const saved = g.st.reasons.filter(r => r.kind === (action === 'ar' ? 'accept' : 'deny'));
      if (!saved.length) { await interaction.showModal(reasonModal(action, a)); return true; }
      await interaction.reply({ content: 'Pick a saved reason to start from, or write your own. You can change it before it is sent.', flags: eph, components: [row(new StringSelectMenuBuilder().setCustomId(`ap:rsel:${action}:${a}`).setPlaceholder('A saved reason…')
        .addOptions([...saved.slice(0, 24).map(r => ({ label: clip(r.name, 100), value: r.id, description: clip(r.text, 100) })), { label: 'Write my own', value: '-' }]))] });
      return true;
    }
    if (action === 'rsel' && interaction.isStringSelectMenu() && (a === 'ar' || a === 'dr')) {
      const g = await loadFor(interaction, b); if (!g) return true;
      const r = g.st.reasons.find(x => x.id === interaction.values[0] && x.kind === (a === 'ar' ? 'accept' : 'deny'));
      await interaction.showModal(reasonModal(a, b, r?.text || '')); return true;
    }
    if (action === 'arm' || action === 'drm') { await decide(interaction, a, action === 'arm' ? 'accepted' : 'denied', interaction.fields.getTextInputValue('reason').trim() || null); return true; }
    if (action === 'h') { await history(interaction, a); return true; }
    if (action === 'full') { await fullAnswers(interaction, a); return true; }
    if (action === 't') { await discuss(interaction, a); return true; }
    if (action === 'i') { await interview(interaction, a); return true; }
  } catch (err) {
    log('ERROR', 'Application interaction failed', { id, err });
    const msg = { content: '⚠️ Something went wrong with that. Try again, or tell a server admin.', flags: eph };
    try { if (interaction.deferred || interaction.replied) await interaction.followUp(msg); else await interaction.reply(msg); } catch { /* nothing more can be done */ }
    return true;
  }
  return false;
}

/** An application nobody decided in time: it is closed as expired, the post says so, and the applicant is told. */
async function expire(guild, st, app) {
  const pos = positionOf(st, app.position) || { id: app.position, label: app.position };
  if (!await database.run("UPDATE applications SET status = 'expired', decided_at = ? WHERE id = ? AND status = 'pending'", [Date.now(), app.id])) return;
  const member = await guild.members.fetch(app.user_id).catch(() => null);
  await placeDecided(guild, st, await appOf(app.id), pos, member);
  if (st.dm.declined) {
    const user = member?.user || await guild.client.users.fetch(app.user_id).catch(() => null);
    await user?.send({ embeds: [new EmbedBuilder().setColor(0x95A5A6).setTitle(`Your ${pos.label} application expired`).setDescription(`The team of **${guild.name}** did not get to it within ${st.remind.expireDays} day${st.remind.expireDays === 1 ? '' : 's'}, so it was closed. You are welcome to apply again.`)], components: sentFrom(guild) }).catch(() => {});
  }
  await logEvent(guild, st, 'expired', { text: `Application ${app.id} from <@${app.user_id}> for **${pos.label}** expired after ${st.remind.expireDays} day${st.remind.expireDays === 1 ? '' : 's'} with no decision.`, colour: 0x95A5A6 });
}

/** The team is told once that an application has waited. */
async function remind(guild, st, app) {
  const pos = positionOf(st, app.position) || { id: app.position, label: app.position };
  await database.run('UPDATE applications SET reminded_at = ? WHERE id = ?', [Date.now(), app.id]);
  const ch = guild.channels.cache.get(app.review_channel_id);
  if (!ch?.isTextBased()) return;
  const ping = (st.remind.roleIds.length ? st.remind.roleIds : pos.pingRoleIds?.length ? pos.pingRoleIds : st.staffRoleIds).filter(id => guild.roles.cache.has(id));
  await ch.send({ content: `${ping.map(id => `<@&${id}>`).join(' ')} Application ${app.id} from <@${app.user_id}> for **${pos.label}** has been waiting ${span(Date.now() - app.submitted_at)} for a decision.`.trim(),
    ...(app.review_message_id ? { reply: { messageReference: app.review_message_id, failIfNotExists: false } } : {}), allowedMentions: { roles: ping, users: [] } }).catch(err => log('WARN', 'Application reminder not sent', { guild: guild.name, err }));
}

/** Every ten minutes: expire applications nobody decided, then remind the team about the ones that have waited too long. */
async function remindSweep(client) {
  for (const guild of client.guilds.cache.values()) {
    const st = settings(guild.id);
    if (!st.on || !st.positions.length || !(st.remind.afterHours || st.remind.expireDays) || !require('./features').on('applications', guild.id)) continue;
    const now = Date.now();
    if (st.remind.expireDays) for (const app of await database.selectAll("SELECT * FROM applications WHERE guild_id = ? AND status = 'pending' AND submitted_at < ? ORDER BY submitted_at LIMIT 10", [guild.id, now - st.remind.expireDays * 86_400_000])) await expire(guild, st, app);
    if (st.remind.afterHours) for (const app of await database.selectAll("SELECT * FROM applications WHERE guild_id = ? AND status = 'pending' AND reminded_at IS NULL AND submitted_at < ? ORDER BY submitted_at LIMIT 5", [guild.id, now - st.remind.afterHours * 3_600_000])) await remind(guild, st, app);
  }
}

function startTicker(client) {
  require('./jobs').every('applications', 60_000, () => sweep(client));
  require('./jobs').every('applicationReminders', 10 * 60_000, () => remindSweep(client));
}

module.exports = {
  REVIEW, EVENTS, DECIDED, PRESETS, LAYOUTS, COLOURS, STYLE, DEFAULTS, MAX_POSITIONS, MAX_PANELS, MAX_PANEL_BUTTONS, MAX_FORM_QUESTIONS, MAX_FORM_PARTS, MAX_DM_QUESTIONS,
  settings, save, buttonLook, positionOf, panelOf, newKey, questionsOf, givenAnswers, isStaff, may, answerBlocks, MAX_BLOCKED,
  pendingList, reviewOne, historyOf, statsOf, block, unblock, blockedList, exportOf,
  panelMessage, postPanel, panelRows, reviewMessage, handle, startTicker, sweep, remindSweep, channelFor, isReady, REASON_KINDS, MAX_REASONS, mine, chooser, start, sessions, drafts, canApply,
};
