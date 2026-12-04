/**
 * Roles the bot hands out must be safe to hand out.
 *
 * When staff pick a role the bot will GIVE to members (verified role, join roles, role menus, onboarding, birthday role,
 * giveaway prizes), this refuses roles that could turn a mistake into a takeover: a role with powerful permissions, a role
 * managed by an integration, @everyone, and a role the bot cannot give because it sits above the bot's own role.
 * Returns a plain sentence saying why, or null when the role is fine.
 */

const { PermissionFlagsBits: P } = require('discord.js');

const POWERFUL = [
  [P.Administrator, 'Administrator'], [P.ManageGuild, 'Manage Server'], [P.ManageRoles, 'Manage Roles'], [P.ManageChannels, 'Manage Channels'],
  [P.BanMembers, 'Ban Members'], [P.KickMembers, 'Kick Members'], [P.ManageWebhooks, 'Manage Webhooks'], [P.MentionEveryone, 'Mention Everyone'],
  [P.ModerateMembers, 'Timeout Members'], [P.ManageMessages, 'Manage Messages'],
];

/** Names of the powerful permissions a role has. */
const powerful = (role) => POWERFUL.filter(([flag]) => role?.permissions?.has?.(flag)).map(([, name]) => name);

/** Why the bot should not give this role to members, or null. */
function refusal(guild, role) {
  if (!role) return null;
  if (role.id === guild.id) return "I can't give @everyone to anyone.";
  if (role.managed) return `I can't give ${role}: it is a bot role (made by an integration).`;
  const bad = powerful(role);
  if (bad.length) return `I can't give ${role}: it has powerful permissions (${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ' and more' : ''}). I will not hand out a role like that. Make a role without them and pick that.`;
  const me = guild.members?.me;
  const above = typeof role.comparePositionTo === 'function' && me?.roles?.highest ? role.comparePositionTo(me.roles.highest) >= 0 : false;
  if (role.editable === false || above) return `I can't give ${role}: it is above my own role (or I am missing Manage Roles). Move my role higher in Server Settings > Roles.`;
  return null;
}

module.exports = { powerful, refusal, POWERFUL };
