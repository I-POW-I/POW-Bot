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
  [P.BanMembers, 'Ban Members'], [P.KickMembers, 'Kick Members'], [P.ManageWebhooks, 'Manage Webhooks'], [P.MentionEveryone, 'Mention @everyone, @here and All Roles'],
  [P.ModerateMembers, 'Timeout Members'], [P.ManageMessages, 'Manage Messages'],
];

/** Names of the powerful permissions a role has. */
const powerful = (role) => POWERFUL.filter(([flag]) => role?.permissions?.has?.(flag)).map(([, name]) => name);

/** The ones an administrator may knowingly accept on the Verified role, after a confirm. Everything else in the list is never allowed. */
const MILD = [P.MentionEveryone, P.ManageMessages, P.ModerateMembers, P.ManageWebhooks];
const mildOnly = (role) => POWERFUL.filter(([flag]) => role?.permissions?.has?.(flag)).every(([flag]) => MILD.includes(flag));
/** A role whose only powerful permissions are the mild ones: [names]. Otherwise null. */
const confirmable = (role) => { const names = powerful(role); return names.length && mildOnly(role) ? names : null; };
/** The powerful permissions as one string, so a later change to the role can be noticed. */
const fingerprint = (role) => POWERFUL.filter(([flag]) => role?.permissions?.has?.(flag)).map(([, name]) => name).join('|');

/** Why the bot should not give this role to members, or null. */
function refusal(guild, role) {
  if (!role) return null;
  if (role.id === guild.id) return "I can't give @everyone to anyone.";
  if (role.managed) return `I can't give ${role}: it is a bot role (made by an integration).`;
  const bad = powerful(role);
  if (bad.length) return `I can't give ${role}: it has ${bad.length === 1 ? 'a permission' : 'permissions'} I never hand out (${bad.join(', ')}). In Server Settings > Roles, open the role > Permissions and switch ${bad.length === 1 ? 'it' : 'them'} off, or pick a role without ${bad.length === 1 ? 'it' : 'them'}.`;
  const me = guild.members?.me;
  const above = typeof role.comparePositionTo === 'function' && me?.roles?.highest ? role.comparePositionTo(me.roles.highest) >= 0 : false;
  if (role.editable === false || above) return `I can't give ${role}: it is above my own role (or I am missing Manage Roles). Move my role higher in Server Settings > Roles.`;
  return null;
}

module.exports = { powerful, refusal, POWERFUL, confirmable, fingerprint };
