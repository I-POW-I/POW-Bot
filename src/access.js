/**
 * What the people in ADMIN_IDS may do in /owner.
 *
 * The bot owner (OWNER_IDS) can always do everything, and is the only one who can change this list.
 * Each ability below has a default (what admins could already do before this screen existed) and can be switched
 * on or off from /owner > Access. The choice is saved in the bot's settings.
 */

const globalConfig = require('./globalConfig');
const { isOwner, isBotAdmin } = require('./permissions');

/** key, label shown on the Access screen, what it covers, and whether admins may do it unless the owner says otherwise. */
const CAPS = [
  { key: 'overview',      label: 'Overview',                  desc: 'The overview screen',                                             admin: true },
  { key: 'servers',       label: 'Servers',                   desc: 'See every server, refresh panels',                                 admin: true },
  { key: 'server_actions',label: 'Server actions',            desc: 'Leave or block a server, server tools, export and erase data',     admin: false },
  { key: 'alerts',        label: 'Alerts: view, test, mute',  desc: 'See where alerts go, send a test, mute',                           admin: true },
  { key: 'alerts_edit',   label: 'Alerts: change settings',   desc: 'Destinations, levels, digest, rules and quiet hours',              admin: false },
  { key: 'audit',         label: 'Recent changes',            desc: 'The list of changes made through the bot',                        admin: true },
  { key: 'audit_export',  label: 'Export recent changes',     desc: 'Download the change list as a file',                              admin: false },
  { key: 'erase_member',  label: 'Erase a member',            desc: 'Remove what is stored about one member, in every server or one',  admin: false },
  { key: 'server_settings', label: 'Server settings',         desc: 'See and change one server\'s saved settings, reset them, undo a reset', admin: false },
  { key: 'restart',       label: 'Restart the bot',           desc: 'The restart button, and restarting from an alert',                 admin: true },
  { key: 'logsettings',   label: 'Log levels',                desc: 'Choose how much the console prints',                               admin: false },
  { key: 'logs',          label: 'Console logs',              desc: 'Read the console logs',                                            admin: true },
  { key: 'digest',        label: 'Send the log digest',       desc: 'Send the console digest now',                                      admin: true },
  { key: 'usage',         label: 'Usage and errors',          desc: 'Usage numbers and the recent errors list',                         admin: false },
  { key: 'status',        label: 'Bot status',                desc: 'Change the status line',                                           admin: false },
  { key: 'messages',      label: 'Messages',                  desc: 'Change the wording of what the bot says',                          admin: false },
  { key: 'announce',      label: 'Announcements',             desc: 'Send announcements to servers',                                    admin: false },
  { key: 'limits',        label: 'Server limits',             desc: 'Raise or lower what one server may create',                        admin: false },
  { key: 'blocks',        label: 'Block list',                desc: 'Block and unblock users and servers',                              admin: false },
  { key: 'control',       label: 'Maintenance and features',  desc: 'Maintenance mode and the global switches',                         admin: false },
  { key: 'commands',      label: 'Re-register commands',      desc: 'Wipe and register the slash commands again',                       admin: false },
  { key: 'backup',        label: 'Back up now',               desc: 'Send a backup to the owner',                                       admin: false },
  { key: 'health',        label: 'Health screen',             desc: 'Delays, memory, database and backup at a glance',                  admin: true },
  { key: 'support',       label: 'Support tools',             desc: 'Look at one server and message its owner',                         admin: true },
  { key: 'tools',         label: 'Owner tools',               desc: 'Stat check, health, the update-source test, switching commands off and saving data',                      admin: false },
  { key: 'database',      label: 'Database',                  desc: 'Check, test, switch and export the database',                      admin: false },
];
const BY_KEY = new Map(CAPS.map(c => [c.key, c]));

const overrides = () => globalConfig.get().access?.caps || {};

/** May this person use this ability? The owner always can; an admin follows the Access screen. */
function can(userId, cap) {
  if (isOwner(userId)) return true;
  if (!isBotAdmin(userId)) return false;
  const c = BY_KEY.get(cap);
  if (!c) return false;                       // an ability nobody listed is for the owner only
  const o = overrides()[cap];
  return typeof o === 'boolean' ? o : c.admin;
}

/** Is this ability open to admins right now? (for the Access screen) */
const adminAllowed = (cap) => { const o = overrides()[cap]; return typeof o === 'boolean' ? o : !!BY_KEY.get(cap)?.admin; };
const isChanged = (cap) => typeof overrides()[cap] === 'boolean' && overrides()[cap] !== !!BY_KEY.get(cap)?.admin;

function set(cap, allowed) {
  if (!BY_KEY.has(cap)) return false;
  globalConfig.update(s => { s.access = s.access || { caps: {} }; s.access.caps = s.access.caps || {}; s.access.caps[cap] = !!allowed; });
  return true;
}
function reset() { globalConfig.update(s => { s.access = { caps: {} }; }); }

/** Which ability does a /owner button or menu need? null = nothing special (only being an admin). The first match wins. */
const NEEDS = [
  [/^owner:srv_(act|len)/, 'server_actions'], [/^owner:x_(srv|export|erase)/, 'server_actions'],
  [/^owner:lg_/, 'logsettings'], [/^owner:msg_/, 'messages'],
  [/^owner:rp_(upd|updall):/, 'server_actions'], [/^owner:rp_/, 'support'], [/^owner:sp_/, 'support'], [/^owner:x_health/, 'health'], [/^owner:x_(stats|errors|ret)/, 'usage'], [/^owner:x_/, 'tools'],
  [/^owner:au_/, 'audit_export'], [/^owner:mb_/, 'erase_member'], [/^owner:ss_/, 'server_settings'],
  [/^owner:al_(test|mute|unmute)/, 'alerts'], [/^owner:al_/, 'alerts_edit'],
  [/^owner:ann_|^owner:announce/, 'announce'], [/^owner:blk_|^owner:ap_/, 'blocks'], [/^owner:lm_/, 'limits'], [/^owner:fx_/, 'control'], [/^owner:mt_|^owner:ft/, 'control'],
  [/^owner:st_/, 'status'], [/^owner:op_cmds/, 'commands'], [/^owner:op_backup/, 'backup'], [/^owner:db_/, 'database'],
  [/^owner:op_restart/, 'restart'], [/^owner:op_logs/, 'logs'], [/^owner:op_digest/, 'digest'],
  [/^owner:acc_|^owner:tk_|^owner:tp_|^owner:fd_|^owner:kit_|^owner:dc_/, '__owner'],
];
function needs(customId) { for (const [re, cap] of NEEDS) if (re.test(customId)) return cap; return null; }

/** May this person press this /owner control? */
function allows(userId, customId) {
  const cap = needs(customId);
  if (!cap) return isBotAdmin(userId);
  if (cap === '__owner') return isOwner(userId);
  return can(userId, cap);
}

module.exports = { CAPS, can, allows, needs, set, reset, adminAllowed, isChanged };
