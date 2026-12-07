/**
 * Suggestions: /suggest posts an idea in the suggestions channel with vote buttons. Staff decide with /suggestion.
 * One vote per member (pressing the other button switches it, pressing the same one takes it back).
 * Settings (server config): suggestOn, suggestChannelId, suggestThreads, suggestDm
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const database = require('./database');
const { getGuildConfig } = require('./guildConfig');
const messages = require('./messages');

const STATUS = {
  open:        { label: 'Open',        colour: 0x5865F2 },
  approved:    { label: 'Approved',    colour: 0x57F287 },
  denied:      { label: 'Denied',      colour: 0xED4245 },
  considered:  { label: 'Considered',  colour: 0xFEE75C },
  implemented: { label: 'Implemented', colour: 0x2ECC71 },
};
const MAX_TEXT = 1500;
const settings = (guildId) => { const c = getGuildConfig(guildId); return { on: c.suggestOn === true, channelId: c.suggestChannelId || null, threads: c.suggestThreads === true, dm: c.suggestDm !== false }; };
const get = (id) => database.selectOne('SELECT * FROM suggestions WHERE id = ?', [id]);

async function tally(id) {
  const rows = await database.selectAll('SELECT vote, COUNT(*) AS n FROM suggestion_votes WHERE suggestion_id = ? GROUP BY vote', [id]);
  const n = (v) => Number(rows.find(r => Number(r.vote) === v)?.n || 0); return { up: n(1), down: n(-1) };
}
async function embed(s, votes = null) {
  const v = votes || await tally(s.id), st = STATUS[s.status] || STATUS.open;
  const look = messages.render('suggest.post', s.guild_id, { id: s.id, text: s.text, status: st.label.toLowerCase() });
  const e = new EmbedBuilder().setColor(st.colour).setTitle(look.title).setDescription(look.description).addFields({ name: 'Status', value: st.label, inline: true }, { name: 'Votes', value: `👍 ${v.up}  ·  👎 ${v.down}`, inline: true }, { name: 'From', value: `<@${s.author_id}>`, inline: true });
  if (s.reason) e.addFields({ name: `Reason (${st.label.toLowerCase()})`, value: s.reason.slice(0, 1000) });
  return e;
}
const buttons = (s) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`sg:up:${s.id}`).setEmoji('👍').setLabel('Agree').setStyle(ButtonStyle.Secondary).setDisabled(s.status !== 'open'),
  new ButtonBuilder().setCustomId(`sg:down:${s.id}`).setEmoji('👎').setLabel('Disagree').setStyle(ButtonStyle.Secondary).setDisabled(s.status !== 'open'));

async function submit(guild, user, text) {
  const st = settings(guild.id);
  if (!st.on || !st.channelId) return { ok: false, text: messages.plain('suggest.notSetUp', guild.id, {}) };
  const ch = await guild.channels.fetch(st.channelId).catch(() => null);
  if (!ch?.isTextBased()) return { ok: false, text: messages.plain('suggest.gone', guild.id, {}) };
  const saved = await database.run('INSERT INTO suggestions (guild_id, channel_id, author_id, text, status, created_at) VALUES (?, ?, ?, ?, ?, ?)', [guild.id, ch.id, user.id, text.slice(0, MAX_TEXT), 'open', Date.now()]);
  if (!saved) return { ok: false, text: messages.plain('suggest.gone', guild.id, {}) };   // the save failed: never show an older suggestion in its place
  const s = await database.selectOne('SELECT * FROM suggestions WHERE guild_id = ? AND author_id = ? ORDER BY id DESC LIMIT 1', [guild.id, user.id]);
  const msg = await ch.send({ embeds: [await embed(s)], components: [buttons(s)] }).catch(async () => { await database.run('DELETE FROM suggestions WHERE id = ?', [s.id]); return null; });   // could not post: the idea is not kept without a post
  if (!msg) return { ok: false, text: messages.plain('suggest.gone', guild.id, {}) };
  let threadId = null;
  if (st.threads && msg.startThread) threadId = (await msg.startThread({ name: `Suggestion ${s.id}`.slice(0, 90) }).catch(() => null))?.id || null;
  await database.run('UPDATE suggestions SET message_id = ?, thread_id = ? WHERE id = ?', [msg.id, threadId, s.id]);
  return { ok: true, id: s.id, channel: ch };
}

/** The vote buttons. */
async function vote(interaction) {
  const [, dir, rawId] = interaction.customId.split(':'), id = Number(rawId), s = await get(id);
  if (!s || s.status !== 'open') return interaction.reply({ content: messages.plain('suggest.closed', interaction.guild?.id, {}), flags: [64] });
  const want = dir === 'up' ? 1 : -1, cur = await database.selectOne('SELECT vote FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?', [id, interaction.user.id]);
  if (cur && Number(cur.vote) === want) await database.run('DELETE FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?', [id, interaction.user.id]);
  else await database.run('INSERT INTO suggestion_votes (suggestion_id, user_id, vote) VALUES (?, ?, ?) ON CONFLICT (suggestion_id, user_id) DO UPDATE SET vote = excluded.vote', [id, interaction.user.id, want]);
  await interaction.update({ embeds: [await embed(s)], components: [buttons(s)] });
  return true;
}

/** Staff decision. status: approved | denied | considered | implemented | open */
async function decide(guild, id, status, reason, by) {
  const s = await get(id); if (!s || s.guild_id !== guild.id) return { ok: false, text: messages.plain('suggest.cmdNotFound', guild.id, {}) };
  if (!STATUS[status]) return { ok: false, text: messages.plain('suggest.cmdBadStatus', guild.id, {}) };
  await database.run('UPDATE suggestions SET status = ?, reason = ?, decided_by = ? WHERE id = ?', [status, reason || null, by.id, id]);
  const n = { ...s, status, reason: reason || null };
  const ch = await guild.channels.fetch(s.channel_id).catch(() => null), msg = ch?.isTextBased() && s.message_id ? await ch.messages.fetch(s.message_id).catch(() => null) : null;
  if (msg) await msg.edit({ embeds: [await embed(n)], components: [buttons(n)] }).catch(() => {});
  if (settings(guild.id).dm && status !== 'open') { const u = await guild.client.users.fetch(s.author_id).catch(() => null); if (u) u.send({ embeds: [messages.embedOf('suggest.dm', guild.id, { server: guild.name, id, status: STATUS[status].label.toLowerCase(), reason: reason || '' })] }).catch(() => {}); }
  return { ok: true, text: messages.plain('suggest.cmdDone', guild.id, { id, status: STATUS[status].label.toLowerCase() }) };
}

module.exports = { STATUS, MAX_TEXT, settings, get, tally, embed, buttons, submit, vote, decide };
