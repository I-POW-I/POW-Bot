/**
 * Everything the bot needs from Discord, in one place.
 * Used by the owner hub (server details). `permissionInteger()` is the number to enter in the Developer Portal.
 * If a feature starts needing a new permission, add it here and nowhere else.
 */

const { PermissionFlagsBits, PermissionsBitField } = require('discord.js');

const LABELS = {
  ViewChannel: 'View Channels', SendMessages: 'Send Messages', EmbedLinks: 'Embed Links', AttachFiles: 'Attach Files',
  ReadMessageHistory: 'Read Message History', Connect: 'Connect', Speak: 'Speak', ManageRoles: 'Manage Roles',
  KickMembers: 'Kick Members', BanMembers: 'Ban Members', ModerateMembers: 'Timeout Members', ManageChannels: 'Manage Channels', ManageEvents: 'Manage Events', ManageMessages: 'Manage Messages', ViewAuditLog: 'View Audit Log',
  ManageGuild: 'Manage Server', CreatePublicThreads: 'Create Public Threads', SendMessagesInThreads: 'Send Messages in Threads', PinMessages: 'Pin Messages', MentionEveryone: 'Mention Everyone', SendPolls: 'Create Polls',
};

/** What each permission is for. `serverWide` ones are checked on the server, the rest per channel. */
const REQUIRED = [
  { perm: 'ViewChannel',        why: 'See the channels it posts in' },
  { perm: 'SendMessages',       why: 'Post the panel, logs, alerts and announcements' },
  { perm: 'EmbedLinks',         why: 'Show embeds' },
  { perm: 'AttachFiles',        why: 'Welcome and leave images' },
  { perm: 'ReadMessageHistory', why: 'Update the voice panel message and /purge' },
  { perm: 'Connect',            why: 'Join voice channels', serverWide: true },
  { perm: 'Speak',              why: 'Stay connected in voice', serverWide: true },
  { perm: 'ManageRoles',        why: 'Verification and voice reward roles', serverWide: true },
  { perm: 'KickMembers',        why: 'Verification: remove members who never verify', serverWide: true },
  { perm: 'BanMembers',         why: 'Security Check Point: softban and ban', serverWide: true },
  { perm: 'ModerateMembers',    why: 'Security Check Point: timeout', serverWide: true },
  { perm: 'ManageChannels',     why: 'Create the Security Check Point channel', serverWide: true },
  { perm: 'ManageMessages',     why: '/purge and the Security Check Point', serverWide: true },
  { perm: 'ManageEvents',      why: '/event: plan server events', serverWide: true },
  { perm: 'ViewAuditLog',       why: 'Show who made a change in the logs', serverWide: true },
  { perm: 'ManageGuild',        why: 'Raid mode: pause invites', serverWide: true },
  { perm: 'CreatePublicThreads', why: 'Suggestions: a discussion thread under each one' },
  { perm: 'SendMessagesInThreads', why: 'Suggestions: post in those threads' },
  { perm: 'PinMessages',        why: 'Pin the warning in the Security Check Point channel', serverWide: true },
  { perm: 'MentionEveryone',    why: 'Ping roles in streamer, game and event posts', serverWide: true },
  { perm: 'SendPolls',          why: '/poll', serverWide: true },
];

/** Permissions Discord offers that the bot never uses. Handy when filling in the Developer Portal. */
const NOT_NEEDED = ['Administrator', 'Create Events', 'Manage Webhooks', 'Manage Nicknames', 'Change Nickname', 'Mute Members', 'Deafen Members', 'Move Members', 'Bypass Slowmode', 'View Server Insights', 'View Server Subscription Insights'];

const label = (perm) => LABELS[perm] || perm;

/** The number to use as the bot's permissions in the Developer Portal and the invite link. */
const permissionInteger = () => new PermissionsBitField(REQUIRED.map(r => r.perm)).bitfield.toString();

/** Server-wide permissions the bot is missing, as readable names. */
function missingServerWide(guild) {
  const me = guild.members.me;
  return REQUIRED.filter(r => r.serverWide && !me?.permissions.has(PermissionFlagsBits[r.perm])).map(r => label(r.perm));
}

module.exports = { NOT_NEEDED, REQUIRED, label, permissionInteger, missingServerWide };
