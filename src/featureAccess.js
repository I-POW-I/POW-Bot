/**
 * Who can do what, per server (the people who run a server; the bot owner's own Access screen is src/access.js).
 *
 * Every action the bot has for staff (a command, a setup page, a feature) has a Discord permission it needs. That works as before.
 * On top of it a server makes "bot manager roles": a name, the Discord roles that belong to it, and for each action
 * Allowed, Not allowed or Default (Default means the Discord permission decides).
 *   - Allowed lets people use the action without the Discord permission, so a non-admin can run the whole bot if the owner says so.
 *   - Not allowed stops it even for someone who has the Discord permission.
 *   - The server owner and anyone with Administrator are never blocked.
 *   - When someone's roles disagree, Not allowed wins (a server can flip that to Allowed wins).
 *
 * Each setup also has an access level: "admin" (the same as an admin, nothing held back), "except" (the same as an admin, except what is
 * blocked) or "pick" (only what is allowed). The level decides `all`, which is what the rules above read.
 *
 * Stored in the server config as `groups`: [{ id, name, roles: [roleId], allow: [key], deny: [key], all: bool, level }].
 * Servers that used the older single Bot managers role and per-feature roles are converted the first time the page is opened.
 */

const { PermissionFlagsBits: P } = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');

const MAX_GROUPS = 10, MAX_ROLES = 10, NAME_MAX = 32;

const feature = (label, detail, need, needText) => ({ label, detail, need, needText, area: 'features' });
const FEATURES = {
  voice:      feature('Voice panel',  'Join, Move and Leave buttons', P.ManageGuild,    'Manage Server'),
  giveaway:   feature('Giveaways',    '/giveaway',                    P.ManageGuild,    'Manage Server'),
  event:      feature('Events',       '/event',                       P.ManageEvents,   'Manage Events'),
  poll:       feature('Polls',        '/poll',                        P.ManageMessages, 'Manage Messages'),
  suggestion: feature('Suggestions',  'Deciding on suggestions',      P.ManageGuild,    'Manage Server'),
};
const act = (area, label, detail, need, needText) => ({ label, detail, need, needText, area });
const FIXED = {
  ...FEATURES,
  'mod.warn':     act('mod', 'Warn and cases',            '/warn, /case, /history',          P.ModerateMembers, 'Timeout Members'),
  'mod.timeout':  act('mod', 'Timeout',                   '/timeout, /untimeout',            P.ModerateMembers, 'Timeout Members'),
  'mod.kick':     act('mod', 'Kick',                      '/kick',                           P.KickMembers,     'Kick Members'),
  'mod.ban':      act('mod', 'Ban, unban, softban',       '/ban, /unban, /softban',          P.BanMembers,      'Ban Members'),
  'mod.purge':    act('mod', 'Purge messages',            '/purge',                          P.ManageMessages,  'Manage Messages'),
  'mod.channel':  act('mod', 'Slowmode, lock and unlock', '/slowmode, /lock, /unlock',       P.ManageChannels,  'Manage Channels'),
  'tickets.claim':      act('tickets', 'Claim and unclaim',       'Take a ticket or hand it back',                   P.ManageGuild, 'Manage Server'),
  'tickets.close':      act('tickets', 'Close and reopen',        'Close, ask to close, reopen',                     P.ManageGuild, 'Manage Server'),
  'tickets.people':     act('tickets', 'Add and remove people',   'Add or remove people and roles in a ticket',      P.ManageGuild, 'Manage Server'),
  'tickets.edit':       act('tickets', 'Rename, move, priority',  'Rename, move, set priority, notes and info',      P.ManageGuild, 'Manage Server'),
  'tickets.delete':     act('tickets', 'Delete tickets',          'Delete a closed ticket for good',                 P.ManageGuild, 'Manage Server'),
  'tickets.transcript': act('tickets', 'Transcripts',             'Make a transcript of a ticket',                   P.ManageGuild, 'Manage Server'),
  'tickets.panels':     act('tickets', 'Post ticket panels',      '/panel',                                          P.ManageGuild, 'Manage Server'),
  'tickets.stats':      act('tickets', 'Ticket numbers',          '/ticket stats',                                   P.ManageGuild, 'Manage Server'),
  'apps.review':    act('apps', 'Review applications',  '/application pending, review, accept and deny', P.ManageGuild, 'Manage Server'),
  'apps.history':   act('apps', 'History and numbers',  '/application history and stats',                P.ManageGuild, 'Manage Server'),
  'apps.blacklist': act('apps', 'Blacklist',            'Stop someone from applying',                    P.ManageGuild, 'Manage Server'),
  'apps.export':    act('apps', 'Export',               '/application export',                           P.ManageGuild, 'Manage Server'),
  'tools.raid':     act('tools', 'Raid mode',             '/raidmode',                                       P.ManageGuild,      'Manage Server'),
  'tools.lockdown': act('tools', 'Lockdown',              '/lockdown',                                       P.ManageGuild,      'Manage Server'),
  'tools.members':  act('tools', 'Member overview',       '/members: joins, leaves, unverified, look up',    P.ManageGuild,      'Manage Server'),
  'tools.health':   act('tools', 'Server check-up',       '/serverhealth',                                   P.ManageGuild,      'Manage Server'),
  'tools.snapshot': { ...act('tools', 'Snapshots', '/snapshot: save and restore roles and channels', P.Administrator, 'Administrator'), risky: true },
  'people.verify':  act('people', 'Approve verification', 'Approve a member waiting to verify',             P.ManageRoles,      'Manage Roles'),
  'people.reject':  act('people', 'Reject verification',  'Kick a member who is waiting to verify',         P.KickMembers,      'Kick Members'),
  'people.invites': act('people', 'Invite tracking tools', '/invites who, adjust and reset',                P.ManageGuild,      'Manage Server'),
  'people.birthdays': act('people', 'Birthdays for others', 'Set, change or remove anyone\'s birthday',   P.ManageGuild,      'Manage Server'),
  'people.alerts':  act('people', 'Alert shortcuts',      'The Manage buttons on /streamers, /free-games and /game-updates', P.ManageGuild, 'Manage Server'),
  'people.rooms':   act('people', 'Temporary voice rooms', 'Control anyone\'s join-to-create room',        P.ManageChannels,   'Manage Channels'),
  'builder.dm':     { ...act('setup-community', 'Message builder: send by DM', 'Send a saved message to members by direct message', P.Administrator, 'Administrator'), risky: true },
};

