/**
 * The bot owner's control panel, opened with /owner.
 *
 * One private screen with a menu of sections instead of a long list of subcommands:
 *   Overview · Servers · Alerts · Bot status · Announcements · Maintenance & features ·
 *   Blocked users & servers · Recent changes
 * plus Restart, Console logs and Send digest on the home screen.
 *
 * Who may do what (set in the Discloud variables, never in the repo):
 *   OWNER_IDS  everything
 *   ADMIN_IDS  overview, servers (view + refresh panels), alert test/mute, recent changes, restart, console logs
 *
 * Discord hiding the command is not relied on: every click re-checks the person's user ID.
 * Destructive actions ask for confirmation first, and every change is audit-logged.
 *
 * customIds: owner:<action>[:<arg>[:<arg>]]
 */

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, StringSelectMenuBuilder,
  ChannelSelectMenuBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder, MessageFlags,
  ChannelType, REST, Routes,
} = require('discord.js');
const crypto = require('crypto');

const { isOwner, isBotAdmin, ownerIds } = require('./permissions');
const access = require('./access');
require('./ownerExtra');   // starts measuring how responsive the bot is from the moment it starts
const globalConfig = require('./globalConfig');
const alerts       = require('./errorAlerts');
const monitor      = require('./ownerMonitor');
const presence     = require('./presence');
const ownerAnnounce = require('./ownerAnnounce');
const system       = require('./system');
const { buildOwnerEmbeds } = require('./botInfo');
const ui = require('./ownerUi');
const { audit }    = require('./diagnostics');
const { log }      = require('./logger');
const { selectOne, formatMs } = require('./database');
const { duration } = require('./duration');

const BLUE = 0x5865F2, RED = 0xED4245, AMBER = 0xFAA61A;
const ephemeral = [MessageFlags.Ephemeral];
const ts = (ms, s = 'R') => `<t:${Math.floor(ms / 1000)}:${s}>`;
const n  = (v) => Number(v || 0).toLocaleString('en-GB');

const FEATURES = {
  streamerAlerts: 'Streamer alerts (Twitch / Kick / YouTube)', gameAlerts: 'Game alerts (free games and patch notes)',
  raidProtection: 'Raid protection (join floods, raid mode, account age gate)', autoMod: 'AutoMod (message filters)', checkpoint: 'Security Check Point (trap channel)',
  cardPanels: 'Image panels (the panel, member cards, Wrapped, leaderboard and alert posts drawn as images instead of embeds)',
  modernPanels: 'Container screens (the /setup and /owner screens as containers, Discord\'s Components V2, instead of embeds; screens already open keep their format)',
};

const SECTIONS = [
  { key: 'overview',  group: 'monitor', emoji: '📊', label: 'Overview',                 desc: 'System, usage, services and safety settings' },
  { key: 'alerts',    group: 'monitor', emoji: '🔔', label: 'Alerts',                   desc: 'Where alerts go, mute, console digest, memory restart' },
  { key: 'health',    group: 'monitor', emoji: '🩺', label: 'Health',                   desc: 'Delays, memory, database, backup and restarts' },
  { key: 'logs',      group: 'monitor', emoji: '📜', label: 'Logs',                     desc: 'How much the console prints, overall and per category', ownerOnly: true },
  { key: 'audit',     group: 'monitor', emoji: '🧾', label: 'Recent changes',           desc: 'What was changed through the bot, and by whom' },
  { key: 'servers',   group: 'servers', emoji: '🌐', label: 'Servers',                  desc: 'Every server the bot is in' },
  { key: 'approval',  group: 'servers', emoji: '✅', label: 'Server approval',          desc: 'Approve new servers, block servers by ID', ownerOnly: true },
  { key: 'support',   group: 'servers', emoji: '🛟', label: 'Support',                  desc: 'Look at one server and message its owner' },
  { key: 'blocks',    group: 'servers', emoji: '⛔', label: 'Blocked users and servers', desc: 'Stop someone using the bot', ownerOnly: true },
  { key: 'status',    group: 'bot',     emoji: '💬', label: 'Bot status',               desc: 'The rotating status line under the bot\'s name', ownerOnly: true },
  { key: 'messages',  group: 'bot',     emoji: '✉️', label: 'Messages',                 desc: 'The wording of what the bot says: presets, your own text, locks', ownerOnly: true },
  { key: 'announce',  group: 'bot',     emoji: '📣', label: 'Announcements',            desc: 'Send a message to servers you choose', ownerOnly: true },
  { key: 'feeds',     group: 'bot',     emoji: '📰', label: 'Feeds',                    desc: 'How feeds are doing, a switch for each source, and a check', ownerOnly: true },
  { key: 'templates', group: 'bot',     emoji: '🗂️', label: 'Templates',                desc: 'Review server templates that servers want to share', ownerOnly: true },
  { key: 'kit',       group: 'bot',     emoji: '🏠', label: 'Support server',           desc: 'Build and run the POW-Bot support server in the server you are in', ownerOnly: true },
  { key: 'control',   group: 'control', emoji: '🛠️', label: 'Maintenance and features', desc: 'Maintenance mode, global switches, commands', ownerOnly: true },
  { key: 'features',  group: 'control', emoji: '🧩', label: 'Features',                 desc: 'Switch any feature off for the whole bot or one server', ownerOnly: true },
  { key: 'tasks',     group: 'control', emoji: '⏰', label: 'Scheduled tasks',          desc: 'Backups, checks and restarts at times you choose', ownerOnly: true },
  { key: 'discloud',  group: 'control', emoji: '☁️', label: 'Discloud',                 desc: 'The host: status, plan, RAM, backups, database and terminal', ownerOnly: true },
  { key: 'tools',     group: 'control', emoji: '🧰', label: 'Owner tools',              desc: 'Stat check, health, the update-source test, switching commands off and saving data', ownerOnly: true },
  { key: 'database',  group: 'data',    emoji: '🗄️', label: 'Database',                 desc: 'PostgreSQL or file, dry run, backup and switch', ownerOnly: true },
  { key: 'access',    group: 'control', emoji: '🔑', label: 'Access',                   desc: 'What bot admins can and cannot do', ownerOnly: true },
];

/** The home screen shows these groups; a group with one section opens that section directly. */
const GROUPS = [
  { key: 'monitor', emoji: '📊', label: 'Monitor',  desc: 'How the bot is doing: overview, alerts and recent changes' },
  { key: 'servers', emoji: '🌐', label: 'Servers',  desc: 'The servers the bot is in, and who is blocked' },
  { key: 'bot',     emoji: '💬', label: 'The bot',  desc: 'Its status line and announcements to servers' },
  { key: 'control', emoji: '🛠️', label: 'Control',  desc: 'Maintenance, switches, commands and owner tools' },
  { key: 'data',    emoji: '🗄️', label: 'Data',     desc: 'The database and backups' },
];
const visibleSections = (group, userId) => SECTIONS.filter(s => s.group === group && access.can(userId, s.key));
/** Where a section's Back button goes: its group page, or home when the group has only one section. */
const groupOf = (sectionKey) => { const g = SECTIONS.find(s => s.key === sectionKey)?.group; return g && SECTIONS.filter(s => s.group === g).length > 1 ? `grp_${g}` : 'home'; };


const pending = new Map();
const PENDING_TTL = 10 * 60_000;
function remember(data) {
  const now = Date.now();
  for (const [k, v] of pending) if (v.expires < now) pending.delete(k);
  const nonce = crypto.randomBytes(5).toString('hex');
  pending.set(nonce, { ...data, expires: now + PENDING_TTL });
  return nonce;
}

