/**
 * Who can do what, per server (the people who run a server; the bot owner's own Access screen is src/access.js).
 *
 * Every feature already has a Discord permission it needs (Manage Server for the voice panel and giveaways, and so on).
 * That always works. On top of it a server can name roles that may use a feature without that permission:
 *   - Bot managers: one role that may use every feature below (the old "Bot control role")
 *   - per feature: up to 5 roles for just that feature
 * Roles only ever add access. Nothing here takes away what Discord permissions already give.
 *
 * Stored in the server's settings: botControlRoleId (Bot managers) and access: { <feature>: [roleId, ...] }.
 * Only an Administrator can change them (checked in /setup).
 */

const { PermissionFlagsBits: P } = require('discord.js');
const { getGuildConfig } = require('./guildConfig');

/** The features a role can be given. `need` is the Discord permission that always works. */
const FEATURES = {
  voice:      { label: 'Voice panel',  detail: 'Join, Move and Leave buttons', need: P.ManageGuild,   needText: 'Manage Server' },
  giveaway:   { label: 'Giveaways',    detail: '/giveaway',                    need: P.ManageGuild,   needText: 'Manage Server' },
  event:      { label: 'Events',       detail: '/event',                       need: P.ManageEvents,  needText: 'Manage Events' },
  poll:       { label: 'Polls',        detail: '/poll',                        need: P.ManageMessages, needText: 'Manage Messages' },
  suggestion: { label: 'Suggestions',  detail: 'Deciding on suggestions',      need: P.ManageGuild,   needText: 'Manage Server' },
};
const MAX_ROLES = 5;

const managerRole = (guildId) => getGuildConfig(guildId).botControlRoleId || null;
const rolesFor = (guildId, feature) => {
  const list = getGuildConfig(guildId).access?.[feature];
  return Array.isArray(list) ? list.filter(Boolean).slice(0, MAX_ROLES) : [];
};

/** May this member use the feature? (`permissions` can be passed in when the caller already has them, like an interaction's memberPermissions.) */
function can(member, feature, permissions = member?.permissions, guildId = member?.guild?.id) {
  const f = FEATURES[feature];
  if (!member || !f) return false;
  if (member.guild?.ownerId === member.id || permissions?.has?.(f.need)) return true;
  const have = member.roles?.cache;
  if (!have || !guildId) return false;
  const manager = managerRole(guildId);
  return (!!manager && have.has(manager)) || rolesFor(guildId, feature).some(r => have.has(r));
}
/** The same, for whoever pressed a button or used a command. */
const canInteraction = (interaction, feature) => can(interaction.member || { id: interaction.user?.id }, feature, interaction.memberPermissions || interaction.member?.permissions, interaction.guild?.id);

/** "You need Manage Server, or one of these roles: ..." for a member who cannot. */
function why(guildId, feature) {
  const f = FEATURES[feature];
  const roles = [...new Set([managerRole(guildId), ...rolesFor(guildId, feature)].filter(Boolean))];
  return `You need the **${f.needText}** permission${roles.length ? `, or the ${roles.map(r => `<@&${r}>`).join(' / ')} role` : ''}, to use this.`;
}

/** Roles for one feature, as set from /setup. Pass an empty list to clear it. */
function roleList(config, feature, ids) {
  const next = { ...(config.access || {}) };
  const clean = [...new Set((ids || []).filter(Boolean))].slice(0, MAX_ROLES);
  if (clean.length) next[feature] = clean; else delete next[feature];
  return next;
}

module.exports = { FEATURES, MAX_ROLES, can, canInteraction, why, rolesFor, managerRole, roleList };
