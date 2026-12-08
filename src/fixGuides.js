/**
 * Fix guides: the usual problems a server runs into, each with what you see, why it happens and the steps to fix it.
 *
 * One list for everything that shows them (/setup > Fix guides, the permission check, the "I can't do that" messages), so a
 * guide is written once. The steps name Discord's own screens the way they are on desktop; on a phone the same settings are
 * under the server name > Settings.
 *
 * `link` says which invite button belongs under a guide: 'standard' (Update permissions), 'full' (the Administrator invite) or null.
 */

const GUIDES = [
  {
    id: 'role-too-low', title: 'My role is too low', link: null,
    see: 'I can\'t give or take a role, or I can\'t kick, ban or time out someone, even though I have the permission.',
    why: 'Discord only lets a role act on roles and members below it. My role has to sit above every role I give out and above the members I need to act on.',
    steps: [
      'Open **Server Settings**, then **Roles**.',
      'Find my role (it has my name). Drag it up the list until it is just under your staff roles. Keep it **below** the roles you do not want me to touch.',
      'Press **Save Changes**.',
      'Run **/setup** > **Permission check** again. The "roles above mine" note should be gone.',
    ],
    note: 'Nobody can act on the server owner, whatever the role order.',
  },
  {
    id: 'missing-permission', title: 'I\'m missing a permission', link: 'standard',
    see: 'A feature says I need a permission, or the Permission check lists something I\'m missing.',
    why: 'Servers added before a feature existed, or invited with fewer permissions, can be missing one.',
    steps: [
      'Press **Update permissions** below. It opens Discord\'s invite page for this server.',
      'Choose this server and press **Authorise**. Discord updates my role with the permissions I need. You are not adding me a second time.',
      'Or do it by hand: **Server Settings**, **Roles**, my role, then switch on the permission named in the check.',
      'Run **/setup** > **Permission check** again.',
    ],
    note: 'I don\'t ask for Administrator unless you choose the full protection invite.',
  },
  {
    id: 'channel-blocked', title: 'I can\'t see or post in a channel', link: null,
    see: 'A log, alert or panel is not appearing, or the check says I can\'t post in a channel.',
    why: 'A channel or its category can block my role even when my role has the permission. Channel settings win over role settings.',
    steps: [
      'Open the channel\'s settings (the gear icon), then **Permissions**.',
      'Press **Add members or roles** and add my role. If it is already there, open it.',
      'Allow **View Channel**, **Send Messages**, **Embed Links**, **Attach Files** and **Read Message History** (green tick).',
      'If the channel is in a category, check the category\'s permissions too, and check the channel is not set to "sync" with a category that blocks me.',
      'Press **Save Changes**, then use **Test** on the feature, or **Permission check** in /setup.',
    ],
    note: null,
  },
  {
    id: 'audit-log', title: 'Logs don\'t say who did it', link: 'standard',
    see: 'A log entry shows what changed but not who changed it.',
    why: 'Discord only tells me who made a change if I have **View Audit Log**.',
    steps: [
      'Open **Server Settings**, **Roles**, my role.',
      'Switch on **View Audit Log** and save. Or press **Update permissions** below.',
      'Changes made after that show who did them. Older entries stay as they were.',
    ],
    note: null,
  },
  {
    id: 'commands-hidden', title: 'A command is missing from the / menu', link: null,
    see: 'You or your moderators don\'t see a command like /ban or /giveaway when typing "/".',
    why: 'My staff commands show in the / menu for everyone, and I check who may run each one (the Discord permission, or a bot manager role in /setup, Who can do what). If one is still missing, the server has hidden it in Discord\'s own settings, or the commands need registering again.',
    steps: [
      'Open **Server Settings**, then **Integrations**, then **POW-Bot**.',
      'Pick the missing command and check it is not limited to certain roles or channels. Add **@everyone** if it should show for everyone.',
      'Also check **Use Application Commands** is allowed for the person in that channel.',
      'If a command is missing for everyone, including you, the server may need the commands registered again: ask the bot owner (support).',
    ],
    note: 'Setting a command\'s visibility is Discord\'s job, so it is done in Discord\'s settings, not by me.',
  },
  {
    id: 'dms-closed', title: 'I can\'t message someone', link: null,
    see: 'A member didn\'t get a message from me, or a form couldn\'t be sent.',
    why: 'Discord only lets me message people who allow direct messages from server members, and every member can switch that off.',
    steps: [
      'Ask the member to open the server menu (the server name), then **Privacy Settings**.',
      'Switch on **Direct Messages** for this server (they can switch it off again afterwards).',
      'Or they can open **User Settings**, **Content & Social**, **Social Permissions** and allow direct messages from server members.',
      'Then try again. Anything that has to reach them in the server (a post, a reply to a button) still works without direct messages.',
    ],
    note: null,
  },
  {
    id: 'nothing-posts', title: 'A feature is on but nothing is posted', link: null,
    see: 'An alert, welcome post, log or giveaway never appears.',
    why: 'Usually the channel was deleted, the feature is off, or I\'m blocked there. The bot owner can also switch a feature off for a server.',
    steps: [
      'Open **/setup** and the feature\'s page. Check it says **On** and shows a channel (not "not set").',
      'If the channel was deleted, pick it again.',
      'Press **Permission check**: it lists any channel I can\'t post in.',
      'Use the feature\'s **Test** button. If the test works, the next real event will too.',
      'If /setup shows "switched off by the bot owner", the feature is paused for this server. Contact support.',
    ],
    note: null,
  },
  {
    id: 'full-protection', title: 'Full protection (Administrator)', link: 'full',
    see: 'You want the strongest anti-nuke, or lockdown or putting things back sometimes fails.',
    why: 'Administrator ignores channel and category blocks, so I can always lock down, restore a deleted channel and remove a rogue role\'s powers. It also means a server owner is trusting the bot with full access, so it is only offered as a choice.',
    steps: [
      'Read this carefully: with Administrator I can do anything an admin can. I only use it for anti-nuke and lockdown.',
      'Press **Full protection invite** below, choose this server and **Authorise**.',
      'Open **/setup**, **Anti-nuke**, and switch on the **Full** level if you want it.',
      'To go back, turn **Administrator** off on my role (**Server Settings**, **Roles**, my role).',
    ],
    note: 'Role order still applies: I can\'t act on anyone whose role is above mine.',
  },
];

const BY_ID = new Map(GUIDES.map(g => [g.id, g]));
const get = (id) => BY_ID.get(id) || null;

/** Which guides belong to a permission-check line, so the check can point at them. */
function forCheck({ roleAbove, missing, blind, noAudit }) {
  const ids = [];
  if (roleAbove) ids.push('role-too-low');
  if (missing) ids.push('missing-permission');
  if (blind) ids.push('channel-blocked');
  if (noAudit) ids.push('audit-log');
  return ids.map(get);
}

module.exports = { GUIDES, get, forCheck };