const confirmRow = (nonce, yesLabel) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`owner:yes:${nonce}`).setLabel(yesLabel).setStyle(ButtonStyle.Danger),
  new ButtonBuilder().setCustomId(`owner:no:${nonce}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary),
);

const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const row = (...components) => new ActionRowBuilder().addComponents(...components);
const back = (to = 'home', label = 'Back') => btn(to === 'home' ? 'owner:home' : `owner:to:${to}`, label);

/** What each kind of owner button belongs to, for the "Owner · Section" line at the top of a screen. */
const PREFIX_SECTION = {
  ann_: 'Announcements', x_: 'Owner tools', db_: 'Database', acc_: 'Access', sp_: 'Support', fx_: 'Features', ap_: 'Features', tk_: 'Scheduled tasks', lm_: 'Limits',
  lg_: 'Logs', msg_: 'Messages', tp_: 'Templates', kit_: 'Support server', fd_: 'Feeds', ss_: 'Settings', mb_: 'Members', au_: 'Recent changes',
  mt_: 'Maintenance and features', blk_: 'Blocked users and servers', st_: 'Bot status', dc_: 'Discloud', rp_: 'Servers',
};
function sectionLabel(parts) {
  const action = parts[1];
  if (action === 'to') return SECTIONS.find(s => s.key === parts[2])?.label || GROUPS.find(g => `grp_${g.key}` === parts[2])?.label || null;
  const p = Object.keys(PREFIX_SECTION).find(k => action.startsWith(k));
  return p ? PREFIX_SECTION[p] : null;
}
/** Every owner screen starts with "Owner · Section". Screens that already have an author line keep it. */
function stampSection(interaction, label) {
  if (!label) return;
  const stamp = (v) => {
    try { const e = v?.embeds?.[0], d = e && (e.data || e); if (d && !d.author?.name) { if (e.setAuthor) e.setAuthor({ name: `Owner · ${label}` }); else d.author = { name: `Owner · ${label}` }; } } catch { /* shown as it is */ }
    return v;
  };
  for (const m of ['update', 'editReply', 'reply']) {
    const f = interaction[m];
    if (typeof f === 'function') interaction[m] = (v, ...rest) => f.call(interaction, stamp(v), ...rest);
  }
}

/** Edit the screen in place (or open it fresh from the slash command). */
async function show(interaction, view) {
  if (!('content' in view)) view = { ...view, content: null };   // a screen that came after one with text must not keep that text
  if (interaction.deferred || interaction.replied) return interaction.editReply(view);
  if (interaction.isFromMessage?.() || interaction.isMessageComponent?.()) return interaction.update(view);
  return interaction.reply({ ...view, flags: ephemeral });
}
const say = (interaction, content) => interaction.reply({ content, flags: ephemeral });

const uptimeText = (sec) => duration(sec * 1000);

ui.helpFor('servers', 'Every server the bot is in, biggest first. Pick one to see its details, message its owner, make the bot leave or block it.\n\nRefresh panels everywhere updates the voice panel in every server.');
ui.helpFor('alerts', 'Where the bot tells you about errors and problems: a private webhook channel, DMs to you, or both. Send test checks it works. Mute stops error alerts for an hour.\n\nAlert rules and Quiet hours choose what is sent and when. Digest and memory set the console digest and the memory auto-restart.');
ui.helpFor('status', 'The rotating status line under the bot\'s name. Add your own, pick a ready-made set, change how fast it rotates and whether it shuffles. Only totals are ever shown, never a server, channel or member.\n\nReset goes back to the built-in statuses.');
ui.helpFor('control', 'Maintenance mode pauses the bot for everyone except you and your bot admins, and shows them your message. The switches turn a feature off in every server at once. Settings stay saved.\n\nMore switches are under Features. Re-registering commands wipes and re-creates the slash commands; use it if one looks out of date.');
ui.helpFor('blocks', 'Stop a user or a server from using the bot, for a time or for good. Unblock lists who is blocked so you can allow them again. Server approval is where new servers are approved.');
ui.helpFor('audit', 'The last changes made in /owner and /setup that matter: who, what and where. Export saves the whole list as a CSV file.');
function viewHome(client, userId, note) {
  const owner = isOwner(userId);
  const dest = alerts.describeDestinations();
  const where = [dest.webhook && 'webhook', dest.channel && 'private channel', dest.dm && 'DMs'].filter(Boolean).join(' + ') || 'not set up';
  const cfg = globalConfig.get();
  const members = client.guilds.cache.reduce((a, g) => a + (g.memberCount || 0), 0);

  const embed = new EmbedBuilder().setColor(cfg.maintenance.enabled ? AMBER : BLUE).setTitle('POW-Bot control panel').setDescription([note, 'Choose a section below.'].filter(Boolean).join('\n\n'))
    .addFields(
      { name: 'Status',   value: `Online · up ${uptimeText(process.uptime())} · ${client.ws.ping >= 0 ? `${client.ws.ping} ms` : 'ping n/a'}`, inline: false },
      { name: 'Servers',  value: `\`${n(client.guilds.cache.size)}\``, inline: true },
      { name: 'Members',  value: `\`${n(members)}\``, inline: true },
      { name: 'Memory',   value: `\`${system.formatMemory()}\``, inline: true },
      { name: 'Alerts',   value: `${where}${dest.muted ? ' (muted)' : ''}`, inline: true },
      { name: 'Maintenance', value: cfg.maintenance.enabled ? `**on** since ${ts(cfg.maintenance.since)}` : 'off', inline: true },
      { name: 'Bot status', value: `${presence.list().length} status(es)`, inline: true },
    )
    .setFooter({ text: owner ? 'Bot owner' : 'Bot admin' });

  const menu = new StringSelectMenuBuilder().setCustomId('owner:go').setPlaceholder('Open a section…')
    .addOptions(GROUPS.map(g => ({ g, list: visibleSections(g.key, userId) })).filter(x => x.list.length).map(({ g, list }) => list.length === 1
      ? { label: list[0].label, value: list[0].key, description: list[0].desc, emoji: list[0].emoji }
      : { label: g.label, value: `grp_${g.key}`, description: g.desc, emoji: g.emoji }));
  return { embeds: [embed], components: [row(menu), row(btn('owner:op_restart', 'Restart bot', ButtonStyle.Danger, !access.can(userId, 'restart')), btn('owner:op_logs', 'Console logs', ButtonStyle.Secondary, !access.can(userId, 'logs')), btn('owner:op_digest', 'Send digest', ButtonStyle.Secondary, !access.can(userId, 'digest')), btn('owner:x_stats', 'Usage', ButtonStyle.Secondary, !access.can(userId, 'usage')), btn('owner:home', 'Refresh'))] };
}

ui.helpFor('overview', 'A snapshot of the bot: the system it runs on, usage across servers, the services it depends on and what it did today. Open it again for a fresh reading.');
async function viewOverview(client) {
  const embeds = await buildOwnerEmbeds(client);
  if (embeds[0]?.setAuthor) embeds[0].setAuthor({ name: 'Owner · Overview' });
  return { embeds, components: [row(ui.helpButton('overview'), back(groupOf('overview')))] };
}

const PER_PAGE = 10;
// How the server list is sorted. Kept in memory (it goes back to "most members" after a restart).
const SERVER_SORTS = {
  members:  ['Most members', (a, b) => b.memberCount - a.memberCount],
  problems: ['Most problems first', (a, b) => (require('./ownerReport').problemCount(b) - require('./ownerReport').problemCount(a)) || (b.memberCount - a.memberCount)],
  newest:   ['Added most recently', (a, b) => (b.joinedTimestamp || 0) - (a.joinedTimestamp || 0)],
  name:     ['A to Z', (a, b) => a.name.localeCompare(b.name)],
};
let serverSort = 'members';
const sortedGuilds = (client) => [...client.guilds.cache.values()].sort(SERVER_SORTS[serverSort][1]);

function viewServers(client, page = 0, note) {
  const all = sortedGuilds(client), pages = Math.max(1, Math.ceil(all.length / PER_PAGE));
  page = Math.min(Math.max(0, page), pages - 1);
  const slice = all.slice(page * PER_PAGE, (page + 1) * PER_PAGE);
  const lines = slice.map((g, i) => { const bad = require('./ownerReport').problemCount(g); return `**${page * PER_PAGE + i + 1}. ${g.name}**${globalConfig.isGuildBanned(g.id) ? ' (blocked)' : ''}${bad ? ` ⚠️ ${bad} problem${bad === 1 ? '' : 's'}` : ''}\n└ \`${g.id}\` · ${n(g.memberCount)} members · added ${ts(g.joinedTimestamp)}`; });
  const embed = ui.screen({ section: 'Servers', title: `Servers (${all.length})`, note, intro: lines.join('\n') || 'No servers.', footer: `Page ${page + 1} of ${pages}` });
  const components = [];
  if (slice.length) components.push(row(new StringSelectMenuBuilder().setCustomId(`owner:srv_pick:${page}`).setPlaceholder('Open a server…')
    .addOptions(slice.map(g => ({ label: g.name.slice(0, 100), value: g.id, description: `${n(g.memberCount)} members` })))));
  components.push(row(new StringSelectMenuBuilder().setCustomId('owner:srv_sort').setPlaceholder('Sort the list…')
    .addOptions(Object.entries(SERVER_SORTS).map(([k, [label]]) => ({ label, value: k, default: k === serverSort })))));
  components.push(row(btn(`owner:srv_pg:${page - 1}`, 'Previous', ButtonStyle.Secondary, page === 0), btn(`owner:srv_pg:${page + 1}`, 'Next', ButtonStyle.Secondary, page >= pages - 1), btn('owner:op_panels', 'Refresh panels everywhere'), ui.helpButton('servers'), back(groupOf('servers'))));
  return { embeds: [embed], components };
}

async function serverEmbed(guild) {
  const owner = await guild.fetchOwner().catch(() => null);
  const { summary } = require('./setup');
  const items = await summary(guild), core = items.filter(i => i.core);
  const lacking = require('./botPermissions').missingServerWide(guild);
  const voice = await selectOne('SELECT COUNT(*) AS n, COALESCE(SUM(duration_ms),0) AS ms FROM vc_sessions WHERE guild_id = ? AND duration_ms IS NOT NULL', [guild.id]) || {};
  const vs = require('./verification').settings(guild.id);
  const blocked = globalConfig.isGuildBanned(guild.id);

  const embed = new EmbedBuilder().setColor(blocked ? RED : BLUE).setTitle(guild.name).setThumbnail(guild.iconURL({ size: 128 }))
    .addFields(
      { name: 'ID', value: `\`${guild.id}\``, inline: true },
      { name: 'Owner', value: owner ? `${owner.user.tag}\n\`${owner.id}\`` : `\`${guild.ownerId}\``, inline: true },
      { name: 'Members', value: n(guild.memberCount), inline: true },
      { name: 'Created / added', value: `${ts(guild.createdTimestamp, 'D')}\nbot ${ts(guild.joinedTimestamp)}`, inline: true },
      { name: 'Boosts', value: `${guild.premiumSubscriptionCount || 0} (tier ${guild.premiumTier})`, inline: true },
      { name: 'Channels / roles', value: `${guild.channels.cache.size} / ${guild.roles.cache.size}`, inline: true },
      { name: 'Setup', value: `Core ${core.filter(i => i.done).length}/${core.length}\n${items.filter(i => i.done).map(i => i.key).join(', ') || 'nothing set'}`, inline: true },
      { name: 'Verification', value: vs.roleId ? `${vs.mode === 'captcha' ? 'human check' : 'button'}${vs.kickMinutes ? ` · auto-remove ${vs.kickMinutes}m` : ''}` : 'off', inline: true },
      { name: 'Voice activity', value: `${n(voice.n)} sessions · ${formatMs(voice.ms || 0)}`, inline: true },
      { name: 'Bot permissions', value: lacking.length ? `Missing: ${lacking.join(', ')}` : 'All present', inline: false },
    );
  if (blocked) embed.setDescription(`**Blocked**: ${globalConfig.get().blacklist.guilds[guild.id].reason || 'no reason given'}${untilText(globalConfig.get().blacklist.guilds[guild.id])}`);
  return embed;
}

