/**
 * /setup > Switchboard: every feature of the bot on one page, with its state and a switch.
 * A switch turns the feature on or off and nothing else: its settings, panels and channels are kept.
 * Features that have no single switch (verification, logs, the alert pages) show their state and open their page from here.
 *
 * customIds: setup:switches[:set]
 */

const { ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');
const kit = require('./setupKit');
const features = require('./features');
const { getGuildConfig, setGuildConfig, getLogChannel } = require('./guildConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const { respond, screen, bar, noteBad, noteGood } = kit;
const PAGES = ['switches'];
const owns = (page) => PAGES.includes(page);
const SECTION = 'Switchboard';
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const cfg = (g) => getGuildConfig(g.id);
const nested = (key) => (g, v) => setGuildConfig(g.id, { [key]: { ...(cfg(g)[key] || {}), on: v } });

/**
 * One entry per feature. `on` says whether it is switched on, `ready` whether it has what it needs (a channel, a role), `set` switches it.
 * An entry without `set` is shown with its state only. `area` is the owner-side feature key, so a feature the bot owner switched off shows as locked.
 */
const ENTRIES = [
  // Members & roles
  { key: 'welcome', group: 'Members & roles', label: 'Welcome & leave: welcome posts', page: 'welcome', area: 'welcome', need: 'Pick a welcome channel first.',
    on: g => cfg(g).welcomeEnabled !== false, ready: g => !!cfg(g).welcomeChannelId, set: (g, v) => setGuildConfig(g.id, { welcomeEnabled: v }) },
  { key: 'leave', group: 'Members & roles', label: 'Welcome & leave: leave posts', page: 'welcome', area: 'welcome', need: 'Pick a leave or welcome channel first.',
    on: g => cfg(g).leaveEnabled !== false, ready: g => !!(cfg(g).leaveChannelId || cfg(g).welcomeChannelId), set: (g, v) => setGuildConfig(g.id, { leaveEnabled: v }) },
  { key: 'verify', group: 'Members & roles', label: 'Verification', page: 'verify', area: 'verification',
    on: g => !!require('./verification').settings(g.id).roleId, ready: () => true },
  { key: 'birthdays', group: 'Members & roles', label: 'Birthdays', page: 'birthdays', area: 'birthdays', need: 'Pick a birthday channel first.',
    on: g => require('./birthdays').settings(g.id).enabled, ready: g => !!require('./birthdays').settings(g.id).channelId, set: (g, v) => setGuildConfig(g.id, { birthdayEnabled: v }) },
  // Safety & moderation
  { key: 'logs', group: 'Safety & moderation', label: 'Logs', page: 'logs', area: 'serverLogs',
    on: g => require('./logs').LOG_TYPES.some(t => getLogChannel(g.id, t.key)), ready: () => true },
  { key: 'automod', group: 'Safety & moderation', label: 'AutoMod', page: 'automod', area: 'autoMod',
    on: g => require('./automod').settings(g.id).enabled, ready: () => true, set: (g, v) => require('./automod').patch(g.id, { enabled: v }) },
  { key: 'raid', group: 'Safety & moderation', label: 'Raid protection: detection', page: 'raid', area: 'raidProtection',
    on: g => require('./raid').settings(g.id).enabled, ready: () => true, set: (g, v) => require('./raid').patch(g.id, { enabled: v }) },
  { key: 'gate', group: 'Safety & moderation', label: 'Raid protection: age gate', page: 'raid', area: 'raidProtection',
    on: g => require('./raid').settings(g.id).gateEnabled, ready: () => true, set: (g, v) => require('./raid').patch(g.id, { gateEnabled: v }) },
  { key: 'checkpoint', group: 'Safety & moderation', label: 'Security Check Point', page: 'checkpoint', area: 'checkpoint',
    on: g => require('./checkpoint').settings(g.id).enabled, ready: g => !!require('./checkpoint').settings(g.id).channelId },
  { key: 'antinuke', group: 'Safety & moderation', label: 'Anti-nuke', page: 'antinuke', area: 'antiNuke',
    on: g => require('./antinuke').settings(g.id).enabled, ready: () => true, set: (g, v) => require('./antinuke').save(g.id, { nukeEnabled: v }) },
  { key: 'digest', group: 'Safety & moderation', label: 'Staff digest', page: 'digest', area: 'serverHealth', need: 'Pick the digest channel first.',
    on: g => require('./health').settings(g.id).on, ready: g => !!require('./health').settings(g.id).channelId, set: (g, v) => setGuildConfig(g.id, { digestOn: v }) },
  // Community & voice
  { key: 'suggest', group: 'Community & voice', label: 'Suggestions', page: 'suggest', area: 'suggestions', need: 'Pick the suggestions channel first.',
    on: g => require('./suggestions').settings(g.id).on, ready: g => !!require('./suggestions').settings(g.id).channelId, set: (g, v) => setGuildConfig(g.id, { suggestOn: v }) },
  { key: 'replies', group: 'Community & voice', label: 'Custom replies', page: 'replies', area: 'customReplies',
    on: g => require('./customReplies').settings(g.id).on, ready: () => true, set: (g, v) => setGuildConfig(g.id, { repliesOn: v }) },
  { key: 'wrapped', group: 'Community & voice', label: 'Wrapped', page: 'wrapped', area: 'wrapped',
    on: g => !!require('./activity').settings(g.id).counting, ready: () => true, set: (g, v) => require('./activity').setCounting(g.id, v) },
  { key: 'leaderboard', group: 'Community & voice', label: 'Voice leaderboard', page: 'leaderboard', area: 'leaderboard',
    on: g => { const s = require('./leaderboard').settings(g.id); return s.post.frequency !== 'off' || s.rewards; }, ready: () => true },
  { key: 'tempvoice', group: 'Community & voice', label: 'Join to create', page: 'tempvoice', area: 'tempVoice',
    on: g => !!require('./tempVoice').settings(g.id).hubId, ready: () => true },
  { key: 'invites', group: 'Community & voice', label: 'Invite tracking', page: 'invites', area: 'invites',
    on: g => require('./inviteTracker').settings(g.id).on, ready: () => true,
    set: (g, v) => { setGuildConfig(g.id, { invites: { ...(cfg(g).invites || {}), on: v } }); if (v) require('./inviteTracker').warm(g).catch(() => {}); } },
  { key: 'levels', group: 'Community & voice', label: 'Levels', page: 'levels', area: 'levels',
    on: g => require('./levels').settings(g.id).on, ready: () => true, set: (g, v) => require('./levels').save(g.id, { on: v }) },
  { key: 'starboard', group: 'Community & voice', label: 'Starboard', page: 'starboard', area: 'starboard', need: 'Pick the starboard channel first.',
    on: g => require('./starboard').settings(g.id).on, ready: g => !!require('./starboard').settings(g.id).channelId, set: (g, v) => require('./starboard').save(g.id, { on: v }) },
  { key: 'counting', group: 'Community & voice', label: 'Counting game', page: 'counting', area: 'counting', need: 'Pick the counting channel first.',
    on: g => require('./counting').read(g.id).on, ready: g => !!require('./counting').read(g.id).channelId, set: (g, v) => require('./counting').save(g.id, { on: v }) },
  { key: 'sticky', group: 'Community & voice', label: 'Sticky messages', page: 'sticky', area: 'stickyMessages',
    on: g => require('./sticky').items(g.id).length > 0, ready: () => true },
  { key: 'afk', group: 'Community & voice', label: 'AFK notes', page: 'afk', area: 'afk',
    on: g => getGuildConfig(g.id).afk?.on === true, ready: () => true, set: (g, v) => require('./afk').setOn(g.id, v) },
  { key: 'builder', group: 'Community & voice', label: 'Message builder', page: 'builder', area: 'messageBuilder',
    on: g => require('./messageBuilder').items(g.id).some(i => i.messageId), ready: () => true },
  // Tickets & alerts
  { key: 'tickets', group: 'Tickets & alerts', label: 'Tickets', page: 'tickets', area: 'tickets',
    on: g => require('./tickets').settings(g.id).on, ready: g => { const s = require('./tickets').settings(g.id); return !!(s.staffRoleIds.length && s.categories.length && s.panels.some(p => p.messageId)); }, set: nested('tickets'), soft: true },
  { key: 'applications', group: 'Tickets & alerts', label: 'Applications', page: 'applications', area: 'applications',
    on: g => require('./applications').settings(g.id).on, ready: g => require('./applications').isReady(g, require('./applications').settings(g.id)), set: nested('applications'), soft: true },
];
const BY_KEY = new Map(ENTRIES.map(e => [e.key, e]));

/** 'on', 'off', 'setup' (on, but missing something) or 'locked' (switched off for this server by the bot owner). */
function stateOf(guild, e) {
  try {
    if (e.area && !features.on(e.area, guild.id)) return 'locked';
    if (!e.on(guild)) return 'off';
    return e.ready(guild) ? 'on' : 'setup';
  } catch (err) { log('WARN', 'Switchboard: could not read a feature', { tag: 'SETUP', feature: e.key, err }); return 'off'; }
}
const WORD = { on: '🟢 On', off: '⚪ Off', setup: '🟠 Needs setup', locked: '🔒 Locked by the bot owner' };

function view(guild, note) {
  const groups = [...new Set(ENTRIES.map(e => e.group))];
  const fields = groups.map(g => [g, ENTRIES.filter(e => e.group === g).map(e => `**${e.label}** · ${WORD[stateOf(guild, e)]}${e.set ? '' : ' (its own page)'}`).join('\n')]);
  const switchable = ENTRIES.filter(e => e.set);
  const switchMenu = new StringSelectMenuBuilder().setCustomId('setup:switches:set').setPlaceholder('Switch a feature on or off…')
    .addOptions(switchable.map(e => { const s = stateOf(guild, e); return { label: e.label, value: e.key, description: s === 'locked' ? 'Locked by the bot owner' : `${s === 'off' ? 'Off' : s === 'setup' ? 'On, needs setup' : 'On'}. Pick it to turn it ${s === 'off' ? 'on' : 'off'}`.slice(0, 100) }; }));
  const half = Math.ceil(ENTRIES.length / 2);
  const open = (id, list, text) => new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(text)
    .addOptions(list.map(e => ({ label: e.label, value: e.page, description: WORD[stateOf(guild, e)].replace(/^\S+ /, '') })));
  const dedupe = (list) => list.filter((e, i) => list.findIndex(x => x.page === e.page) === i);
  const first = dedupe(ENTRIES.slice(0, half)), second = dedupe(ENTRIES.slice(half)).filter(e => !first.some(f => f.page === e.page));
  return {
    embeds: [screen({
      section: SECTION, title: 'Every feature, on or off',
      intro: 'A switch turns a feature on or off and nothing else: its settings, panels and channels are kept. Anything that needs a channel or a role first tells you what is missing. Open a feature to change how it works.',
      note, fields,
    })],
    components: [row(switchMenu), row(open('setup:home:go:sw1', first, 'Open a feature (members, safety)…')), row(open('setup:home:go:sw2', second, 'Open a feature (community, tickets)…')), bar({ back: ['home', 'Back'] })],
  };
}

/** Switch one feature on or off. Returns { ok: false, text } when it cannot, or { ok: true, turningOn, after }. */
async function flip(guild, by, e) {
  const state = stateOf(guild, e);
  if (state === 'locked') return { ok: false, text: `${e.label} is switched off for this server by the bot owner, so it cannot be turned on here.` };
  const turningOn = state === 'off';
  if (turningOn && !e.soft && !e.ready(guild)) return { ok: false, text: e.need || 'It needs setting up first.' };
  try { await e.set(guild, turningOn); } catch (err) { log('WARN', 'Switchboard: could not switch a feature', { tag: 'SETUP', feature: e.key, err }); return { ok: false, text: `Could not switch ${e.label.toLowerCase()}. Try it again in a moment.` }; }
  audit({ action: `Setup: ${e.label.toLowerCase()} ${turningOn ? 'on' : 'off'} (switchboard)`, actor: by, guild });
  return { ok: true, turningOn, after: stateOf(guild, e) };
}

/** The state of a /setup page's feature ('on', 'off', 'setup', 'locked'), or null when the page has no entry here. */
function pageState(guild, page) {
  const list = ENTRIES.filter(e => e.page === page);
  if (!list.length) return null;
  const states = list.map(e => stateOf(guild, e));
  if (states.every(x => x === 'locked')) return 'locked';
  return states.includes('on') ? 'on' : states.includes('setup') ? 'setup' : 'off';
}
const switchOf = (page) => ENTRIES.find(e => e.page === page && e.set) || null;

/** The On/Off button every page bar can use: { id, on } for the page's own switch, or null when the page has none. */
function pageToggle(guild, page) {
  const e = switchOf(page);
  return e ? { id: `setup:${page}:sw`, on: stateOf(guild, e) !== 'off' } : null;
}

/** A press on a page's On/Off button. Returns the note to show on the page. */
async function togglePage(guild, by, page) {
  const e = switchOf(page);
  if (!e) return noteBad('This page has no single switch.');
  const r = await flip(guild, by, e);
  if (!r.ok) return noteBad(r.text);
  return noteGood(`${e.label} is **${r.turningOn ? 'on' : 'off'}**.${r.turningOn && r.after === 'setup' ? ' It still needs setting up before it does anything.' : ''}${r.turningOn ? '' : ' Its settings are kept.'}`);
}

async function handle(interaction, { guild, by, action }) {
  if (action === 'set' && interaction.isStringSelectMenu?.()) {
    const e = BY_KEY.get(interaction.values[0]);
    if (!e?.set) return respond(interaction, view(guild, noteBad('That one has no single switch. Open its page instead.')));
    const r = await flip(guild, by, e);
    if (!r.ok) return respond(interaction, view(guild, noteBad(r.text === (e.need || 'It needs setting up first.') ? `${r.text} Open it from the menu below.` : r.text)));
    return respond(interaction, view(guild, noteGood(`${e.label} is **${r.turningOn ? 'on' : 'off'}**.${r.turningOn && r.after === 'setup' ? ' It still needs setting up before it does anything. Open it from the menu below.' : ''}${r.turningOn ? '' : ' Its settings are kept.'}`)));
  }
  return respond(interaction, view(guild));
}

module.exports = { PAGES, owns, handle, VIEWS: { switches: (guild, user, note) => view(guild, note) }, ENTRIES, stateOf, pageState, pageToggle, togglePage };
