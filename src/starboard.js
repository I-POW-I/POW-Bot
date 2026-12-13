/**
 * Starboard: messages that collect enough of one reaction (a star, by default) are copied to a showcase channel, and the copy keeps its star count.
 * Settings (server config, `starboard`): on · channelId · emoji · threshold · selfStar · ignoreChannels
 * Stored in `starboard_posts` (the original message, the copy and the last count): message ids only, never the text.
 *
 * What is never copied: messages from channels @everyone cannot see, from age-restricted channels, or from the showcase channel itself.
 */

const { EmbedBuilder, parseEmoji } = require('discord.js');
const { run, selectOne } = require('./database');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { withLock } = require('./db/lock');
const { log } = require('./logger');

const DEFAULTS = { on: false, channelId: null, emoji: '⭐', threshold: 3, selfStar: false, ignoreChannels: [] };
const LIMITS = { threshold: [1, 50], ignore: 25 };

function settings(guildId) {
  const c = getGuildConfig(guildId).starboard || {};
  const t = Math.round(Number(c.threshold));
  return {
    on: c.on === true, channelId: /^\d{5,25}$/.test(String(c.channelId || '')) ? String(c.channelId) : null, emoji: String(c.emoji || DEFAULTS.emoji).slice(0, 80),
    threshold: Number.isFinite(t) ? Math.min(LIMITS.threshold[1], Math.max(LIMITS.threshold[0], t)) : DEFAULTS.threshold, selfStar: c.selfStar === true,
    ignoreChannels: Array.isArray(c.ignoreChannels) ? [...new Set(c.ignoreChannels.map(String).filter(x => /^\d{5,25}$/.test(x)))].slice(0, LIMITS.ignore) : [],
  };
}
const save = (guildId, patch) => setGuildConfig(guildId, { starboard: { ...(getGuildConfig(guildId).starboard || {}), ...patch } });

/** An emoji typed into a box → what the setting stores: a normal emoji as it is, or a server emoji as <:name:id>. Null when it is neither. */
function parseEmojiText(text) {
  const t = String(text || '').trim();
  const custom = t.match(/^<(a?):(\w{2,32}):(\d{17,20})>$/);
  if (custom) return t;
  if (t && t.length <= 16 && /\p{Extended_Pictographic}/u.test(t)) return t;
  return null;
}
const sameEmoji = (setting, reaction) => {
  const p = parseEmoji(setting);
  return p?.id ? reaction.emoji.id === p.id : reaction.emoji.name === setting;
};

const stars = (n) => n >= 20 ? '🌟' : n >= 10 ? '💫' : '⭐';

function postOf(message, count, emoji) {
  const e = new EmbedBuilder().setColor(0xFFAC33).setAuthor({ name: message.member?.displayName || message.author.username, iconURL: message.author.displayAvatarURL() })
    .setDescription(`${String(message.content || '').slice(0, 3500)}${message.content ? '\n\n' : ''}[Jump to the message](${message.url})`).setTimestamp(message.createdAt);
  const image = message.attachments.find(a => /^image\//.test(a.contentType || '')) || null;
  if (image) e.setImage(image.url);
  else if (message.embeds[0]?.image?.url) e.setImage(message.embeds[0].image.url);
  const others = message.attachments.size - (image ? 1 : 0);
  if (others > 0) e.addFields({ name: 'Attachments', value: `${others} more on the original`, inline: true });
  return { content: `${emoji.startsWith('<') ? emoji : stars(count)} **${count}** · <#${message.channelId}>`, embeds: [e], allowedMentions: { parse: [] } };
}

/** A reaction was added or removed. */
async function onReaction(reaction, user) {
  try {
    if (reaction.partial) reaction = await reaction.fetch();
    let message = reaction.message; if (message.partial) message = await message.fetch();
    const guild = message.guild; if (!guild || user.bot) return;
    const s = settings(guild.id);
    if (!s.on || !s.channelId || !require('./features').on('starboard', guild.id) || !sameEmoji(s.emoji, reaction)) return;
    if (message.channelId === s.channelId || s.ignoreChannels.includes(message.channelId) || s.ignoreChannels.includes(message.channel?.parentId)) return;
    const ch = message.channel;
    if (ch?.nsfw || !ch?.permissionsFor?.(guild.roles.everyone)?.has('ViewChannel')) return;   // nothing from a private or age-restricted channel goes to a showcase
    const target = guild.channels.cache.get(s.channelId);
    if (!target?.isTextBased?.() || !target.permissionsFor(guild.members.me)?.has(['ViewChannel', 'SendMessages', 'EmbedLinks'])) return;

    await withLock(`star:${guild.id}:${message.id}`, async () => {
      const users = await reaction.users.fetch({ limit: 100 });
      let count = users.filter(u => !u.bot && (s.selfStar || u.id !== message.author?.id)).size;
      if (reaction.count > 100) count = reaction.count - (users.has(message.author?.id) && !s.selfStar ? 1 : 0);
      const row = await selectOne('SELECT star_message_id FROM starboard_posts WHERE guild_id = ? AND message_id = ?', [guild.id, message.id]);
      const copy = row?.star_message_id ? await target.messages.fetch(row.star_message_id).catch(() => null) : null;
      if (count >= s.threshold) {
        const view = postOf(message, count, s.emoji);
        let id = copy?.id || null;
        if (copy) await copy.edit({ content: view.content }).catch(() => {});
        else id = (await target.send(view).catch(err => { log('INFO', 'Starboard post failed', { guild: guild.name, err: err.message }); return null; }))?.id || null;
        await run('INSERT INTO starboard_posts (guild_id, message_id, channel_id, star_message_id, stars) VALUES (?, ?, ?, ?, ?) ON CONFLICT (guild_id, message_id) DO UPDATE SET star_message_id = excluded.star_message_id, stars = excluded.stars', [guild.id, message.id, message.channelId, id, count]);
      } else if (row) {
        if (copy) await copy.delete().catch(() => {});
        await run('UPDATE starboard_posts SET star_message_id = NULL, stars = ? WHERE guild_id = ? AND message_id = ?', [count, guild.id, message.id]);
      }
    });
  } catch (err) { log('WARN', 'Starboard error', { err: err.message }); }
}

module.exports = { DEFAULTS, LIMITS, settings, save, parseEmojiText, sameEmoji, postOf, onReaction };