async function viewServer(guild, page, userId) {
  const buttons = [];
  if (access.can(userId, 'server_actions')) buttons.push(btn(`owner:srv_act:leave:${guild.id}`, 'Leave server', ButtonStyle.Secondary), btn(`owner:srv_act:ban:${guild.id}`, 'Block and leave', ButtonStyle.Danger));
  if (access.can(userId, 'server_actions')) buttons.push(btn(`owner:x_srv:${guild.id}`, 'Server tools', ButtonStyle.Primary));
  if (access.can(userId, 'limits')) buttons.push(btn(`owner:lm_srv:${guild.id}`, 'Limits'));
  buttons.push(btn(`owner:srv_pg:${page}`, 'Back to servers'));
  const more = [
    access.can(userId, 'server_settings') ? btn(`owner:ss_open:${guild.id}`, 'Settings', ButtonStyle.Primary) : null,
    access.can(userId, 'support') ? btn(`owner:rp_open:${guild.id}`, 'Report') : null,
    access.can(userId, 'support') ? btn(`owner:rp_posted:${guild.id}`, 'Posted messages') : null,
  ].filter(Boolean);
  const second = more.length ? [row(...more)] : [];
  return { embeds: [await serverEmbed(guild)], components: [row(...buttons), ...second] };
}

function confirmServerAction(interaction, kind, guildId) {
  const guild = interaction.client.guilds.cache.get(guildId);
  if (!guild) return say(interaction, 'I\'m not in that server any more.');
  const nonce = remember({ kind, cap: 'server_actions', userId: interaction.user.id, guildId: guild.id, reason: null, lengthMs: 0 });
  return interaction.reply({ ...serverConfirmView(guild, kind, nonce), flags: ephemeral });
}

/** The block / leave confirmation. A block can be for a set time: the choice is kept with the pending confirmation. */
function serverConfirmView(guild, kind, nonce) {
  const p = pending.get(nonce), ms = p?.lengthMs || 0;
  const components = [confirmRow(nonce, kind === 'ban' ? 'Block and leave' : 'Leave server')];
  if (kind === 'ban') components.unshift(row(new StringSelectMenuBuilder().setCustomId(`owner:srv_len:${nonce}`).setPlaceholder('For how long?')
    .addOptions(LENGTH_CHOICES.map(([v, l]) => ({ label: l, value: v, default: String(ms) === v })))));
  return {
    embeds: [new EmbedBuilder().setColor(RED).setTitle(kind === 'ban' ? `Block ${guild.name}?` : `Leave ${guild.name}?`)
      .setDescription(kind === 'ban'
        ? `The bot leaves immediately and will leave again if it is ever re-added${ms ? ` in the next ${duration(ms)}` : ''}. ${ms ? 'After that it can be added again.' : 'Unblock it from Blocked users and servers.'}`
        : 'The bot leaves this server. It can be re-added later.')
      .addFields({ name: 'Members', value: n(guild.memberCount), inline: true }, { name: 'ID', value: `\`${guild.id}\``, inline: true })],
    components,
  };
}

const LEVEL_PRESETS = [
  { value: 'ERROR',                  label: 'Errors only',                       levels: ['ERROR'] },
  { value: 'ERROR,AUDIT',            label: 'Errors + changes (recommended)',    levels: ['ERROR', 'AUDIT'] },
  { value: 'ERROR,AUDIT,WARN',       label: 'Errors, changes + warnings',        levels: ['ERROR', 'AUDIT', 'WARN'] },
  { value: 'ERROR,AUDIT,WARN,GHOST', label: 'Everything',                        levels: ['ERROR', 'AUDIT', 'WARN', 'GHOST'] },
];
const DIGEST_OPTIONS = [['0', 'Console digest: off'], ['30', 'Console digest: every 30 minutes'], ['60', 'Console digest: every hour (recommended)'], ['120', 'Console digest: every 2 hours'], ['360', 'Console digest: every 6 hours']];
const DIGEST_TO_OPTIONS = [['auto', 'Digest goes to: webhook or channel, else my DMs (default)'], ['webhook', 'Digest goes to: webhook or alerts channel only'], ['dm', 'Digest goes to: my DMs only'], ['both', 'Digest goes to: webhook or channel, and my DMs']];
const DIGEST_TO_LABEL = { webhook: 'webhook or alerts channel only', dm: 'your DMs only', both: 'webhook or channel, and your DMs' };
const MEMORY_OPTIONS = [['0', 'Memory auto-restart: off'], ['80', 'Memory auto-restart: at 80%'], ['90', 'Memory auto-restart: at 90% (recommended)'], ['95', 'Memory auto-restart: at 95%']];

function viewAlerts(userId, note) {
  const d = alerts.describeDestinations(), st = monitor.getSettings();
  const lvlKey = [...d.levels].sort().join(',');
  const preset = LEVEL_PRESETS.find(p => [...p.levels].sort().join(',') === lvlKey);
  const owner = access.can(userId, 'alerts_edit');
  const embed = ui.screen({ section: 'Alerts', title: 'Alerts', state: d.webhook || d.dm ? (d.muted ? 'off' : 'on') : 'setup', note,
    intro: owner ? 'Where the bot tells you about errors and problems. Pick a channel only you can see; everything here is private to you.' : 'Only the bot owner can change where alerts go.',
    fields: [
      ['Webhook', d.webhook ? `Connected${d.from?.webhook === 'Discloud variable' ? ' (set by a Discloud variable, which overrides this screen)' : ''}` : 'Not set. Pick a private channel below and I\'ll create it.'],
      ['DMs to you', d.dm ? 'On (with Restart, Logs and Mute buttons)' : 'Off'],
      ['What is sent', preset ? preset.label : d.levels.join(', ')],
      ['Console digest', st.digestMinutes ? `Every ${st.digestMinutes} minutes, to ${DIGEST_TO_LABEL[st.digestTo] || 'the webhook or channel, else your DMs'}` : 'Off'],
      ['Memory auto-restart', st.memoryPercent ? `At ${st.memoryPercent}% of the limit` : 'Off'],
      ...(d.muted ? [['Errors', 'Muted right now']] : []),
    ], inline: true });

  const muteButton = d.muted ? btn('owner:al_mute', 'Unmute') : btn('owner:al_mute', 'Mute 1 hour');
  if (!owner) return { embeds: [embed], components: [row(btn('owner:al_test', 'Send test', ButtonStyle.Primary), muteButton, ui.helpButton('alerts'), back(groupOf('alerts')))] };

  const pick = (id, ph, opts, cur) => row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(ph).addOptions(opts.map(([value, label]) => ({ label, value, default: String(cur) === value }))));
  return {
    embeds: [embed],
    components: [
      row(new ChannelSelectMenuBuilder().setCustomId('owner:al_ch').setPlaceholder('Create the alerts webhook in this channel…').setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1)),
      pick('owner:al_lvl', 'What to send…', LEVEL_PRESETS.map(p => [p.value, p.label]), preset?.value),
      row(btn('owner:al_dm', `DMs: ${d.dm ? 'ON' : 'OFF'}`, d.dm ? ButtonStyle.Success : ButtonStyle.Secondary), btn('owner:al_test', 'Send test', ButtonStyle.Primary), muteButton,
        btn('owner:al_rm', 'Remove webhook', ButtonStyle.Danger, !globalConfig.get().alerts.webhookUrl), btn('owner:al_more', 'Digest and memory…')),
      row(btn('owner:al_rules', 'Alert rules…', ButtonStyle.Primary), btn('owner:al_quiet', 'Quiet hours…'), ui.helpButton('alerts'), back(groupOf('alerts'))),
    ],
  };
}

