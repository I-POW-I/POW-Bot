/**
 * Giveaways, run from the /giveaway panel (start, end, reroll, rules).
 * Members press Enter. Optional rules: a role, voice time on this server, account age. A start time can be set for later.
 * A check every 30 seconds starts scheduled ones and ends finished ones. Winners are drawn from people who still meet the rules.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const database = require('./database');
const { log } = require('./logger');
const { duration } = require('./duration');
const messages = require('./messages');

const MAX_RUNNING = 10, MAX_WINNERS = 20, MIN_MS = 10_000, MAX_MS = 60 * 86_400_000;
const stamp = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;
const get = (id) => database.selectOne('SELECT * FROM giveaways WHERE id = ?', [id]);
const entries = (id) => database.selectAll('SELECT user_id FROM giveaway_entries WHERE giveaway_id = ?', [id]).then(r => r.map(x => x.user_id));
const entryCount = async (id) => Number((await database.selectOne('SELECT COUNT(*) AS n FROM giveaway_entries WHERE giveaway_id = ?', [id]))?.n || 0);

async function create({ guildId, channelId, prize, winners = 1, endsAt, startAt = null, hostId, reqRole = null, reqVoiceMin = null, reqAgeDays = null }) {
  const running = Number((await database.selectOne("SELECT COUNT(*) AS n FROM giveaways WHERE guild_id = ? AND status IN ('running','scheduled')", [String(guildId)]))?.n || 0);
  if (running >= MAX_RUNNING) throw Object.assign(new Error(messages.plain('giveaway.cmdTooMany', guildId, { limit: MAX_RUNNING })), { said: true });
  await database.run('INSERT INTO giveaways (guild_id, channel_id, prize, winners, ends_at, host_id, status, start_at, req_role, req_voice_min, req_age_days) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [String(guildId), channelId, prize.slice(0, 200), Math.min(MAX_WINNERS, Math.max(1, winners)), endsAt, hostId, startAt && startAt > Date.now() ? 'scheduled' : 'running', startAt, reqRole, reqVoiceMin, reqAgeDays]);
  return database.selectOne('SELECT * FROM giveaways WHERE guild_id = ? ORDER BY id DESC LIMIT 1', [String(guildId)]);
}

const rules = (g) => [g.req_role ? `Needs the <@&${g.req_role}> role` : null, g.req_voice_min ? `At least ${g.req_voice_min} minutes in voice here` : null, g.req_age_days ? `Account at least ${g.req_age_days} days old` : null].filter(Boolean);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
async function embed(g, count = 0) {
  const done = g.status === 'ended', winners = (g.winner_ids || '').split(',').filter(Boolean);
  const vars = { prize: g.prize, time: stamp(Number(g.ends_at)), host: `<@${g.host_id}>`, count: plural(Number(g.winners), 'winner'), rules: rules(g).map(r => `• ${r}`).join('\n'), winners: winners.map(id => `<@${id}>`).join(' ') };
  const v = messages.render(done ? 'giveaway.ended' : 'giveaway.post', g.guild_id, vars);
  const text = done && !winners.length ? messages.plain('giveaway.endedNone', g.guild_id, vars) : v.description;
  return new EmbedBuilder().setColor(done ? v.colour : 0xF5B642).setTitle(v.title).setDescription(text).setFooter({ text: `${count} ${count === 1 ? 'entry' : 'entries'}${done ? ' · ended' : ''}` });
}
const button = (g) => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`gw:enter:${g.id}`).setLabel(g.status === 'ended' ? 'Ended' : 'Enter').setEmoji('🎁').setStyle(ButtonStyle.Primary).setDisabled(g.status === 'ended'));

/** Does this member meet the giveaway's rules? → null, or the reason they do not. */
async function blocked(g, member, now = Date.now()) {
  if (g.req_role && !member.roles.cache.has(g.req_role)) return messages.plain('giveaway.needRole', g.guild_id, { role: `<@&${g.req_role}>` });
  if (g.req_age_days && now - member.user.createdTimestamp < g.req_age_days * 86_400_000) return messages.plain('giveaway.needAge', g.guild_id, { days: plural(Number(g.req_age_days), 'day') });
  if (g.req_voice_min) {
    const sum = Number((await database.selectOne('SELECT COALESCE(SUM(duration_ms), 0) AS ms FROM vc_sessions WHERE guild_id = ? AND user_id = ?', [g.guild_id, member.id]))?.ms || 0);
    if (sum < g.req_voice_min * 60_000) return messages.plain('giveaway.needVoice', g.guild_id, { minutes: plural(Number(g.req_voice_min), 'minute'), have: plural(Math.floor(sum / 60_000), 'minute') });
  }
  return null;
}

async function post(guild, g) {
  const ch = await guild.channels.fetch(g.channel_id).catch(() => null); if (!ch?.isTextBased()) return false;
  const m = await ch.send({ embeds: [await embed(g)], components: [button(g)] });
  await database.run("UPDATE giveaways SET message_id = ?, status = 'running' WHERE id = ?", [m.id, g.id]); return true;
}

