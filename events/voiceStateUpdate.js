/**
 * Voice state logging.
 * Requires View Audit Log permission for mod detection.
 */

const { Events, EmbedBuilder, AuditLogEvent } = require('discord.js');
const { log }                      = require('../src/logger');
const { getEventLogChannel }            = require('../src/guildConfig');
const { joinTimes, streamTimes }   = require('../src/memberTracker');
const { startSession, endSession, startStreamSession, endStreamSession } = require('../src/database');
const { duration } = require('../src/duration');
const streamShare = require('../src/streamShare');

const C = {
  join:           0x57F287,
  leave:          0xED4245,
  forceLeave:     0xFF7043,
  move:           0x5865F2,
  modMove:        0xFF7043,
  serverMute:     0xFF7043,
  serverUnmute:   0x57F287,
  serverDeafen:   0xFF7043,
  serverUndeafen: 0x57F287,
  streamStart:    0x9C59D1,
  streamStop:     0x747F8D,
};

function base(member, colour, title, kind) {
  const embed = new EmbedBuilder()
    .setColor(colour)
    .setAuthor({ name: member.user.username, iconURL: member.user.displayAvatarURL({ dynamic: true }) })
    .setThumbnail(member.user.displayAvatarURL({ dynamic: true, size: 256 }))
    .setTitle(title);
  if (kind) kinds.set(embed, kind);
  actors.set(embed, member);
  return embed;
}

/** Which kind of voice event an embed is, so staff can switch kinds off. */
const kinds = new WeakMap();
/** Who an embed is about, so the who-caused filter and the ignore lists can be applied. */
const actors = new WeakMap();

const formatDuration = (ms) => duration(ms, { seconds: true });

async function getMuteDeafMod(guild, userId, windowMs = 4000) {
  try {
    const logs  = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberUpdate, limit: 5 });
    const entry = logs.entries.find(e =>
      e.target?.id === userId && (Date.now() - e.createdTimestamp) < windowMs
    );
    return entry?.executor ? `${entry.executor} — ${entry.executor.tag}` : null;
  } catch { return null; }
}

async function getMoveMod(guild, destChannelId, windowMs = 5000) {
  try {
    const logs  = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberMove, limit: 5 });
    const entry = logs.entries.find(e =>
      (Date.now() - e.createdTimestamp) < windowMs &&
      e.extra?.channel?.id === destChannelId
    );
    return entry?.executor ? `${entry.executor} — ${entry.executor.tag}` : null;
  } catch { return null; }
}

async function getDisconnectMod(guild, windowMs = 5000) {
  try {
    const logs  = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberDisconnect, limit: 3 });
    const entry = logs.entries.find(e => (Date.now() - e.createdTimestamp) < windowMs);
    return entry?.executor ? `${entry.executor} — ${entry.executor.tag}` : null;
  } catch { return null; }
}

async function sendLog(guild, embed) {
  const kind = kinds.get(embed), who = actors.get(embed);
  const channelId = kind ? require('../src/logs').dest(guild, kind, { userId: who?.id, member: who, channelId: who?.voice?.channelId }) : getEventLogChannel(guild.id, 'voice');
  if (!channelId) return;
  try {
    const ch = await guild.channels.fetch(channelId);
    if (ch?.isTextBased()) await ch.send({ embeds: [embed] });
  } catch (err) {
    log('WARN', 'Failed to send voice log', { err });
  }
}