/** Second alerts page: how often the console digest is sent, where it goes, and the memory watch. */
function viewAlertsMore(userId, note) {
  const st = monitor.getSettings(), d = alerts.describeDestinations();
  const dmOk = ownerIds().length > 0;
  const locked = Object.values(st.from || {}).filter(Boolean);
  const embed = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Owner · Alerts' }).setTitle('Digest and memory').setDescription([note,
    'The console digest is a short summary of the bot\'s console with the full log attached. Choose how often it is sent and where it goes. It goes out on the clock, so an hourly digest arrives on the hour, whenever the bot last restarted.',
    locked.length ? `**Set by Discloud:** ${locked.map(v => `\`${v}\``).join(', ')}. A Discloud variable overrides this screen, so changing that setting here does nothing until the variable is deleted in Discloud and the app is restarted.` : null].filter(Boolean).join('\n\n'))
    .addFields(
      { name: 'Digest', value: st.digestMinutes ? `every ${st.digestMinutes} minutes, on the clock` : 'off', inline: true },
      { name: 'Sent to', value: DIGEST_TO_LABEL[st.digestTo] || 'webhook or channel, else your DMs', inline: true },
      { name: 'Memory auto-restart', value: st.memoryPercent ? `at ${st.memoryPercent}%` : 'off', inline: true },
      { name: 'Webhook / channel', value: d.webhook || d.channel ? 'connected' : 'not set', inline: true },
      { name: 'DMs to you', value: dmOk ? 'available' : 'set OWNER_IDS first', inline: true });
  const pick = (id, ph, opts, cur) => row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(ph).addOptions(opts.map(([value, label]) => ({ label, value, default: String(cur) === value }))));
  return { embeds: [embed], components: [
    pick('owner:al_dig', 'How often…', DIGEST_OPTIONS, st.digestMinutes),
    pick('owner:al_dto', 'Where to send it…', DIGEST_TO_OPTIONS, st.digestTo || 'auto'),
    pick('owner:al_mem', 'Memory auto-restart…', MEMORY_OPTIONS, st.memoryPercent),
    row(btn('owner:op_digest', 'Send a digest now', ButtonStyle.Primary), btn('owner:al_time', 'Timing'), btn('owner:al_view', 'Back to alerts')),
  ] };
}

const REPEAT_OPTIONS = [['1', 'Hold a repeat back for 1 minute'], ['5', 'Hold a repeat back for 5 minutes'], ['10', 'Hold a repeat back for 10 minutes (default)'], ['30', 'Hold a repeat back for 30 minutes'], ['60', 'Hold a repeat back for 1 hour']];
const PING_OPTIONS = [['5', 'Ping me at most every 5 minutes'], ['15', 'Ping me at most every 15 minutes (default)'], ['30', 'Ping me at most every 30 minutes'], ['60', 'Ping me at most every hour'], ['240', 'Ping me at most every 4 hours']];
const MAX_OPTIONS = [['3', 'At most 3 alerts a minute'], ['6', 'At most 6 alerts a minute (default)'], ['10', 'At most 10 alerts a minute'], ['20', 'At most 20 alerts a minute']];

/** Third alerts page: how long the same alert is held back, how often you are pinged and the most that go out in a minute. */
function viewAlertsTiming(note) {
  const a = globalConfig.get().alerts;
  const rep = String(Number(a.repeatMinutes) || 10), ping = String(Number(a.pingMinutes) || 15), max = String(Number(a.perMinute) || 6);
  const embed = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Owner · Alerts' }).setTitle('Alert timing').setDescription([note,
    'The same alert is sent once, then held back and counted ("Repeated 4 more times"). Errors can ping you, but only this often. A flood is capped so the channel stays readable.'].filter(Boolean).join('\n\n'))
    .addFields({ name: 'Repeats', value: `held back ${rep} min`, inline: true }, { name: 'Pings', value: `every ${ping} min at most`, inline: true }, { name: 'Flood cap', value: `${max} a minute`, inline: true });
  const pick = (id, ph, opts, cur) => row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(ph).addOptions(opts.map(([value, label]) => ({ label, value, default: cur === value }))));
  return { embeds: [embed], components: [pick('owner:al_trep', 'Repeats…', REPEAT_OPTIONS, rep), pick('owner:al_tping', 'Pings…', PING_OPTIONS, ping), pick('owner:al_tmax', 'Flood cap…', MAX_OPTIONS, max), row(btn('owner:al_more', 'Back'))] };
}

const ruleSel = new Map();   // owner id → the category being edited

/** One line per category: what happens to it now. */
function ruleLine(c) {
  const r = alerts.ruleFor(c.key);
  const what = r.mode === 'instant' ? `sent straight away${r.to === 'auto' ? '' : ` to ${alerts.DESTS[r.to].toLowerCase()}`}` : r.mode === 'digest' ? 'digest only' : 'off';
  return `**${c.label}**: ${what}${r.custom ? '' : ' (default)'}`;
}

function viewAlertRules(userId, note) {
  const cats = alerts.CATEGORIES;
  const key = ruleSel.get(userId) || cats[0].key;
  const cat = cats.find(c => c.key === key) || cats[0];
  const r = alerts.ruleFor(cat.key);
  const lock = alerts.describeDestinations().from?.levels === 'Discloud variable';
  const embed = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Owner · Alerts' }).setTitle('Alert rules').setDescription([note,
    'Choose what each kind of alert does. "Digest only" means it is not sent straight away but still shows in the console digest and in Audit. Nothing here changes what is logged.',
    cats.map(ruleLine).join('\n'),
    `\n**Editing: ${cat.label}.** ${cat.help}`,
    lock ? '-# `ERROR_ALERT_LEVELS` is set in Discloud, so levels it leaves out stay off whatever you pick here.' : null].filter(Boolean).join('\n'));
  const pick = (id, ph, opts, cur) => row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(ph).addOptions(opts.map(([value, label]) => ({ label: label.slice(0, 100), value, default: String(cur) === value }))));
  return { embeds: [embed], components: [
    pick('owner:al_rcat', 'Which alert…', cats.map(c => [c.key, c.label]), cat.key),
    pick('owner:al_rmode', 'What should it do…', Object.entries(alerts.MODES), r.mode),
    pick('owner:al_rto', 'Where should it go…', Object.entries(alerts.DESTS), r.to),
    row(btn('owner:al_rreset', 'Reset all to default', ButtonStyle.Danger, !Object.keys(globalConfig.get().alerts.rules || {}).length), btn('owner:al_quiet', 'Quiet hours…'), btn('owner:al_view', 'Back to alerts')),
  ] };
}

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => [String(h), `${h === 0 ? 12 : h > 12 ? h - 12 : h}:00 ${h < 12 ? 'AM' : 'PM'}`]);

function viewAlertQuiet(note) {
  const q = globalConfig.get().alerts.quiet || {};
  const on = q.on === true, from = Number.isInteger(Number(q.from)) && q.from !== undefined && q.from !== null ? String(Number(q.from)) : '23', to = q.to !== undefined && q.to !== null ? String(Number(q.to)) : '7';
  const hourName = (h) => HOUR_OPTIONS[Number(h)][1];
  const embed = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Owner · Alerts' }).setTitle('Quiet hours').setDescription([note,
    'During quiet hours nothing pings you, and alerts that are not errors or restarts wait for the digest instead of being sent.',
    on ? `**On**, from ${hourName(from)} to ${hourName(to)} (${process.env.TZ || 'Europe/London'}).${alerts.quietNow() ? ' Quiet right now.' : ''}` : '**Off.**',
    `Errors and restarts: ${q.errors === false ? 'held too' : 'still sent (without a ping)'}`].join('\n\n'));
  const pick = (id, ph, opts, cur) => row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(ph).addOptions(opts.map(([value, label]) => ({ label, value, default: String(cur) === value }))));
  return { embeds: [embed], components: [
    pick('owner:al_qfrom', 'Quiet from…', HOUR_OPTIONS.map(([v, l]) => [v, `Quiet from ${l}`]), from),
    pick('owner:al_qto', 'Quiet until…', HOUR_OPTIONS.map(([v, l]) => [v, `Quiet until ${l}`]), to),
    row(btn('owner:al_qon', `Quiet hours: ${on ? 'ON' : 'OFF'}`, on ? ButtonStyle.Success : ButtonStyle.Secondary), btn('owner:al_qerr', q.errors === false ? 'Errors held too' : 'Errors still sent'), btn('owner:al_view', 'Back to alerts')),
  ] };
}

async function handleAlerts(interaction) {
  const id = interaction.customId;
  const sv = () => globalConfig.get().alerts;
  const again = (note, more = false) => show(interaction, more ? viewAlertsMore(interaction.user.id, note) : viewAlerts(interaction.user.id, note));

  if (interaction.isChannelSelectMenu() && id === 'owner:al_ch') {
    const channel = interaction.channels.first();
    try {
      const hook = await channel.createWebhook({ name: 'POW Bot Alerts', reason: `Private alerts set up by ${interaction.user.tag}` });
      globalConfig.update(s => { s.alerts.webhookUrl = hook.url; s.alerts.webhookId = hook.id; });
      audit({ action: 'Alerts webhook created', actor: interaction.user, details: `#${channel.name}` });
      await alerts.notify({ level: 'INFO', title: 'Alerts connected', description: `Set up by ${interaction.user.tag}. Errors and changes will appear in this channel.` });
      await again(`Webhook created in ${channel} and a test message was sent. Make sure only you can see that channel.`);
    } catch (err) {
      await again(`I couldn't create a webhook in ${channel}. I need the **Manage Webhooks** permission there. (${err.message})`);
    }
    return true;
  }
  if (interaction.isStringSelectMenu() && /^owner:al_(trep|tping|tmax)$/.test(id)) {
    const v = Number(interaction.values[0]), key = { trep: 'repeatMinutes', tping: 'pingMinutes', tmax: 'perMinute' }[id.slice(9)];
    if (!(v > 0)) return false;
    globalConfig.update(s => { s.alerts[key] = v; });
    audit({ action: `Alert timing changed (${key})`, actor: interaction.user, details: String(v) });
    await show(interaction, viewAlertsTiming('Saved.'));
    return true;
  }
  if (interaction.isStringSelectMenu() && /^owner:al_(lvl|dig|dto|mem)$/.test(id)) {
    const v = interaction.values[0];
    const more = id !== 'owner:al_lvl';
    // a Discloud variable wins over this screen: say so, instead of saving something that has no effect
    const lock = { 'owner:al_dig': monitor.getSettings().from?.digestMinutes, 'owner:al_dto': monitor.getSettings().from?.digestTo, 'owner:al_mem': monitor.getSettings().from?.memoryPercent,
      'owner:al_lvl': alerts.describeDestinations().from?.levels === 'Discloud variable' ? 'ERROR_ALERT_LEVELS' : null }[id];
    if (lock) { await again(`That setting is controlled by the Discloud variable \`${lock}\`, which overrides this screen. Delete the variable in Discloud and restart the app to change it here.`, more); return true; }
    if (id === 'owner:al_dto') {
      if ((v === 'dm' || v === 'both') && !ownerIds().length) { await again('Set `OWNER_IDS` in your Discloud variables first, so I know who to DM.', true); return true; }
      globalConfig.update(s => { s.alerts.digestTo = v === 'auto' ? null : v; });
    }
    if (id === 'owner:al_lvl') globalConfig.update(s => { s.alerts.levels = LEVEL_PRESETS.find(p => p.value === v)?.levels || ['ERROR', 'AUDIT']; });
    if (id === 'owner:al_dig') { globalConfig.update(s => { s.alerts.digestMinutes = Number(v); }); monitor.reschedule(); }
    if (id === 'owner:al_mem') globalConfig.update(s => { s.alerts.memoryPercent = Number(v); });
    audit({ action: `Alert setting changed (${id.slice(9)})`, actor: interaction.user, details: v });
    await again('Saved.', more);
    return true;
  }
  if (interaction.isStringSelectMenu() && /^owner:al_(rcat|rmode|rto)$/.test(id)) {
    const v = interaction.values[0], uid = interaction.user.id;
    if (id === 'owner:al_rcat') { ruleSel.set(uid, v); await show(interaction, viewAlertRules(uid)); return true; }
    const key = ruleSel.get(uid) || alerts.CATEGORIES[0].key;
    const field = id === 'owner:al_rmode' ? 'mode' : 'to';
    if (!alerts.CATEGORIES.some(c => c.key === key) || !(field === 'mode' ? alerts.MODES[v] : alerts.DESTS[v])) return false;
    if (field === 'to' && (v === 'dm' || v === 'both') && !ownerIds().length) { await show(interaction, viewAlertRules(uid, 'Set `OWNER_IDS` in your Discloud variables first, so I know who to DM.')); return true; }
    globalConfig.update(s => { s.alerts.rules = { ...(s.alerts.rules || {}), [key]: { ...((s.alerts.rules || {})[key] || {}), [field]: v } }; });
    audit({ action: `Alert rule changed (${key})`, actor: interaction.user, details: `${field}: ${v}` });
    await show(interaction, viewAlertRules(uid, 'Saved.'));
    return true;
  }
  if (interaction.isStringSelectMenu() && /^owner:al_q(from|to)$/.test(id)) {
    const v = Number(interaction.values[0]);
    if (!(v >= 0 && v <= 23)) return false;
    globalConfig.update(s => { s.alerts.quiet = { ...(s.alerts.quiet || {}), [id === 'owner:al_qfrom' ? 'from' : 'to']: v }; });
    audit({ action: 'Quiet hours changed', actor: interaction.user, details: `${id === 'owner:al_qfrom' ? 'from' : 'until'} ${v}:00` });
    await show(interaction, viewAlertQuiet('Saved.'));
    return true;
  }
  if (!interaction.isButton()) return false;
  if (id === 'owner:al_rules') { await show(interaction, viewAlertRules(interaction.user.id)); return true; }
  if (id === 'owner:al_quiet') { await show(interaction, viewAlertQuiet()); return true; }
  if (id === 'owner:al_rreset') {
    globalConfig.update(s => { s.alerts.rules = null; });
    audit({ action: 'Alert rules reset to default', actor: interaction.user });
    await show(interaction, viewAlertRules(interaction.user.id, 'Every rule is back to its default.'));
    return true;
  }
  if (id === 'owner:al_qon') {
    const q = globalConfig.get().alerts.quiet || {};
    globalConfig.update(s => { s.alerts.quiet = { from: 23, to: 7, ...(s.alerts.quiet || {}), on: !q.on }; });
    audit({ action: `Quiet hours ${!q.on ? 'on' : 'off'}`, actor: interaction.user });
    await show(interaction, viewAlertQuiet(!q.on ? 'Quiet hours on.' : 'Quiet hours off.'));
    return true;
  }
  if (id === 'owner:al_qerr') {
    const q = globalConfig.get().alerts.quiet || {};
    globalConfig.update(s => { s.alerts.quiet = { from: 23, to: 7, ...(s.alerts.quiet || {}), errors: q.errors === false }; });
    audit({ action: 'Quiet hours errors setting changed', actor: interaction.user, details: q.errors === false ? 'errors still sent' : 'errors held too' });
    await show(interaction, viewAlertQuiet('Saved.'));
    return true;
  }
  if (id === 'owner:al_more') { await again(null, true); return true; }
  if (id === 'owner:al_time') { await show(interaction, viewAlertsTiming()); return true; }
  if (id === 'owner:al_view') { await again(null); return true; }
  if (id === 'owner:al_dm') {
    const now = alerts.describeDestinations().dm;
    if (!now && !ownerIds().length) { await again('Set `OWNER_IDS` in your Discloud variables first, so I know who to DM.'); return true; }
    globalConfig.update(s => { s.alerts.dm = !now; });
    audit({ action: `Alert DMs ${!now ? 'enabled' : 'disabled'}`, actor: interaction.user });
    await again(`DMs ${!now ? 'on' : 'off'}.`);
    return true;
  }
  if (id === 'owner:al_test') {
    if (!alerts.isEnabled()) { await again('Nothing is set up yet. Pick a channel or turn on DMs first.'); return true; }
    await alerts.notify({ level: 'INFO', title: 'Test alert', description: `Requested by ${interaction.user.tag}. If you can read this, alerts work.`, dm: true, buttons: true });
    await again('Test alert sent.');
    return true;
  }
  if (id === 'owner:al_mute') {
    const muted = alerts.describeDestinations().muted;
    alerts.mute(muted ? 0 : 60 * 60_000);
    audit({ action: muted ? 'Alerts unmuted' : 'Alerts muted for 60 min', actor: interaction.user });
    await again(muted ? 'Alerts unmuted.' : 'Error alerts muted for 1 hour. Changes, restarts and digests still arrive.');
    return true;
  }
  if (id === 'owner:al_rm') {
    const m = /webhooks\/(\d+)\/([\w-]+)/.exec(sv().webhookUrl || '');
    if (m) { try { await interaction.client.deleteWebhook(m[1], { token: m[2], reason: 'Removed from the /owner alerts screen' }); } catch { /* it may already be gone */ } }
    globalConfig.update(s => { s.alerts.webhookUrl = null; s.alerts.webhookId = null; });
    audit({ action: 'Alerts webhook removed', actor: interaction.user });
    await again('Webhook removed.');
    return true;
  }
  return false;
}

