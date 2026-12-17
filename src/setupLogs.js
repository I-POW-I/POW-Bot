/**
 * /setup > Logs.
 *
 *   main    every log and where it goes
 *   type    one log: its channel, which kinds of event it records, and a test entry
 *   who     who caused it: members, staff, other bots, this bot
 *   ignore  people, bots, roles and channels to leave out of the logs
 *   routes  send each kind of event to its own channel
 *   sets    ready-made sets of kinds (Everything, Standard, Staff and safety, Quiet), with a preview and undo
 *   make    create the log channels (a category, private, with chosen roles able to read them)
 *   audit   every log against what Discord can tell us: which have no channel, which kinds are off, what is left out on purpose
 *
 * The bot owner can lock a server's log settings from /owner. Locked settings can be read but not changed (the owner can still change them).
 *
 * customIds: setup:logs[:<action>[:<arg>]]
 */

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ChannelSelectMenuBuilder,
  RoleSelectMenuBuilder, UserSelectMenuBuilder, ChannelType,
} = require('discord.js');

const kit = require('./setupKit');
const logs = require('./logs');
const { getGuildConfig, setGuildConfig, getLogChannel, setLogChannel } = require('./guildConfig');
const { audit } = require('./diagnostics');
const { isOwner } = require('./permissions');
const { overwrites: logOverwrites } = require('./createChannels');

const { BLUE, chan, onOff, noteBad, noteGood, backButton, channelSelect, respond, missingIn, screen, bar } = kit;

kit.helpFor('logs', 'Each log is a channel that records one kind of thing: voice, messages, members, server changes, moderation, commands, who changed the bot\'s settings, what people did with the bot and more. Pick a log in the menu to choose its channel and tick exactly which kinds of event it records.\n\nMore options holds who is recorded, ignore lists, ready-made sets and creating the channels for you. Run the full check lists everything that stops a log from posting.\n\nLogs are always plain embeds, whatever the Display setting says. Keep log channels private to staff.\n\n**Moderation actions** is also where the moderation commands (/warn /timeout /kick /ban and the others) are set up: the channel that every numbered case is posted in, the switch for the short message members get, and a warning if I am missing a permission a command needs. The commands themselves work for anyone with the matching Discord permission.');

const PAGES = ['logs'];
const owns = (page) => PAGES.includes(page);

const TYPES = Object.fromEntries(logs.LOG_TYPES.map(t => [t.key, t]));
const KINDS = Object.fromEntries(Object.values(logs.EVENTS).flat().map(k => [k.key, k]));
const SETS = Object.fromEntries(logs.SETS.map(x => [x.id, x]));
const clip = (t, n = 1000) => t.length > n ? t.slice(0, n - 1) + '…' : t;
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const frame = (title, description, fields) => new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Logs' }).setTitle(title).setDescription(description || null).addFields(fields || []);
const exists = (guild, id) => guild.channels.cache.has(id);

// The Moderation actions log also shows how many cases there are, and whether members are told. The count is read just before the page is built.
const caseCounts = new Map();
async function loadCases(guildId) { try { caseCounts.set(guildId, Number((await require('./database').selectOne('SELECT COUNT(*) AS n FROM mod_cases WHERE guild_id = ?', [guildId]))?.n || 0)); } catch { caseCounts.delete(guildId); } }
const MOD_NEEDS = [['BanMembers', 'Ban Members', '/ban, /softban, /unban'], ['KickMembers', 'Kick Members', '/kick'], ['ModerateMembers', 'Timeout Members', '/timeout, /untimeout'], ['ManageChannels', 'Manage Channels', '/lock, /unlock, /slowmode']];
const list = (items, fn) => items.length ? items.map(fn).join(' ') : '*none*';

function viewMain(guild, user, note) {
  const { stage, ...guide } = require('./logsGuide').field(guild);
  const fields = logs.LOG_TYPES.map(t => {
    const own = getLogChannel(guild.id, t.key);
    const kinds = (logs.EVENTS[t.key] || []).filter(e => !e.quiet);
    const on = kinds.filter(e => logs.enabled(guild.id, e.key)).length;
    const count = kinds.length ? (on === kinds.length ? ` · All ${on} events on` : ` · ${on} of ${kinds.length} events on`) : '';
    const fallback = !own && t.key === 'protect' && getLogChannel(guild.id, 'modlog');   // Bot protection entries go to the Moderation actions log until it has a channel of its own
    return { name: t.label, value: `${own ? chan(own) : fallback ? `*no channel of its own: goes to the Moderation actions log* ${chan(fallback)}` : '*no channel yet*'}${count}\n-# ${t.desc}`, inline: false };
  });
  const cfgNow = getGuildConfig(guild.id);
  const others = [['Security Check Point', require('./checkpoint').settings(guild.id).logChannelId, 'Security Check Point'], ['Invite tracking', require('./inviteTracker').settings(guild.id).logChannelId, 'Invite tracking'],
    ['Tickets', require('./tickets').settings(guild.id).logChannelId, 'Tickets'], ['Applications', require('./applications').settings(guild.id).logChannelId, 'Applications'], ['Auto roles', cfgNow.autoLogChannelId, 'Auto roles']]
    .map(([name, id, page]) => `**${name}**: ${id && exists(guild, id) ? chan(id) : '*not set*'} (change it on the ${page} page)`);
  return {
    embeds: [screen({ section: 'Logs', title: 'Logs', state: kit.pageState(guild, 'logs'), note: [lockNote(guild, user), note].filter(Boolean).join('\n\n') || null,
      intro: 'Pick a log below. On its page you choose the channel and tick exactly which kinds of event it records. Who it records, ignore lists, ready-made sets and creating the channels for you are under More options. Moderation actions and Verification always record everything.',
      fields: [[guide.name, guide.value], ...fields.map(f => [f.name, f.value]), ['Where do other logs go?', `These pages keep a log channel of their own:\n${others.join('\n')}`.slice(0, 1000)]] })],
    components: [
      row(new StringSelectMenuBuilder().setCustomId('setup:logs:type').setPlaceholder('Choose a log to set up…')
        .addOptions(logs.LOG_TYPES.map(t => ({ label: t.label, value: t.key, description: t.desc.slice(0, 90) })))),
      row(...(stage === 'empty' ? [button('setup:logs:quick', 'Set up for me', ButtonStyle.Success)] : []),
        button('setup:logs:audit', stage === 'empty' ? 'What can be logged' : 'Run the full check', stage === 'problems' ? ButtonStyle.Primary : ButtonStyle.Secondary),
        button('setup:logs:more', 'More options', stage === 'empty' ? ButtonStyle.Secondary : ButtonStyle.Primary)),
      bar({ help: 'logs', back: ['home', 'Back to setup'] }),
    ],
  };
}

