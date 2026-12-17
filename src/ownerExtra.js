/**
 * More /owner tools, kept apart from ownerHub.js: a closer look at one server, per-server look and feature locks,
 * usage numbers, a recent-errors list, and export or erase of one server's data.
 *
 * Everything here is bot-owner only (the ids start with `owner:x_`), and every change is written to the owner audit.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, AttachmentBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { monitorEventLoopDelay } = require('perf_hooks');
const globalConfig = require('./globalConfig');
const logLib = require('./logs');
const { getGuildConfig, deleteGuildConfig } = require('./guildConfig');
const { selectAll, selectOne } = require('./database');
const { log } = require('./logger');
const { audit } = require('./diagnostics');

const BLUE = 0x5865F2, RED = 0xED4245, GREEN = 0x57F287;
const FEATURES = require('./features').LOCKABLE.map(f => [f.key, f.label]);
const LOOKS = [null, 'auto', 'card', 'embed'];
const LOOK_TEXT = { auto: 'Smart (images, embeds when too long)', card: 'Always images', embed: 'Always embeds' };
const ephemeral = 64;

// How long the bot goes without being able to answer (event loop delay). Long gaps are what turn into "Unknown interaction".
const lag = monitorEventLoopDelay({ resolution: 20 });
lag.enable();

const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const n = (v) => Number(v || 0).toLocaleString('en-GB');
const ts = (t, f = 'R') => `<t:${Math.floor(t / 1000)}:${f}>`;

async function serverTools(guild, note) {
  const g = getGuildConfig(guild.id), cfg = globalConfig.get();
  const look = cfg.uiOverrides?.[guild.id] || null, locks = cfg.serverLocks?.[guild.id] || [];
  const logs = Object.entries(g.logChannels || {}).filter(([, v]) => v).map(([k, v]) => `${k} <#${v}>`);
  const count = async (table) => Number((await selectOne(`SELECT COUNT(*) AS n FROM ${table} WHERE guild_id = ?`, [guild.id]))?.n || 0);
  const lastVoice = (await selectOne('SELECT MAX(joined_at) AS t FROM vc_sessions WHERE guild_id = ?', [guild.id]))?.t;
  const sizeKb = Math.round(JSON.stringify(g).length / 1024 * 10) / 10;

  const embed = new EmbedBuilder().setColor(locks.length || look ? 0xFEE75C : BLUE).setTitle(`${guild.name}: server tools`)
    .setDescription(note || 'What this server has set up, and the owner-only controls for it.')
    .addFields(
      { name: 'Look', value: look ? `**Forced:** ${LOOK_TEXT[look]}` : `Server's own choice (${LOOK_TEXT[require('./ui/style').settings(guild.id).all || 'auto']})`, inline: true },
      { name: 'Log settings', value: logLib.locked(guild.id) ? (cfg.logLocks?.all ? '🔒 Locked for every server' : '🔒 Locked for this server') : 'Open: staff can change them', inline: true },
      { name: 'Locked off here', value: locks.length ? locks.map(k => FEATURES.find(f => f[0] === k)?.[1] || k).join('\n') : 'Nothing', inline: true },
      { name: 'Settings size', value: `${sizeKb} KB`, inline: true },
      { name: 'Logs', value: logs.join('\n') || 'No log channels set', inline: false },
      { name: 'Stored here', value: [`${await count('vc_sessions')} voice sessions`, `${await count('mod_cases')} moderation cases`, `${await count('streamer_subscriptions')} streamer alerts`, `${await count('game_subscriptions')} game alerts`, `${await count('activity')} activity rows`].join('\n'), inline: true },
      { name: 'Last voice activity', value: lastVoice ? ts(lastVoice) : 'None yet', inline: true },
      { name: 'Panel', value: g.panelMessageId ? `posted in <#${g.panelChannelId}>` : 'not posted', inline: true },
    );
  // a menu holds 25 options at most, so the features are split over as many menus as it takes (x_lock is the first, x_lock2 the second)
  const lockMenus = [FEATURES.slice(0, 25), FEATURES.slice(25, 50)].filter(part => part.length).map((part, n) => new StringSelectMenuBuilder()
    .setCustomId(`owner:${n ? 'x_lock2' : 'x_lock'}:${guild.id}`).setPlaceholder(n ? 'Lock more features off for this server…' : 'Lock features off for this server…').setMinValues(0).setMaxValues(part.length)
    .addOptions(part.map(([k, label]) => ({ label, value: k, default: locks.includes(k), description: locks.includes(k) ? 'Locked off here' : 'Allowed' }))));
  return { embeds: [embed], components: [
    ...lockMenus.map(m => row(m)),
    row(btn(`owner:x_look:${guild.id}`, `Format: ${look ? { auto: 'Smart', card: 'Images', embed: 'Embeds' }[look] : 'server choice'}`, ButtonStyle.Primary),
      btn(`owner:x_export:${guild.id}`, 'Export data'), btn(`owner:x_erase:${guild.id}`, 'Erase data…', ButtonStyle.Danger), btn(`owner:rp_srv:${guild.id}`, 'Back to the server')),
    row(btn(`owner:x_loglock:${guild.id}`, cfg.logLocks?.guilds?.[guild.id] ? 'Unlock log settings here' : 'Lock log settings here', cfg.logLocks?.guilds?.[guild.id] ? ButtonStyle.Success : ButtonStyle.Secondary),
      btn(`owner:x_loglockall:${guild.id}`, cfg.logLocks?.all ? 'Unlock log settings everywhere' : 'Lock log settings everywhere', cfg.logLocks?.all ? ButtonStyle.Success : ButtonStyle.Secondary)),
  ] };
}

/** Everything saved for one server, as one JSON file (webhook and token fields are blanked). */
async function exportServer(guild) {
  const { GUILD_TABLES } = require('./retention');
  const redact = (k, v) => (/token|secret|webhook|password/i.test(k) ? '[hidden]' : v);
  const data = { exportedAt: new Date().toISOString(), server: { id: guild.id, name: guild.name }, settings: getGuildConfig(guild.id), tables: {} };
  for (const t of GUILD_TABLES) data.tables[t] = await selectAll(`SELECT * FROM ${t} WHERE guild_id = ? LIMIT 10000`, [guild.id]);
  return Buffer.from(JSON.stringify(data, redact, 2));
}

