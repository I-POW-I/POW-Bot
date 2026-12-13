/**
 * Counting: a channel where everyone counts up together, one number each, never two in a row from the same person.
 * A wrong number resets the count to 0 (or, if the server prefers, the message is deleted and the count carries on).
 * Stored in the server's settings under `counting`: on · channelId · count · lastUserId · lastMessageId · best · allowSame · resetOnFail
 */

const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { withLock } = require('./db/lock');

const read = (guildId) => {
  const c = getGuildConfig(guildId).counting || {};
  return { on: c.on === true, channelId: /^\d{5,25}$/.test(String(c.channelId || '')) ? String(c.channelId) : null, count: Math.max(0, Number(c.count) || 0), lastUserId: c.lastUserId || null, lastMessageId: c.lastMessageId || null,
    best: Math.max(0, Number(c.best) || 0), allowSame: c.allowSame === true, resetOnFail: c.resetOnFail !== false };
};
const save = (guildId, patch) => setGuildConfig(guildId, { counting: { ...(getGuildConfig(guildId).counting || {}), ...patch } });
const numberOf = (text) => { const m = String(text || '').match(/^\s*(\d{1,15})(?![\d.,]*\d)/); return m ? Number(m[1]) : null; };

async function onMessage(message) {
  if (!message.guild || message.author.bot) return;
  const c = read(message.guild.id);
  if (!c.on || message.channelId !== c.channelId || !require('./features').on('counting', message.guild.id)) return;
  const n = numberOf(message.content);
  if (n === null) return;   // chat in the channel is left alone
  await withLock(`counting:${message.guild.id}`, async () => {
    const now = read(message.guild.id), want = now.count + 1;
    const same = !now.allowSame && now.lastUserId === message.author.id && now.count > 0;
    if (n === want && !same) {
      save(message.guild.id, { count: n, lastUserId: message.author.id, lastMessageId: message.id, best: Math.max(now.best, n) });
      await message.react(n > now.best ? '☑️' : '✅').catch(() => {});
      return;
    }
    await message.react('❌').catch(() => {});
    if (now.resetOnFail) {
      save(message.guild.id, { count: 0, lastUserId: null, lastMessageId: null });
      await message.channel.send({ content: `❌ <@${message.author.id}> ${same ? 'counted twice in a row' : `wrote **${n}**, but the next number was **${want}**`}. The count was **${now.count}**. Start again from **1**.${now.best ? ` Best so far: ${now.best}.` : ''}`, allowedMentions: { users: [message.author.id] } }).catch(() => {});
    } else {
      await message.delete().catch(() => {});
      await message.channel.send({ content: `❌ <@${message.author.id}>, ${same ? 'someone else has to count next' : `the next number is **${want}**`}.`, allowedMentions: { users: [message.author.id] } }).then(m => setTimeout(() => m.delete().catch(() => {}), 8000).unref?.()).catch(() => {});
    }
  });
}

/** Someone deleted the number the count stands on: say what the next one is so nobody is fooled. */
async function onDelete(message) {
  if (!message.guild || !message.id) return;
  const c = read(message.guild.id);
  if (!c.on || message.channelId !== c.channelId || c.lastMessageId !== message.id) return;
  const ch = message.channel ?? message.guild.channels.cache.get(c.channelId);
  await ch?.send({ content: `👀 <@${c.lastUserId}> deleted their number. The count is at **${c.count}**, so the next number is **${c.count + 1}**.`, allowedMentions: { users: [c.lastUserId] } }).catch(() => {});
}

module.exports = { read, save, numberOf, onMessage, onDelete };
