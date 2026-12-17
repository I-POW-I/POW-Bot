/**
 * Messages by direct message: a message from /setup > Message builder, sent to members one by one.
 *
 * Who gets it is chosen on the message ("Send by DM"): everyone in the server, members who hold any of the chosen roles, or hand-picked
 * members. Bots, and members who pressed Stop on an earlier message from this server, are left out.
 *
 * What keeps it safe for the people who get it:
 *   - a message cannot be sent before it has been sent to the person sending it, and it has to be sent to that person again after any change
 *   - every DM says which server's staff sent it and has a Stop button; Stop is remembered per server (`dm_stops`), survives /privacy
 *     "Delete my data" and is read again before each DM, so it also works part-way through a send
 *   - DMs go out slowly (one every couple of seconds), never from a message that was edited half-way (the send keeps its own copy), and
 *     only one send runs per server at a time
 *   - only link buttons are kept: a role or private-reply button cannot work in a DM
 * Who may send is the "Message builder: send by DM" option of Who can do what (Administrator by default). The owner can switch the
 * feature off for everyone or for one server (/owner > Features, "Messages by DM").
 *
 * A send in progress is saved in the server's settings (`dmJob`: the people still waiting and the counts), so a restart carries on where it
 * stopped. customIds: mbdm:stop:<server id>, mbdm:start:<server id>.
 */

const crypto = require('crypto');
const { ButtonBuilder, ButtonStyle, ActionRowBuilder, MessageFlags } = require('discord.js');
const { run, selectAll, selectOne } = require('./database');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { duration } = require('./duration');
const { log } = require('./logger');

const GAP_MS = 2000;                 // one DM about every two seconds, per server
const MAX_PER_SEND = 1000;           // more than this in one send is refused: use a role, or send in parts
const PICK_MAX = 25, ROLE_MAX = 10;  // what one menu can hold
const PAUSE_MS = 10 * 60_000, MAX_PAUSES = 3;   // when Discord says DMs are being opened too fast
const WHO = { people: 'Hand-picked members', roles: 'Members with chosen roles', all: 'Everyone in the server' };
const eph = MessageFlags.Ephemeral;

const active = new Set();            // servers with a send in progress
let timer = null;