/** The less common log settings, in one place. */
function viewMore(guild, user, note) {
  const c = getGuildConfig(guild.id);
  const ig = { ch: logs.ignoredChannels(guild.id).filter(id => exists(guild, id)).length, ro: logs.ignoredRoles(guild.id).length, us: logs.ignoredUsers(guild.id).length };
  const routed = Object.keys(logs.routes(guild.id)).filter(k => KINDS[k]).length;
  const who = logs.whoOff(guild.id);
  const fields = [
    { name: 'Ready-made sets', value: 'Switch many events on or off in one go, with a preview and undo.' },
    { name: 'Who it records', value: [...logs.WHO.map(w => `${who.has(w.key) ? '⬜' : '✅'} ${w.label}`), `${logs.includesOwn(guild.id) ? '✅' : '⬜'} This bot`].join(' · ') },
    { name: 'Ignore lists', value: ig.ch + ig.ro + ig.us ? `${ig.ch} channel${ig.ch === 1 ? '' : 's'} · ${ig.ro} role${ig.ro === 1 ? '' : 's'} · ${ig.us} people or bots` : 'nothing ignored', inline: true },
    { name: 'Own channels', value: routed ? `${routed} kind${routed === 1 ? '' : 's'} have their own channel` : 'every kind uses its log\'s channel', inline: true },
    { name: 'Other bots\' deleted messages', value: onOff(c.logBotMessages === true), inline: true },
    { name: 'Create log channels', value: 'Make a private Logs category with one channel per log.' },
    { name: 'Log audit', value: 'A list of every gap: logs with no channel and kinds that are switched off.' },
  ];
  const where = (kind, own) => {
    if (!logs.enabled(guild.id, kind)) return '*switched off in Bot protection*';
    if (own) return `${chan(own)} *(its own channel)*`;
    const fallback = logs.channelOf(guild.id, kind);
    return fallback ? `${chan(fallback)} *(${getLogChannel(guild.id, 'protect') ? 'Bot protection' : 'Moderation actions'} log)*` : '*nowhere yet*';
  };
  const am = require('./automod').settings(guild.id), rd = require('./raid').settings(guild.id), cp = require('./checkpoint').settings(guild.id);
  fields.push({ name: 'Also writes to a log', value: [
    `Message filters: ${am.enabled ? where('botAutomod', am.logChannelId) : 'off'}`,
    `Raid protection: ${rd.enabled ? where('botRaid', rd.alertChannelId) : 'off'}`,
    `Security Check Point: ${cp.enabled ? where('botTrap', cp.logChannelId) : 'off'}`,
  ].join('\n') + '\n-# These are kinds in the Bot protection log. Each can be switched off there. They use that log (or the Moderation actions log) unless you give them their own channel on their own setup page.' });
  return {
    embeds: [frame('Logs: more options', [lockNote(guild, user), note].filter(Boolean).join('\n\n') || null, fields)],
    components: [
      row(button('setup:logs:sets', 'Ready-made sets', ButtonStyle.Primary), button('setup:logs:who', 'Who it records'), button('setup:logs:ig', 'Ignore lists'), button('setup:logs:make', 'Create log channels'), button('setup:logs:audit', 'Log audit')),
      row(button('setup:automod', 'Message filters'), button('setup:raid', 'Raid protection'), button('setup:checkpoint', 'Security Check Point'), backButton('logs', 'Back to Logs')),
    ],
  };
}

/** A line shown when the bot owner has locked this server's log settings. */
const lockNote = (guild, user) => logs.locked(guild.id) ? (user && isOwner(user.id) ? '🔒 You have locked these settings for this server. You can still change them.' : '🔒 The bot owner has locked the log settings for this server. You can look but not change them.') : null;

/** Lines for an embed field: whole lines only, and "…and N more" when they do not all fit. */
function fitLines(lines, max = 1024) {
  let out = '';
  for (let i = 0; i < lines.length; i++) {
    const rest = lines.length - i - 1;
    const next = out ? `${out}\n${lines[i]}` : lines[i];
    if (next.length + (rest ? `\n…and ${rest} more`.length : 0) > max) return `${out}\n…and ${lines.length - i} more`.trim();
    out = next;
  }
  return out;
}

