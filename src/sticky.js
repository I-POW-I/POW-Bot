/**
 * Sticky messages: a message the bot keeps at the bottom of a channel. When people chat, the bot waits a few seconds, deletes its old
 * copy and posts it again underneath. Set up in /setup > Sticky messages. Stored in the server's settings under `sticky`:
 *   items: [{ channelId, text, messageId }]   at most 10 channels
 */

const { EmbedBuilder } = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { withLock } = require('./db/lock');
const { log } = require('./logger');

const MAX_ITEMS = 10, MAX_TEXT = 1500, WAIT_MS = 5000;
const timers = new Map();   // channel id → pending repost

const items = (guildId) => (getGuildConfig(guildId).sticky?.items || []).filter(i => i && /^\d{5,25}$/.test(String(i.channelId)) && i.text);
const find = (guildId, channelId) => items(guildId).find(i => i.channelId === channelId) || null;
const write = (guildId, list) => setGuildConfig(guildId, { sticky: { items: list.slice(0, MAX_ITEMS) } });

const embedOf = (text) => new EmbedBuilder().setColor(0xF5B642).setDescription(String(text).slice(0, 4000)).setFooter({ text: '📌 Sticky message' });

function setItem(guildId, channelId, text) {
  const list = items(guildId), at = list.findIndex(i => i.channelId === channelId);
  const clean = String(text).trim().slice(0, MAX_TEXT);
  if (!clean) return { ok: false, error: 'The message is empty.' };
  if (at < 0 && list.length >= MAX_ITEMS) return { ok: false, error: `A server can have ${MAX_ITEMS} sticky messages. Remove one first.` };
  if (at >= 0) list[at] = { ...list[at], text: clean }; else list.push({ channelId, text: clean, messageId: null });
  write(guildId, list); return { ok: true };
}
async function removeItem(guild, channelId) {
  const item = find(guild.id, channelId);
  if (item) { await withdraw(guild, item); write(guild.id, items(guild.id).filter(i => i.channelId !== channelId)); }
  return !!item;
}
async function withdraw(guild, item) {
  if (!item.messageId) return;
  const ch = guild.channels.cache.get(item.channelId);
  await ch?.messages?.delete?.(item.messageId).catch(() => {});
}

/** Post it again at the bottom (also used to post it for the first time). */
async function repost(guild, channelId) {
  return withLock(`sticky:${channelId}`, async () => {
    const item = find(guild.id, channelId), ch = guild.channels.cache.get(channelId);
    if (!item || !ch?.isTextBased?.() || !ch.permissionsFor(guild.members.me)?.has(['ViewChannel', 'SendMessages', 'EmbedLinks'])) return null;
    await withdraw(guild, item);
    const msg = await ch.send({ embeds: [embedOf(item.text)], allowedMentions: { parse: [] } }).catch(err => { log('INFO', 'A sticky message could not be posted', { guild: guild.name, err: err.message }); return null; });
    write(guild.id, items(guild.id).map(i => i.channelId === channelId ? { ...i, messageId: msg?.id || null } : i));
    return msg;
  });
}

function onMessage(message) {
  if (!message.guild || !require('./features').on('stickyMessages', message.guild.id)) return;
  const item = find(message.guild.id, message.channelId);
  if (!item || message.id === item.messageId || timers.has(message.channelId)) return;
  const t = setTimeout(() => { timers.delete(message.channelId); repost(message.guild, message.channelId).catch(() => {}); }, WAIT_MS);
  t.unref?.(); timers.set(message.channelId, t);
}

module.exports = { MAX_ITEMS, MAX_TEXT, items, find, setItem, removeItem, repost, onMessage, embedOf };