/** The /setup pages that can hand over more than most: each is still its own Allowed / Not allowed option. */
const RISKY_PAGES = ['control', 'antinuke', 'templates', 'protection'];
const ADMIN_PAGES = new Set(['control']);   // this one needs Administrator itself; Templates has its own entries below
const PARENT = { verifylook: 'verify', panelstyle: 'panel', callcard: 'panel', extras: 'panel', extrasizes: 'panel' };   // a page that belongs to another page

let setupCache = null;
const JOINED_AREA = { tickets: 'tickets', applications: 'apps' };
/** One option per /setup page, taken from the setup page list. */
function setupAbilities() {
  if (setupCache) return setupCache;
  const { PAGES } = require('./setup');
  const out = {};
  for (const p of PAGES) {
    if (!p.group) continue;
    const admin = ADMIN_PAGES.has(p.value);
    const own = JOINED_AREA[p.value];   // the Tickets and Applications pages sit with the rest of their own tools, not in a second area
    out[`setup:${p.value}`] = { label: own ? `${p.label} setup page` : p.label, detail: p.desc, area: own || `setup-${p.group}`, need: admin ? P.Administrator : P.ManageGuild, needText: admin ? 'Administrator' : 'Manage Server', risky: RISKY_PAGES.includes(p.value) };
  }
  // Templates is five entries, so a trusted moderator can have "look and save" without "apply"
  const t = out['setup:templates'];
  if (t) {
    const same = { area: t.area };
    out['setup:templates'] = { ...t, label: 'Templates: look, browse and preview', detail: 'Open the Templates page, look inside a template or the library', risky: false };
    out['setup:templates.save'] = { ...same, label: 'Templates: save, edit and duplicate', detail: 'Save this server, edit or rename a template, make a copy', need: P.ManageGuild, needText: 'Manage Server', risky: false };
    out['setup:templates.share'] = { ...same, label: 'Templates: share or take down', detail: 'Share a template with a code or the library, or stop sharing; make a Discord server template', need: P.Administrator, needText: 'Administrator', risky: true };
    out['setup:templates.apply'] = { ...same, label: 'Templates: apply', detail: 'Add a template to this server: create, rename and keep roles and channels', need: P.Administrator, needText: 'Administrator', risky: true };
    out['setup:templates.delete'] = { ...same, label: 'Templates: delete through a template', detail: 'Delete roles and channels while adding a template (asks twice, saves a copy first)', need: P.Administrator, needText: 'Administrator', risky: true };
  }
  return (setupCache = out);
}
const ABILITIES = () => ({ ...FIXED, ...setupAbilities() });
const ability = (key) => ABILITIES()[key] || null;
const isRisky = (key) => !!ability(key)?.risky;

