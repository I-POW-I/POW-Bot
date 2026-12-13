/**
 * Tracks active VC session start times and stream start times in memory.
 * On startup, both are restored/seeded so duration tracking works
 * accurately even after a bot restart.
 *
 * Key format: `${guildId}_${userId}`
 */

const { startSession, getOpenSession } = require('./database');

const joinTimes   = new Map(); // guildId_userId → join timestamp (ms)
const streamTimes = new Map(); // guildId_userId → stream start timestamp (ms)

/**
 * Seed join times and stream times for all members currently in voice channels.
 * Called from ready.js after auto-rejoin.
 */
async function initGuild(guild) {
  for (const channel of guild.channels.cache.values()) {
    if (!channel.isVoiceBased()) continue;

    for (const member of channel.members.values()) {
      if (member.user.bot) continue;

      const key = `${guild.id}_${member.user.id}`;

      if (!joinTimes.has(key)) {
        const openSession = await getOpenSession(member.user.id, guild.id);

        if (openSession) {
          // Restore original join time from DB — accurate across restarts
          joinTimes.set(key, openSession.joined_at);
        } else {
          // No DB record — member joined while bot was offline
          joinTimes.set(key, Date.now());
          await startSession(member.user.id, guild.id, channel.id, require('./channelName').labelOf(channel));
        }
      }

      // If the member is currently streaming and we don't have a start time,
      // seed it to now. Not perfectly accurate but prevents Unknown on stop.
      if (member.voice?.streaming && !streamTimes.has(key)) {
        streamTimes.set(key, Date.now());
      }
      if (member.voice?.streaming) require('./streamShare').sync(member, channel);   // a stream that was on when the bot started
    }
  }
  await require('./voiceStates').seed(guild).catch(() => {});   // muted and deafened time: keep what is still going, end the rest
}

module.exports = { joinTimes, streamTimes, initGuild };