/** The log audit: gaps first, each with a way to fill it. */
function viewAudit(guild, user, note) {
  const a = logs.audit(guild.id), noChannel = a.rows.filter(r => !r.channelId), offKinds = a.rows.flatMap(r => r.off.map(k => ({ ...k, log: r.type.label })));
  const lines = a.rows.map(r => `${r.channelId && exists(guild, r.channelId) ? (r.off.length ? '🟡' : '✅') : '❌'} **${r.type.label}**: ${r.channelId && exists(guild, r.channelId) ? chan(r.channelId) : 'no channel'}${r.kinds.length ? (r.off.length ? ` · ${r.kinds.length - r.off.length} of ${r.kinds.length} events on` : ` · all ${r.kinds.length} events on`) : ''}`);
  const fields = [{ name: 'Every log', value: fitLines(lines) }];
  if (offKinds.length) fields.push({ name: `Switched off (${offKinds.length})`, value: fitLines(offKinds.map(k => `${k.log}: ${k.label}`)) });
  fields.push({ name: 'Left out on purpose', value: logs.BY_DESIGN.map(([what, why]) => `**${what}**: ${why}`).join('\n') });
  const rows = [];
  if (offKinds.length) rows.push(row(new StringSelectMenuBuilder().setCustomId('setup:logs:auditon').setPlaceholder('Switch on events that are off…').setMinValues(1).setMaxValues(Math.min(25, offKinds.length))
    .addOptions(offKinds.slice(0, 25).map(k => ({ label: `${k.log}: ${k.label}`.slice(0, 100), value: k.key, description: (k.desc || '').slice(0, 100) || undefined })))));
  if (noChannel.length) rows.push(channelSelect('setup:logs:auditch', `One channel for the ${noChannel.length} log${noChannel.length === 1 ? '' : 's'} with none…`, null));
  rows.push(row(button('setup:logs:auditall', 'Switch on every event', ButtonStyle.Secondary, !offKinds.length), button('setup:logs:audit', 'Check again', ButtonStyle.Primary), backButton('logs:more', 'Back')));
  return { embeds: [frame('Log audit', [note, a.gaps ? `**${a.gaps}** gap${a.gaps === 1 ? '' : 's'} found: ${noChannel.length} log${noChannel.length === 1 ? '' : 's'} with no channel and ${offKinds.length} event${offKinds.length === 1 ? '' : 's'} switched off. Fill the ones you want below. Nothing is switched on for you.` : '**No gaps.** Everything Discord can tell the bot about is logged.'].filter(Boolean).join('\n\n'), fields)], components: rows };
}

function viewType(guild, user, type, note) {
  const t = TYPES[type];
  const own = getLogChannel(guild.id, type);
  const events = logs.EVENTS[type] || [];

  const lines = [lockNote(guild, user), note, type === 'modlog' && caseCounts.has(guild.id) ? `${t.desc}. ${caseCounts.get(guild.id)} case${caseCounts.get(guild.id) === 1 ? '' : 's'} so far.` : t.desc];
  if (type === 'modlog') {
    const missing = MOD_NEEDS.filter(([p]) => !guild.members.me.permissions.has(p));
    for (const [, name, cmds] of missing) lines.push(`⚠️ I am missing **${name}**, so ${cmds} will not work. Give that permission to my role.`);
  }
  if (type === 'server') {
    lines.push(own ? 'Every change is logged with **who made it**.' : 'Choose a channel to start logging server changes.');
    if (own && !guild.members.me.permissions.has('ViewAuditLog')) lines.push('⚠️ I need the **View Audit Log** permission to see these changes.');
  }
  const fields = [{ name: 'Channel', value: own ? chan(own) : type === 'protect' && getLogChannel(guild.id, 'modlog') ? `*none of its own: ${chan(getLogChannel(guild.id, 'modlog'))} (Moderation actions log)*` : chan(own), inline: true }];
  if (type === 'modlog') {
    const dm = require('./moderation').settings(guild.id).dm;
    fields.push({ name: 'Tell members when I act on them', value: dm ? 'On. They get a short message with the reason' : 'Off. Members are not messaged', inline: true });
  }
  if (type === 'protect') lines.push('Where the Do not post channel, message filters or raid protection have their own log channel in `/setup`, that one is used. Anything else goes here.');
  if (events.length) {
    const full = events.map(e => `${logs.enabled(guild.id, e.key) ? '✅' : '⬜'} **${e.label}**: ${e.desc}`).join('\n');
    fields.push({ name: 'Kinds of event (tick the ones to record in the menu below)', value: full.length <= 1020 ? full : events.map(e => `${logs.enabled(guild.id, e.key) ? '✅' : '⬜'} ${e.label}`).join('\n').slice(0, 1020) });
  }
  if (type === 'messages') {
    const c = getGuildConfig(guild.id);
    fields.push({ name: 'Ignored', value: `${logs.ignoredChannels(guild.id).filter(id => exists(guild, id)).length} channels · ${logs.ignoredRoles(guild.id).length} roles · ${logs.ignoredUsers(guild.id).length} people or bots`, inline: true });
    fields.push({ name: 'Other bots\' deleted messages', value: onOff(c.logBotMessages === true), inline: true });
  }
  if (events.length > 1) {
    const routed = Object.entries(logs.routes(guild.id)).filter(([k]) => logs.KIND_TYPE[k] === type);
    fields.push({ name: 'Own channels', value: routed.length ? routed.map(([k, id]) => `${KINDS[k].label} → ${chan(id)}`).join('\n') : 'every kind goes to the channel above', inline: true });
  }

  const rows = [channelSelect(`setup:logs:set:${type}`, `Channel for: ${t.label}`, own)];
  if (events.length) rows.push(row(new StringSelectMenuBuilder().setCustomId(`setup:logs:ev:${type}`).setPlaceholder('Kinds of event to record').setMinValues(0).setMaxValues(events.length)
    .addOptions(events.map(e => ({ label: e.label, value: e.key, description: (e.desc || '').slice(0, 100) || undefined, default: logs.enabled(guild.id, e.key) })))));
  rows.push(row(button(`setup:logs:test:${type}`, 'Send a test entry', ButtonStyle.Primary, !own), button(`setup:logs:clear:${type}`, 'Clear this log', ButtonStyle.Danger, !own),
    ...(type !== 'server' && logs.FILTERED.has(type) ? [button('setup:logs:ig', 'Ignore lists…')] : []),
    backButton('logs', 'Back')));
  if (events.length) rows.push(row(button(`setup:logs:info:${type}`, 'What each kind does', ButtonStyle.Primary), ...(events.length > 1 ? [button(`setup:logs:rt:${type}`, 'Own channel per kind…')] : []),
    ...(type === 'modlog' ? [button('setup:logs:mdm', `${require('./moderation').settings(guild.id).dm ? 'Turn off' : 'Turn on'} tell members`, require('./moderation').settings(guild.id).dm ? ButtonStyle.Secondary : ButtonStyle.Success)] : [])));
  return { embeds: [frame(t.label, lines.filter(Boolean).join('\n\n'), fields)], components: rows };
}