/** The areas shown in the "what can they do" menu, in order. */
function areas() {
  const { GROUPS } = require('./setup');
  return [
    { id: 'features', label: 'Features',             emoji: '🎛️' },
    { id: 'mod',      label: 'Moderation commands',  emoji: '🔨' },
    { id: 'tickets',  label: 'Tickets',              emoji: '🎫' },
    { id: 'apps',     label: 'Applications',         emoji: '📝' },
    { id: 'tools',    label: 'Server tools',         emoji: '🧰' },
    { id: 'people',   label: 'Members and community', emoji: '👥' },
    ...GROUPS.map(g => ({ id: `setup-${g.id}`, label: `Setup: ${g.id === 'support' ? 'Alerts and feeds' : g.label}`, emoji: g.emoji })),
  ];
}
const keysIn = (areaId) => Object.entries(ABILITIES()).filter(([, a]) => a.area === areaId).map(([k]) => k);

// ---------- stored groups ----------
const LEVELS = ['admin', 'except', 'pick'];
/** Setups saved before levels existed: Full access on is admin (except, when something is blocked), off is pick. */
const levelOf = (g) => (LEVELS.includes(g.level) ? g.level : g.all ? ((g.deny || []).length ? 'except' : 'admin') : 'pick');
const clean = (g) => {
  const level = levelOf(g);
  return {
    id: String(g.id), name: String(g.name || 'Group').slice(0, NAME_MAX),
    roles: [...new Set((g.roles || []).filter(Boolean).map(String))].slice(0, MAX_ROLES),
    allow: [...new Set((g.allow || []).filter(k => ability(k)))], deny: level === 'admin' ? [] : [...new Set((g.deny || []).filter(k => ability(k)))],
    all: level !== 'pick', level,
  };
};
const newId = (existing) => { let id; do { id = Math.random().toString(36).slice(2, 7); } while (existing.some(g => g.id === id)); return id; };

/** What the old single Bot managers role and per-feature roles mean as groups. */
function legacy(c) {
  const out = [];
  if (c.botControlRoleId) out.push({ id: 'managers', name: 'Bot managers', roles: [c.botControlRoleId], allow: Object.keys(FEATURES), deny: [], all: false, level: 'pick' });
  for (const [key, ids] of Object.entries(c.access || {})) {
    if (!FEATURES[key] || !Array.isArray(ids) || !ids.length) continue;
    out.push({ id: `old${key}`.slice(0, 10), name: `${FEATURES[key].label} team`, roles: ids, allow: [key], deny: [], all: false, level: 'pick' });
  }
  return out.map(clean);
}
const groupsOf = (guildId) => { const c = getGuildConfig(guildId); return Array.isArray(c.groups) ? c.groups.map(clean) : legacy(c); };
const groupOf = (guildId, id) => groupsOf(guildId).find(g => g.id === id) || null;
function save(guildId, groups) { setGuildConfig(guildId, { groups: groups.map(clean), botControlRoleId: null, access: {} }); }
/** Turns an old setup into groups, once, the first time anyone opens the page. */
function ensure(guildId) { const c = getGuildConfig(guildId); if (!Array.isArray(c.groups)) save(guildId, legacy(c)); return groupsOf(guildId); }

const conflictMode = (guildId) => (getGuildConfig(guildId).accessConflict === 'allow' ? 'allow' : 'deny');
const setConflictMode = (guildId, mode) => setGuildConfig(guildId, { accessConflict: mode === 'allow' ? 'allow' : 'deny' });

/** What one group says about one option: 'allow', 'deny' or null (Default). */
const stateIn = (g, key) => (g.deny.includes(key) ? 'deny' : (g.allow.includes(key) || g.all) ? 'allow' : null);

/** What this member's bot manager roles say about one option: 'allow', 'deny' or null. */
function decision(guildId, key, roles) {
  if (!roles || !guildId) return null;
  let allow = false, deny = false;
  for (const g of groupsOf(guildId)) {
    if (!g.roles.some(r => roles.has(r))) continue;
    const s = stateIn(g, key);
    if (s === 'allow') allow = true; else if (s === 'deny') deny = true;
  }
  if (allow && deny) return conflictMode(guildId);
  return allow ? 'allow' : deny ? 'deny' : null;
}

