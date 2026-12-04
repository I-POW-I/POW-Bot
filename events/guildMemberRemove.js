const { Events, EmbedBuilder } = require('discord.js');
const { log }                    = require('../src/logger');
const { getEventLogChannel } = require('../src/guildConfig');
const { duration } = require('../src/duration');

module.exports = {
  name: Events.GuildMemberRemove,
  once: false,

  async execute(member) {
    const { guild } = member;
    const removals  = require('../src/removal');
    const lookup    = removals.lookup(guild, member.id);   // starts now, answers in a second or two (the audit log is written a moment late)

    // ── 1. Leave post (see src/welcome.js) ────────────────────────────────────
    await require('../src/welcome').onLeave(member);

    // Was it a kick or a ban, and by whom? (Also tells the verification card how they went.)
    const removal = await lookup;
    const kick = removal?.how ? removal : null;

    // Keep the member history up to date (feeds /members and the verification log)
    try { await require('../src/verification').onMemberLeave(member, removals.describe(removal, guild.client.user.id)); }
    catch (err) { log('WARN', 'Could not record member leave', { guild: guild.name, err }); }

    // ── 2. Admin log embed ────────────────────────────────────────────────────
    const logChannelId = require('../src/logs').dest(guild, kick ? ({ kicked: 'memberKick', banned: 'memberBan', softbanned: 'memberSoftban' })[kick.how] : 'memberLeave', { userId: member.id, member, user: member.user });
    if (!logChannelId) return;

    try {
      const logChannel = await guild.channels.fetch(logChannelId);
      if (!logChannel?.isTextBased()) return;

      const user    = member.user;
      const joinedAt = member.joinedAt;
      const timeInServer = joinedAt ? duration(Date.now() - joinedAt.getTime()) : 'Unknown';

      const roles = member.roles?.cache
        .filter(r => r.id !== guild.id)
        .sort((a, b) => b.position - a.position)
        .first(5)
        .map(r => `<@&${r.id}>`);

      const embed = new EmbedBuilder()
        .setColor(kick ? 0xFF7043 : 0xED4245)
        .setTitle(!kick ? '👋 Member left' : kick.how === 'banned' ? '🔨 Member banned' : kick.how === 'softbanned' ? '🧹 Member softbanned' : '👢 Member kicked')
        .setAuthor({ name: user.tag, iconURL: user.displayAvatarURL({ dynamic: true }) })
        .setThumbnail(user.displayAvatarURL({ dynamic: true, size: 256 }))
        .addFields(
          { name: 'Member',         value: `${user} — ${user.tag}`, inline: false },
          { name: 'Time in Server', value: timeInServer,             inline: true  },
          { name: 'Member count',   value: `${guild.memberCount}`,   inline: true  },
          { name: '\u200b',         value: '\u200b',                 inline: true  },
        );

      if (kick) {
        const botId = guild.client.user.id;
        embed.addFields(
          { name: `${kick.how[0].toUpperCase()}${kick.how.slice(1)} by`, value: kick.by ? (kick.by.id === botId ? 'POW-Bot' : `${kick.by} — ${kick.by.tag}`) : 'Unknown', inline: true },
          { name: 'Reason', value: kick.reason || 'No reason given', inline: false },
        );
      } else if (removal?.unknown) {
        embed.setFooter({ text: 'The bot cannot see the audit log here, so it cannot tell if they left or were removed. Give it View Audit Log.' });
      }

      if (roles?.length > 0) {
        embed.addFields({ name: 'Roles', value: roles.join(' '), inline: false });
      }

      await logChannel.send({ embeds: [embed] });
    } catch (err) {
      log('WARN', 'Failed to send member leave log', { err });
    }
  },
};