const days = (v) => `${v} ${v === 1 ? 'day' : 'days'}`;
const dayName = (n) => new Date(n * 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const ui = require('./ownerUi');
ui.helpFor('tools', 'Small jobs for the bot owner. Stat check shows how one member\'s voice days and streaks add up, to check a number. Test update sources reads the newest post from every game source. Switch commands off turns slash commands off for everyone. Re-register commands wipes and re-creates them; use it if one looks out of date.\n\nSave data now writes everything to the database straight away. Back up now sends a backup to your DMs. Erase a member removes what is stored about one person, in every server or one.');
ui.helpFor('health', 'How responsive the bot is right now: typical and worst delays, the longest freeze, the database, memory and the Discord ping. Delays are measured since this was last opened or the bot restarted.\n\nMeasure again takes a fresh reading. Recent errors lists what went wrong lately.\n\nFreeze history lists every moment the bot could not answer for half a second or more, with what it was answering and which background job had just run. Restart history says why each start happened. Slowest shows which commands and buttons take longest. The Discloud button opens the host page (bot owner only).');
function backupLine(b) {
  if (!b?.lastAt && !b?.error) return 'weekly, none sent yet';
  const sent = b.lastAt ? `last sent ${ts(b.lastAt)} (${(b.size / 1048576).toFixed(1)} MB, ${b.scope})` : 'none sent yet';
  const cut = b.leftOut?.length ? `\nLeft out to fit Discord's size limit: ${b.leftOut.join(', ')}.` : '';
  const near = b.full >= 60 ? `\nIt is ${b.full}% of Discord's upload limit and will stop fitting as the bot grows.` : '';
  return `weekly, ${sent}${cut}${near}${b.error ? `\nThe last attempt failed: ${b.error}` : ''}`;
}
function toolsView(note) {
  return { embeds: [ui.screen({ section: 'Owner tools', title: 'Owner tools', note, intro: 'Small jobs for the bot owner.', fields: [
    ['Stat check', 'Look at how one member\'s voice days and streaks add up, to check a number.'],
    ['Test update sources', 'Reads the newest post from every game source (Steam, Minecraft, Riot, Fortnite) and shows what worked.'],
    ['Re-register commands', 'Wipes and re-creates the slash commands. Use it if one looks out of date.'],
    ['Back up now', `Sends a backup to your DMs. ${backupLine(globalConfig.get().backup)}`],
    ['Erase a member', 'Removes what is stored about one person, in every server or one.']] })],
  components: [row(btn('owner:x_stat', 'Stat check', ButtonStyle.Primary), btn('owner:x_src', 'Test update sources'), btn('owner:x_cmds', 'Switch commands off'), btn('owner:op_cmds', 'Re-register commands')),
    row(btn('owner:x_save', 'Save data now'), btn('owner:op_backup', 'Back up now'), btn('owner:mb_start', 'Erase a member…'), ui.helpButton('tools'), btn('owner:to:grp_control', 'Back'))] };
}

/** Commands the owner can switch off for everyone (the owner and bot admins can still use them). /owner and /setup can never be switched off. */
const KEEP_ON = ['owner', 'setup', 'help'];
/** Every command that can be switched off, in one fixed order. A menu holds 25 choices at most, so the list is cut into parts of 25. */
const commandNames = (client) => [...client.commands.keys()].filter(n => !KEEP_ON.includes(n)).sort();
const commandPart = (names, part) => names.slice(part * 25, part * 25 + 25);
function commandsView(client, note) {
  const off = globalConfig.get().disabledCommands || [];
  const names = commandNames(client);
  const embed = new EmbedBuilder().setColor(off.length ? 0xFEE75C : BLUE).setTitle('Switch commands off').setDescription([note,
    'A command you switch off answers "switched off for now" for everyone except you and bot admins. Use it if something is misbehaving and you want it quiet while you fix it.',
    '', off.length ? `**Off now:** ${off.map(n => `\`/${n}\``).join(' ')}` : '**Off now:** nothing'].filter(Boolean).join('\n'));
  const menus = [];
  for (let part = 0; part * 25 < names.length; part++) {
    const list = commandPart(names, part);
    menus.push(row(new StringSelectMenuBuilder().setCustomId(`owner:x_cmdset:${part}`).setPlaceholder(names.length > 25 ? `Commands ${list[0]} to ${list[list.length - 1]}…` : 'Choose the commands to switch off…').setMinValues(0).setMaxValues(list.length)
      .addOptions(list.map(n => ({ label: `/${n}`, value: n, default: off.includes(n) })))));
  }
  return { embeds: [embed], components: [...menus, row(btn('owner:x_tools', 'Back'))] };
}

const statModal = (guildId) => new ModalBuilder().setCustomId('owner:x_statgo').setTitle('Stat check').addComponents(
  row(new TextInputBuilder().setCustomId('guild').setLabel('Server ID').setStyle(TextInputStyle.Short).setRequired(true).setValue(String(guildId || '')).setMaxLength(25)),
  row(new TextInputBuilder().setCustomId('user').setLabel('Member ID').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(25)));

async function statCheckView(guildId, userId) {
  const db = require('./database');
  const info = await db.streakInfo(userId, guildId);
  const one = async (sql) => await db.selectOne(sql, [userId, guildId]) || {};
  const real = await one('SELECT COUNT(*) AS n, MIN(joined_at) AS first, MAX(joined_at) AS last, COALESCE(SUM(duration_ms), 0) AS ms FROM vc_sessions WHERE user_id = ? AND guild_id = ? AND COALESCE(summary, 0) = 0 AND duration_ms IS NOT NULL');
  const summaries = await one('SELECT COUNT(*) AS n, COALESCE(SUM(duration_ms), 0) AS ms FROM vc_sessions WHERE user_id = ? AND guild_id = ? AND summary = 1');
  const open = await one('SELECT COUNT(*) AS n FROM vc_sessions WHERE user_id = ? AND guild_id = ? AND left_at IS NULL');
  const streams = await one('SELECT COUNT(*) AS n, COALESCE(SUM(duration_ms), 0) AS ms FROM stream_sessions WHERE user_id = ? AND guild_id = ? AND duration_ms IS NOT NULL');
  const dur = require('./duration').duration;
  const resets = getGuildConfig(guildId).leaderboard?.yearlyReset;
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Stat check').setDescription(`<@${userId}> in server \`${guildId}\``)
    .addFields(
      { name: 'Sessions', value: `${n(real.n)} recorded\n${dur(Number(real.ms))} in total`, inline: true },
      { name: 'First and last', value: real.n ? `${dayName(Math.floor(real.first / 86_400_000))}\n${dayName(Math.floor(real.last / 86_400_000))}` : 'None', inline: true },
      { name: 'Days in voice', value: n(info.daysActive), inline: true },
      { name: 'Current streak', value: days(info.current), inline: true },
      { name: 'Longest streak', value: info.longest ? `${days(info.longest)}\n${dayName(info.from)} to ${dayName(info.to)}` : 'None', inline: true },
      { name: 'Streaming', value: `${n(streams.n)} ${streams.n === 1 ? 'stream' : 'streams'}\n${dur(Number(streams.ms))}`, inline: true },
      ...(summaries.n || open.n > 1 ? [{ name: 'Not counted for streaks', value: [summaries.n ? `${n(summaries.n)} imported ${summaries.n === 1 ? 'total' : 'totals'} (${dur(Number(summaries.ms))}) with no dates: they add time but no days` : null, open.n > 1 ? `${n(open.n)} unfinished sessions (only the current one counts)` : null].filter(Boolean).join('\n') || 'Nothing', inline: false }] : []),
      ...(resets ? [{ name: 'Yearly reset is on', value: 'Days before 1 January were deleted, so streaks start again each year.', inline: false }] : []),
    );
  return { embeds: [embed], components: [row(btn('owner:x_stat', 'Check someone else'), btn('owner:x_tools', 'Back'))] };
}