function viewIgnore(guild, user, note) {
  const c = getGuildConfig(guild.id);
  const channels = logs.ignoredChannels(guild.id).filter(id => exists(guild, id)).slice(0, 25);
  const roles = logs.ignoredRoles(guild.id).filter(id => guild.roles.cache.has(id)).slice(0, 25);
  const users = logs.ignoredUsers(guild.id).slice(0, 25);

  const ch = new ChannelSelectMenuBuilder().setCustomId('setup:logs:ign:messages').setPlaceholder('Channels to ignore').setMinValues(0).setMaxValues(25)
    .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildVoice);
  if (channels.length) ch.setDefaultChannels(...channels);
  const ro = new RoleSelectMenuBuilder().setCustomId('setup:logs:igr:messages').setPlaceholder('Roles to ignore').setMinValues(0).setMaxValues(25);
  if (roles.length) ro.setDefaultRoles(...roles);
  const us = new UserSelectMenuBuilder().setCustomId('setup:logs:igu:messages').setPlaceholder('People and bots to ignore').setMinValues(0).setMaxValues(25);
  if (users.length) us.setDefaultUsers(...users);

  return {
    embeds: [frame('Ignore lists', [lockNote(guild, user), note, 'Anything caused by an ignored person, bot or role is left out of the voice, message, leave, server change and command logs, and so is anything in an ignored channel (messages, commands and voice joins). Their message text is not even kept.'].filter(Boolean).join('\n\n'), [
      { name: 'Channels', value: list(channels, chan), inline: false },
      { name: 'Roles', value: list(roles, id => `<@&${id}>`), inline: false },
      { name: 'People and bots', value: list(users, id => `<@${id}>`), inline: false },
      { name: 'Other bots\' deleted messages', value: `${onOff(c.logBotMessages === true)}${c.logBotMessages === true ? ' · pick a bot above to leave just that one out' : ''}`, inline: false },
    ])],
    components: [row(ch), row(ro), row(us),
      row(button('setup:logs:bots:messages', `${c.logBotMessages === true ? 'Turn off' : 'Turn on'} other bots' deleted messages`), button('setup:logs:igx:messages', 'Clear all ignores', ButtonStyle.Danger, !(channels.length + roles.length + users.length)), backButton('logs:more', 'Back'))],
  };
}

function viewRoutes(guild, user, type, kind, note) {
  const routes = logs.routes(guild.id);
  const events = logs.EVENTS[type] || [];
  const kindOk = kind && logs.KIND_TYPE[kind] === type;
  const main = type === 'server' ? logs.serverLogChannel(guild.id) : getLogChannel(guild.id, type);
  const fields = events.map(g => ({ name: g.label, value: routes[g.key] && exists(guild, routes[g.key]) ? chan(routes[g.key]) : main ? `${chan(main)} *(main)*` : '*off*', inline: true }));
  const picker = new StringSelectMenuBuilder().setCustomId(`setup:logs:rtk:${type}`).setPlaceholder('1. Choose a kind of event…')
    .addOptions(events.map(g => ({ label: g.label, value: g.key, description: (routes[g.key] && guild.channels.cache.get(routes[g.key]) ? `Sent to #${guild.channels.cache.get(routes[g.key]).name}` : g.desc || TYPES[type].label).slice(0, 100), default: g.key === kind })));
  const chPicker = new ChannelSelectMenuBuilder().setCustomId(`setup:logs:rtc:${kind || 'none'}`).setPlaceholder(kindOk ? `2. Channel for: ${KINDS[kind].label}` : '2. Then choose its channel').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    .setMinValues(1).setMaxValues(1).setDisabled(!kindOk);
  if (kindOk && routes[kind]) chPicker.setDefaultChannels(routes[kind]);
  const hint = kindOk ? `Choosing a channel for **${KINDS[kind].label}**.` : 'Pick a kind of event, then the channel it should go to.';
  const keep = type === 'messages' ? 'Message text is kept for 7 days only while the Message logs channel is set above, so set that too.' : null;
  return {
    embeds: [frame(`${TYPES[type].label} · own channel per kind`, [lockNote(guild, user), note, 'Send each kind of event to its own channel, for example deleted messages to #deleted and edits to #edits. Kinds without their own channel go to the channel for the whole log.', keep, hint].filter(Boolean).join('\n\n'), fields)],
    components: [row(picker), row(chPicker),
      row(button(`setup:logs:rtx:${kind || 'none'}`, 'Use the main channel for this kind', ButtonStyle.Secondary, !(kindOk && routes[kind])), button(`setup:logs:rta:${type}`, 'Reset all for this log', ButtonStyle.Danger, !events.some(e => routes[e.key])), backButton(`logs:type:${type}`, `Back to ${TYPES[type].label}`))],
  };
}

