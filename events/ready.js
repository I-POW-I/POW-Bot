const { Events } = require('discord.js');
const { joinVoiceChannel } = require('@discordjs/voice');
const { log }                     = require('../src/logger');
const { startHeartbeat, attachDisconnectHandler } = require('../src/heartbeat');
const { startStatusUpdater }                      = require('../src/statusUpdater');
const { getGuildConfig, getStats, setStats }      = require('../src/guildConfig');
const store                                        = require('../src/connectionStore');
const { attachSilencePlayer }                      = require('../src/audioPlayer');
const { initGuild }                                = require('../src/memberTracker');
const { init: initDatabase }                       = require('../src/database');
const { startStreamerPoller }                      = require('../src/streamerPoller');
const { startGamePoller }                          = require('../src/gamePoller');
const { startFeedPoller }                          = require('../src/feeds');

module.exports = {
  name: Events.ClientReady,
  once: true,

  async execute(client) {
    log('INFO', `Logged in as ${client.user.tag}`);
    log('INFO', `Serving ${client.guilds.cache.size} guild(s)`);

    // Missing permissions are noted per server and the server owner is told (see src/serverProblems.js)
    try { require('../src/serverProblems').init(client); } catch (err) { log('WARN', 'Could not start the permission watcher', { err }); }

    await initDatabase();

    try {
      const support = require('../src/supportServer');
      const count = await support.registerGlobal(client);
      log('INFO', `Registered ${count} global slash command(s)`);
      const only = await support.registerGuildOnly(client);
      if (only) log('INFO', `Registered ${only} slash command(s) for the support server`);
    } catch (err) {
      log('ERROR', 'Failed to register slash commands', { err });
    }

    try { require('../src/callCard').attach(client); } catch { /* the call card is optional */ }
    log('INFO', 'Checking for channels to auto-rejoin...');
    let rejoined = 0;

    for (const guild of client.guilds.cache.values()) {
      const config = getGuildConfig(guild.id);
      if (!config.lastChannelId) continue;

      try {
        const channel = await guild.channels.fetch(config.lastChannelId);
        if (!channel?.isVoiceBased()) {
          log('WARN', 'Saved channel gone — skipping', { guild: guild.name });
          continue;
        }

        const connection = joinVoiceChannel({
          channelId:      channel.id,
          guildId:        guild.id,
          adapterCreator: guild.voiceAdapterCreator,
          selfDeaf:       true,
          selfMute:       false,
        });

        const shownName = require('../src/channelName').labelOf(channel, store.getEntry(guild.id)?.channelName);   // a channel I cannot view is called ___hidden___ by Discord
        attachDisconnectHandler(connection, guild.name, shownName);
        attachSilencePlayer(connection, guild.id);

        const saved          = getStats(guild.id);
        const joinedAt       = saved.joinedAt      || new Date();
        const reconnectCount = saved.reconnectCount || 0;

        store.setConnection(guild.id, {
          channelId:   channel.id,
          channelName: shownName,
          guildName:   guild.name,
          joinedAt,
          reconnectCount,
        });
        setStats(guild.id, { joinedAt, reconnectCount });

        await guild.members.fetch();
        await initGuild(guild);

        log('VOICE', 'Auto-rejoined on startup', {
          guild:   guild.name,
          channel: shownName,
          uptime:  store.formatUptime(joinedAt),
        });
        rejoined++;
      } catch (err) {
        log('ERROR', 'Auto-rejoin failed', { guild: guild.name, err });
      }
    }

    log('INFO', rejoined > 0 ? `Auto-rejoined ${rejoined} channel(s)` : 'No channels to auto-rejoin');

    startHeartbeat(client);
    startStatusUpdater(client);
    startStreamerPoller(client);
    startGamePoller(client);
    startFeedPoller(client);
    require('../src/raid').startTimer(client);        // ends raid mode when its time is up
    log('INFO', 'Bot fully ready');
    require('../src/ownerMonitor').onReady(client);   // startup notice, back-online report, digest + memory watch
    require('../src/leaderboard').start(client);            // voice reward roles for people who stay in voice for hours
    try { require('../src/logs').clarify(); } catch (err) { log('WARN', 'Could not tidy the log settings', { err }); }
    require('../src/discordOnboarding').retireOldSettings(client).catch(err => log('WARN', 'Could not clear the old Get started settings', { err }));   // the bot's own Get started message is gone: onboarding is Discord's
    require('../src/reminders').start(client);               // sends /remind notes when they are due
    require('../src/tempVoice').sweep(client).catch(() => {});
    require('../src/wrapped').start(client);                // posts Server Wrapped in December where a server asked for it
    await require('../src/messageStore').start();                 // deletes stored messages after 7 days
    for (const m of ['giveaways', 'autoposts', 'statChannels', 'serverEvents', 'roleTimers']) require(`../src/${m}`).start(client);   // community tools
    require('../src/applications').startTicker(client);     // deletes decided application posts after the delay a server chose
    require('../src/messageDms').startSending(client);        // carries on with a message being sent by DM if the bot restarted part-way
    require('../src/inviteTracker').warmAll(client).catch(() => {});   // reads each tracking server's invite links once, so the first join can be placed
    require('../src/tickets').startTicker(client);          // remembers open tickets, pings staff when nobody has answered (/setup > Tickets)
    require('../src/health').start(client);                  // the weekly staff digest
    require('../src/snapshots').start(client);               // scheduled snapshots for anti-nuke servers
    require('../src/birthdays').start(client);               // posts today's birthdays (/setup > Birthdays)
    require('../src/tasks').start(client);                   // the owner's scheduled tasks (/owner > Scheduled tasks)
    require('../src/backup').start(client);                 // weekly backup of the whole application to the owner's DMs
    require('../src/retention').start(client);              // ages out member and voice history, removes data for servers the bot has left
    require('../src/verification').startSweeper(client);   // removes members who never verify (only if enabled in /setup)
    require('../src/dbCheck').run().catch(() => {});        // logs whether the PostgreSQL database can be reached (only if DATABASE_URL is set)
  },
};