async function healthView(client, userId = null) {
  const db = require('./database'), c = require('./diagnostics').getCounters(), cfg = globalConfig.get();
  const mean = lag.mean / 1e6, p99 = lag.percentile(99) / 1e6, max = lag.max / 1e6;
  lag.reset();
  const t0 = Date.now(); let dbMs = null, dbOk = true;
  try { await db.selectOne('SELECT 1 AS ok', []); dbMs = Date.now() - t0; } catch { dbOk = false; }
  const dbSize = `${await db.sizeText().catch(() => 'unknown')}${db.name() === 'postgres' ? ' (PostgreSQL)' : ''}`;
  const restarts = (cfg.restarts || []).filter(t => Date.now() - t < 86_400_000).length;
  const today = require('./usageStats').summary(1);
  const backup = cfg.backup?.lastAt ? `${ts(cfg.backup.lastAt)}${cfg.backup.error ? ', last attempt failed' : ''}` : 'none sent yet';
  const problems = [];
  if (!dbOk) problems.push('The database did not answer');
  const warmingUp = process.uptime() < 900;   // the first minutes after a restart are busy (voice rejoin, caches), so they are not judged
  if (!warmingUp && max > 1000) problems.push('Long freezes, which cause "Unknown interaction" errors');
  else if (!warmingUp && p99 > 200) problems.push('Some slow moments');
  if (cfg.backup?.error) problems.push('The last backup failed');
  const hx = require('./healthExtra');
  const freezeNote = hx.freezeProblem(); if (freezeNote) problems.push(freezeNote);
  const backupNote = !cfg.backup?.error ? hx.backupProblem(cfg) : null; if (backupNote) problems.push(backupNote);
  const plan = await hx.plan().catch(() => null);
  const planNote = hx.planProblem(plan); if (planNote) problems.push(planNote);
  const dc = require('./system').discloudView();
  if (restarts >= 3) problems.push(`${restarts} restarts in the last day`);
  const approval = require('./approval').pendingList().length;
  if (approval) problems.push(`${approval} server${approval === 1 ? ' is' : 's are'} waiting for approval`);
  const embed = new EmbedBuilder().setColor(!dbOk || (!warmingUp && max > 1000) || hx.planUrgent(plan) ? RED : problems.length ? 0xFEE75C : GREEN).setTitle('Health')
    .setDescription(`${problems.length ? problems.map(p => `⚠️ ${p}`).join('\n') : '✅ Everything looks fine'}\n-# Delays are measured since the last time this was opened (or the last restart).${warmingUp ? '\n-# The bot started a few minutes ago, so slow moments right now are not counted as problems.' : ''}`)
    .addFields(
      { name: 'Typical delay', value: `${mean.toFixed(0)} ms`, inline: true },
      { name: 'Worst 1%', value: `${p99.toFixed(0)} ms`, inline: true },
      { name: 'Longest freeze', value: `${max.toFixed(0)} ms`, inline: true },
      { name: 'Database', value: `${dbSize}${dbMs === null ? ', not answering' : `, answers in ${dbMs} ms`}`, inline: true },
      { name: 'Memory', value: require('./system').formatMemory(), inline: true },
      { name: 'Discord ping', value: `${(client || require('./client')).ws?.ping ?? '?'} ms`, inline: true },
      { name: 'Servers', value: String((client || require('./client')).guilds?.cache?.size ?? '?'), inline: true },
      { name: 'Up for', value: `${Math.floor(process.uptime() / 3600)}h ${Math.floor(process.uptime() % 3600 / 60)}m`, inline: true },
      { name: 'Restarts in 24h', value: String(restarts), inline: true },
      { name: 'Last backup', value: backup, inline: true },
      { name: 'Today', value: `${today.total.commands} commands · ${today.total.errors} errors${today.avgMs === null ? '' : ` · ${today.avgMs} ms average answer`}`, inline: true },
      { name: 'Since restart', value: `${c.commands} commands · ${c.errors} errors · ${c.warnings} warnings`, inline: true },
      { name: 'Freezes (24 h)', value: (() => { const f = hx.bigFreezes(); return f.length ? `${f.length} of 1 s or more, worst ${hx.secs(Math.max(...f.map(x => x.ms)))}` : 'None of 1 s or more'; })(), inline: true },
      ...(dc.configured && dc.cpu ? [{ name: 'Host CPU', value: String(dc.cpu), inline: true }] : []),
      ...(dc.configured && dc.ssd ? [{ name: 'Host disk', value: String(dc.ssd), inline: true }] : []),
      ...(dc.configured && dc.net ? [{ name: 'Host network', value: dc.net, inline: true }] : []),
      ...(plan ? [{ name: 'Discloud plan', value: hx.planText(plan), inline: true }] : []),
    );
  return { embeds: [embed], components: [
    row(btn('owner:x_health', 'Measure again', ButtonStyle.Primary), btn('owner:x_errors', 'Recent errors'), ui.helpButton('health'), btn('owner:to:grp_monitor', 'Back')),
    row(btn('owner:x_health_freezes', 'Freeze history'), btn('owner:x_health_restarts', 'Restart history'), btn('owner:x_health_slow', 'Slowest')),
  ] };
}