module.exports = {
  name: Events.VoiceStateUpdate,
  once: false,

  async execute(oldState, newState) {
    require('../src/tempVoice').onVoice(oldState, newState).catch(() => {});   // join-to-create rooms: runs on its own and never delays the logs
    require('../src/voiceStates').onVoice(oldState, newState).catch(() => {});   // muted and deafened time (only where a server switched it on)
    if (newState.id === newState.client.user.id) {
      const oldChannel = oldState.channel;
      const newChannel = newState.channel;

      if (oldChannel && newChannel && oldChannel.id !== newChannel.id) {
        const store = require('../src/connectionStore'); 
        const entry = store.getEntry(newState.guild.id);

        if (entry && newChannel.id !== entry.channelId) {
          log('WARN', `Anti-Drag caught move to ${newChannel.name}. Snapping back to ${entry.channelName}`);
          
          try {
            // Check your server audit logs to see who dragged the bot
            const draggedBy = await getMoveMod(newState.guild, newChannel.id);

            const embed = base(newState.member, C.forceLeave, '🛑 Bot intercepted unauthorized move', 'vcBot')
              .setDescription(`The application caught an unapproved drag action and successfully rubber-banded itself back to its assigned room.`)
              .addFields(
                { name: 'Intercepted in', value: `<#${newChannel.id}>`, inline: true },
                { name: 'Returned back to', value: `<#${entry.channelId}>`, inline: true },
                { name: 'Uptime intact', value: `\`${store.formatUptime(entry.joinedAt)}\``, inline: true },
                { name: 'Action handled by', value: draggedBy || '*Unknown (Likely dragged self/API delay)*', inline: false }
              );
            
            await sendLog(newState.guild, embed);

            const { joinVoiceChannel } = require('@discordjs/voice');
            joinVoiceChannel({
              channelId: entry.channelId,
              guildId: newState.guild.id,
              adapterCreator: newState.guild.voiceAdapterCreator,
              selfMute: false,
              selfDeaf: true
            });
          } catch (error) {
            log('ERROR', 'Anti-Drag pull-back failed', { message: error.message });
          }
          return; 
        }
      }
    }

    const member = newState.member || oldState.member;
    if (!member || member.user.bot) return;

    const guild      = newState.guild;
    const oldChannel = oldState.channel;
    const newChannel = newState.channel;
    const key        = `${guild.id}_${member.user.id}`;

    if (!oldChannel && newChannel) {
      joinTimes.set(key, Date.now());
      await startSession(member.user.id, guild.id, newChannel.id, require('../src/channelName').labelOf(newChannel));
      streamShare.syncChannel(newChannel);   // someone is now in the call with anyone who is sharing their screen

      await sendLog(guild, base(member, C.join, '🔊 Member joined voice', 'vcJoin')
        .addFields(
          { name: 'Channel',     value: `<#${newChannel.id}>`, inline: true },
          { name: 'Members now', value: `${newChannel.members.size}`,        inline: true },
          { name: '\u200b',      value: '\u200b',                            inline: true },
        ));
      return;
    }

    if (oldChannel && !newChannel) {
      const duration = joinTimes.has(key)
        ? formatDuration(Date.now() - joinTimes.get(key))
        : null;

      joinTimes.delete(key);
      streamTimes.delete(key);
      // leaving while sharing the screen ends the stream too (Discord sends no separate update for it)
      if (oldState.streaming) await endStreamSession(member.user.id, guild.id, streamShare.finish(guild.id, member.user.id));
      streamShare.syncChannel(oldChannel);
      await endSession(member.user.id, guild.id);
      require('../src/leaderboard').onVoiceLeave(guild, member);

      const disconnectedBy = await getDisconnectMod(guild);

      if (disconnectedBy) {
        await sendLog(guild, base(member, C.forceLeave, '🔌 Member disconnected by moderator', 'vcKick')
          .addFields(
            { name: 'Channel',         value: `<#${oldChannel.id}>`, inline: true },
            { name: 'Was in',          value: duration || 'Unknown',  inline: true },
            { name: '\u200b',          value: '\u200b',               inline: true },
            { name: 'Disconnected by', value: disconnectedBy,         inline: false },
          ));
      } else {
        await sendLog(guild, base(member, C.leave, '🔇 Member left voice', 'vcLeave')
          .addFields(
            { name: 'Channel', value: `<#${oldChannel.id}>`, inline: true },
            { name: 'Was in',  value: duration || 'Unknown',  inline: true },
            { name: '\u200b',  value: '\u200b',               inline: true },
          ));
      }
      return;
    }

    if (oldChannel && newChannel && oldChannel.id !== newChannel.id) {
      if (oldState.streaming) {
        // a stream does not follow a member to another channel: close it, and start a new one if Discord says they are still sharing
        streamTimes.delete(key);
        await endStreamSession(member.user.id, guild.id, streamShare.finish(guild.id, member.user.id));
        if (newState.streaming) { streamTimes.set(key, Date.now()); await startStreamSession(member.user.id, guild.id); }
      }
      streamShare.syncChannel(oldChannel); streamShare.syncChannel(newChannel);
      await endSession(member.user.id, guild.id);
      await startSession(member.user.id, guild.id, newChannel.id, require('../src/channelName').labelOf(newChannel));

      const movedBy = await getMoveMod(guild, newChannel.id);
      const embed   = base(member,
        movedBy ? C.modMove : C.move,
        movedBy ? 'Member moved by moderator' : 'Member changed channel', movedBy ? 'vcModMove' : 'vcMove')
        .addFields(
          { name: 'From',    value: `<#${oldChannel.id}>`, inline: true },
          { name: 'To',      value: `<#${newChannel.id}>`, inline: true },
          { name: '\u200b',  value: '\u200b',              inline: true },
        );

      if (movedBy) embed.addFields({ name: 'Moved by', value: movedBy, inline: false });
      await sendLog(guild, embed);
      return;
    }

    if (oldState.serverMute !== newState.serverMute) {
      const mod = await getMuteDeafMod(guild, member.id);
      await sendLog(guild, base(member,
        newState.serverMute ? C.serverMute : C.serverUnmute,
        newState.serverMute ? 'Member server muted' : 'Member server unmuted', 'vcMute')
        .addFields(
          { name: 'Channel',   value: newChannel ? `<#${newChannel.id}>` : '—', inline: true },
          { name: 'Action by', value: mod || 'Unknown',                          inline: true },
          { name: '\u200b',    value: '\u200b',                                  inline: true },
        ));
      return;
    }

    if (oldState.serverDeaf !== newState.serverDeaf) {
      const mod = await getMuteDeafMod(guild, member.id);
      await sendLog(guild, base(member,
        newState.serverDeaf ? C.serverDeafen : C.serverUndeafen,
        newState.serverDeaf ? 'Member server deafened' : 'Member server undeafened', 'vcDeafen')
        .addFields(
          { name: 'Channel',   value: newChannel ? `<#${newChannel.id}>` : '—', inline: true },
          { name: 'Action by', value: mod || 'Unknown',                          inline: true },
          { name: '\u200b',    value: '\u200b',                                  inline: true },
        ));
      return;
    }

    if (oldState.streaming !== newState.streaming) {
      if (newState.streaming) {
        streamTimes.set(key, Date.now());
        await startStreamSession(member.id, guild.id);
        streamShare.sync(member, newChannel);
        await sendLog(guild, base(member, C.streamStart, '📡 Member started streaming', 'vcStreamStart')
          .addFields(
            { name: 'Channel', value: newChannel ? `<#${newChannel.id}>` : '—', inline: true },
            { name: '\u200b',  value: '\u200b',                                  inline: true },
            { name: '\u200b',  value: '\u200b',                                  inline: true },
          ));
      } else {
        const duration = streamTimes.has(key)
          ? formatDuration(Date.now() - streamTimes.get(key))
          : null;
        streamTimes.delete(key);
        await endStreamSession(member.id, guild.id, streamShare.finish(guild.id, member.id));
        await sendLog(guild, base(member, C.streamStop, '⏹️ Member stopped streaming', 'vcStreamStop')
          .addFields(
            { name: 'Channel',      value: newChannel ? `<#${newChannel.id}>` : '—', inline: true },
            { name: 'Streamed for', value: duration || 'Unknown',                     inline: true },
            { name: '\u200b',       value: '\u200b',                                  inline: true },
          ));
      }
      return;
    }
  },
};