const typeLabel = (t) => presence.TYPES[t]?.label || 'Custom';
const entryText = (e) => (e.type === 'custom' ? e.text : `${typeLabel(e.type)} ${e.text}`);

function viewStatus(client, note) {
  const list = presence.list(), st = presence.settings();
  const embed = ui.screen({ section: 'Bot status', title: 'Bot status', note,
    intro: `${list.map((e, i) => `${i + 1}. ${entryText(e)}`).join('\n')}\n\n${presence.isCustomised() ? '' : 'These are the built-in statuses. Add or edit one to make the list your own. '}Placeholders: \`{servers}\` \`{members}\` \`{voicehours}\` \`{voicenow}\` \`{today}\` \`{calls}\` \`{streaming}\` \`{commands}\` \`{uptime}\` \`{version}\` \`{day}\` \`{time}\`. Only totals are shown, never a server, channel or member.`.trim(),
    fields: [['Shown as', { online: 'Online', idle: 'Idle', dnd: 'Do not disturb' }[st.status]], ['Changes every', st.rotateSeconds >= 60 ? `${st.rotateSeconds / 60} min` : `${st.rotateSeconds}s`], ['Order', st.shuffle ? 'Random' : 'In turn']], inline: true });
  const pickOne = (id, ph, opts, cur) => row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(ph).addOptions(opts.map(([value, label]) => ({ label, value, default: String(cur) === value }))));
  return {
    embeds: [embed],
    components: [
      row(new StringSelectMenuBuilder().setCustomId('owner:st_pick').setPlaceholder('Edit or remove a status…')
        .addOptions(list.map((e, i) => ({ label: `${i + 1}. ${entryText(e)}`.slice(0, 100), value: e.id })))),
      pickOne('owner:st_online', 'Presence', [['online', 'Online (green)'], ['idle', 'Idle (yellow)'], ['dnd', 'Do not disturb (red)']], st.status),
      pickOne('owner:st_rot', 'Rotation speed', [['15', 'Change every 15 seconds'], ['30', 'Change every 30 seconds'], ['60', 'Change every minute'], ['120', 'Change every 2 minutes'], ['300', 'Change every 5 minutes']], st.rotateSeconds),
      row(btn('owner:st_new', 'Add status', ButtonStyle.Primary, presence.isCustomised() && list.length >= presence.MAX_ENTRIES), btn('owner:st_packs', 'Ready-made sets'), btn('owner:st_shuffle', `Shuffle: ${st.shuffle ? 'on' : 'off'}`), btn('owner:st_reset', 'Reset', ButtonStyle.Danger, !presence.isCustomised()), back(groupOf('status'))),
      ...(ui.helpButton('status') ? [row(ui.helpButton('status'))] : []),
    ],
  };
}

async function viewStatusPacks(client) {
  const sample = async (list) => (await Promise.all(list.map(async e => `• ${entryText({ ...e, text: await presence.render(e.text, client) })}`))).join('\n');
  const samples = [];
  for (const p of presence.PACKS) samples.push(`**${p.label}**: ${p.desc}\n${await sample(p.list)}`);
  return {
    embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Ready-made status sets').setDescription([
      'Pick a set to replace your current list. Numbers shown are live, as they would appear right now. You can edit anything afterwards.', '',
      ...samples].join('\n').slice(0, 3900))],
    components: [
      row(new StringSelectMenuBuilder().setCustomId('owner:st_pack').setPlaceholder('Use a set…').addOptions(presence.PACKS.map(p => ({ label: p.label, value: p.key, description: p.desc.slice(0, 100) })))),
      row(back('status', 'Back to status')),
    ],
  };
}

function viewStatusNew(type = 'playing') {
  return {
    embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Add a status').setDescription(`Type: **${typeLabel(type)}**\n\nChoose how it reads, then press **Write text**.\n\`Playing\` shows as "Playing …", \`Watching\` as "Watching …", and \`Custom\` shows just your text.`)],
    components: [
      row(new StringSelectMenuBuilder().setCustomId('owner:st_tpl').setPlaceholder('Start from a template')
        .addOptions(presence.TEMPLATES.map((t, i) => ({ label: t.label, value: String(i), description: `${t.type === 'custom' ? '' : typeLabel(t.type) + ' '}${t.text}`.slice(0, 100) })))),
      row(new StringSelectMenuBuilder().setCustomId('owner:st_newtype').setPlaceholder('Status type')
        .addOptions(Object.entries(presence.TYPES).map(([value, t]) => ({ label: t.label, value, default: value === type })))),
      row(btn(`owner:st_text:${type}`, 'Write text', ButtonStyle.Primary), back('status', 'Cancel')),
    ],
  };
}

