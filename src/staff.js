/**
 * Who counts as "staff" for the bot's own rules (AutoMod and the member check leave them alone, and logs label their actions as staff):
 * anyone who can manage the server, its channels or messages, or kick, ban or time out members, and anyone in a bot manager role that allows something.
 * One list, so those features can never disagree about it.
 */

const STAFF_PERMS = ['Administrator', 'ManageGuild', 'ManageMessages', 'ManageChannels', 'KickMembers', 'BanMembers', 'ModerateMembers'];

/** True if this member has any staff permission. Accepts a missing member (returns false). */
const isStaff = (member) => (!!member?.permissions?.has && STAFF_PERMS.some(p => member.permissions.has(p))) || require('./featureAccess').isManager(member);

module.exports = { STAFF_PERMS, isStaff };