/** Plain words for every kind in one log: what it records, and what you lose if it is off. */
function viewInfo(guild, user, type, note) {
  const events = logs.EVENTS[type] || [];
  const fields = events.map(e => ({ name: `${logs.enabled(guild.id, e.key) ? '✅' : '⬜'} ${e.label}`, value: clip(`${e.desc || ''}\n-# If you switch it off: ${e.off}`, 1024) }));
  return { embeds: [frame(`${TYPES[type].label}: what each kind does`, [note, `${TYPES[type].desc}. Each kind below is its own switch on the log's page. ✅ means it is being recorded.`].filter(Boolean).join('\n\n'), fields)],
    components: [row(button(`setup:logs:type:${type}`, `Back to ${TYPES[type].label}`, ButtonStyle.Secondary))] };
}

/** Who it records: members, staff, other bots and this bot. */
function viewWho(guild, user, note) {
  const off = logs.whoOff(guild.id), own = logs.includesOwn(guild.id);
  const fields = [...logs.WHO.map(w => ({ name: w.label, value: `${off.has(w.key) ? '⬜ Left out' : '✅ Recorded'}\n-# ${w.desc}`, inline: true })),
    { name: 'This bot', value: `${own ? '✅ Recorded' : '⬜ Left out'}\n-# Channel and role changes POW-Bot makes itself, shown in the Server changes log. Stat channel names and temporary rooms have their own kinds in Bot activity`, inline: true }];
  const toggle = (key, label, on) => button(`setup:logs:whot:${key}`, `${on ? 'Leave out' : 'Record'} ${String(label).replace(/^./, c => c.toLowerCase())}`, on ? ButtonStyle.Secondary : ButtonStyle.Success);
  return {
    embeds: [frame('Who it records', [lockNote(guild, user), note, 'Choose whose actions end up in the logs. Switch someone off and their actions are left out of the voice, message, leave, server change and command logs.'].filter(Boolean).join('\n\n'), fields)],
    components: [row(...logs.WHO.map(w => toggle(w.key, w.label, !off.has(w.key))), toggle('self', 'This bot', own)), row(button('setup:logs:ig', 'Ignore lists…'), backButton('logs:more', 'Back'))],
  };
}

/** Ready-made sets: pick one, see what it would change, apply it, undo it. */
function viewSets(guild, user, pick, note) {
  const current = logs.off(guild.id), all = logs.ALL_KINDS;
  const chosen = SETS[pick] || null;
  const fields = logs.SETS.map(x => ({ name: x.label, value: `${x.desc}\n-# ${all.length - logs.setOff(x).length} of ${all.length} events on`, inline: false }));
  let preview = null, means = null;
  if (chosen) {
    const target = new Set(logs.setOff(chosen));
    const turnOn = all.filter(k => current.has(k) && !target.has(k)), turnOff = all.filter(k => !current.has(k) && target.has(k));
    if (turnOff.length) means = ({ name: 'What switching those off means', value: clip(turnOff.slice(0, 6).map(k => `**${KINDS[k].label}:** ${KINDS[k].off}`).join('\n') + (turnOff.length > 6 ? `\n…and ${turnOff.length - 6} more. Each log's "What each kind does" button lists them all.` : ''), 1024) });
    preview = { name: `If you apply ${chosen.label}`, value: clip(turnOn.length || turnOff.length ? [turnOn.length ? `**Switches on:** ${turnOn.map(k => KINDS[k].label).join(', ')}` : null, turnOff.length ? `**Switches off:** ${turnOff.map(k => `${KINDS[k].label} (${TYPES[logs.KIND_TYPE[k]].label})`).join(', ')}` : null].filter(Boolean).join('\n') : 'Nothing changes: your kinds already match this set.', 1024) };
  }
  const hasUndo = Array.isArray(getGuildConfig(guild.id).logOffBefore);
  return {
    embeds: [frame('Ready-made sets', [lockNote(guild, user), note, 'A set switches kinds of event on or off in one go. It never changes channels, ignore lists or who is recorded, and you can undo it.'].filter(Boolean).join('\n\n'), preview ? [...fields, preview, ...(means ? [means] : [])] : fields)],
    components: [
      row(new StringSelectMenuBuilder().setCustomId('setup:logs:setpick').setPlaceholder('Choose a set to preview…').addOptions(logs.SETS.map(x => ({ label: x.label, value: x.id, description: x.desc.slice(0, 100), default: x.id === pick })))),
      row(button(`setup:logs:setapply:${pick || 'none'}`, chosen ? `Apply ${chosen.label}` : 'Apply', ButtonStyle.Primary, !chosen), button('setup:logs:setundo', 'Undo the last set', ButtonStyle.Secondary, !hasUndo), backButton('logs:more', 'Back')),
    ],
  };
}

/** Create the log channels: choose which logs and who can read them. */
const makeState = new Map();
const makeKey = (guild, user) => `${guild.id}:${user.id}`;
const makeGet = (guild, user) => {
  const k = makeKey(guild, user);
  if (!makeState.has(k)) makeState.set(k, { types: logs.LOG_TYPES.filter(t => !getLogChannel(guild.id, t.key)).map(t => t.key), roles: [] });
  if (makeState.size > 200) makeState.delete(makeState.keys().next().value);
  return makeState.get(k);
};
const CHANNEL_NAMES = { voice: 'voice-log', messages: 'message-log', members: 'member-log', verify: 'verification-log', server: 'server-log', modlog: 'mod-log', commands: 'command-log', protect: 'protection-log', botset: 'bot-settings-log', bot: 'bot-activity-log' };

