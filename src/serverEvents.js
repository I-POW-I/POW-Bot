/**
 * Server events: Discord's own scheduled events (voice, stage or somewhere else), made with /event.
 *
 * Discord lets people press Interested on an event, but a bot cannot see or set that for them in a useful way, so each
 * event can also get an RSVP post in a channel: Going, Maybe and Can't go buttons (times show in each person's own time
 * zone), an optional people limit with a waiting list, role pings, an optional thread, a role for those who are going,
 * a time when replies close, reminders (also by direct message) and a Manage button for staff.
 *
 * Plans are kept in the server config: eventPlans: { [eventId]: { ... } } (up to the planned events limit):
 *   repeat, remind, reminded, name, description, type, channelId, location, durationMs, startMs, url          the event itself
 *   post (RSVP post on), postChannelId, postMessageId, threadId, thread (make a thread under the post)
 *   cap (0 = no limit), wait (waiting list when full), closeMin (close replies N minutes before the start, 0 = at the start), closed
 *   pingRoleIds (up to 5), attendeeRoleId (given while going), restrictRoleId (only this role may reply), remindDm
 * Replies live in the event_rsvps table (choice: going, maybe, no or wait) and are removed when the event ends or is cancelled.
 * customIds: ev:rsvp:<going|maybe|no>:<id> · ev:mg|close|remind|ed|cancel|cancelok|back:<id> · ev:em:<id> (the edit form)
 */