const B = () => require('./messageBuilder');
const plain = (t) => String(t || 'that server').replace(/[*_`~|>\\]/g, '');

// ---------- who has stopped messages ----------
const isStopped = async (guildId, userId) => !!(await selectOne('SELECT user_id FROM dm_stops WHERE guild_id = ? AND user_id = ?', [String(guildId), String(userId)]));
async function setStopped(guildId, userId, stop) {
  if (stop) await run('INSERT INTO dm_stops (guild_id, user_id, at) VALUES (?, ?, ?) ON CONFLICT (guild_id, user_id) DO NOTHING', [String(guildId), String(userId), Date.now()]);
  else await run('DELETE FROM dm_stops WHERE guild_id = ? AND user_id = ?', [String(guildId), String(userId)]);
}
const stoppedGuilds = async (userId) => (await selectAll('SELECT guild_id FROM dm_stops WHERE user_id = ? ORDER BY at', [String(userId)])).map(r => String(r.guild_id));
const stoppedIn = async (guildId) => new Set((await selectAll('SELECT user_id FROM dm_stops WHERE guild_id = ?', [String(guildId)])).map(r => String(r.user_id)));

// ---------- the audience ----------
/** The audience saved on a message, with anything missing filled in. A new message goes to nobody until someone is picked. */
function audience(item) {
  const d = item?.dm || {};
  return { who: WHO[d.who] ? d.who : 'people', roles: (Array.isArray(d.roles) ? d.roles : []).map(String).slice(0, ROLE_MAX), people: (Array.isArray(d.people) ? d.people : []).map(String).slice(0, PICK_MAX) };
}

async function everyone(guild) {
  try { await guild.members.fetch(); } catch { /* the members already known are used */ }
  return [...guild.members.cache.values()];
}

/** Who a send would reach right now: { ids, left: people left out because they pressed Stop, total }. */
async function recipients(guild, item) {
  const a = audience(item);
  let list;
  if (a.who === 'people') {
    const found = await Promise.all(a.people.map(id => guild.members.cache.get(id) || guild.members.fetch(id).catch(() => null)));
    list = found.filter(Boolean);
  } else {
    list = await everyone(guild);
    if (a.who === 'roles') { const roles = a.roles.filter(r => guild.roles.cache.has(r)); list = roles.length ? list.filter(m => roles.some(r => m.roles.cache.has(r))) : []; }
  }
  const people = list.filter(m => !m.user.bot), stopped = await stoppedIn(guild.id);
  const ids = people.filter(m => !stopped.has(m.id)).map(m => m.id);
  return { ids, left: people.length - ids.length, total: people.length };
}

// ---------- the message ----------
/** What a DM carries: the saved wording, link buttons only. Kept as its own copy so a send never changes when the message is edited. */
const snapshot = (item) => ({
  key: item.key, name: item.name, format: item.format, title: item.title || '', text: item.text || '', footer: item.footer || '', colour: Number.isInteger(item.colour) ? item.colour : null,
  image: item.image || '', thumb: item.thumb || '', buttons: (item.buttons || []).filter(b => b.kind === 'link').map(b => ({ kind: 'link', label: b.label, url: b.url, ...(b.emoji ? { emoji: b.emoji } : {}) })),
});
const fingerprint = (item) => crypto.createHash('sha1').update(JSON.stringify(snapshot(item))).digest('hex').slice(0, 16);

/** The message as it goes to one person: who sent it is written at the bottom, and the Stop button comes last. */
function build(guild, snap) {
  const stop = new ButtonBuilder().setCustomId(`mbdm:stop:${guild.id}`).setLabel('Stop messages from this server').setStyle(ButtonStyle.Secondary);
  const item = { ...snap, footer: `${snap.footer ? `${snap.footer} · ` : ''}Sent by the staff of ${guild.name}` };
  const out = B().build(guild, item, { tail: [stop] });
  return { ...out.send, allowedMentions: { parse: [] } };
}

/** Send the message to one person. Returns 'sent', 'closed' (their DMs are closed to the bot), 'slow' (Discord asked for a pause) or 'failed'. */
async function deliver(user, payload) {
  try { await user.send(payload); return 'sent'; }
  catch (err) {
    if (err?.code === 50007) return 'closed';
    if (err?.code === 40003) return 'slow';
    return 'failed';
  }
}

/** The test: the same message, sent to the person who is setting it up. */
async function sendTest(guild, item, user) {
  const result = await deliver(user, build(guild, snapshot(item)));
  if (result === 'sent') B().update(guild.id, item.key, { dmTest: { hash: fingerprint(item), at: Date.now() } });
  return result;
}
const tested = (item) => !!item?.dmTest && item.dmTest.hash === fingerprint(item);

// ---------- a send ----------
const jobOf = (guildId) => getGuildConfig(guildId).dmJob || null;
const progress = (job) => (job ? { done: job.sent + job.closed + job.failed + job.skipped, total: job.total, ...job } : null);

/** Begin sending. Needs a tested message, someone to send it to and no other send running. */
async function start(guild, item, by) {
  if (jobOf(guild.id)) return { ok: false, text: 'A message is already being sent in this server. Wait for it to finish.' };
  if (!tested(item)) return { ok: false, text: 'Send yourself a test first. The message has to be tested again after any change.' };
  const r = await recipients(guild, item);
  if (!r.ids.length) return { ok: false, text: 'Nobody would get it. Pick who it goes to first.' };
  if (r.ids.length > MAX_PER_SEND) return { ok: false, text: `That is ${r.ids.length} people. One send can reach ${MAX_PER_SEND}. Send it to a role instead, or to hand-picked members.` };
  setGuildConfig(guild.id, { dmJob: { key: item.key, name: item.name, by: String(by), at: Date.now(), total: r.ids.length, queue: r.ids, sent: 0, closed: 0, failed: 0, skipped: 0, left: r.left, pauses: 0, pausedUntil: 0, item: snapshot(item) } });
  active.add(guild.id);
  return { ok: true, count: r.ids.length, left: r.left };
}

function finish(guild, job, why = null) {
  setGuildConfig(guild.id, { dmJob: undefined });
  active.delete(guild.id);
  const last = { at: Date.now(), by: job.by, total: job.total, sent: job.sent, closed: job.closed, failed: job.failed, skipped: job.skipped, left: job.left || 0, ...(why ? { ended: why } : {}) };
  B().update(guild.id, job.key, { dmLast: last });
  log('INFO', 'Messages by DM finished', { tag: 'MEMBER', guild: guild.name, message: job.name, sent: job.sent, closed: job.closed, failed: job.failed, skipped: job.skipped, stopped: job.left || 0, ...(why ? { ended: why } : {}) });
  try { require('./diagnostics').audit({ action: 'Setup: message builder, sent by DM', actor: job.by, guild, details: `${job.sent} of ${job.total} delivered` }); } catch { /* the record is a courtesy */ }
}

/** Send to the next person waiting in one server. */
async function step(client, guildId) {
  const job = jobOf(guildId), guild = client.guilds.cache.get(guildId);
  if (!job || !guild) { active.delete(guildId); return; }
  if (!require('./features').on('messageDms', guildId)) return finish(guild, job, 'The owner switched sending by DM off');
  if (job.pausedUntil > Date.now()) return;
  const id = job.queue[0];
  if (!id) return finish(guild, job);
  if (await isStopped(guildId, id)) { job.queue.shift(); job.skipped++; return setGuildConfig(guildId, { dmJob: job }); }   // pressed Stop while the send was running
  const member = await guild.members.fetch(id).catch(() => null);
  if (!member) { job.queue.shift(); job.skipped++; return setGuildConfig(guildId, { dmJob: job }); }   // left the server
  const result = await deliver(member.user, build(guild, job.item));
  if (result === 'slow') {
    job.pauses++; job.pausedUntil = Date.now() + PAUSE_MS;
    log('WARN', 'Discord asked the bot to slow down while sending messages by DM', { tag: 'MEMBER', guild: guild.name, pause: duration(PAUSE_MS), pauses: job.pauses });
    if (job.pauses >= MAX_PAUSES) return finish(guild, job, 'Discord kept asking the bot to slow down, so the rest were not sent');
    return setGuildConfig(guildId, { dmJob: job });
  }
  job.queue.shift();
  job[result]++;
  setGuildConfig(guildId, { dmJob: job });
}

async function tick(client) {
  for (const guildId of [...active]) {
    try { await step(client, guildId); }
    catch (err) { log('WARN', 'A message by DM could not be sent', { tag: 'MEMBER', guild: guildId, err }); }
  }
}

/** Carry on with any send that was running when the bot stopped. */
function startSending(client) {
  if (timer) return;
  for (const guild of client.guilds.cache.values()) if (jobOf(guild.id)) active.add(guild.id);
  timer = require('./jobs').every('messageDms', GAP_MS, () => tick(client));
}

// ---------- the Stop button ----------
async function handle(interaction) {
  if (!interaction.isButton()) return false;
  const [, what, guildId] = interaction.customId.split(':');
  if (!['stop', 'start'].includes(what) || !/^\d{15,25}$/.test(guildId || '')) return false;
  const name = plain(interaction.client.guilds.cache.get(guildId)?.name);
  await setStopped(guildId, interaction.user.id, what === 'stop');
  if (what === 'start') { await interaction.update({ content: `Done. The staff of **${name}** can send you messages through POW-Bot again.`, components: [] }); return true; }
  const again = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`mbdm:start:${guildId}`).setLabel('Undo').setStyle(ButtonStyle.Secondary));
  await interaction.reply({ content: `Done. The staff of **${name}** will not be able to send you messages through POW-Bot any more. You can change this any time with /privacy.`, components: [again], flags: eph });
  return true;
}

module.exports = {
  GAP_MS, MAX_PER_SEND, PICK_MAX, ROLE_MAX, WHO,
  isStopped, setStopped, stoppedGuilds, audience, recipients, snapshot, fingerprint, build, deliver, sendTest, tested,
  jobOf, progress, start, step, tick, startSending, handle,
};