/** Reads the newest post of every game source so a broken one shows up here, not in a server. */
async function sourcesView(results) {
  const embed = new EmbedBuilder().setColor(!results ? BLUE : results.some(r => !r.ok) ? RED : GREEN).setTitle('Update sources');
  if (!results) return { embeds: [embed.setDescription('Reads the newest post from every game source the bot offers and shows what worked. It takes up to half a minute and posts nothing.')], components: [row(btn('owner:x_srcgo', 'Run the test', ButtonStyle.Primary), btn('owner:x_tools', 'Back'))] };
  const lines = results.map(r => r.ok ? `✅ **${r.label}**: ${String(r.title).slice(0, 70)}${r.date ? ` · <t:${Math.floor(r.date / 1000)}:R>` : ''} · ${(r.ms / 1000).toFixed(1)}s` : `❌ **${r.label}**: ${String(r.error).slice(0, 150)}`);
  embed.setDescription(lines.join('\n').slice(0, 4000)).setFooter({ text: `${results.filter(r => r.ok).length} of ${results.length} worked. Sources marked beta read a news page, so they can break when the site changes.` });
  return { embeds: [embed], components: [row(btn('owner:x_srcgo', 'Run again', ButtonStyle.Primary), btn('owner:x_tools', 'Back'))] };
}
async function testSources() {
  const { SOURCES, fetchLatestFor } = require('./updates/sources');
  const jobs = [{ label: 'Steam (Counter-Strike 2)', source: 'steam', value: '730' }];
  for (const [source, s] of Object.entries(SOURCES)) for (const g of s.games || []) jobs.push({ label: `${s.label}${s.beta ? ' (beta)' : ''}: ${g.name}`, source, value: g.value });
  return Promise.all(jobs.map(async (j) => {
    const t0 = Date.now();
    try { const u = await Promise.race([fetchLatestFor(j.source, j.value, j.label), new Promise((_, no) => setTimeout(() => no(new Error('No answer in 30 seconds')), 30_000))]); return u ? { ...j, ok: true, title: u.title, date: u.date, ms: Date.now() - t0 } : { ...j, ok: false, error: 'It answered, but there is nothing posted yet', ms: Date.now() - t0 }; }
    catch (err) { return { ...j, ok: false, error: err.message, ms: Date.now() - t0 }; }
  }));
}