/** May this member use the option? (`permissions` can be passed in when the caller already has them, like an interaction's memberPermissions.) */
function can(member, key, permissions = member?.permissions, guildId = member?.guild?.id) {
  const a = ability(key);
  if (!member || !a) return false;
  if (member.guild?.ownerId === member.id || permissions?.has?.(P.Administrator)) return true;   // never blocked
  const d = decision(guildId, key, member.roles?.cache);
  if (d === 'deny') return false;
  if (d === 'allow') return true;
  return !!permissions?.has?.(a.need);
}
/** The same, for whoever pressed a button or used a command. */
const canInteraction = (interaction, key) => can(interaction.member || { id: interaction.user?.id }, key, interaction.memberPermissions || interaction.member?.permissions, interaction.guild?.id);

/** "You need Kick Members, or a bot manager role that allows this" for a member who cannot. */
function why(guildId, key) {
  const a = ability(key);
  const roles = [...new Set(groupsOf(guildId).filter(g => stateIn(g, key) === 'allow').flatMap(g => g.roles))];
  return `You need the **${a?.needText || 'right'}** permission${roles.length ? `, or one of the roles ${roles.slice(0, 6).map(r => `<@&${r}>`).join(' / ')}` : ''}, to use this. A server admin may also have switched it off for one of your roles.`;
}

/** Is this member in a bot manager role that allows anything? Those people count as staff for AutoMod, the checkpoint and the logs. */
function isManager(member) {
  const roles = member?.roles?.cache, guildId = member?.guild?.id;
  if (!roles || !guildId) return false;
  return groupsOf(guildId).some(g => g.roles.some(r => roles.has(r)) && (g.all || g.allow.length));
}

// ---------- /setup ----------
/** The option a /setup page needs, or 'any' for the home screen and shared screens, or null for a page nobody can be given. */
function setupKey(page) {
  const p = PARENT[page] || page;
  if (['home', 'wording', 'community'].includes(p)) return 'any';   // screens that only lead to other pages, each of which is checked on its own
  return setupAbilities()[`setup:${p}`] ? `setup:${p}` : null;
}
/** May this member open /setup at all: Manage Server or a role with any setup page allowed (and not blocked from every page)? */
function canSetupAny(member, permissions, guildId) {
  if (!member) return false;
  if (member.guild?.ownerId === member.id || permissions?.has?.(P.Administrator)) return true;
  const roles = member.roles?.cache;
  const keys = Object.keys(setupAbilities());
  if (keys.some(k => decision(guildId, k, roles) === 'allow')) return true;
  return !!permissions?.has?.(P.ManageGuild) && keys.some(k => decision(guildId, k, roles) !== 'deny');
}
/** May this person use one /setup page? Manage Server still works, unless a role of theirs blocks that page. */
function setupAllowed(interaction, page) {
  const key = setupKey(page), guildId = interaction.guild?.id, member = interaction.member;
  if (!member) return false;
  if (key === 'any') return canSetupAny(member, interaction.memberPermissions, guildId);
  if (!key) return !!interaction.memberPermissions?.has(P.ManageGuild);   // a page not in the list: as before
  return canInteraction(interaction, key);
}
/** The setup pages this member may open, for the menus on the setup home. */
function setupPagesFor(interaction) {
  return Object.keys(setupAbilities()).filter(k => !k.includes('.') && canInteraction(interaction, k)).map(k => k.slice('setup:'.length));
}

// ---------- commands ----------
/** Commands the bot checks itself (so a role can be given them without the Discord permission). The value is the option each one needs. */
const COMMAND_ABILITY = {
  setup: '*setup',
  warn: 'mod.warn', case: 'mod.warn', history: 'mod.warn',
  timeout: 'mod.timeout', untimeout: 'mod.timeout',
  kick: 'mod.kick', ban: 'mod.ban', unban: 'mod.ban', softban: 'mod.ban',
  purge: 'mod.purge', slowmode: 'mod.channel', lock: 'mod.channel', unlock: 'mod.channel',
  giveaway: 'giveaway', event: 'event', poll: 'poll', suggestion: 'suggestion', voice: 'voice',
  raidmode: 'tools.raid', lockdown: 'tools.lockdown', members: 'tools.members', serverhealth: 'tools.health', snapshot: 'tools.snapshot',
};
/** null when the command may run, else the text to send back. */
function commandDenied(interaction) {
  const key = COMMAND_ABILITY[interaction.commandName];
  if (!key || !interaction.guild) return null;
  if (key === '*setup') return canSetupAny(interaction.member, interaction.memberPermissions, interaction.guild.id) ? null : 'You need the **Manage Server** permission, or a bot manager role that allows setup, to use `/setup`.';
  return canInteraction(interaction, key) ? null : why(interaction.guild.id, key);
}

