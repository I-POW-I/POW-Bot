const { Events, EmbedBuilder } = require('discord.js');
const { enabled, serverRoute } = require('../src/logs');
const { log } = require('../src/logger');

/** Names and avatars log (off until a server switches it on): shown in each server the person is in. */
module.exports = {
  name: Events.UserUpdate,
  async execute(oldUser, newUser) {
    try {
      const nameChanged = oldUser.username !== newUser.username || oldUser.globalName !== newUser.globalName, avatarChanged = oldUser.avatar !== newUser.avatar;
      if (oldUser.partial || (!nameChanged && !avatarChanged)) return;
      for (const guild of newUser.client.guilds.cache.values()) {
        if (!guild.members.cache.has(newUser.id) || !enabled(guild.id, 'server') || !enabled(guild.id, 'profile')) continue;
        const id = serverRoute(guild.id, 'profile'), ch = id ? await guild.channels.fetch(id).catch(() => null) : null;
        if (!ch?.isTextBased()) continue;
        const e = new EmbedBuilder().setColor(0x5865F2).setTitle(avatarChanged && !nameChanged ? 'Avatar changed' : 'Name changed').setAuthor({ name: newUser.tag, iconURL: newUser.displayAvatarURL() }).setDescription(`<@${newUser.id}>`).setTimestamp();
        if (nameChanged) e.addFields({ name: 'Before', value: `${oldUser.globalName || oldUser.username} (@${oldUser.username})`.slice(0, 200), inline: true }, { name: 'After', value: `${newUser.globalName || newUser.username} (@${newUser.username})`.slice(0, 200), inline: true });
        if (avatarChanged) e.setThumbnail(newUser.displayAvatarURL());
        await ch.send({ embeds: [e] }).catch(() => {});
      }
    } catch (err) { log('WARN', 'Profile log failed', { err }); }
  },
};