function viewMake(guild, user, note) {
  const st = makeGet(guild, user);
  const roles = st.roles.filter(id => guild.roles.cache.has(id));
  const rs = new RoleSelectMenuBuilder().setCustomId('setup:logs:mkroles').setPlaceholder('Who can read them (besides administrators)…').setMinValues(0).setMaxValues(10);
  if (roles.length) rs.setDefaultRoles(...roles);
  const has = st.types.includes('messages');
  return {
    embeds: [frame('Create log channels', [lockNote(guild, user), note, 'I make a **Logs** category with one private channel for each log you choose, then point each log at its channel. If a Logs category already exists, I use it. This replaces the channel a log has now.',
      roles.length ? `Members with ${roles.map(id => `<@&${id}>`).join(' ')} can read them. Nobody else can see them.` : 'Only administrators (and me) will see them. Choose roles below to let your moderators read them too.',
      has ? 'The Message logs keep new messages for 7 days so deleted and edited ones can be shown.' : null].filter(Boolean).join('\n\n'), [
      { name: 'Logs to create', value: st.types.length ? st.types.map(k => `${TYPES[k].label} → #${CHANNEL_NAMES[k]}`).join('\n') : '*none chosen*', inline: false },
    ])],
    components: [
      row(new StringSelectMenuBuilder().setCustomId('setup:logs:mktypes').setPlaceholder('Which logs to create channels for…').setMinValues(0).setMaxValues(logs.LOG_TYPES.length)
        .addOptions(logs.LOG_TYPES.map(t => ({ label: t.label, value: t.key, description: getLogChannel(guild.id, t.key) ? 'Already has a channel: this replaces it' : 'No channel yet', default: st.types.includes(t.key) })))),
      row(rs),
      row(button('setup:logs:mkgo', `Create ${st.types.length} channel${st.types.length === 1 ? '' : 's'}`, ButtonStyle.Success, !st.types.length), backButton('logs:more', 'Back')),
    ],
  };
}

const VIEWS = { logs: (guild, user, note) => viewMain(guild, user, note) };