/** The entry button. */
async function enter(interaction) {
  const id = Number(interaction.customId.split(':')[2]), g = await get(id);
  if (!g || g.status !== 'running') return interaction.reply({ content: messages.plain('giveaway.over', interaction.guild?.id, {}), flags: [64] });
  const why = await blocked(g, interaction.member); if (why) return interaction.reply({ content: why, flags: [64] });
  const have = await database.selectOne('SELECT 1 AS x FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?', [id, interaction.user.id]);
  if (have) { await database.run('DELETE FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?', [id, interaction.user.id]); await interaction.reply({ content: messages.plain('giveaway.left', g.guild_id, {}), flags: [64] }); }
  else { await database.run('INSERT INTO giveaway_entries (giveaway_id, user_id, at) VALUES (?, ?, ?)', [id, interaction.user.id, Date.now()]); await interaction.reply({ content: messages.plain('giveaway.in', g.guild_id, {}), flags: [64] }); }
  interaction.message.edit({ embeds: [await embed(g, await entryCount(id))] }).catch(() => {});
  return true;
}

/** Pick winners from people who are still in the server and still meet the rules. */
async function draw(guild, g, count = Number(g.winners), exclude = [], rng = Math.random) {
  const pool = [];
  for (const uid of await entries(g.id)) {
    if (exclude.includes(uid)) continue;
    const m = guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null);
    if (m && !m.user.bot && !(await blocked(g, m))) pool.push(uid);
  }
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool.slice(0, count);
}

async function end(guild, id, { announce = true } = {}) {
  const g = await get(id); if (!g || g.guild_id !== guild.id || g.status === 'ended') return null;
  const winners = await draw(guild, g);
  await database.run("UPDATE giveaways SET status = 'ended', winner_ids = ? WHERE id = ?", [winners.join(','), id]);
  const ended = { ...g, status: 'ended', winner_ids: winners.join(',') };
  const ch = await guild.channels.fetch(g.channel_id).catch(() => null);
  if (ch?.isTextBased()) {
    const msg = g.message_id ? await ch.messages.fetch(g.message_id).catch(() => null) : null;
    if (msg) await msg.edit({ embeds: [await embed(ended, await entryCount(id))], components: [button(ended)] }).catch(() => {});
    if (announce) await ch.send({ content: winners.length ? messages.plain('giveaway.won', g.guild_id, { winners: winners.map(w => `<@${w}>`).join(' '), prize: g.prize }) : messages.plain('giveaway.nobody', g.guild_id, { prize: g.prize }), allowedMentions: { users: winners }, ...(msg ? { reply: { messageReference: msg.id, failIfNotExists: false } } : {}) }).catch(() => {});
  }
  return { winners };
}
async function reroll(guild, id, count = 1) {
  const g = await get(id); if (!g || g.guild_id !== guild.id || g.status !== 'ended') return null;
  const prev = (g.winner_ids || '').split(',').filter(Boolean), more = await draw(guild, g, count, prev);
  if (more.length) { await database.run('UPDATE giveaways SET winner_ids = ? WHERE id = ?', [[...prev, ...more].join(','), id]);
    const ch = await guild.channels.fetch(g.channel_id).catch(() => null); if (ch?.isTextBased()) await ch.send({ content: messages.plain('giveaway.reroll', g.guild_id, { winners: more.map(w => `<@${w}>`).join(' '), prize: g.prize }), allowedMentions: { users: more } }).catch(() => {}); }
  return { winners: more };
}
const list = (guildId) => database.selectAll("SELECT * FROM giveaways WHERE guild_id = ? AND status IN ('running','scheduled') ORDER BY ends_at", [String(guildId)]);

async function tick(client, now = Date.now()) {
  let n = 0;
  for (const g of await database.selectAll("SELECT * FROM giveaways WHERE status = 'scheduled' AND start_at <= ?", [now])) { const guild = client.guilds.cache.get(g.guild_id); if (guild && await post(guild, g).catch(() => false)) n++; else if (!guild) await database.run("UPDATE giveaways SET status = 'ended' WHERE id = ?", [g.id]); }
  for (const g of await database.selectAll("SELECT * FROM giveaways WHERE status = 'running' AND ends_at <= ?", [now])) { const guild = client.guilds.cache.get(g.guild_id); if (guild) { await end(guild, g.id).catch(err => log('WARN', 'Giveaway end failed', { err })); n++; } }
  return n;
}
let timer = null;
const start = (client) => { if (timer) return; timer = setInterval(() => tick(client).catch(() => {}), 30_000); timer.unref?.(); };

module.exports = { MAX_RUNNING, MAX_WINNERS, MIN_MS, MAX_MS, create, get, entries, entryCount, embed, button, blocked, post, enter, draw, end, reroll, list, tick, start, duration };
