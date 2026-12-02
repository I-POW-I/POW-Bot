const { Events, EmbedBuilder } = require('discord.js');
const { enabled, serverRoute } = require('../src/logs');
const { log } = require('../src/logger');

/** Boost log: someone starts or stops boosting. Everything else about a member is logged from the audit log. */
module.exports = {
  name: Events.GuildMemberUpdate,
  async execute(oldMember, newMember) {
    try {
      const guild = newMember.guild, before = oldMember.premiumSinceTimestamp || null, after = newMember.premiumSinceTimestamp || null;
      if (oldMember.partial || (!before) === (!after)) return;
      if (!enabled(guild.id, 'server') || !enabled(guild.id, 'boosts')) return;
      const id = serverRoute(guild.id, 'boosts'), ch = id ? await guild.channels.fetch(id).catch(() => null) : null;
      if (!ch?.isTextBased()) return;
      const on = !!after;
      await ch.send({ embeds: [new EmbedBuilder().setColor(on ? 0xF47FFF : 0xFF7043).setTitle(on ? 'Server boosted' : 'Boost ended').setAuthor({ name: newMember.user.tag, iconURL: newMember.user.displayAvatarURL?.() })
        .setDescription(`${newMember} ${on ? 'started boosting' : 'stopped boosting'} the server. It now has ${guild.premiumSubscriptionCount ?? 0} boost${guild.premiumSubscriptionCount === 1 ? '' : 's'}.`).setTimestamp()] });
    } catch (err) { log('WARN', 'Boost log failed', { err }); }
  },
};
