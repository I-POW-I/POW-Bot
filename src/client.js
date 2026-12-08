const { Client, GatewayIntentBits, Partials, Options } = require('discord.js');

const client = new Client({
  // Nothing the bot writes pings anyone unless that message says exactly who may be pinged (a role ping, a winner, a welcome).
  // So a member's text, a prize name or a custom message can never ping @everyone, @here or a role by accident.
  allowedMentions: { parse: [], repliedUser: false },
  // Keep the caches small: the bot keeps its own copy of messages it needs (the database), so Discord.js does not have to
  // hold hundreds of messages per channel in memory. Members, channels and roles stay cached as before.
  makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 30 }),   // presences stay cached (the default) so the stat channels can show how many people are online
  sweepers: { ...Options.DefaultSweeperSettings, messages: { interval: 300, lifetime: 900 } },   // forget cached messages after 15 minutes
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMembers,           // Member info in voice logs
    GatewayIntentBits.GuildMessages,          // Message delete events
    GatewayIntentBits.DirectMessages,         // Applications answered by direct message (only the answers to the bot's own questions are read)
    GatewayIntentBits.GuildInvites,           // Invite links being made and removed (invite tracking)
    GatewayIntentBits.GuildMessageReactions,  // Reaction counts for Wrapped (counted per member, never stored with the message)
    GatewayIntentBits.MessageContent,         // Read deleted message content (privileged)
    GatewayIntentBits.GuildModeration,        // Audit log events (also covers emoji / invite logs)
    GatewayIntentBits.GuildPresences,         // Who is online, for the "People online" stat channel (privileged: switched on in the Developer Portal)
  ],
  partials: [
    Partials.Message,                         // CRITICAL: Forces tracking on old/uncached text drops
    Partials.Channel,                         // Allows processing of historical text rooms
    Partials.Reaction,                        // Reactions on messages the bot has not cached
  ],
});

module.exports = client;