const PERIODS = [7, 30, 90, 365];
const periodText = (d) => d === 365 ? 'year' : `${d} days`;
const pct = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`;

function usageView(days = 30, client = null, note) {
  days = PERIODS.includes(Number(days)) ? Number(days) : 30;
  const usage = require('./usageStats'), u = usage.summary(days), d = require('./diagnostics');
  const bars = '▁▂▃▄▅▆▇█';
  let points = u.perDay.map(x => x.uses);
  if (points.length > 60) { const step = Math.ceil(points.length / 60); points = Array.from({ length: Math.ceil(points.length / step) }, (_, i) => points.slice(i * step, (i + 1) * step).reduce((a, v) => a + v, 0)); }
  const max = Math.max(1, ...points), spark = points.map(x => bars[Math.min(7, Math.round(x / max * 7))]).join('');
  const uses = u.total.commands + u.total.buttons;
  const names = client ? [...client.commands.keys()] : [];
  const never = client ? usage.neverUsed(names, days) : [];
  const nameOf = (id) => client?.guilds?.cache?.get(id)?.name || `Server ${id}`;
  const f = (name, value, inline = false) => ({ name, value: String(value).slice(0, 1020) || '-', inline });
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Usage, last ${periodText(days)}`)
    .setDescription([note, `\`${spark}\`\n-# Oldest on the left, today on the right. Counts only: never who, never what was said.`].filter(Boolean).join('\n'))
    .addFields(
      f('Commands', u.total.commands, true), f('Button and menu uses', u.total.buttons, true), f('Compared with before', u.trend === null ? 'nothing to compare yet' : `${pct(u.trend)} on the ${periodText(days)} before`, true),
      f('Errors', `${u.total.errors} (${uses ? (u.errorRate * 100).toFixed(2) : '0'}% of uses)`, true),
      f('Answer time', u.avgMs === null ? 'no commands yet' : `${u.avgMs} ms on average, slowest ${u.maxMs} ms`, true),
      f('Kept for', `${usage.retentionDays()} days${u.first ? `, since ${u.first}` : ''}`, true),
      f('Most used commands', u.top.length ? u.top.map(([n, v], i) => `${i + 1}. \`/${n}\` · ${v}`).join('\n') : 'None yet'),
      f('Features in use', u.features.length ? u.features.map(([k, v]) => `${require('./features').label(k)} · ${v}`).join('\n') : 'None yet', true),
      f('Busiest servers', u.guilds.length ? u.guilds.slice(0, 6).map(([id, v]) => `${nameOf(id)} · ${v}`).join('\n') : 'None yet', true),
      ...(client ? [f('Commands nobody used', never.length ? never.map(n => `/${n}`).join(' ') : 'Every command was used')] : []),
      f('Since the last restart', (() => { const c = d.getCounters(); return `${c.commands} commands · ${c.buttons} buttons · ${c.errors} errors · ${c.warnings} warnings`; })()),
    );
  const periods = row(...PERIODS.map(p => btn(`owner:x_stats:${p}`, p === 365 ? 'Year' : `${p} days`, p === days ? ButtonStyle.Primary : ButtonStyle.Secondary)));
  const keep = new StringSelectMenuBuilder().setCustomId(`owner:x_ret:${days}`).setPlaceholder(`How long to keep usage numbers: ${usage.retentionDays()} days`)
    .addOptions(usage.RETENTION_CHOICES.map(n => ({ label: n === 365 ? '12 months' : n === 730 ? '2 years' : `${n} days`, value: String(n), default: n === usage.retentionDays() })));
  return { embeds: [embed], components: [periods, row(keep), row(btn('owner:x_errors:usage', 'Recent errors', ButtonStyle.Primary), btn(`owner:x_stats:${days}:again`, 'Refresh'), btn('owner:to:grp_monitor', 'Back'))] };
}

