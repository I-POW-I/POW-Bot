/**
 * Custom commands and auto-replies.
 *   command  a word members type with the server's prefix (default !) or run with /reply name
 *   keyword  a word or phrase anyone writes in a message
 * Replies are text or an embed, with placeholders: {user} {mention} {server} {channel} {members}.
 * Each one has a cooldown and can be limited to roles and channels. A server may have 25.
 * Settings (server config): repliesOn, replyPrefix
 */

const { EmbedBuilder } = require('discord.js');
const database = require('./database');
const { getGuildConfig } = require('./guildConfig');

const MAX = 25, KINDS = { command: 'Command', keyword: 'Keyword' };
const settings = (guildId) => { const c = getGuildConfig(guildId); return { on: c.repliesOn === true, prefix: (c.replyPrefix || '!').slice(0, 3) }; };
const csv = (v) => String(v || '').split(',').filter(Boolean);

const all = (guildId) => database.selectAll('SELECT * FROM custom_replies WHERE guild_id = ? ORDER BY kind, trigger', [String(guildId)]);
const get = (id) => database.selectOne('SELECT * FROM custom_replies WHERE id = ?', [id]);
async function add({ guildId, kind, trigger, reply, embedTitle = null, cooldown = 5, by }) {
  trigger = String(trigger).trim().toLowerCase().replace(/^[!/.?]+/, '');
  if (!KINDS[kind]) throw new Error('Pick Command or Keyword.');
  if (!trigger || trigger.length > 50 || (kind === 'command' && /\s/.test(trigger))) throw new Error(kind === 'command' ? 'A command is one word, up to 50 letters.' : 'The trigger must be 1 to 50 characters.');
  if (!String(reply).trim()) throw new Error('Write a reply.');
  if ((await all(guildId)).length >= MAX) throw new Error(`A server can have ${MAX} custom replies.`);
  if ((await all(guildId)).some(r => r.kind === kind && r.trigger === trigger)) throw new Error(`There is already a ${kind} called "${trigger}".`);
  const wait = Number.isFinite(Number(cooldown)) ? Math.min(3600, Math.max(0, Number(cooldown))) : 5;
  const saved = await database.run('INSERT INTO custom_replies (guild_id, kind, trigger, reply, embed_title, cooldown_s, uses, created_by) VALUES (?, ?, ?, ?, ?, ?, 0, ?)', [String(guildId), kind, trigger, String(reply).slice(0, 1800), embedTitle ? String(embedTitle).slice(0, 200) : null, wait, by]);
  if (!saved) throw new Error('The reply could not be saved. Try again in a moment.');
  return database.selectOne('SELECT * FROM custom_replies WHERE guild_id = ? AND kind = ? AND trigger = ?', [String(guildId), kind, trigger]);
}
const remove = (guildId, id) => database.run('DELETE FROM custom_replies WHERE guild_id = ? AND id = ?', [String(guildId), id]);
const limit = (guildId, id, { roles, channels }) => database.run('UPDATE custom_replies SET role_ids = ?, channel_ids = ? WHERE guild_id = ? AND id = ?', [roles.join(','), channels.join(','), String(guildId), id]);

const fill = (text, ctx) => String(text).replace(/\{user\}/gi, ctx.user).replace(/\{mention\}/gi, ctx.mention).replace(/\{server\}/gi, ctx.server).replace(/\{channel\}/gi, ctx.channel).replace(/\{members\}/gi, ctx.members);
function payload(r, ctx) {
  const text = fill(r.reply, ctx);
  return r.embed_title ? { embeds: [new EmbedBuilder().setColor(0x5865F2).setTitle(fill(r.embed_title, ctx).slice(0, 256)).setDescription(text.slice(0, 4000))], allowedMentions: { parse: [] } } : { content: text.slice(0, 2000), allowedMentions: { parse: [] } };
}

const cool = new Map();   // reply id:channel → last use
/** May this reply run for this member in this channel right now? */
function allowed(r, member, channelId, now = Date.now()) {
  const roles = csv(r.role_ids), chans = csv(r.channel_ids);
  if (roles.length && !roles.some(id => member.roles.cache.has(id))) return false;
  if (chans.length && !chans.includes(channelId)) return false;
  const key = `${r.id}:${channelId}`; if (now - (cool.get(key) || 0) < Number(r.cooldown_s) * 1000) return false;
  return true;
}
const mark = (r, channelId, now = Date.now()) => { cool.set(`${r.id}:${channelId}`, now); if (cool.size > 2000) cool.delete(cool.keys().next().value); return database.run('UPDATE custom_replies SET uses = uses + 1 WHERE id = ?', [r.id]); };
const context = (guild, user, channel) => ({ user: user.displayName || user.username, mention: `${user}`, server: guild.name, channel: `${channel}`, members: String(guild.memberCount) });

/** Called for every message. Returns true when a reply was sent. */
async function handleMessage(message, now = Date.now()) {
  if (!message.guild || message.author.bot || !message.content) return false;
  if (!require('./features').on('customReplies', message.guild.id)) return false;
  const s = settings(message.guild.id); if (!s.on) return false;
  const rows = await all(message.guild.id); if (!rows.length) return false;
  const text = message.content.toLowerCase(); let hit = null;
  if (text.startsWith(s.prefix)) { const word = text.slice(s.prefix.length).split(/\s+/)[0]; hit = rows.find(r => r.kind === 'command' && r.trigger === word); }
  if (!hit) hit = rows.find(r => r.kind === 'keyword' && new RegExp(`(^|[^\\p{L}\\p{N}])${r.trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(text));
  if (!hit || !allowed(hit, message.member, message.channel.id, now)) return false;
  await mark(hit, message.channel.id, now);
  await message.channel.send(payload(hit, context(message.guild, message.author, message.channel))).catch(() => {});
  return true;
}

module.exports = { MAX, KINDS, settings, all, get, add, remove, limit, fill, payload, allowed, mark, context, handleMessage };
