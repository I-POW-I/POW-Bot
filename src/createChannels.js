/**
 * Create channels for a feature in one go: a category, one channel per entry, and who may see them.
 * Used by /setup > Logs > Create log channels, and ready for other features that need channels of their own.
 *
 *   createChannels(guild, { categoryName, channels: [{ key, name, topic }], viewerRoleIds, extraBotPerms, reason })
 *     -> { ok: true, category, created: [{ key, id, name }], reusedCategory }
 *     -> { ok: false, error }   plain words, nothing half-made is left behind unless some channels were already created
 *
 * Channels are private: @everyone cannot see them, the chosen roles can read (not write), and the bot can post. Anyone with
 * Administrator sees them anyway. An existing category with the same name is reused.
 */

const { ChannelType, PermissionFlagsBits: P } = require('discord.js');

const BOT_PERMS = [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory];

function overwrites(guild, viewerRoleIds) {
  const list = [
    { id: guild.roles.everyone.id, deny: [P.ViewChannel] },
    { id: guild.members.me.id, allow: BOT_PERMS },
  ];
  for (const id of viewerRoleIds) if (id !== guild.roles.everyone.id) list.push({ id, allow: [P.ViewChannel, P.ReadMessageHistory], deny: [P.SendMessages] });
  return list;
}

async function createChannels(guild, { categoryName = 'Logs', channels, viewerRoleIds = [], reason = 'Created from /setup' }) {
  const me = guild.members.me;
  if (!me.permissions.has(P.ManageChannels)) return { ok: false, error: 'I need the **Manage Channels** permission to create channels. Give it to my role, or choose existing channels instead.' };
  const perms = overwrites(guild, viewerRoleIds);
  let category = guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name.toLowerCase() === categoryName.toLowerCase()) || null;
  const reusedCategory = !!category;
  const created = [];
  try {
    if (!category) category = await guild.channels.create({ name: categoryName, type: ChannelType.GuildCategory, permissionOverwrites: perms, reason });
    for (const c of channels) {
      const made = await guild.channels.create({ name: c.name, type: ChannelType.GuildText, parent: category.id, topic: c.topic || undefined, permissionOverwrites: perms, reason });
      created.push({ key: c.key, id: made.id, name: made.name });
    }
  } catch (err) {
    const why = /Missing Permissions|50013/i.test(String(err.message) + String(err.code))
      ? 'Discord refused. I can only give myself permissions I have myself, so my role needs View Channel, Send Messages, Embed Links, Attach Files and Read Message History.'
      : err.message;
    return { ok: false, error: `${why}${created.length ? ` (${created.length} channel${created.length === 1 ? ' was' : 's were'} made before that: ${created.map(c => `<#${c.id}>`).join(' ')})` : ''}`, created, category };
  }
  return { ok: true, category, created, reusedCategory };
}

module.exports = { createChannels, BOT_PERMS };