async function viewStatusOne(client, id, note) {
  const e = presence.list().find(x => x.id === id);
  if (!e) return viewStatus(client, 'That status no longer exists.');
  const list = presence.list(), i = list.indexOf(e);
  return {
    embeds: [new EmbedBuilder().setColor(BLUE).setTitle(`Status ${i + 1}`).setDescription([note,
      `**Type:** ${typeLabel(e.type)}`, `**Text:** ${e.text}`, `**Shows as:** ${typeLabel(e.type) === 'Custom' ? '' : typeLabel(e.type) + ' '}${await presence.render(e.text, client)}`].filter(Boolean).join('\n'))],
    components: [
      row(new StringSelectMenuBuilder().setCustomId(`owner:st_type:${id}`).setPlaceholder('Change the type')
        .addOptions(Object.entries(presence.TYPES).map(([value, t]) => ({ label: t.label, value, default: value === e.type })))),
      row(btn(`owner:st_edit:${id}`, 'Edit text', ButtonStyle.Primary), btn(`owner:st_mv:${id}:-1`, 'Move up', ButtonStyle.Secondary, i === 0), btn(`owner:st_mv:${id}:1`, 'Move down', ButtonStyle.Secondary, i === list.length - 1),
        btn(`owner:st_rm:${id}`, 'Remove', ButtonStyle.Danger, list.length <= 1), back('status')),
    ],
  };
}

const statusTextModal = (customId, title, value = '') => new ModalBuilder().setCustomId(customId).setTitle(title).addComponents(
  row(new TextInputBuilder().setCustomId('text').setLabel('Status text').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(presence.MAX_TEXT).setValue(String(value).slice(0, presence.MAX_TEXT)).setPlaceholder('{servers} servers')));

function backupLine(b) {
  if (!b?.lastAt && !b?.error) return 'weekly, none sent yet';
  const sent = b.lastAt ? `last sent ${ts(b.lastAt)} (${(b.size / 1048576).toFixed(1)} MB, ${b.scope})` : 'none sent yet';
  const cut = b.leftOut?.length ? `\nLeft out to fit Discord's size limit: ${b.leftOut.join(', ')}.` : '';
  const near = b.full >= 60 ? `\nIt is ${b.full}% of Discord's upload limit and will stop fitting as the bot grows.` : '';
  return `weekly, ${sent}${cut}${near}${b.error ? `\nThe last attempt failed: ${b.error}` : ''}`;
}

function viewControl(note) {
  const cfg = globalConfig.get(), m = cfg.maintenance, f = cfg.features;
  const embed = ui.screen({ section: 'Maintenance and features', title: 'Maintenance and features', state: m.enabled ? 'on' : 'off', colour: m.enabled ? AMBER : BLUE, note,
    intro: m.enabled ? `Maintenance mode is on since ${ts(m.since)}.${m.message ? ` Everyone except you and your bot admins sees: "${m.message}"` : ''}` : 'Maintenance mode pauses the bot for everyone except you. The switches below turn a feature off in every server at once.',
    fields: [...Object.entries(FEATURES).map(([k, label]) => [label, f[k] !== false ? 'On' : 'Off']), ['Backup', backupLine(cfg.backup)]], inline: true });
  return { embeds: [embed], components: [
    row(btn('owner:mt_toggle', m.enabled ? 'Turn maintenance OFF' : 'Turn maintenance ON', m.enabled ? ButtonStyle.Success : ButtonStyle.Danger),
      btn('owner:ft:streamerAlerts', `Streamer alerts: ${f.streamerAlerts !== false ? 'ON' : 'OFF'}`, f.streamerAlerts !== false ? ButtonStyle.Success : ButtonStyle.Secondary),
      btn('owner:ft:gameAlerts', `Game alerts: ${f.gameAlerts !== false ? 'ON' : 'OFF'}`, f.gameAlerts !== false ? ButtonStyle.Success : ButtonStyle.Secondary)),
    row(...['raidProtection', 'autoMod', 'checkpoint', 'cardPanels', 'modernPanels'].map(k => btn(`owner:ft:${k}`, `${{ raidProtection: 'Raid protection', autoMod: 'AutoMod', checkpoint: 'Check Point', cardPanels: 'Image panels', modernPanels: 'Containers' }[k]}: ${f[k] !== false ? 'ON' : 'OFF'}`, f[k] !== false ? ButtonStyle.Success : ButtonStyle.Secondary))),
    row(btn('owner:op_cmds', 'Re-register commands'), btn('owner:op_backup', 'Back up now'), ui.helpButton('control'), back(groupOf('control'))),
  ] };
}

const maintenanceModal = () => new ModalBuilder().setCustomId('owner:mt_modal').setTitle('Maintenance mode').addComponents(
  row(new TextInputBuilder().setCustomId('message').setLabel('Message shown to users (optional)').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(300).setPlaceholder('The bot is being updated and will be back shortly.')));

const untilText = (v) => (v.until ? `, ends ${ts(v.until)}` : '');
function viewBlocks(note) {
  const b = globalConfig.activeBlocks();
  const u = Object.entries(b.users).map(([id, v]) => `<@${id}> \`${id}\`: ${v.reason || 'no reason'} (${ts(v.at)}${untilText(v)})`);
  const g = Object.entries(b.guilds).map(([id, v]) => `\`${id}\`: ${v.reason || 'no reason'} (${ts(v.at)}${untilText(v)})`);
  const embed = ui.screen({ section: 'Blocked users and servers', title: 'Blocked users and servers', colour: RED, note, fields: [[`Users (${u.length})`, u.join('\n').slice(0, 1000) || 'None'], [`Servers (${g.length})`, g.join('\n').slice(0, 1000) || 'None']] });
  return { embeds: [embed], components: [row(btn('owner:blk_add', 'Block a user', ButtonStyle.Danger), btn('owner:blk_rmview', 'Unblock…', ButtonStyle.Secondary, !u.length && !g.length), btn('owner:to:approval', 'Server approval…'), ui.helpButton('blocks'), back(groupOf('blocks')))] };
}

function viewUnblock() {
  const b = globalConfig.activeBlocks();
  const options = [
    ...Object.entries(b.users).map(([id, v]) => ({ label: `User ${id}`.slice(0, 100), value: `u:${id}`, description: (v.reason || 'no reason').slice(0, 100) })),
    ...Object.entries(b.guilds).map(([id, v]) => ({ label: `Server ${id}`.slice(0, 100), value: `g:${id}`, description: (v.reason || 'no reason').slice(0, 100) })),
  ].slice(0, 25);
  return {
    embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Unblock').setDescription(options.length ? 'Pick who to allow again.' : 'Nothing is blocked.')],
    components: [...(options.length ? [row(new StringSelectMenuBuilder().setCustomId('owner:blk_rm').setPlaceholder('Pick one to unblock…').addOptions(options))] : []), row(back('blocks'))],
  };
}