/** One list screen under Health: a title, the lines (or a sentence when there are none), and a way back. */
function healthList(title, lines, empty, footer) {
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(title).setDescription(lines.length ? lines.join('\n\n').slice(0, 3900) : empty);
  if (footer) embed.setFooter({ text: footer });
  return { embeds: [embed], components: [row(btn('owner:x_health', 'Back to Health', ButtonStyle.Primary), btn('owner:x_errors', 'Recent errors'))] };
}
const freezeView = () => {
  const hx = require('./healthExtra');
  return healthList('Freeze history', hx.freezeLines(), 'No freeze of half a second or more has been recorded yet.',
    'A freeze is a moment when the bot could not run anything, so no click was answered. The last 30 are kept, also across restarts.');
};
const restartView = () => healthList('Restart history', require('./healthExtra').restartLines(), 'No start has been recorded yet.',
  'Discloud cannot tell a restart, a stop and a new deploy apart, so they are shown as one. The last 30 are kept.');
const slowView = () => {
  const hx = require('./healthExtra'), jobs = hx.jobLines();
  return healthList('Slowest answers', [...hx.slowLines(), ...(jobs.length ? [`**Background jobs**\n${jobs.join('\n')}`] : [])], 'Nothing has been answered often enough yet. A command or button needs at least 3 answers to be listed.',
    'Since the last restart. Only the kind of command or button is kept, never who pressed it.');
};