// ---------- editing ----------
const presetKeys = {
  moderators: () => ['mod.warn', 'mod.timeout', 'mod.kick', 'mod.ban', 'mod.purge', 'mod.channel', 'tickets.claim', 'tickets.close', 'tickets.people', 'tickets.edit', 'tickets.transcript', 'tools.raid', 'tools.members', 'people.verify', 'people.reject', 'setup:automod', 'setup:logs'],
  support: () => ['tickets.claim', 'tickets.close', 'tickets.people', 'tickets.edit', 'tickets.transcript', 'tickets.stats', 'apps.review', 'apps.history'],
  events: () => ['event', 'giveaway', 'poll', 'suggestion', 'setup:events'],
};
const PRESETS = [
  { id: 'head',       name: 'Head staff',      detail: 'The same as an admin, except the risky setup pages and sending by DM' },
  { id: 'full',       name: 'Same as an admin', detail: 'Everything, including the risky pages' },
  { id: 'moderators', name: 'Moderators',      detail: 'Moderation commands, tickets, raid mode, member tools, three setup pages' },
  { id: 'support',    name: 'Support team',    detail: 'Tickets and reviewing applications' },
  { id: 'events',     name: 'Event team',      detail: 'Events, giveaways, polls, suggestions' },
  { id: 'blank',      name: 'Blank',           detail: 'Nothing set: every option follows Discord' },
];

function create(guildId, name, presetId = 'blank') {
  const groups = ensure(guildId);
  if (groups.length >= MAX_GROUPS) return { ok: false, error: `A server can have up to ${MAX_GROUPS} role groups.` };
  const preset = PRESETS.find(p => p.id === presetId) || PRESETS[PRESETS.length - 1];
  const level = preset.id === 'full' ? 'admin' : preset.id === 'head' ? 'except' : 'pick';
  const g = clean({ id: newId(groups), name: name || preset.name, roles: [], allow: presetKeys[preset.id]?.() || [], deny: preset.id === 'head' ? Object.keys(ABILITIES()).filter(isRisky) : [], level });
  save(guildId, [...groups, g]);
  return { ok: true, group: g };
}
function update(guildId, id, fn) {
  const groups = ensure(guildId), i = groups.findIndex(g => g.id === id);
  if (i < 0) return { ok: false, error: 'That one no longer exists.' };
  const next = clean(fn({ ...groups[i] }) || groups[i]);
  groups[i] = next; save(guildId, groups);
  return { ok: true, group: next };
}
const rename = (guildId, id, name) => update(guildId, id, g => ({ ...g, name: String(name || '').trim().slice(0, NAME_MAX) || g.name }));
const setRoles = (guildId, id, roleIds) => update(guildId, id, g => ({ ...g, roles: roleIds }));
/** Changes how much a setup gets. Going to "admin" drops what was blocked; going to "pick" keeps the options that were allowed one by one. */
const setLevel = (guildId, id, level) => LEVELS.includes(level) ? update(guildId, id, g => ({ ...g, level })) : { ok: false, error: 'Pick one of the three levels.' };
/** Sets the options of one area: `allowed` and `denied` are the picks; the rest of that area goes back to Default. Options in other areas stay. `keepRisky` keeps the risky ones as they were (for people who are not Administrators). */
function setArea(guildId, id, areaId, allowed, denied, { keepRisky = false } = {}) {
  const inArea = new Set(keysIn(areaId));
  return update(guildId, id, g => {
    const was = (list) => list.filter(k => !inArea.has(k) || (keepRisky && isRisky(k)));
    const ok = (k) => inArea.has(k) && !(keepRisky && isRisky(k));
    return { ...g, allow: [...was(g.allow), ...allowed.filter(ok)], deny: [...was(g.deny), ...denied.filter(k => ok(k) && !allowed.includes(k))] };
  });
}
function copy(guildId, id) {
  const groups = ensure(guildId), g = groups.find(x => x.id === id);
  if (!g) return { ok: false, error: 'That one no longer exists.' };
  if (groups.length >= MAX_GROUPS) return { ok: false, error: `A server can have up to ${MAX_GROUPS} role groups.` };
  const c = clean({ ...g, id: newId(groups), name: `${g.name} copy`, roles: [] });
  save(guildId, [...groups, c]);
  return { ok: true, group: c };
}
function remove(guildId, id) { save(guildId, ensure(guildId).filter(g => g.id !== id)); }
/** Used by the owner's setup kit: a role that was already set as the bot managers role becomes a "Bot managers" setup that allows every feature. */
function adoptManagerRole(guildId, roleId) {
  const groups = ensure(guildId);
  if (!roleId || groups.some(g => g.roles.includes(roleId)) || groups.length >= MAX_GROUPS) return;
  save(guildId, [...groups, clean({ id: newId(groups), name: 'Bot managers', roles: [roleId], allow: Object.keys(FEATURES), level: 'pick' })]);
}
const clearAll = (guildId) => setGuildConfig(guildId, { groups: [], botControlRoleId: null, access: {}, accessConflict: null });