const blockModal = () => new ModalBuilder().setCustomId('owner:blk_modal').setTitle('Block a user').addComponents(
  row(new TextInputBuilder().setCustomId('id').setLabel('User ID').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(25).setPlaceholder('123456789012345678')),
  row(new TextInputBuilder().setCustomId('length').setLabel('For how long? Empty = until you unblock').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(20).setPlaceholder('7d, 12h, 2 weeks')),
  row(new TextInputBuilder().setCustomId('reason').setLabel('Reason (optional)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(200)));

/** A block length typed by the owner: "7d", "12h", "2 weeks". Empty means until unblocked. */
const MAX_BLOCK_MS = 365 * 86_400_000;
function blockLength(text) {
  const t = String(text || '').trim();
  if (!t) return { ok: true, ms: null };
  const ms = require('./moderation').parseDuration(t);
  if (!ms) return { ok: false, error: 'I could not read that length. Try 12h, 7d or 2 weeks.' };
  if (ms < 60_000 || ms > MAX_BLOCK_MS) return { ok: false, error: 'A temporary block lasts from 1 minute to 365 days.' };
  return { ok: true, ms };
}
const LENGTH_CHOICES = [['0', 'Until I unblock it'], ['3600000', '1 hour'], ['86400000', '1 day'], ['604800000', '7 days'], ['2592000000', '30 days']];

function viewAudit() {
  const rows = globalConfig.get().audit.slice(-15).reverse();
  const lines = rows.map(r => `${ts(r.at)} **${r.action}**${r.actor ? ` · ${r.actor}` : ''}${r.guild ? ` · ${r.guild}` : ''}${r.details ? `\n└ ${r.details}` : ''}`);
  return { embeds: [ui.screen({ section: 'Recent changes', title: 'Recent changes', intro: lines.join('\n').slice(0, 3900) || 'Nothing recorded yet.' })], components: [row(btn('owner:au_export', 'Export all as a file (CSV)'), ui.helpButton('audit'), back(groupOf('audit')))] };
}

async function runReregister(client, by) {
  const rest = new REST({ version: '10' }).setToken(process.env.BOT_TOKEN);
  let cleared = 0;
  for (const guild of client.guilds.cache.values()) {
    try { await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, guild.id), { body: [] }); cleared++; } catch { /* no access */ }
  }
  const support = require('./supportServer');
  const total = await support.registerGlobal(client), only = await support.registerGuildOnly(client);
  const body = [...client.commands.values()].map(c => c.data.toJSON());
  audit({ action: 'Slash commands re-registered', actor: by, details: `${body.length} commands (${only} only in the support server) · cleared ${cleared} server(s)` });
  return { count: total + only, cleared, names: body.map(c => `\`/${c.name}\``).join(', ') };
}

async function sendLogs(interaction) {
  await interaction.deferReply({ flags: ephemeral });
  try {
    const f = await monitor.consoleFile(300);
    return interaction.editReply({ content: `Last ${f.shown} of ${f.total} console lines${f.url ? ` · [open live console](${f.url})` : ''}`, files: [new AttachmentBuilder(Buffer.from(f.data), { name: f.name })] });
  } catch (err) { return interaction.editReply({ content: `Could not read the console: ${err.message}` }); }
}

async function sendDigest(interaction) {
  await interaction.deferReply({ flags: ephemeral });
  const sent = await monitor.runDigest();
  return interaction.editReply({ content: sent === false ? 'Could not send a digest. Check that the Discloud API and an alert destination (webhook, channel or DM) are set up.' : 'Digest sent to your private alerts.' });
}

async function refreshPanels(interaction, client) {
  await interaction.deferUpdate();
  await require('./statusUpdater').updatePanel(client);
  audit({ action: 'Panels refreshed everywhere', actor: interaction.user });
  return interaction.editReply(viewServers(client, 0, 'Refreshed the control panel in every server.'));
}

function viewGroup(userId, key) {
  const g = GROUPS.find(x => x.key === key), list = visibleSections(key, userId);
  const embed = ui.screen({ section: g.label, title: `${g.emoji} ${g.label}`, intro: g.desc, fields: list.map(x => [`${x.emoji} ${x.label}`, x.desc]) });
  const menu = new StringSelectMenuBuilder().setCustomId('owner:go').setPlaceholder('Open…')
    .addOptions(list.map(x => ({ label: x.label, value: x.key, description: x.desc, emoji: x.emoji })));
  return { embeds: [embed], components: [row(menu), row(back())] };
}

async function openSection(interaction, client, key) {
  const uid = interaction.user.id;
  if (key.startsWith('grp_')) {
    const gk = key.slice(4), list = visibleSections(gk, uid);
    if (!GROUPS.some(x => x.key === gk) || !list.length) return show(interaction, viewHome(client, uid));
    return list.length === 1 ? openSection(interaction, client, list[0].key) : show(interaction, viewGroup(uid, gk));
  }
  const def = SECTIONS.find(s => s.key === key);
  if (def && !access.can(uid, { access: '__owner', logs: 'logsettings', features: 'control', approval: 'blocks', tasks: '__owner' }[def.key] || def.key)) return say(interaction, 'You do not have access to that section. The bot owner can change this in /owner > Access.');
  switch (key) {
    case 'overview': await interaction.deferUpdate(); return show(interaction, await viewOverview(client));
    case 'servers':  return show(interaction, viewServers(client, 0));
    case 'alerts':   return show(interaction, viewAlerts(uid));
    case 'status':   return show(interaction, viewStatus(client));
    case 'announce': return show(interaction, ownerAnnounce.viewHome());
    case 'tools':    return show(interaction, require('./ownerExtra').toolsView());
    case 'discloud': await interaction.deferUpdate(); return show(interaction, await require('./ownerDiscloud').viewHome());
    case 'control':  return show(interaction, viewControl());
    case 'blocks':   return show(interaction, viewBlocks());
    case 'database': await interaction.deferUpdate(); return show(interaction, await require('./ownerDatabase').view());
    case 'audit':    return show(interaction, viewAudit());
    case 'access':   return show(interaction, require('./ownerAccess').view());
    case 'approval': return show(interaction, require('./ownerFeatures').viewApproval(client));
    case 'features': return show(interaction, require('./ownerFeatures').viewList());
    case 'health':   await interaction.deferUpdate(); return show(interaction, await require('./ownerExtra').healthView(client, uid));
    case 'support':  return show(interaction, require('./ownerSupport').viewList(client));
    case 'tasks':    return show(interaction, require('./ownerTasks').viewList());
    case 'logs':     return show(interaction, require('./ownerLogs').view());
    case 'messages': return show(interaction, require('./ownerMessages').viewList());
    case 'templates': return show(interaction, await require('./ownerTemplates').viewList());
    case 'kit':      return interaction.guild ? show(interaction, require('./ownerKit').viewHome(interaction.guild)) : say(interaction, 'Open /owner inside the support server to use this.');
    case 'feeds':    return show(interaction, await require('./ownerFeeds').view(client));
    default:         return show(interaction, viewHome(client, uid));
  }
}

async function open(interaction, client) {
  const uid = interaction.user.id;
  if (!isBotAdmin(uid)) {
    log('WARN', 'Unauthorised /owner attempt', { user: interaction.user.tag, userId: uid, guild: interaction.guild?.name || 'DM' });
    return say(interaction, 'This command is only for the bot owner.');
  }
  return interaction.reply({ ...viewHome(client, uid), flags: ephemeral });
}

/** Returns true when the interaction belonged to /owner. */
async function handleComponent(interaction, client) {
  const id = interaction.customId;
  if (!id || !id.startsWith('owner:')) return false;
  client = client || interaction.client;
  const uid = interaction.user.id;

  if (!isBotAdmin(uid)) { await say(interaction, 'Only the bot owner can do this.'); return true; }
  if (!access.allows(uid, id) || (/^owner:(yes|no):/.test(id) && !access.can(uid, pending.get(id.split(':')[2])?.cap || '__none'))) { await say(interaction, 'The bot owner has not given you access to this. They can change it in /owner > Access.'); return true; }

  const parts = id.split(':'), action = parts[1];
  stampSection(interaction, sectionLabel(parts));

  if (action === 'help') { await interaction.reply({ embeds: [ui.helpEmbed(parts[2], SECTIONS.find(x => x.key === parts[2])?.label)], flags: ephemeral }); return true; }
  if (action.startsWith('ann_')) return ownerAnnounce.handle(interaction, client);
  if (action.startsWith('dc_')) return require('./ownerDiscloud').handle(interaction, client);
  if (action.startsWith('rp_')) return require('./ownerReport').handle(interaction, client);
  if (action.startsWith('x_')) return require('./ownerExtra').handle(interaction, client);
  if (action.startsWith('db_')) return require('./ownerDatabase').handle(interaction, client);
  if (action.startsWith('acc_')) return require('./ownerAccess').handle(interaction);
  if (action.startsWith('sp_')) return require('./ownerSupport').handle(interaction, client);
  if (action.startsWith('fx_') || action.startsWith('ap_')) return require('./ownerFeatures').handle(interaction, client);
  if (action.startsWith('tk_')) return require('./ownerTasks').handle(interaction, client);
  if (action.startsWith('lm_')) return require('./ownerLimits').handle(interaction, client);
  if (action.startsWith('lg_')) return require('./ownerLogs').handle(interaction);
  if (action.startsWith('msg_')) return require('./ownerMessages').handle(interaction, client);
  if (action.startsWith('tp_')) return require('./ownerTemplates').handle(interaction);
  if (action.startsWith('kit_')) return require('./ownerKit').handle(interaction, client);
  if (action.startsWith('fd_')) return require('./ownerFeeds').handle(interaction, client);
  if (action.startsWith('ss_')) return require('./ownerSettings').handle(interaction, client);
  if (action.startsWith('mb_')) return require('./ownerMember').handle(interaction, client);
  if (action.startsWith('au_')) return require('./ownerAudit').handle(interaction);

  if (interaction.isModalSubmit()) {
    if (action === 'mt_modal') {
      const message = interaction.fields.getTextInputValue('message').trim();
      globalConfig.update(s => { s.maintenance = { enabled: true, message, since: Date.now(), by: interaction.user.tag }; });
      audit({ action: 'Maintenance mode ON', actor: interaction.user, details: message || undefined });
      await show(interaction, viewControl('Maintenance mode is on.'));
      return true;
    }
    if (action === 'blk_modal') {
      const target = interaction.fields.getTextInputValue('id').trim(), reason = interaction.fields.getTextInputValue('reason').trim() || null;
      if (!/^\d{15,25}$/.test(target)) { await show(interaction, viewBlocks('That is not a valid user ID.')); return true; }
      if (isBotAdmin(target)) { await show(interaction, viewBlocks('You can\'t block an owner or bot admin.')); return true; }
      const length = blockLength(interaction.fields.getTextInputValue('length'));
      if (!length.ok) { await show(interaction, viewBlocks(length.error)); return true; }
      const until = length.ms ? Date.now() + length.ms : null;
      globalConfig.update(s => { s.blacklist.users[target] = { reason, at: Date.now(), by: interaction.user.tag, ...(until ? { until } : {}) }; });
      audit({ action: until ? 'User blocked for a time' : 'User blocked', actor: interaction.user, details: `${target}${until ? `, until ${new Date(until).toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''}${reason ? ` — ${reason}` : ''}` });
      await show(interaction, viewBlocks(`<@${target}> can no longer use the bot${until ? `, until ${ts(until, 'f')}` : ''}.`));
      return true;
    }
    if (action === 'st_addmodal') {
      const res = presence.add(parts[2], interaction.fields.getTextInputValue('text'));
      if (res.ok) { audit({ action: 'Bot status added', actor: interaction.user, details: res.entry.text }); presence.refresh(client); }
      await show(interaction, viewStatus(client, res.ok ? 'Status added.' : res.error));
      return true;
    }
    if (action === 'st_editmodal') {
      const current = presence.list().find(e => e.id === parts[2]);
      const res = presence.edit(parts[2], current?.type, interaction.fields.getTextInputValue('text'));
      if (res.ok) { audit({ action: 'Bot status edited', actor: interaction.user }); presence.refresh(client); }
      await show(interaction, res.ok ? await viewStatusOne(client, parts[2], 'Saved.') : viewStatus(client, res.error));
      return true;
    }
    return false;
  }

  if (interaction.isStringSelectMenu() || interaction.isChannelSelectMenu()) {
    if (/^owner:al_/.test(id)) return handleAlerts(interaction);
    if (!interaction.isStringSelectMenu()) return false;
    const v = interaction.values[0];

    if (action === 'go') { await openSection(interaction, client, v); return true; }
    if (action === 'srv_pick') {
      const guild = client.guilds.cache.get(v);
      if (!guild) { await show(interaction, viewServers(client, Number(parts[2]) || 0, 'I\'m not in that server any more.')); return true; }
      await interaction.deferUpdate();
      await show(interaction, await viewServer(guild, Number(parts[2]) || 0, uid));
      return true;
    }
    if (action === 'srv_sort') {
      if (SERVER_SORTS[v]) serverSort = v;
      await show(interaction, viewServers(client, 0)); return true;
    }
    if (action === 'srv_len') {
      const p = pending.get(parts[2]);
      if (!p || p.expires < Date.now() || p.userId !== uid || p.kind !== 'ban' || !LENGTH_CHOICES.some(([x]) => x === v)) { await interaction.update({ content: 'That confirmation expired. Run it again.', embeds: [], components: [] }); return true; }
      p.lengthMs = Number(v);
      const guild = client.guilds.cache.get(p.guildId);
      if (!guild) { await interaction.update({ content: 'I\'m not in that server any more.', embeds: [], components: [] }); return true; }
      await interaction.update(serverConfirmView(guild, 'ban', parts[2]));
      return true;
    }
    if (action === 'blk_rm') {
      const [kind, target] = v.split(':');
      globalConfig.update(s => { delete (kind === 'u' ? s.blacklist.users : s.blacklist.guilds)[target]; });
      audit({ action: kind === 'u' ? 'User unblocked' : 'Server unblocked', actor: interaction.user, details: target });
      await show(interaction, viewBlocks(`${kind === 'u' ? 'User' : 'Server'} \`${target}\` can use the bot again.`));
      return true;
    }
    if (action === 'st_pick') { await show(interaction, await viewStatusOne(client, v)); return true; }
    if (action === 'st_tpl') {
      const t = presence.TEMPLATES[Number(v)];
      const res = t ? presence.add(t.type, t.text) : { ok: false, error: 'That template no longer exists.' };
      if (res.ok) { audit({ action: 'Bot status added', actor: interaction.user, details: res.entry.text }); presence.refresh(client); }
      await show(interaction, viewStatus(client, res.ok ? `Added: ${entryText(res.entry)}` : res.error));
      return true;
    }
    if (action === 'st_pack') {
      const res = presence.usePack(v);
      if (res.ok) { audit({ action: 'Bot status set replaced', actor: interaction.user, details: res.pack.label }); presence.refresh(client); }
      await show(interaction, viewStatus(client, res.ok ? `Now using the **${res.pack.label}** set.` : res.error));
      return true;
    }
    if (action === 'st_newtype') { await show(interaction, viewStatusNew(v)); return true; }
    if (action === 'st_type') {
      const current = presence.list().find(e => e.id === parts[2]);
      const res = current ? presence.edit(parts[2], v, current.text) : { ok: false };
      if (res.ok) { audit({ action: 'Bot status type changed', actor: interaction.user, details: v }); presence.refresh(client); }
      await show(interaction, await viewStatusOne(client, parts[2], res.ok ? 'Saved.' : 'That status no longer exists.'));
      return true;
    }
    if (action === 'st_online') { presence.setStatus(v); audit({ action: 'Bot presence changed', actor: interaction.user, details: v }); presence.refresh(client); await show(interaction, viewStatus(client, 'Saved.')); return true; }
    if (action === 'st_rot')    { presence.setRotate(v); audit({ action: 'Status rotation changed', actor: interaction.user, details: `${v}s` }); presence.refresh(client); await show(interaction, viewStatus(client, 'Saved.')); return true; }

    return false;
  }

  if (!interaction.isButton()) return false;
  if (/^owner:al_/.test(id)) return handleAlerts(interaction);

  switch (action) {
    case 'home': await show(interaction, viewHome(client, uid)); return true;
    case 'to':   await openSection(interaction, client, parts[2]); return true;
    case 'srv_pg': await show(interaction, viewServers(client, Number(parts[2]) || 0)); return true;
    case 'srv_act': return confirmServerAction(interaction, parts[2], parts[3]), true;
    case 'op_restart': await interaction.reply({ ...monitor.buildRestartConfirm(client), flags: ephemeral }); return true;
    case 'op_logs':    await sendLogs(interaction); return true;
    case 'op_digest':  await sendDigest(interaction); return true;
    case 'op_panels':  await refreshPanels(interaction, client); return true;
    case 'op_cmds': {
      const nonce = remember({ kind: 'commands', cap: 'commands', userId: uid });
      await interaction.reply({ embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Re-register slash commands?').setDescription('Wipes every global and per-server command, then registers the current set again. Commands can be missing for a short moment.')], components: [confirmRow(nonce, 'Re-register')], flags: ephemeral });
      return true;
    }
    case 'op_backup': {
      await interaction.deferUpdate();
      const res = await require('./backup').run(client);
      audit({ action: 'Backup requested', actor: interaction.user, details: res.ok ? 'sent' : res.error });
      await show(interaction, viewControl(res.ok ? `The backup was sent to your DMs.${res.leftOut?.length ? ` To fit Discord's size limit it leaves out: ${res.leftOut.join(', ')}.` : ''}` : `The backup failed: ${res.error}`));
      return true;
    }
    case 'mt_toggle': {
      if (globalConfig.isMaintenance()) {
        globalConfig.update(s => { s.maintenance = { enabled: false, message: '', since: null, by: interaction.user.tag }; });
        audit({ action: 'Maintenance mode OFF', actor: interaction.user });
        await show(interaction, viewControl('Maintenance mode is off.'));
      } else await interaction.showModal(maintenanceModal());
      return true;
    }
    case 'ft': {
      const feature = parts[2];
      if (!FEATURES[feature]) return true;
      const now = globalConfig.featureEnabled(feature);
      globalConfig.update(s => { s.features[feature] = !now; });
      audit({ action: `Feature ${!now ? 'enabled' : 'disabled'}: ${feature}`, actor: interaction.user });
      await show(interaction, viewControl());
      return true;
    }
    case 'blk_add':    await interaction.showModal(blockModal()); return true;
    case 'blk_rmview': await show(interaction, viewUnblock()); return true;
    case 'st_new':     await show(interaction, viewStatusNew()); return true;
    case 'st_packs':   await show(interaction, await viewStatusPacks(client)); return true;
    case 'st_shuffle': { const on = !presence.settings().shuffle; presence.setShuffle(on); audit({ action: 'Status shuffle changed', actor: interaction.user, details: on ? 'on' : 'off' }); presence.refresh(client); await show(interaction, viewStatus(client, `Shuffle is ${on ? 'on' : 'off'}.`)); return true; }
    case 'st_text':    await interaction.showModal(statusTextModal(`owner:st_addmodal:${parts[2]}`, 'New status')); return true;
    case 'st_edit': {
      const e = presence.list().find(x => x.id === parts[2]);
      if (!e) { await show(interaction, viewStatus(client, 'That status no longer exists.')); return true; }
      await interaction.showModal(statusTextModal(`owner:st_editmodal:${e.id}`, 'Edit status', e.text));
      return true;
    }
    case 'st_mv': { presence.move(parts[2], Number(parts[3])); presence.refresh(client); await show(interaction, await viewStatusOne(client, parts[2])); return true; }
    case 'st_rm': {
      const res = presence.remove(parts[2]);
      if (res.ok) { audit({ action: 'Bot status removed', actor: interaction.user }); presence.refresh(client); }
      await show(interaction, viewStatus(client, res.ok ? 'Status removed.' : res.error));
      return true;
    }
    case 'st_reset': {
      presence.reset(); presence.refresh(client);
      audit({ action: 'Bot status reset to defaults', actor: interaction.user });
      await show(interaction, viewStatus(client, 'Back to the built-in statuses.'));
      return true;
    }
    case 'no': {
      pending.delete(parts[2]);
      await interaction.update({ content: 'Cancelled.', embeds: [], components: [] });
      return true;
    }
    case 'yes': return confirmed(interaction, client, parts[2]);
    default: return false;
  }
}

async function confirmed(interaction, client, nonce) {
  const p = pending.get(nonce);
  if (!p || p.expires < Date.now() || p.userId !== interaction.user.id) {
    await interaction.update({ content: 'That confirmation expired. Run it again.', embeds: [], components: [] });
    return true;
  }
  pending.delete(nonce);

  if (p.kind === 'leave' || p.kind === 'ban') {
    const guild = client.guilds.cache.get(p.guildId);
    const until = p.kind === 'ban' && p.lengthMs ? Date.now() + p.lengthMs : null;
    if (p.kind === 'ban') globalConfig.update(s => { s.blacklist.guilds[p.guildId] = { reason: p.reason, at: Date.now(), by: interaction.user.tag, ...(until ? { until } : {}) }; });
    audit({ action: p.kind === 'ban' ? (until ? 'Server blocked for a time' : 'Server blocked') : 'Left a server', actor: interaction.user, guild, details: `${p.guildId}${until ? `, until ${new Date(until).toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''}${p.reason ? ` — ${p.reason}` : ''}` });
    let note = '';
    try { await guild?.leave(); } catch (err) { note = ` (could not leave: ${err.message})`; }
    await interaction.update({ content: `${p.kind === 'ban' ? 'Blocked and left' : 'Left'} **${guild?.name || p.guildId}**.${note}`, embeds: [], components: [] });
    return true;
  }

  if (p.kind === 'commands') {
    await interaction.update({ content: 'Clearing and re-registering commands…', embeds: [], components: [] });
    try {
      const r = await runReregister(client, interaction.user);
      await interaction.editReply({ content: `Done. Registered **${r.count}** command(s): ${r.names}\nCleared per-server commands in ${r.cleared} server(s).` });
    } catch (err) {
      log('ERROR', 'Re-registering commands failed', { err });
      await interaction.editReply({ content: `Failed: ${err.message}` });
    }
    return true;
  }

  return false;
}

module.exports = { open, handleComponent, SECTIONS, GROUPS, _pending: pending, _views: { viewServer, viewGroup, viewAlertRules, viewAlertQuiet, viewStatusPacks, viewHome, viewServers, viewAlerts, viewStatus, viewControl, viewBlocks, viewAudit } };