const { GuildScheduledEventEntityType: T, GuildScheduledEventPrivacyLevel: Privacy, GuildScheduledEventStatus: S, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const database = require('./database');
const messages = require('./messages');
const { sentFrom } = require('./serverButton');
const { log } = require('./logger');

const MAX = 10, REPEATS = { none: 'Does not repeat', daily: 'Every day', weekly: 'Every week', monthly: 'Every month' };
const TYPES = { voice: T.Voice, stage: T.StageInstance, external: T.External };
const CHOICES = { going: { label: 'Going', emoji: '✅' }, maybe: { label: 'Maybe', emoji: '❔' }, no: { label: "Can't go", emoji: '❌' } };
const MAX_TEMPLATES = 10, TEMPLATE_KEYS = ['type', 'channelId', 'repeat', 'description', 'location', 'remind', 'post', 'postChannelId', 'pingRoleIds', 'attendeeRoleId', 'restrictRoleId', 'cap', 'wait', 'closeMin', 'thread', 'remindDm'];
const MAX_PING_ROLES = 5, MAX_CAP = 500, MAX_CLOSE = 10_080, SHOWN = { going: 30, maybe: 15, wait: 15 };
const PURPLE = 0x9B59B6, AMBER = 0xFAA61A, GREY = 0x747F8D, RED = 0xED4245;
const ephemeral = [MessageFlags.Ephemeral];

const plans = (guildId) => getGuildConfig(guildId).eventPlans || {};
const savePlans = (guildId, p) => setGuildConfig(guildId, { eventPlans: p });
const settings = (guildId) => { const c = getGuildConfig(guildId); return { channelId: c.eventsChannelId || null, rsvp: c.eventsRsvp !== false }; };
const clip = (t, n) => { const s = String(t ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const whole = (v, min, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min; };
const unix = (ms) => Math.floor(ms / 1000);
const isStaff = (interaction) => require('./featureAccess').canInteraction(interaction, 'event');

/** Saved settings for events (the type, place, repeat, details and RSVP options; not the name or the time). */
const templates = (guildId) => getGuildConfig(guildId).eventTemplates || {};
function saveTemplate(guildId, name, draft) {
  const all = templates(guildId), key = String(name).trim().slice(0, 40);
  if (!key) throw new Error('Give the template a name.');
  if (!all[key] && Object.keys(all).length >= MAX_TEMPLATES) throw new Error(`There are already ${MAX_TEMPLATES} templates. Delete one first.`);
  const body = {}; for (const k of TEMPLATE_KEYS) if (draft[k] !== undefined && draft[k] !== null && draft[k] !== '' && !(Array.isArray(draft[k]) && !draft[k].length)) body[k] = draft[k];
  setGuildConfig(guildId, { eventTemplates: { ...all, [key]: body } }); return key;
}
function deleteTemplate(guildId, name) { const all = { ...templates(guildId) }; delete all[name]; setGuildConfig(guildId, { eventTemplates: all }); }

/** Change some fields of one plan and save. Always starts from what is stored now (a check can take a while, and a plan may have changed meanwhile). */
function patch(guildId, eventId, changes) {
  const all = plans(guildId), cur = all[eventId]; if (!cur) return null;
  const next = { ...cur, ...changes }; savePlans(guildId, { ...all, [eventId]: next }); return next;
}

/** The start of the next occurrence of a repeating event. */
function shift(startMs, repeat) {
  const d = new Date(startMs);
  if (repeat === 'daily') d.setUTCDate(d.getUTCDate() + 1); else if (repeat === 'weekly') d.setUTCDate(d.getUTCDate() + 7); else if (repeat === 'monthly') d.setUTCMonth(d.getUTCMonth() + 1);
  return d.getTime();
}

const queues = new Map();
/** Run one reply at a time per event, so two people pressing Going together cannot both take the last place. */
function serial(eventId, work) {
  const run = (queues.get(eventId) || Promise.resolve()).catch(() => {}).then(work);
  queues.set(eventId, run);
  run.catch(() => {}).then(() => { if (queues.get(eventId) === run) queues.delete(eventId); });
  return run;
}
const rsvpRows = (eventId) => database.selectAll('SELECT user_id, choice, at FROM event_rsvps WHERE event_id = ? ORDER BY at, user_id', [eventId]);
const setChoice = (guildId, eventId, userId, choice) => database.run('INSERT INTO event_rsvps (guild_id, event_id, user_id, choice, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (event_id, user_id) DO UPDATE SET choice = excluded.choice, at = excluded.at', [guildId, eventId, userId, choice, Date.now()]);
const dropChoice = (eventId, userId) => database.run('DELETE FROM event_rsvps WHERE event_id = ? AND user_id = ?', [eventId, userId]);
const split = (rows) => ({ going: rows.filter(r => r.choice === 'going').map(r => r.user_id), maybe: rows.filter(r => r.choice === 'maybe').map(r => r.user_id), no: rows.filter(r => r.choice === 'no').map(r => r.user_id), wait: rows.filter(r => r.choice === 'wait').map(r => r.user_id) });

/** open (people can reply), closed (staff closed it, the closing time passed or it has started) or over */
function stateOf(plan, now = Date.now()) {
  if (plan.over) return 'over';
  if (plan.closed || now >= plan.startMs || (plan.closeMin > 0 && now >= plan.startMs - plan.closeMin * 60_000)) return 'closed';
  return 'open';
}

const mentions = (ids, max) => ids.length ? `${ids.slice(0, max).map(u => `<@${u}>`).join(' ')}${ids.length > max ? ` +${ids.length - max} more` : ''}` : '—';

function postEmbed(plan, rows, state = stateOf(plan)) {
  const p = split(rows), cap = plan.cap > 0 ? plan.cap : 0;
  const e = new EmbedBuilder().setColor(plan.over === 'cancelled' ? RED : state === 'over' ? GREY : state === 'closed' ? AMBER : PURPLE).setTitle(`${plan.over === 'cancelled' ? '❌ Cancelled: ' : '📅 '}${clip(plan.name, 240)}`.slice(0, 256));
  if (plan.description) e.setDescription(clip(plan.description, 1500));
  const where = plan.type === 'external' ? plan.location : plan.channelId ? `<#${plan.channelId}>` : null;
  e.addFields({ name: 'When', value: `<t:${unix(plan.startMs)}:F>\n<t:${unix(plan.startMs)}:R>`, inline: true });
  if (where) e.addFields({ name: 'Where', value: clip(where, 300), inline: true });
  if (state !== 'over') {
    e.addFields({ name: `✅ Going (${p.going.length}${cap ? `/${cap}` : ''})`, value: mentions(p.going, SHOWN.going) });
    if (p.maybe.length) e.addFields({ name: `❔ Maybe (${p.maybe.length})`, value: mentions(p.maybe, SHOWN.maybe) });
    if (p.wait.length) e.addFields({ name: `⏳ Waiting list (${p.wait.length})`, value: mentions(p.wait, SHOWN.wait) });
    if (p.no.length) e.addFields({ name: "❌ Can't go", value: String(p.no.length) });
    const note = state === 'closed' ? 'Replies are closed.' : plan.closeMin > 0 ? `Replies close <t:${unix(plan.startMs - plan.closeMin * 60_000)}:R>.` : null;
    const extra = [plan.restrictRoleId ? `Only for <@&${plan.restrictRoleId}>.` : null, cap && plan.wait ? 'There is a waiting list when it is full.' : null, note].filter(Boolean).join(' ');
    if (extra) e.addFields({ name: 'Replies', value: extra.slice(0, 1024) });
  } else e.setFooter({ text: plan.over === 'cancelled' ? 'This event was cancelled.' : 'This event is over.' });
  return e;
}

function postRows(eventId, plan, rows, state = stateOf(plan)) {
  if (state === 'over') return [];
  const p = split(rows), off = state !== 'open';
  const b = (choice, style, n) => new ButtonBuilder().setCustomId(`ev:rsvp:${choice}:${eventId}`).setLabel(`${CHOICES[choice].label}${n ? ` · ${n}` : ''}`).setEmoji(CHOICES[choice].emoji).setStyle(style).setDisabled(off);
  const row = new ActionRowBuilder().addComponents(b('going', ButtonStyle.Success, p.going.length), b('maybe', ButtonStyle.Secondary, p.maybe.length), b('no', ButtonStyle.Secondary, p.no.length),
    new ButtonBuilder().setCustomId(`ev:mg:${eventId}`).setLabel('Manage').setStyle(ButtonStyle.Secondary));
  if (plan.url) row.addComponents(new ButtonBuilder().setLabel('Event').setStyle(ButtonStyle.Link).setURL(plan.url));
  return [row];
}

async function render(eventId, plan, rows) { const r = rows || await rsvpRows(eventId); return { embeds: [postEmbed(plan, r)], components: postRows(eventId, plan, r) }; }

async function postChannel(guild, plan) {
  const id = plan.postChannelId, ch = id ? (guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null)) : null;
  return ch?.isTextBased() ? ch : null;
}
async function postMessage(guild, plan) {
  const ch = await postChannel(guild, plan);
  return ch && plan.postMessageId ? ch.messages.fetch(plan.postMessageId).catch(() => null) : null;
}
/** Redraw the RSVP post (after a change by staff, a closing time or the end). */
async function refreshPost(guild, eventId, plan = plans(guild.id)[eventId]) {
  if (!plan?.post) return false;
  const msg = await postMessage(guild, plan); if (!msg) return false;
  return msg.edit(await render(eventId, plan)).then(() => true).catch(() => false);
}

/** Post the RSVP message for a new event. Returns a note when something could not be done. */
async function publish(guild, eventId, plan) {
  const ch = await postChannel(guild, plan);
  if (!ch) return { plan, note: 'I could not post the RSVP message: pick an events channel in `/setup` > Community tools > Events, or run `/event` in a channel I can post in.' };
  const me = guild.members.me, need = ['ViewChannel', 'SendMessages', 'EmbedLinks'], miss = need.filter(n => !ch.permissionsFor(me)?.has(n));
  if (miss.length) return { plan, note: `I could not post the RSVP message in <#${ch.id}>: I am missing ${miss.join(', ')} there.` };
  const roles = (plan.pingRoleIds || []).slice(0, MAX_PING_ROLES);
  const msg = await ch.send({ content: roles.length ? roles.map(r => `<@&${r}>`).join(' ') : undefined, ...(await render(eventId, plan, [])), allowedMentions: { roles } }).catch(err => { log('WARN', 'Event post failed', { guild: guild.name, err }); return null; });
  if (!msg) return { plan, note: 'I could not post the RSVP message.' };
  let threadId = null, note = null;
  if (plan.thread) {
    const t = await msg.startThread({ name: clip(plan.name, 100), autoArchiveDuration: 10_080, reason: 'Event discussion' }).catch(() => null);
    if (t) threadId = t.id; else note = 'I could not start the thread under the post (I need Create Public Threads).';
  }
  return { plan: { ...plan, postChannelId: ch.id, postMessageId: msg.id, threadId }, note };
}

async function create(guild, o) {
  const cap = require('./limits').of(guild.id, 'plannedEvents');
  if (Object.keys(plans(guild.id)).length >= cap) throw new Error(`There are already ${cap} planned events.`);
  const type = TYPES[o.type]; if (!type) throw new Error('Pick voice, stage or external.');
  if (o.startMs < Date.now() + 60_000) throw new Error('The start has to be at least a minute from now.');
  const payload = { name: o.name.slice(0, 100), description: (o.description || '').slice(0, 1000) || undefined, scheduledStartTime: new Date(o.startMs), scheduledEndTime: o.type === 'external' || o.durationMs ? new Date(o.startMs + (o.durationMs || 3_600_000)) : undefined, privacyLevel: Privacy.GuildOnly, entityType: type, reason: 'Created with /event' };
  if (o.type === 'external') payload.entityMetadata = { location: (o.location || 'See the description').slice(0, 100) }; else payload.channel = o.channelId;
  const event = await guild.scheduledEvents.create(payload);
  let plan = {
    repeat: o.repeat || 'none', remind: o.remind || 0, reminded: false, name: o.name, description: o.description || '', type: o.type, channelId: o.channelId || null, location: o.location || null, durationMs: o.durationMs || null, startMs: o.startMs, url: event.url || null,
    post: o.post === true, postChannelId: o.postChannelId || null, postMessageId: null, threadId: null, thread: o.thread === true,
    cap: whole(o.cap, 0, MAX_CAP), wait: o.wait === true, closeMin: whole(o.closeMin, 0, MAX_CLOSE), closed: false,
    pingRoleIds: (o.pingRoleIds || []).filter(Boolean).slice(0, MAX_PING_ROLES), attendeeRoleId: o.attendeeRoleId || null, restrictRoleId: o.restrictRoleId || null, remindDm: o.remindDm === true,
  };
  let note = null;
  if (plan.post) { const r = await publish(guild, event.id, plan); plan = r.plan; note = r.note; if (!plan.postMessageId) plan.post = false; }
  savePlans(guild.id, { ...plans(guild.id), [event.id]: plan });
  return { event, note };
}
function forget(guildId, eventId) { const p = { ...plans(guildId) }; delete p[eventId]; savePlans(guildId, p); }

async function memberOf(guild, userId) { return guild.members.cache.get(userId) || guild.members.fetch(userId).catch(() => null); }
async function giveRole(guild, userId, roleId, on) {
  if (!roleId) return;
  const m = await memberOf(guild, userId); if (!m) return;
  await (on ? m.roles.add(roleId, 'Going to an event') : m.roles.remove(roleId, 'Event over or reply changed')).catch(() => {});
}
async function dm(guild, userId, key, vars, channelId, messageId) {
  const user = await guild.client.users.fetch(userId).catch(() => null); if (!user) return false;
  return user.send({ content: messages.plain(key, guild.id, { server: guild.name, ...vars }), components: sentFrom(guild, channelId, messageId), allowedMentions: { parse: [] } }).then(() => true).catch(() => false);
}

/** When a place opens, the next person on the waiting list takes it. */
async function fill(guild, eventId, plan) {
  if (!(plan.cap > 0) || !plan.wait) return;
  for (;;) {
    const p = split(await rsvpRows(eventId));
    if (p.going.length >= plan.cap || !p.wait.length) return;
    const next = p.wait[0];
    await setChoice(guild.id, eventId, next, 'going');
    giveRole(guild, next, plan.attendeeRoleId, true);
    dm(guild, next, 'event.promotedDm', { name: plan.name, time: `<t:${unix(plan.startMs)}:R>` }, plan.postChannelId, plan.postMessageId);
  }
}

/** Last step for an event: the post turns grey (or red when cancelled), the attendee role goes, the replies are deleted and the plan is forgotten. */
async function wrapUp(guild, eventId, plan, why) {
  const rows = await rsvpRows(eventId), p = split(rows), ended = { ...plan, over: why };
  if (plan.attendeeRoleId) for (const u of p.going.concat(p.wait).slice(0, 500)) await giveRole(guild, u, plan.attendeeRoleId, false);
  if (plan.post) { const msg = await postMessage(guild, plan); if (msg) await msg.edit({ content: msg.content || undefined, embeds: [postEmbed(ended, rows, 'over')], components: [], allowedMentions: { parse: [] } }).catch(() => {}); }
  if (why === 'cancelled' && plan.remindDm) for (const u of p.going.concat(p.maybe).slice(0, 200)) await dm(guild, u, 'event.cancelledDm', { name: plan.name }, plan.postChannelId, plan.postMessageId);
  await database.run('DELETE FROM event_rsvps WHERE event_id = ?', [eventId]);
  forget(guild.id, eventId);
  queues.delete(eventId);
}

async function remind(guild, ev, plan = plans(guild.id)[ev.id] || {}) {
  const id = plan.postChannelId || settings(guild.id).channelId, ch = id ? await guild.channels.fetch(id).catch(() => null) : null;
  const p = plan.post ? split(await rsvpRows(ev.id)) : { going: [], maybe: [], wait: [], no: [] };
  const time = `<t:${Math.floor(ev.scheduledStartTimestamp / 1000)}:R>`;
  if (plan.remindDm) for (const u of p.going.concat(p.maybe).slice(0, 200)) await dm(guild, u, 'event.reminderDm', { name: ev.name, time }, plan.postChannelId, plan.postMessageId);
  if (!ch?.isTextBased()) return plan.remindDm === true;
  const subs = await ev.fetchSubscribers({ limit: 50 }).catch(() => null), interested = subs ? [...subs.values()].map(s => s.user.id) : [];
  const users = [...new Set([...p.going, ...p.maybe, ...interested])];
  let shown = [], len = 0; for (const u of users) { len += 23; if (len > 1200 || shown.length >= 90) break; shown.push(u); }
  await ch.send({ content: messages.plain('event.reminder', guild.id, { name: ev.name, time, people: shown.map(u => `<@${u}>`).join(' ') + (users.length > shown.length ? ` +${users.length - shown.length} more` : ''), link: ev.url }), allowedMentions: { users: shown } }).catch(() => {});
  return true;
}

async function tick(client, now = Date.now()) {
  let n = 0;
  for (const guild of client.guilds.cache.values()) {
    for (const [id, plan] of Object.entries(plans(guild.id))) {
      try {
        const ev = await guild.scheduledEvents.fetch(id).catch(err => (err?.code === 10070 ? null : Promise.reject(err)));   // only "that event no longer exists" forgets the plan: a slow or failed answer from Discord must not end a repeating event
        if (!ev || ev.status === S.Canceled) { await wrapUp(guild, id, plan, 'cancelled'); continue; }
        if (ev.status === S.Scheduled && plan.remind && !plan.reminded && ev.scheduledStartTimestamp - now <= plan.remind * 60_000 && ev.scheduledStartTimestamp > now) {
          await remind(guild, ev, plan); patch(guild.id, id, { reminded: true }); n++;
        }
        if (plan.post && !plan.closed && ev.status !== S.Completed && (ev.status === S.Active || (plan.closeMin > 0 && now >= plan.startMs - plan.closeMin * 60_000))) {
          const next = patch(guild.id, id, { closed: true }); await refreshPost(guild, id, next);
        }
        if (ev.status === S.Completed) {
          await wrapUp(guild, id, plan, 'ended');
          if (plan.repeat !== 'none') {
            let next = shift(plan.startMs, plan.repeat); while (next < now + 60_000) next = shift(next, plan.repeat);
            const made = await create(guild, { ...plan, startMs: next }); n++;
            if (made.note) log('WARN', 'Repeating event', { guild: guild.name, note: made.note });
          }
        }
      } catch (err) { log('WARN', 'Event check failed', { guild: guild.name, err }); }
    }
  }
  return n;
}
let timer = null;
const start = (client) => { if (timer) return; timer = setInterval(() => tick(client).catch(() => {}), 60_000); timer.unref?.(); };

const say = (guild, key, vars = {}) => messages.plain(key, guild.id, vars);

async function rsvp(interaction, choice, eventId) {
  const guild = interaction.guild, uid = interaction.user.id, plan = plans(guild.id)[eventId];
  const tell = (key, vars = {}) => interaction.reply({ content: say(guild, key, vars), flags: ephemeral });
  if (!plan || !CHOICES[choice]) return tell('event.rsvpGone');
  if (stateOf(plan) !== 'open') return tell('event.rsvpClosed', { name: plan.name });
  if (plan.restrictRoleId && guild.roles.cache.has(plan.restrictRoleId) && !interaction.member.roles.cache.has(plan.restrictRoleId)) return tell('event.rsvpNeedRole', { role: `<@&${plan.restrictRoleId}>` });
  await interaction.deferUpdate();
  const tellLater = (key, vars = {}) => interaction.followUp({ content: say(guild, key, vars), flags: ephemeral }).catch(() => {});
  let outcome = null;
  const result = await serial(eventId, async () => {
    const live = plans(guild.id)[eventId]; if (!live) return 'gone';
    const rows = await rsvpRows(eventId), mine = rows.find(r => r.user_id === uid)?.choice || null, p = split(rows);
    const full = live.cap > 0 && p.going.filter(u => u !== uid).length >= live.cap;
    let now;   // what this person's reply is afterwards: going, maybe, no, wait or null (none)
    if (mine === choice || (choice === 'going' && mine === 'wait')) now = null;
    else if (choice === 'going' && full) { if (!live.wait) return 'full'; now = 'wait'; }
    else now = choice;
    if (now) await setChoice(guild.id, eventId, uid, now); else await dropChoice(eventId, uid);
    const wasGoing = mine === 'going', isGoing = now === 'going';
    if (wasGoing !== isGoing) giveRole(guild, uid, live.attendeeRoleId, isGoing);
    if (wasGoing && !isGoing) await fill(guild, eventId, live);
    outcome = now;
    return 'ok';
  });
  if (result === 'gone') return tellLater('event.rsvpGone');
  if (result === 'full') return tellLater('event.rsvpFull', { name: plan.name, limit: plan.cap });
  const rows = await rsvpRows(eventId), key = { going: 'event.rsvpGoing', maybe: 'event.rsvpMaybe', no: 'event.rsvpNo', wait: 'event.rsvpWait' }[outcome] || 'event.rsvpCleared';
  await interaction.editReply(await render(eventId, plans(guild.id)[eventId] || plan, rows)).catch(() => {});
  await tellLater(key, { name: plan.name, count: split(rows).wait.indexOf(uid) + 1 });
  return true;
}

// The staff view (Manage on the post, and from the /event panel)

function manageRows(eventId, plan) {
  const state = stateOf(plan), started = Date.now() >= plan.startMs;
  const r = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`ev:close:${eventId}`).setLabel(state === 'closed' ? 'Reopen replies' : 'Close replies').setStyle(ButtonStyle.Secondary).setDisabled(!plan.post || started),
    new ButtonBuilder().setCustomId(`ev:remind:${eventId}`).setLabel('Remind now').setStyle(ButtonStyle.Secondary).setDisabled(started),
    new ButtonBuilder().setCustomId(`ev:ed:${eventId}`).setLabel('Edit…').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`ev:cancel:${eventId}`).setLabel('Cancel event').setStyle(ButtonStyle.Danger));
  return [r];
}
async function manageView(guild, eventId, note = null) {
  const plan = plans(guild.id)[eventId]; if (!plan) return null;
  const p = split(plan.post ? await rsvpRows(eventId) : []);
  const e = new EmbedBuilder().setColor(PURPLE).setTitle(`Manage: ${clip(plan.name, 200)}`).setDescription(`${note ? `${note}\n\n` : ''}Starts <t:${unix(plan.startMs)}:R>${plan.post ? ` · replies ${stateOf(plan) === 'open' ? 'are open' : 'are closed'}` : ' · no RSVP post'}`);
  if (plan.post) e.addFields({ name: `✅ Going (${p.going.length}${plan.cap > 0 ? `/${plan.cap}` : ''})`, value: mentions(p.going, 40) }, { name: `❔ Maybe (${p.maybe.length})`, value: mentions(p.maybe, 30) }, { name: `⏳ Waiting list (${p.wait.length})`, value: mentions(p.wait, 20) }, { name: `❌ Can't go (${p.no.length})`, value: mentions(p.no, 20) });
  return { embeds: [e], components: manageRows(eventId, plan), content: '', allowedMentions: { parse: [] } };
}
function editForm(eventId, plan) {
  const t = (id, label, o = {}) => {
    const input = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(o.long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(!!o.required).setMaxLength(o.max || 100);
    const v = String(o.value ?? '').slice(0, o.max || 100); if (v) input.setValue(v);
    return new ActionRowBuilder().addComponents(input);
  };
  return new ModalBuilder().setCustomId(`ev:em:${eventId}`).setTitle('Edit the event').addComponents(
    t('name', 'Name', { required: true, value: plan.name }), t('description', 'What to expect', { long: true, max: 1000, value: plan.description }),
    t('location', plan.type === 'external' ? 'The place or link' : 'The place (only for "somewhere else")', { value: plan.location || '' }),
    t('cap', 'People limit (empty = no limit)', { max: 3, value: plan.cap > 0 ? plan.cap : '' }), t('closeMin', 'Close replies N min before (0 = at start)', { max: 5, value: plan.closeMin || '' }));
}

async function handle(interaction) {
  const guild = interaction.guild, parts = interaction.customId.split(':'), kind = parts[1];
  const done = async (work) => { await work; return true; };
  const staffOnly = async () => { if (isStaff(interaction)) return true; await interaction.reply({ content: say(guild, 'event.noManage'), flags: ephemeral }); return false; };
  if (interaction.isButton()) {
    if (kind === 'rsvp') return done(rsvp(interaction, parts[2], parts[3]));
    const id = parts[2], plan = plans(guild.id)[id];
    if (!['mg', 'close', 'remind', 'ed', 'cancel', 'cancelok', 'back'].includes(kind)) return false;
    if (!(await staffOnly())) return true;
    if (!plan) return done(interaction.reply({ content: say(guild, 'event.rsvpGone'), flags: ephemeral }));
    const view = async (note) => ({ ...(await manageView(guild, id, note)) });
    if (kind === 'mg') return done(interaction.reply({ ...(await view()), flags: ephemeral }));
    if (kind === 'back') return done(interaction.update(await view()));
    if (kind === 'ed') return done(interaction.showModal(editForm(id, plan)));
    if (kind === 'close') {
      if (Date.now() >= plan.startMs) return done(interaction.update(await view('It has already started.')));
      const reopen = stateOf(plan) === 'closed', next = patch(guild.id, id, reopen ? { closed: false, closeMin: 0 } : { closed: true });
      await refreshPost(guild, id, next);
      return done(interaction.update(await view(reopen ? 'Replies are open again.' : 'Replies are closed.')));
    }
    if (kind === 'remind') {
      const ev = await guild.scheduledEvents.fetch(id).catch(() => null);
      if (!ev) return done(interaction.update(await view('I could not find the event.')));
      await interaction.deferUpdate(); const sent = await remind(guild, ev, plan);
      return done(interaction.editReply(await view(sent ? 'Reminder sent.' : 'There is nowhere to send it: pick an events channel in `/setup` or post the RSVP message first.')));
    }
    if (kind === 'cancel') {
      return done(interaction.update({ embeds: [], content: `Cancel **${clip(plan.name, 100)}**? The event is deleted${plan.post ? ' and the RSVP post is marked as cancelled' : ''}.`, components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`ev:cancelok:${id}`).setLabel('Yes, cancel it').setStyle(ButtonStyle.Danger), new ButtonBuilder().setCustomId(`ev:back:${id}`).setLabel('No, go back').setStyle(ButtonStyle.Secondary))] }));
    }
    if (kind === 'cancelok') {
      await interaction.deferUpdate();
      const ev = await guild.scheduledEvents.fetch(id).catch(() => null);
      if (ev) await ev.delete().catch(() => {});
      await wrapUp(guild, id, plan, 'cancelled');
      return done(interaction.editReply({ embeds: [], components: [], content: say(guild, 'event.cmdCancelled', { name: plan.name }) }));
    }
    return false;
  }
  if (interaction.isModalSubmit() && kind === 'em') {
    if (!(await staffOnly())) return true;
    const id = parts[2], plan = plans(guild.id)[id];
    if (!plan) return done(interaction.reply({ content: say(guild, 'event.rsvpGone'), flags: ephemeral }));
    const text = (n) => interaction.fields.getTextInputValue(n).trim();
    const capText = text('cap'), closeText = text('closeMin');
    const bad = (capText && !/^\d{1,3}$/.test(capText)) || (closeText && !/^\d{1,5}$/.test(closeText));
    await interaction.deferUpdate();
    if (bad || !text('name')) return done(interaction.editReply(await manageView(guild, id, '⚠️ Nothing was changed: the limit and the closing time have to be whole numbers, and the name cannot be empty.')));
    const changes = { name: text('name'), description: text('description'), cap: whole(capText || 0, 0, MAX_CAP), closeMin: whole(closeText || 0, 0, MAX_CLOSE) };
    if (plan.type === 'external' && text('location')) changes.location = text('location');
    let note = 'Saved.';
    const ev = await guild.scheduledEvents.fetch(id).catch(() => null);
    if (ev) {
      const edit = { name: changes.name.slice(0, 100), description: changes.description.slice(0, 1000) || null };
      if (plan.type === 'external' && changes.location) edit.entityMetadata = { location: changes.location.slice(0, 100) };
      await ev.edit({ ...edit, reason: 'Edited from the event post' }).catch(() => { note = 'Saved here, but I could not change the event itself (I need Manage Events).'; });
    }
    const next = patch(guild.id, id, changes);
    await fill(guild, id, next); await refreshPost(guild, id, next);
    return done(interaction.editReply(await manageView(guild, id, note)));
  }
  return false;
}

module.exports = { MAX, MAX_TEMPLATES, TEMPLATE_KEYS, templates, saveTemplate, deleteTemplate, MAX_PING_ROLES, MAX_CAP, MAX_CLOSE, REPEATS, TYPES, CHOICES, plans, settings, shift, create, forget, patch, remind, tick, start, stateOf, split, postEmbed, postRows, render, refreshPost, wrapUp, fill, rsvp, manageView, manageRows, handle };