async function handle(interaction, { guild, by, action, arg }) {
  const main = (note) => respond(interaction, viewMain(guild, by, note));
  const type = (key, note) => respond(interaction, viewType(guild, by, key, note));
  const ignore = (note) => respond(interaction, viewIgnore(guild, by, note));
  const routes = (type, kind, note) => respond(interaction, viewRoutes(guild, by, type, kind, note));
  const who = (note) => respond(interaction, viewWho(guild, by, note));
  const sets = (pick, note) => respond(interaction, viewSets(guild, by, pick, note));
  const make = (note) => respond(interaction, viewMake(guild, by, note));
  const done = (what, details) => audit({ action: `Setup: logs, ${what}`, actor: by, guild, details });
  const valid = !!TYPES[arg];

  if (!action) return main();
  if (arg === 'modlog' || action === 'mdm' || (action === 'type' && interaction.values?.[0] === 'modlog') || action === 'ev' && arg === 'modlog') await loadCases(guild.id);

  // the bot owner can lock a server's log settings: everything below that changes something is refused for the server's staff
  const CHANGES = ['quick', 'auditon', 'auditall', 'auditch', 'set', 'clear', 'ev', 'ign', 'igr', 'igu', 'igx', 'own', 'bots', 'rtc', 'rtx', 'rta', 'whot', 'setapply', 'setundo', 'mktypes', 'mkroles', 'mkgo'];
  if (CHANGES.includes(action) && logs.locked(guild.id) && !isOwner(by.id)) {
    const note = noteBad('The bot owner has locked the log settings for this server, so they cannot be changed here.');
    if (action.startsWith('mk')) return make(note);
    if (action.startsWith('set')) return sets(null, note);
    if (action === 'whot') return who(note);
    if (action.startsWith('ig')) return ignore(note);
    if (action.startsWith('rt')) return main(note);
    return main(note);
  }
  if (action === 'mdm') {
    const now = require('./moderation').settings(guild.id).dm;
    setGuildConfig(guild.id, { moderation: { ...(getGuildConfig(guild.id).moderation || {}), dm: !now } });
    audit({ action: 'Setup: message to moderated members', actor: by, guild, details: !now ? 'on' : 'off' });
    return type('modlog', noteGood(!now ? 'Members will be sent a short message when something is done to them.' : 'Members will not be messaged.'));
  }
  if (action === 'type') return type(interaction.values?.[0] || arg);
  if (action === 'more') return respond(interaction, viewMore(guild, by));
  if (action === 'audit') return respond(interaction, viewAudit(guild, by));
  if (action === 'info' && valid) return respond(interaction, viewInfo(guild, by, arg));
  if (action === 'auditon') {
    const offNow = new Set(logs.off(guild.id)); for (const k of interaction.values) offNow.delete(k);
    logs.saveOff(guild.id, [...offNow]); done('log audit, kinds switched on', interaction.values.join(', '));
    return respond(interaction, viewAudit(guild, by, noteGood(`Switched on ${interaction.values.length}. Remember a log also needs a channel.`)));
  }
  if (action === 'auditall') { logs.saveOff(guild.id, []); done('log audit, every kind switched on'); return respond(interaction, viewAudit(guild, by, noteGood('Every kind is on.'))); }
  if (action === 'auditch') {
    const channel = interaction.channels.first(), missing = missingIn(channel, guild);
    if (missing.length) return respond(interaction, viewAudit(guild, by, noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`)));
    const todo = logs.audit(guild.id).rows.filter(r => !r.channelId);
    for (const r of todo) setLogChannel(guild.id, r.type.key, channel.id);
    done('log audit, channel for unset logs', `#${channel.name}: ${todo.map(r => r.type.key).join(', ')}`);
    return respond(interaction, viewAudit(guild, by, noteGood(`${todo.length} log${todo.length === 1 ? '' : 's'} now go to ${channel}.${todo.some(r => r.type.key === 'messages') ? ' Message logs keep new messages for 7 days so deleted and edited ones can be shown.' : ''}`)));
  }

  if (action === 'set' && valid) {
    const channel = interaction.channels.first();
    const missing = missingIn(channel, guild);
    if (missing.length) return type(arg, noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    setLogChannel(guild.id, arg, channel.id);
    done(`channel set (${arg})`, `#${channel.name}`);
    const privacy = arg === 'messages' ? '\nTo log deleted and edited messages, new messages in this server are kept for **7 days**, then deleted automatically. Removing this log deletes them immediately.' : '';
    return type(arg, noteGood(`**${TYPES[arg].label}** now goes to ${channel}.${privacy}`));
  }
  if (action === 'clear' && valid) {
    setLogChannel(guild.id, arg, null);
    if (arg === 'messages') await require('./messageStore').purgeGuild(guild.id);   // stop keeping message text
    done(`channel cleared (${arg})`);
    return type(arg, noteGood('Cleared.'));
  }
  if (action === 'ev' && valid) {
    const keys = (logs.EVENTS[arg] || []).map(e => e.key), chosen = new Set(interaction.values);
    const offNow = new Set(logs.off(guild.id)), wasOff = new Set(offNow);
    for (const k of keys) chosen.has(k) ? offNow.delete(k) : offNow.add(k);
    logs.saveOff(guild.id, [...offNow]);
    done(`kinds of event (${arg})`, `on: ${[...chosen].join(', ') || 'none'}`);
    const nowOff = keys.filter(k => offNow.has(k) && !wasOff.has(k));
    const warn = nowOff.length ? '\n' + nowOff.map(k => `⚠️ **${KINDS[k].label}** is off. ${KINDS[k].off}`).join('\n') : '';
    return type(arg, noteGood(`Saved.${warn}`.slice(0, 1800)));
  }

  // ignore lists (message logs)
  if (action === 'ig') return ignore();
  if (action === 'ign') { setGuildConfig(guild.id, { logIgnoreChannelIds: [...interaction.channels.keys()] }); done('ignored channels', `${interaction.channels.size} channel(s)`); return ignore(noteGood('Saved.')); }
  if (action === 'igr') { setGuildConfig(guild.id, { logIgnoreRoleIds: [...interaction.roles.keys()] }); done('ignored roles', `${interaction.roles.size} role(s)`); return ignore(noteGood('Saved.')); }
  if (action === 'igu') {
    const ids = [...interaction.users.keys()];
    setGuildConfig(guild.id, { logIgnoreUserIds: ids });
    await require('./messageStore').purgeUsers(guild.id, ids);
    done('ignored people and bots', `${ids.length}`);
    return ignore(noteGood('Saved. Anything already kept from them was deleted.'));
  }
  if (action === 'igx') {
    setGuildConfig(guild.id, { logIgnoreChannelIds: [], logIgnoreRoleIds: [], logIgnoreUserIds: [] });
    done('ignore lists cleared');
    return ignore(noteGood('Nothing is ignored now.'));
  }
  if (action === 'own') {
    const on = !logs.includesOwn(guild.id);
    setGuildConfig(guild.id, { logIncludeOwn: on });
    done("this bot's own changes in the server log", on ? 'logged' : 'left out');
    return respond(interaction, viewType(guild, by, 'server', noteGood(on ? 'Channel and role changes this bot makes itself are logged here too, so stat channel names and temporary voice channels will show up every time they change. To see them somewhere quieter, use the Stat channel names and Temporary voice rooms kinds in Bot activity instead.' : 'Channel and role changes this bot makes itself are left out of this log. Who changed the bot\'s settings is in Bot settings changes.')));
  }
  if (action === 'bots') {
    const on = getGuildConfig(guild.id).logBotMessages !== true;
    setGuildConfig(guild.id, { logBotMessages: on });
    if (!on) await require('./messageStore').purgeBots(guild.id);
    done('deleted bot messages', on ? 'on' : 'off');
    const needs = on && !getLogChannel(guild.id, 'messages') ? ' Set a Message log channel for it to work.' : '';
    return ignore(noteGood(on ? `Messages deleted by other bots will now be logged. This bot's own messages never are.${needs}` : 'Deleted bot messages are no longer logged, and any stored ones were removed.'));
  }

  // routing: each kind of event can go to its own channel
  if (action === 'rt') return routes(TYPES[arg] ? arg : 'server', null);
  if (action === 'rtk') { const type = TYPES[arg] ? arg : (logs.KIND_TYPE[interaction.values[0]] || 'server'); return routes(type, interaction.values[0]); }
  if (action === 'rtc' && KINDS[arg]) {
    const type = logs.KIND_TYPE[arg];
    const channel = interaction.channels.first();
    const missing = missingIn(channel, guild);
    if (missing.length) return routes(type, arg, noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    setGuildConfig(guild.id, { logRoutes: { ...logs.routes(guild.id), [arg]: channel.id } });
    done(`route (${arg})`, `#${channel.name}`);
    return routes(type, arg, noteGood(`**${KINDS[arg].label}** now go to ${channel}.`));
  }
  if (action === 'rtx' && KINDS[arg]) {
    const next = { ...logs.routes(guild.id) }; delete next[arg];
    setGuildConfig(guild.id, { logRoutes: next });
    done(`route cleared (${arg})`);
    return routes(logs.KIND_TYPE[arg], arg, noteGood(`**${KINDS[arg].label}** go to the main channel again.`));
  }
  if (action === 'rta') {
    const type = TYPES[arg] ? arg : 'server', next = { ...logs.routes(guild.id) };
    for (const e of logs.EVENTS[type] || []) delete next[e.key];
    setGuildConfig(guild.id, { logRoutes: next }); done(`routing reset (${type})`);
    return routes(type, null, noteGood('Everything in this log goes to its main channel again.'));
  }

  // who it records
  if (action === 'who') return who();
  if (action === 'whot') {
    if (arg === 'self') return logs.includesOwn(guild.id) ? (setGuildConfig(guild.id, { logIncludeOwn: false }), done("this bot's own changes", 'left out'), who(noteGood('Changes this bot makes itself are left out.'))) : (setGuildConfig(guild.id, { logIncludeOwn: true }), done("this bot's own changes", 'logged'), who(noteGood('Channel and role changes this bot makes itself are logged too, so stat channel names and temporary voice channels will show up in the Server changes log every time they change.')));
    if (!logs.WHO.some(w => w.key === arg)) return who();
    const off = logs.whoOff(guild.id), left = off.has(arg);
    left ? off.delete(arg) : off.add(arg);
    setGuildConfig(guild.id, { logWhoOff: [...off] });
    done(`who it records (${arg})`, left ? 'recorded' : 'left out');
    return who(noteGood(`${logs.WHO.find(w => w.key === arg).label} are now ${left ? 'recorded' : 'left out of the logs'}.`));
  }

  // ready-made sets
  if (action === 'sets') return sets(null);
  if (action === 'setpick') return sets(interaction.values[0]);
  if (action === 'setapply' && SETS[arg]) {
    const before = [...logs.off(guild.id)];
    setGuildConfig(guild.id, { logOffBefore: before }); logs.saveOff(guild.id, logs.setOff(SETS[arg]));
    done(`ready-made set (${arg})`, `${logs.ALL_KINDS.length - logs.setOff(SETS[arg]).length} events on`);
    return sets(null, noteGood(`**${SETS[arg].label}** is applied. Use Undo if that is not what you wanted.`));
  }
  if (action === 'setundo') {
    const prev = getGuildConfig(guild.id).logOffBefore;
    if (!Array.isArray(prev)) return sets(null, noteBad('There is nothing to undo.'));
    logs.saveOff(guild.id, prev); setGuildConfig(guild.id, { logOffBefore: null }); done('ready-made set undone');
    return sets(null, noteGood('Put back the way it was before the last set.'));
  }

  // create the channels
  if (action === 'quick') {   // the guide's "Set up for me": the usual logs, ready to create
    const st = makeGet(guild, by);
    st.types = require('./logsGuide').RECOMMENDED.filter(k => !getLogChannel(guild.id, k));
    return make(noteGood('These are the logs most servers want. Add or remove any below, choose who can read them, then press **Create**.'));
  }
  if (action === 'make') return make();
  if (action === 'mktypes') { makeGet(guild, by).types = interaction.values; return make(); }
  if (action === 'mkroles') { makeGet(guild, by).roles = [...interaction.roles.keys()]; return make(); }
  if (action === 'mkgo') {
    const st = makeGet(guild, by), picked = logs.LOG_TYPES.filter(t => st.types.includes(t.key));
    if (!picked.length) return make(noteBad('Choose at least one log.'));
    const viewers = st.roles.filter(id => guild.roles.cache.has(id));
    // the shared step: they see the channels, can rename them or choose the category, then they are made (src/channelStep.js)
    return require('./channelStep').open(interaction, {
      feature: 'logs', title: 'The log channels', categoryName: 'Logs',
      intro: viewers.length ? 'Only the roles you chose can read these, and only I can post in them.' : 'Only people who can see everything (admins) can read these, and only I can post in them. Choose roles on the previous screen to let staff read them.',
      items: picked.map(t => ({ key: t.key, name: CHANNEL_NAMES[t.key], kind: 'text', topic: `${t.label}: ${t.desc}`.slice(0, 1000) })),
      overwrites: (g) => logOverwrites(g, viewers), categoryOverwrites: (g) => logOverwrites(g, viewers),
      cancelled: async () => make(),
      onDone: async (i, created, res) => {
        for (const c of created) if (picked.some(t => t.key === c.key)) setLogChannel(guild.id, c.key, c.id);
        if (!created.length) return null;
        makeState.delete(makeKey(guild, by));
        done('log channels created', created.map(c => `#${c.name}`).join(', '));
        return viewMain(guild, by, noteGood(`Made ${created.map(c => `<#${c.id}>`).join(' ')}${res?.category ? ` in ${res.madeCategory ? 'a new' : 'your'} **${res.category.name}** category` : ''}. Each log now goes to its channel.${created.some(c => c.key === 'messages') ? ' Message logs keep new messages for 7 days so deleted and edited ones can be shown.' : ''}`));
      },
    });
  }

  if (action === 'test' && valid) {
    await interaction.deferUpdate();
    const channel = await guild.channels.fetch(getLogChannel(guild.id, arg) || '0').catch(() => null);
    if (!channel?.isTextBased()) return type(arg, noteBad('That log has no channel, or I can no longer see it. Choose the channel again.'));
    const sample = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Test entry' }).setTitle(TYPES[arg].label)
      .setDescription(`This is a test from ${by}. Real entries for this log will appear here. Nothing has happened in the server.`);
    try { await channel.send({ embeds: [sample], allowedMentions: { parse: [] } }); } catch (err) { return type(arg, noteBad(`I could not post in ${channel}: ${err.message}`)); }
    return type(arg, noteGood(`Sent a test entry to ${channel}.`));
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