function errorsView(from) {
  const list = require('./diagnostics').getRecentErrors();
  const embed = new EmbedBuilder().setColor(list.length ? RED : GREEN).setTitle('Recent errors')
    .setDescription(list.length ? list.slice(0, 12).map(e => `${ts(e.at)} ${String(e.text).replace(/\s+/g, ' ').slice(0, 160)}`).join('\n') : 'No errors since the last restart.')
    .setFooter({ text: 'The last 25 are kept in memory and cleared on restart. The full detail is in the console logs.' });
  return { embeds: [embed], components: [row(from === 'usage' ? btn('owner:x_stats:30', 'Back to usage', ButtonStyle.Primary) : btn('owner:x_health', 'Back to Health', ButtonStyle.Primary), btn('owner:op_logs', 'Console logs'), btn('owner:home', 'Home'))] };
}

async function handle(interaction, client) {
  const parts = interaction.customId.split(':'), action = parts[1], gid = parts[2];
  const by = interaction.user;
  const guild = gid ? (client || interaction.client).guilds.cache.get(gid) : null;
  const needsGuild = ['x_srv', 'x_lock', 'x_lock2', 'x_look', 'x_export', 'x_erase', 'x_erase_yes', 'x_loglock', 'x_loglockall'].includes(action);
  if (needsGuild && !guild) { await interaction.reply({ content: 'I am not in that server any more.', flags: ephemeral }); return true; }

  switch (action) {
    case 'x_srv': await interaction.update(await serverTools(guild)); return true;
    case 'x_tools': await interaction.update(toolsView()); return true;
    case 'x_stat': await interaction.showModal(statModal(interaction.guildId)); return true;
    case 'x_statgo': {
      const g = interaction.fields.getTextInputValue('guild').trim(), u = interaction.fields.getTextInputValue('user').trim();
      if (!/^\d{15,25}$/.test(g) || !/^\d{15,25}$/.test(u)) { await interaction.update(toolsView('Those need to be the numeric IDs.')); return true; }
      await interaction.update(await statCheckView(g, u)); return true;
    }
    case 'x_cmds': await interaction.update(commandsView(client || interaction.client)); return true;
    case 'x_cmdset': {
      // each menu holds one part of the list, so only that part is replaced and the commands in the other parts stay as they were
      const c = client || interaction.client, mine = commandPart(commandNames(c), Number(gid) || 0);
      const chosen = [...(globalConfig.get().disabledCommands || []).filter(n => !mine.includes(n) && c.commands.has(n) && !KEEP_ON.includes(n)), ...interaction.values.filter(v => mine.includes(v))];
      globalConfig.update(s => { s.disabledCommands = chosen; });
      audit({ action: 'Owner: commands switched off', actor: by, details: chosen.join(', ') || 'none' });
      await interaction.update(commandsView(c, chosen.length ? 'Saved.' : 'Everything is switched on again.')); return true;
    }
    case 'x_save': {
      await require('./database').flush();
      audit({ action: 'Owner: data saved now', actor: by });
      await interaction.update(toolsView('Everything is written to disk.')); return true;
    }
    case 'x_src': await interaction.update(await sourcesView()); return true;
    case 'x_srcgo': await interaction.deferUpdate(); await interaction.editReply(await sourcesView(await testSources())); return true;
    case 'x_health': await interaction.deferUpdate(); await interaction.editReply(await healthView(client || interaction.client, by.id)); return true;
    case 'x_health_freezes': await interaction.update(freezeView()); return true;
    case 'x_health_restarts': await interaction.update(restartView()); return true;
    case 'x_health_slow': await interaction.update(slowView()); return true;
    case 'x_stats': await interaction.update(usageView(parts[2], client || interaction.client)); return true;
    case 'x_ret': {
      const n = Number(interaction.values?.[0]);
      if (require('./usageStats').setRetention(n)) audit({ action: 'Usage numbers kept', actor: by, details: `${n} days` });
      await interaction.update(usageView(parts[2], client || interaction.client, require('./usageStats').retentionDays() === n ? `Usage numbers are now kept for ${n} days.` : null)); return true;
    }
    case 'x_errors': await interaction.update(errorsView(parts[2])); return true;
    case 'x_look': {
      const cur = globalConfig.get().uiOverrides?.[guild.id] || null, next = LOOKS[(LOOKS.indexOf(cur) + 1) % LOOKS.length];
      globalConfig.update(s => { s.uiOverrides = s.uiOverrides || {}; if (next) s.uiOverrides[guild.id] = next; else delete s.uiOverrides[guild.id]; });
      audit({ action: 'Owner: server look', actor: by, details: `${guild.name}: ${next || 'server choice'}` });
      await interaction.update(await serverTools(guild, next ? `Look forced to **${LOOK_TEXT[next]}** for this server.` : 'This server chooses its own look again.')); return true;
    }
    case 'x_lock':
    case 'x_lock2': {
      // each menu only speaks for its own features: what is locked from the other menu stays as it was
      const mine = (action === 'x_lock2' ? FEATURES.slice(25) : FEATURES.slice(0, 25)).map(f => f[0]);
      const kept = (globalConfig.get().serverLocks?.[guild.id] || []).filter(k => !mine.includes(k) && FEATURES.some(f => f[0] === k));
      const chosen = [...kept, ...interaction.values.filter(v => mine.includes(v))];
      globalConfig.update(s => { s.serverLocks = s.serverLocks || {}; if (chosen.length) s.serverLocks[guild.id] = chosen; else delete s.serverLocks[guild.id]; });
      audit({ action: 'Owner: server locks', actor: by, details: `${guild.name}: ${chosen.join(', ') || 'none'}` });
      await interaction.update(await serverTools(guild, chosen.length ? 'Saved. Those features are off for this server only.' : 'Nothing is locked for this server.')); return true;
    }
    case 'x_loglock': {
      const now = !globalConfig.get().logLocks?.guilds?.[guild.id];
      globalConfig.update(s => { s.logLocks = s.logLocks || { all: false, guilds: {} }; s.logLocks.guilds = s.logLocks.guilds || {}; if (now) s.logLocks.guilds[guild.id] = true; else delete s.logLocks.guilds[guild.id]; });
      audit({ action: 'Owner: log settings lock', actor: by, details: `${guild.name}: ${now ? 'locked' : 'unlocked'}` });
      await interaction.update(await serverTools(guild, now ? 'The log settings are locked for this server. Its staff can look but not change them. Logging carries on as set.' : 'The log settings are open to this server\'s staff again.')); return true;
    }
    case 'x_loglockall': {
      const now = !globalConfig.get().logLocks?.all;
      globalConfig.update(s => { s.logLocks = s.logLocks || { all: false, guilds: {} }; s.logLocks.all = now; });
      audit({ action: 'Owner: log settings lock, every server', actor: by, details: now ? 'locked' : 'unlocked' });
      await interaction.update(await serverTools(guild, now ? 'The log settings are locked for every server.' : 'The log settings are no longer locked everywhere. Servers locked one by one stay locked.')); return true;
    }
    case 'x_export': {
      await interaction.deferReply({ flags: ephemeral });
      await interaction.editReply({ content: `Everything saved for **${guild.name}**.`, files: [new AttachmentBuilder(await exportServer(guild), { name: `${guild.name.replace(/[^\w-]+/g, '_')}-data.json` })] });
      audit({ action: 'Owner: exported server data', actor: by, details: guild.name }); return true;
    }
    case 'x_erase': {
      await interaction.reply({ flags: ephemeral, embeds: [new EmbedBuilder().setColor(RED).setTitle(`Erase everything saved for ${guild.name}?`)
        .setDescription('This deletes the server\'s settings and every voice session, case, alert, activity row and stored message for it. The bot stays in the server, and this cannot be undone. Export first if you may need it.')],
      components: [row(btn(`owner:x_erase_yes:${guild.id}`, 'Erase it all', ButtonStyle.Danger), btn(`owner:x_srv:${guild.id}`, 'Cancel'))] }); return true;
    }
    case 'x_erase_yes': {
      await require('./retention').purgeGuild(guild.id); deleteGuildConfig(guild.id);
      globalConfig.update(s => { delete s.serverLocks?.[guild.id]; delete s.uiOverrides?.[guild.id]; });
      audit({ action: 'Owner: erased server data', actor: by, details: guild.name }); log('AUDIT', 'Server data erased by the owner', { guild: guild.name });
      await interaction.update({ embeds: [new EmbedBuilder().setColor(GREEN).setTitle('Erased').setDescription(`Everything saved for **${guild.name}** is gone.`)], components: [] }); return true;
    }
    default: return false;
  }
}

module.exports = { commandsView, toolsView, statCheckView, healthView, sourcesView, testSources, handle, serverTools, usageView, errorsView, exportServer, freezeView, restartView, slowView };
