const { Events, ChannelType, PermissionFlagsBits, AuditLogEvent } = require('discord.js');
const { log }          = require('../src/logger');
const { audit }        = require('../src/diagnostics');
const globalConfig     = require('../src/globalConfig');

/** First text channel the bot can actually post in (system channel preferred). */
function findPostableChannel(guild) {
  const me = guild.members.me;
  const ok = (c) => c && c.type === ChannelType.GuildText && c.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]);
  if (ok(guild.systemChannel)) return guild.systemChannel;
  return guild.channels.cache.filter(ok).sort((a, b) => a.rawPosition - b.rawPosition).first() || null;
}

/** Who added the bot: the audit log has it, a moment after the join. Null when it cannot be seen (View Audit Log missing, or no entry yet). */
async function whoAdded(guild) {
  try {
    if (!guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) return { missing: true };
    for (const wait of [1000, 2500]) {
      await new Promise(r => setTimeout(r, wait));
      const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.BotAdd, limit: 5 });
      const entry = logs.entries.find(e => e.target?.id === guild.client.user.id && Date.now() - e.createdTimestamp < 120_000);
      if (entry?.executor) return { user: entry.executor };
    }
  } catch { /* cannot see it */ }
  return {};
}

module.exports = {
  findPostableChannel,
  name: Events.GuildCreate,
  once: false,

  async execute(guild, client) {
    // Servers blocked by the bot owner (/owner server ban) are left immediately
    if (globalConfig.isGuildBanned(guild.id)) {
      audit({ action: 'Left a blocked server', guild, details: 'It tried to add the bot again' });
      try { await guild.leave(); } catch (err) { log('ERROR', 'Could not leave a blocked server', { guild: guild.name, err }); }
      return;
    }

    // With approval switched on, a new server waits until the owner says yes (see src/approval.js)
    try { await require('../src/approval').onJoin(guild, client || guild.client); } catch (err) { log('WARN', 'Approval check failed', { guild: guild.name, err }); }

    const added = await whoAdded(guild);
    const owner = await guild.fetchOwner().then(m => m.user).catch(() => null);
    const who = (u) => `${u.tag || u.username} (${u.id})`;
    audit({ action: 'Joined a server', actor: added.user || null, guild, details: [
      `${guild.memberCount} members`,
      `owner ${owner ? who(owner) : guild.ownerId}`,
      added.user ? `added by ${who(added.user)}` : added.missing ? 'added by: unknown (the bot was not given View Audit Log)' : 'added by: unknown',
    ].join(' · ') });

    // Tell the admins how to get started (no need for the bot owner to help)
    try {
      const channel = findPostableChannel(guild);
      if (!channel) return;
      await channel.send({
        embeds: [require('../src/messages').embedOf('join.thanks', guild.id, { server: guild.name })],
      });
    } catch (err) {
      log('WARN', 'Could not post the getting-started message', { guild: guild.name, err });
    }
  },
};