/** Options where two of a server's bot manager roles disagree and the same person holds both. A short text for the page, or null. */
function disagreements(guild) {
  const groups = groupsOf(guild.id);
  const out = [];
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
    const a = groups[i], b = groups[j];
    const shared = a.roles.some(r => b.roles.includes(r)) || guild.members.cache.some(m => a.roles.some(r => m.roles.cache.has(r)) && b.roles.some(r => m.roles.cache.has(r)));
    if (!shared) continue;
    const keys = Object.keys(ABILITIES()).filter(k => { const x = stateIn(a, k), y = stateIn(b, k); return x && y && x !== y; });
    if (keys.length) out.push(`**${a.name}** and **${b.name}** disagree on ${keys.slice(0, 3).map(k => ability(k).label).join(', ')}${keys.length > 3 ? ` and ${keys.length - 3} more` : ''}`);
  }
  return out.length ? out.slice(0, 4).join('\n') : null;
}

// ---------- checking one person ----------
/**
 * What one member can do, area by area, and why not. `blocked` is stopped by a bot manager role, `needs` is left to Discord and
 * they lack the permission. The owner and Administrators can do everything.
 */
function report(member) {
  const guildId = member.guild.id, roles = member.roles?.cache, perms = member.permissions;
  const isOwnerOf = member.guild.ownerId === member.id, isAdminOf = !!perms?.has?.(P.Administrator);
  const groups = roles ? groupsOf(guildId).filter(g => g.roles.some(r => roles.has(r))) : [];
  const out = { everything: isOwnerOf || isAdminOf, owner: isOwnerOf, groups: groups.map(g => g.name), areas: [], allowed: 0, blocked: 0, needs: 0 };
  for (const a of areas()) {
    const keys = keysIn(a.id), row = { id: a.id, label: a.label, emoji: a.emoji, total: keys.length, allowed: 0, blocked: [], needs: [] };
    for (const k of keys) {
      const ab = ability(k);
      if (out.everything) { row.allowed++; continue; }
      const d = decision(guildId, k, roles);
      if (d === 'deny') row.blocked.push({ label: ab.label, by: groups.filter(g => stateIn(g, k) === 'deny').map(g => g.name) });
      else if (d === 'allow' || perms?.has?.(ab.need)) row.allowed++;
      else row.needs.push({ label: ab.label, need: ab.needText });
    }
    out.allowed += row.allowed; out.blocked += row.blocked.length; out.needs += row.needs.length;
    out.areas.push(row);
  }
  return out;
}

module.exports = {
  FEATURES, ABILITIES, MAX_GROUPS, MAX_ROLES, NAME_MAX, PRESETS, COMMAND_ABILITY, RISKY_PAGES,
  can, canInteraction, why, ability, isRisky, areas, keysIn, stateIn, decision,
  isManager, setupKey, canSetupAny, setupAllowed, setupPagesFor, commandDenied,
  groupsOf, groupOf, ensure, create, rename, setRoles, setArea, setLevel, LEVELS, levelOf, report, copy, remove, clearAll, adoptManagerRole, conflictMode, setConflictMode, disagreements,
};
