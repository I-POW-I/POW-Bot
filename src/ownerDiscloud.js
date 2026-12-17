/**
 * /owner > Discloud: the host the bot runs on. Bot owner only (every id starts with `owner:dc_`).
 *
 *   status and plan      what Discloud reports: online, memory, CPU, disk, network, plan and days left
 *   controls             restart (the existing restart flow), stop, change RAM
 *   backups              a link to Discloud's own backup of the app's code, and its snapshots
 *   database             the managed PostgreSQL database: status, start, restart, stop, RAM, backups, logs
 *   terminal             one command inside the container, after a confirm screen showing exactly what will run
 *   variables            which variables are set, by name only; a value is never shown
 *   deploy               the version that is live, since when, and whether its release notes were posted
 *
 * Nothing here is shown to anyone but the bot owner, and every change or command is written to Recent changes.
 * Anything that comes back from Discloud or from a command passes through errorAlerts.redact() first, which removes tokens,
 * the database address and other secret variables.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, EmbedBuilder } = require('discord.js');
const crypto = require('crypto');
const discloud = require('./discloud');
const system = require('./system');
const globalConfig = require('./globalConfig');
const ui = require('./ownerUi');
const { audit } = require('./diagnostics');
const { isOwner } = require('./permissions');
const { log } = require('./logger');

const ephemeral = 64;
const row = (...c) => new ActionRowBuilder().addComponents(...c.filter(Boolean));
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const ts = (t, f = 'R') => `<t:${Math.floor(t / 1000)}:${f}>`;
const clip = (text, n) => (String(text).length > n ? `${String(text).slice(0, n - 1)}…` : String(text));
const scrub = (text) => { try { return require('./errorAlerts').redact(String(text ?? '')); } catch { return '[could not check this text for secrets, so it is not shown]'; } };
const code = (text, n = 1500) => `\`\`\`\n${clip(scrub(text).replace(/```/g, "'''"), n)}\n\`\`\``;
const when = (v) => { const t = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(t) ? ts(t) : '—'; };
const bytes = (n) => (n === null || n === undefined || n === '' ? '' : Number(n) > 1048576 ? ` · ${(Number(n) / 1048576).toFixed(1)} MB` : Number.isFinite(Number(n)) ? ` · ${Math.max(1, Math.round(Number(n) / 1024))} KB` : '');
const PROBLEM_LINK = 'Anyone with this link can download it, so do not share it.';

ui.helpFor('discloud', 'The host the bot runs on. It shows what Discloud reports (memory, CPU, disk, plan and days left) and lets you restart or stop the bot, change its RAM, get a link to Discloud\'s own backup, work with the database, and run one command inside the container.\n\nThe terminal always shows you the exact command and asks first. Stop takes the bot offline and it can only be started again from Discloud itself.\n\nNothing secret is ever shown: variables are listed by name only, and command output has tokens and the database address removed.');

// ---- confirmations: a button press must come from the same person, within 5 minutes, and works once
const TTL = 5 * 60_000;
const pending = new Map();
function remember(data) {
  const now = Date.now();
  for (const [k, v] of pending) if (now - v.at > TTL) pending.delete(k);
  const nonce = crypto.randomBytes(5).toString('hex');
  pending.set(nonce, { ...data, at: now });
  return nonce;
}
function take(nonce, userId) {
  const p = pending.get(nonce);
  if (!p || p.userId !== userId || Date.now() - p.at > TTL) return null;
  pending.delete(nonce);
  return p;
}

const failed = (err) => `That did not work: ${scrub(err?.message || err)}`;
const notConfigured = () => ({ embeds: [ui.screen({ section: 'Discloud', title: 'Discloud is not connected', state: 'setup',
  intro: 'To use this page the bot needs your Discloud API token and the app\'s ID. Add them as variables on Discloud (not in GitHub):',
  fields: [['DISCLOUD_TOKEN', 'Your API token, from the Discloud dashboard.'], ['DISCLOUD_APP_ID', 'The app\'s ID. Optional when the discloud.config file has an `ID=` line.'], ['DISCLOUD_DB_ID', 'Optional. The database\'s ID, when you have more than one.']] })],
components: [row(btn('owner:to:grp_control', 'Back'))] });

async function viewHome(note) {
  if (!discloud.isConfigured()) return notConfigured();
  await system.getSnapshot({ force: true }).catch(() => null);
  const dc = system.discloudView(), hx = require('./healthExtra'), plan = await hx.plan().catch(() => null);
  const planNote = hx.planProblem(plan);
  const fields = [
    ['Online', dc.online === null ? 'unknown' : dc.online ? '✅ Yes' : '⛔ No'],
    ['Memory', system.formatMemory()],
    ['CPU', dc.cpu ?? 'unknown'], ['Disk', dc.ssd ?? 'unknown'], ['Network', dc.net ?? 'unknown'],
    ['Started', dc.startedAt ? when(dc.startedAt) : 'unknown'], ['Last restart', dc.lastRestart ? when(dc.lastRestart) : 'unknown'],
    ['Killed for RAM', dc.ramKilled === null ? 'unknown' : dc.ramKilled ? `⚠️ Yes${dc.exitCode !== null ? ` (exit code ${dc.exitCode})` : ''}` : 'No'],
    ['Plan', plan ? hx.planText(plan) : 'unknown'],
    ['RAM on the plan', plan?.ramTotalMb ? `${Math.round(plan.ramUsedMb || 0)} of ${Math.round(plan.ramTotalMb)} MB handed out${plan.apps !== null ? ` · ${plan.apps} app${plan.apps === 1 ? '' : 's'}` : ''}` : 'unknown'],
  ];
  if (dc.error) fields.push(['Last problem reaching Discloud', scrub(dc.error)]);
  const embed = ui.screen({ section: 'Discloud', title: 'Discloud', inline: true, fields, note: [note, planNote ? `⚠️ ${planNote}` : null].filter(Boolean).join('\n') || null,
    footer: 'These numbers come from Discloud and are refreshed when you open or refresh this page.' });
  embed.setColor(planNote && hx.planUrgent(plan) ? ui.RED : dc.ramKilled ? ui.AMBER : ui.BLUE);
  return { embeds: [embed], components: [
    row(btn('owner:dc_open', 'Refresh', ButtonStyle.Primary), btn('owner:op_restart', 'Restart the bot', ButtonStyle.Danger), btn('owner:dc_stop', 'Stop', ButtonStyle.Danger), btn('owner:dc_ram', 'Change RAM')),
    row(btn('owner:dc_backup', 'Code backup link'), btn('owner:dc_snaps', 'Snapshots'), btn('owner:dc_db', 'Database'), btn('owner:dc_deploy', 'Deploy')),
    row(btn('owner:dc_term', 'Terminal'), btn('owner:dc_env', 'Variables'), ui.helpButton('discloud'), btn('owner:to:grp_control', 'Back')),
  ] };
}

const backRow = (...extra) => row(...extra, btn('owner:dc_open', 'Back to Discloud', ButtonStyle.Primary));

function confirmView({ title, text, yesLabel, nonce, fields = [], danger = true }) {
  const e = new EmbedBuilder().setColor(danger ? ui.RED : ui.AMBER).setAuthor({ name: 'Owner · Discloud' }).setTitle(title).setDescription(text);
  if (fields.length) e.addFields(fields.map(([name, value]) => ({ name, value: clip(value, 1024) })));
  return { embeds: [e], components: [row(btn(`owner:dc_yes:${nonce}`, yesLabel, danger ? ButtonStyle.Danger : ButtonStyle.Primary), btn('owner:dc_open', 'Cancel'))] };
}
const done = (title, text, ...extra) => ({ embeds: [ui.screen({ section: 'Discloud', title, intro: text })], components: [backRow(...extra)] });

// ---- RAM
const ramModal = (current) => new ModalBuilder().setCustomId('owner:dc_ramgo').setTitle('Change the app\'s RAM').addComponents(row(
  new TextInputBuilder().setCustomId('mb').setLabel('New RAM in MB (at least 100)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(6).setPlaceholder(current ? `Now ${Math.round(current)}` : '512')));

// ---- terminal
const termModal = () => new ModalBuilder().setCustomId('owner:dc_termgo').setTitle('Run a command').addComponents(row(
  new TextInputBuilder().setCustomId('cmd').setLabel('One command, run inside the container').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(500).setPlaceholder('ls -la')));
const RISKY = /\b(rm|rmdir|mv|dd|kill|pkill|killall|shutdown|reboot|halt|mkfs|chmod|chown|truncate|shred|drop|delete)\b|>|\|\s*sh\b|\bcurl\b.*\|/i;

// ---- variables, by name only
const VARIABLES = [
  ['BOT_TOKEN', 'The bot\'s login', true], ['CLIENT_ID', 'The bot\'s application ID', true], ['OWNER_IDS', 'Who the bot owner is', true], ['DATABASE_URL', 'The PostgreSQL database', true],
  ['DISCLOUD_TOKEN', 'This page and the memory watch', false, ['DISCLOUD_API_TOKEN']], ['DISCLOUD_APP_ID', 'This page and the memory watch', false],
  ['SUPPORT_GUILD_ID', 'The support server', false], ['SUPPORT_URL', 'The support link in messages', false], ['ADMIN_IDS', 'Bot admins', false],
  ['YOUTUBE_API_KEY', 'YouTube feeds and alerts', false], ['TWITCH_CLIENT_ID', 'Twitch alerts', false], ['TWITCH_CLIENT_SECRET', 'Twitch alerts', false],
  ['KICK_CLIENT_ID', 'Kick alerts', false], ['KICK_CLIENT_SECRET', 'Kick alerts', false], ['ERROR_ALERT_WEBHOOK_URL', 'Error alerts through a webhook', false],
];
const isSet = (name, alt = []) => [name, ...alt].some(n => String(process.env[n] || '').trim());
function viewVariables() {
  const lines = VARIABLES.map(([name, what, needed, alt]) => `${isSet(name, alt) ? '✅' : needed ? '❌' : '➖'} \`${name}\` · ${what}`);
  const missing = VARIABLES.filter(([n, , needed, alt]) => needed && !isSet(n, alt)).map(v => v[0]);
  return { embeds: [ui.screen({ section: 'Discloud', title: 'Variables', note: missing.length ? `❌ Missing: ${missing.join(', ')}` : '✅ Everything the bot needs is set.', intro: lines.join('\n'),
    footer: '✅ set · ❌ needed and missing · ➖ not set (only needed for the feature named). Values are never shown. Change them on Discloud.' })], components: [backRow()] };
}

// ---- deploy tracker
function viewDeploy() {
  const version = require('../package.json').version, notes = require('./releaseNotes');
  const release = notes.RELEASES.find(r => r.covers?.includes(version) || r.id === version) || null;
  const posted = release ? notes.postedAt(release.id) : 0;
  const dc = system.discloudView();
  const starts = require('./restartLog').list().slice(0, 3);
  const fields = [
    ['Live version', `\`${version}\``],
    ['Running since', ts(Date.now() - process.uptime() * 1000)],
    ['Discloud says it started', dc.startedAt ? when(dc.startedAt) : 'unknown'],
    ['What is in it', release ? [`${release.added.length} new`, `${release.improved.length} improved`, `${release.fixed.length} fixed`, ...(release.removed?.length ? [`${release.removed.length} removed`] : [])].join(' · ') : 'unknown'],
    ['Release notes', !release ? '⚠️ There are none for this version' : posted ? `✅ Posted ${ts(posted)}` : '⬜ Not posted yet'],
    ['Posts not sent yet', (() => { const n = notes.RELEASES.filter(r => !notes.postedAt(r.id)).length; return n ? `${n} release post${n === 1 ? '' : 's'}` : 'None'; })()],
    ['Recent starts', starts.length ? starts.map(r => `${ts(r.at)} · ${r.reason}`).join('\n') : 'None recorded yet'],
  ];
  return { embeds: [ui.screen({ section: 'Discloud', title: 'Deploy', fields })], components: [backRow(btn('owner:ann_rel', 'Release notes'), btn('owner:x_health_restarts', 'Restart history'))] };
}

// ---- snapshots and the code backup
async function viewSnapshots(note) {
  let list = [];
  try { list = await discloud.snapshots(); } catch (err) { note = note || failed(err); }
  const embed = ui.screen({ section: 'Discloud', title: 'Snapshots', note, intro: list.length ? list.slice(0, 10).map(v => `\`${v.version}\`${bytes(v.size)}`).join('\n') : 'No snapshots yet, or this plan does not keep them.',
    footer: 'A snapshot is Discloud\'s own saved copy of the app\'s code. Pick one to get a temporary download link.' });
  const menu = list.length ? [row(new StringSelectMenuBuilder().setCustomId('owner:dc_snaplink').setPlaceholder('Get a download link for…').addOptions(list.slice(0, 25).map(v => ({ label: String(v.version).slice(0, 100), value: String(v.version).slice(0, 100) }))))] : [];
  return { embeds: [embed], components: [...menu, backRow(btn('owner:dc_snapmake', 'Take a snapshot now', ButtonStyle.Primary), btn('owner:dc_snaps', 'Refresh'))] };
}

// ---- database
async function pickDatabase() {
  const fromEnv = String(process.env.DISCLOUD_DB_ID || '').trim();
  if (fromEnv) return { id: fromEnv, list: null };
  const list = await discloud.databases();
  const saved = globalConfig.get().discloudDbId;
  return { id: (list.find(d => d.id === saved) || list[0])?.id || null, list };
}
async function viewDatabase(note) {
  let picked;
  try { picked = await pickDatabase(); } catch (err) { return { embeds: [ui.screen({ section: 'Discloud', title: 'Database', note: failed(err) })], components: [backRow()] }; }
  if (!picked.id) return { embeds: [ui.screen({ section: 'Discloud', title: 'Database', intro: 'Discloud lists no database for this account. If yours has an ID, set `DISCLOUD_DB_ID` on Discloud.', note })], components: [backRow()] };
  let d = null;
  try { d = await discloud.database(picked.id); } catch (err) { note = note || failed(err); }
  const live = await require('./database').liveNumbers().catch(() => null);
  const fields = d ? [['Name', d.name || '—'], ['Status', d.status || 'unknown'], ['RAM', d.ramMb ? `${d.ramMb} MB` : 'unknown'], ['Engine', d.engine || live?.version || 'unknown'], ['ID', `\`${d.id}\``]] : [['ID', `\`${picked.id}\``]];
  if (live) {
    const p = live.pool;
    fields.push(['Connections used', live.connections != null ? `${live.connections} of ${live.max}` : 'unknown'],
      ['Bot connections', p ? `${p.open ?? '?'} open, ${p.idle ?? '?'} idle, ${p.waiting ?? 0} waiting` : 'unknown'],
      ['Reads from memory', live.cache != null ? `${live.cache}%` : 'unknown']);
    if (p) fields.push([`Queries since ${ts(p.since)}`, `${p.queries.toLocaleString('en-GB')}, average ${p.average} ms, slowest ${p.slowestMs} ms\n${p.waited} had to wait for a free connection · ${p.opened} new connections (slowest ${p.slowestConnectMs} ms) · ${p.retries} retried`]);
  }
  const menu = picked.list && picked.list.length > 1 ? [row(new StringSelectMenuBuilder().setCustomId('owner:dc_dbpick').setPlaceholder('Use another database…').addOptions(picked.list.slice(0, 25).map(x => ({ label: String(x.name || x.id).slice(0, 100), value: x.id, description: String(x.status || '').slice(0, 100) || undefined, default: x.id === picked.id }))))] : [];
  return { embeds: [ui.screen({ section: 'Discloud', title: 'Database', inline: true, fields, note, footer: 'Discloud also makes its own backup of the database every day and keeps about 7 (Diamond). Restoring one creates a new database, so it is done on Discloud, never from here.' })],
    components: [...menu,
      row(btn('owner:dc_db', 'Refresh', ButtonStyle.Primary), btn('owner:dc_dbmake', 'Back up now'), btn('owner:dc_dbbk', 'Backups'), btn('owner:dc_dblogs', 'Logs'), btn('owner:dc_dbram', 'RAM')),
      row(btn('owner:dc_dbstart', 'Start'), btn('owner:dc_dbrestart', 'Restart', ButtonStyle.Danger), btn('owner:dc_dbstop', 'Stop', ButtonStyle.Danger), btn('owner:dc_open', 'Back to Discloud'))] };
}
async function viewDbBackups(note) {
  const { id } = await pickDatabase();
  let list = [];
  try { list = await discloud.databaseBackups(id); } catch (err) { note = note || failed(err); }
  const menu = list.length ? [row(new StringSelectMenuBuilder().setCustomId('owner:dc_dblink').setPlaceholder('Get a download link for…').addOptions(list.slice(0, 25).map(b => ({ label: `${b.at ? new Date(b.at).toISOString().slice(0, 16).replace('T', ' ') : b.id}`.slice(0, 100), value: b.id.slice(0, 100), description: bytes(b.size).replace(' · ', '').slice(0, 100) || undefined }))))] : [];
  return { embeds: [ui.screen({ section: 'Discloud', title: 'Database backups', note, intro: list.length ? `${list.length} found. Pick one for a temporary download link (1 day).` : 'No backups found.' })], components: [...menu, row(btn('owner:dc_dbmake', 'Back up now', ButtonStyle.Primary), btn('owner:dc_db', 'Back to the database'))] };
}

// ---- the dispatcher
async function show(interaction, view) {
  if (interaction.deferred || interaction.replied) return interaction.editReply(view);
  if (interaction.isFromMessage?.() || interaction.isMessageComponent?.()) return interaction.update(view);
  return interaction.reply({ ...view, flags: ephemeral });
}
const say = (interaction, content) => (interaction.deferred || interaction.replied ? interaction.followUp({ content, flags: ephemeral }) : interaction.reply({ content, flags: ephemeral }));

async function handle(interaction, client) {
  const uid = interaction.user.id, parts = interaction.customId.split(':'), action = parts[1];
  if (!isOwner(uid)) { await say(interaction, 'Only the bot owner can use this.'); return true; }
  const by = interaction.user;
  const needsApi = !['dc_open', 'dc_no', 'dc_env', 'dc_deploy'].includes(action);
  if (needsApi && !discloud.isConfigured()) { await show(interaction, notConfigured()); return true; }

  try {
    switch (action) {
      case 'dc_open': await interaction.deferUpdate(); await show(interaction, await viewHome()); return true;
      case 'dc_env': await show(interaction, viewVariables()); return true;
      case 'dc_deploy': await show(interaction, viewDeploy()); return true;

      case 'dc_stop': {
        const nonce = remember({ kind: 'stop', userId: uid });
        await show(interaction, confirmView({ title: 'Stop the bot?', nonce, yesLabel: 'Stop the bot',
          text: 'The bot goes offline for everyone, in every server. **It cannot start itself again.** You have to start it from the Discloud dashboard or the Discloud bot. Data is saved first.' }));
        return true;
      }
      case 'dc_ram': { await interaction.showModal(ramModal(system.discloudView().allocatedMb)); return true; }
      case 'dc_ramgo': {
        await interaction.deferUpdate();
        const mb = Number(String(interaction.fields.getTextInputValue('mb')).trim());
        const plan = await require('./healthExtra').plan().catch(() => null);
        const max = plan?.ramTotalMb || 32000;
        if (!Number.isInteger(mb) || mb < 100 || mb > max) { await show(interaction, await viewHome(`RAM has to be a whole number from 100 to ${Math.round(max)} MB.`)); return true; }
        const nonce = remember({ kind: 'ram', userId: uid, mb });
        await show(interaction, confirmView({ title: `Change the RAM to ${mb} MB?`, nonce, yesLabel: `Set it to ${mb} MB`, danger: false,
          text: 'Discloud does not say whether this restarts the app, so expect the bot to restart. It cannot be above what your plan allows, and using more than it has gets the app stopped.',
          fields: [['Now', system.formatMemory()], ['On the plan', plan?.ramTotalMb ? `${Math.round(plan.ramUsedMb || 0)} of ${Math.round(plan.ramTotalMb)} MB handed out` : 'unknown']] }));
        return true;
      }

      case 'dc_backup': {
        await interaction.deferUpdate();
        const url = await discloud.backupLink();
        audit({ action: 'Discloud: code backup link made', actor: by });
        await show(interaction, done('Code backup', `Discloud made a copy of the app's code. ${PROBLEM_LINK}\n\n${url}`)); return true;
      }
      case 'dc_snaps': await interaction.deferUpdate(); await show(interaction, await viewSnapshots()); return true;
      case 'dc_snapmake': {
        await interaction.deferUpdate();
        const s = await discloud.takeSnapshot().catch(err => ({ error: err }));
        if (s.error) { await show(interaction, await viewSnapshots(failed(s.error))); return true; }
        audit({ action: 'Discloud: snapshot taken', actor: by, details: s.version ? String(s.version) : undefined });
        await show(interaction, await viewSnapshots(`Snapshot taken${s.version ? `: \`${s.version}\`` : ''}.`)); return true;
      }
      case 'dc_snaplink': {
        await interaction.deferUpdate();
        const url = await discloud.snapshotLink(interaction.values[0]);
        audit({ action: 'Discloud: snapshot link made', actor: by, details: interaction.values[0] });
        await show(interaction, done('Snapshot link', `\`${interaction.values[0]}\`. ${PROBLEM_LINK}\n\n${url}`, btn('owner:dc_snaps', 'Back to snapshots'))); return true;
      }

      case 'dc_db': await interaction.deferUpdate(); await show(interaction, await viewDatabase()); return true;
      case 'dc_dbpick': { globalConfig.update(s => { s.discloudDbId = interaction.values[0]; }); await interaction.deferUpdate(); await show(interaction, await viewDatabase('Switched.')); return true; }
      case 'dc_dbbk': await interaction.deferUpdate(); await show(interaction, await viewDbBackups()); return true;
      case 'dc_dbmake': {
        await interaction.deferUpdate();
        const { id } = await pickDatabase();
        await discloud.databaseBackup(id);
        audit({ action: 'Discloud: database backup made', actor: by });
        await show(interaction, await viewDbBackups('Backup started. It can take a moment to show in the list.')); return true;
      }
      case 'dc_dblink': {
        await interaction.deferUpdate();
        const { id } = await pickDatabase();
        const url = await discloud.databaseBackupLink(id, interaction.values[0]);
        audit({ action: 'Discloud: database backup link made', actor: by });
        await show(interaction, done('Database backup link', `A database backup holds everything the bot stores. ${PROBLEM_LINK} It works for 1 day.\n\n${url}`, btn('owner:dc_dbbk', 'Back to backups'))); return true;
      }
      case 'dc_dblogs': {
        await interaction.deferUpdate();
        const { id } = await pickDatabase();
        const text = await discloud.databaseLogs(id);
        await show(interaction, { embeds: [ui.screen({ section: 'Discloud', title: 'Database logs', intro: text.trim() ? code(text.slice(-1700), 1700) : 'There are no logs.' })], components: [row(btn('owner:dc_dblogs', 'Refresh', ButtonStyle.Primary), btn('owner:dc_db', 'Back to the database'))] }); return true;
      }
      case 'dc_dbstart': {
        await interaction.deferUpdate();
        const { id } = await pickDatabase();
        await discloud.databaseAction(id, 'start'); audit({ action: 'Discloud: database started', actor: by });
        await show(interaction, await viewDatabase('Start requested.')); return true;
      }
      case 'dc_dbrestart':
      case 'dc_dbstop': {
        const kind = action === 'dc_dbstop' ? 'dbstop' : 'dbrestart';
        const nonce = remember({ kind, userId: uid });
        await show(interaction, confirmView({ title: kind === 'dbstop' ? 'Stop the database?' : 'Restart the database?', nonce, yesLabel: kind === 'dbstop' ? 'Stop the database' : 'Restart the database',
          text: kind === 'dbstop' ? 'While it is stopped the bot cannot read or save anything, and most of what it does will fail. Start it again from this page (or Discloud) right after.' : 'The bot cannot reach the database for a moment, so a few answers may fail.' }));
        return true;
      }
      case 'dc_dbram': {
        await interaction.showModal(new ModalBuilder().setCustomId('owner:dc_dbramgo').setTitle('Change the database RAM').addComponents(row(
          new TextInputBuilder().setCustomId('mb').setLabel('New RAM in MB (100 to 16384)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(6)))); return true;
      }
      case 'dc_dbramgo': {
        const mb = Number(String(interaction.fields.getTextInputValue('mb')).trim());
        if (!Number.isInteger(mb) || mb < 100 || mb > 16384) { await show(interaction, await viewDatabase('RAM has to be a whole number from 100 to 16384 MB.')); return true; }
        const nonce = remember({ kind: 'dbram', userId: uid, mb });
        await show(interaction, confirmView({ title: `Change the database RAM to ${mb} MB?`, nonce, yesLabel: `Set it to ${mb} MB`, danger: false, text: 'Discloud rebuilds the database when its RAM changes, so it is unavailable for a short while.' }));
        return true;
      }

      case 'dc_term': await interaction.showModal(termModal()); return true;
      case 'dc_termgo': {
        const cmd = String(interaction.fields.getTextInputValue('cmd')).trim();
        if (!cmd) { await show(interaction, await viewHome('There was no command to run.')); return true; }
        const nonce = remember({ kind: 'term', userId: uid, cmd });
        const risky = RISKY.test(cmd);
        await show(interaction, confirmView({ title: 'Run this command?', nonce, yesLabel: 'Run it', danger: risky,
          text: `${risky ? '🔴 **This looks like it can delete, overwrite or stop something.** Running it inside the container cannot be undone from here.\n\n' : ''}It runs inside the bot's container, as the bot, exactly as written:\n${code(cmd, 600)}`,
          fields: [['After it runs', 'The output is shown here with tokens and the database address removed. The command and who ran it are written to Recent changes.']] }));
        return true;
      }

      case 'dc_no': await interaction.deferUpdate(); await show(interaction, await viewHome()); return true;
      case 'dc_yes': return await confirmed(interaction, client, parts[2]);
      default: return false;
    }
  } catch (err) {
    log('WARN', 'Owner Discloud action failed', { tag: 'OWNER', err });
    try { await show(interaction, { embeds: [ui.screen({ section: 'Discloud', title: 'That did not work', intro: failed(err) })], components: [backRow()] }); } catch { /* already answered or expired */ }
    return true;
  }
}

/** What happens after a confirm button. */
async function confirmed(interaction, client, nonce) {
  const uid = interaction.user.id, by = interaction.user, p = take(nonce, uid);
  if (!p) { await show(interaction, await viewHome('That confirmation ran out. Start again.')); return true; }
  await interaction.deferUpdate();

  if (p.kind === 'stop') {
    audit({ action: 'Discloud: the bot was stopped', actor: by });
    await show(interaction, done('Stopping', 'The bot is stopping now. Start it again from the Discloud dashboard or the Discloud bot.'));
    try { await require('./database').flush(); } catch { /* the stop still goes ahead */ }
    await discloud.stop();
    return true;
  }
  if (p.kind === 'ram') {
    await discloud.setRam(p.mb);
    audit({ action: 'Discloud: RAM changed', actor: by, details: `${p.mb} MB` });
    await show(interaction, await viewHome(`RAM set to ${p.mb} MB. The bot may restart.`)); return true;
  }
  if (p.kind === 'dbstop' || p.kind === 'dbrestart') {
    const { id } = await pickDatabase();
    await discloud.databaseAction(id, p.kind === 'dbstop' ? 'stop' : 'restart');
    audit({ action: p.kind === 'dbstop' ? 'Discloud: database stopped' : 'Discloud: database restarted', actor: by });
    await show(interaction, await viewDatabase(p.kind === 'dbstop' ? 'Stop requested.' : 'Restart requested.')); return true;
  }
  if (p.kind === 'dbram') {
    const { id } = await pickDatabase();
    await discloud.databaseRam(id, p.mb);
    audit({ action: 'Discloud: database RAM changed', actor: by, details: `${p.mb} MB` });
    await show(interaction, await viewDatabase(`RAM set to ${p.mb} MB. Discloud is rebuilding it.`)); return true;
  }
  if (p.kind === 'term') {
    audit({ action: 'Discloud: terminal command', actor: by, details: scrub(p.cmd).slice(0, 300) });
    let r;
    try { r = await discloud.exec(p.cmd); }
    catch (err) { await show(interaction, { embeds: [ui.screen({ section: 'Discloud', title: 'The command did not run', intro: failed(err) })], components: [backRow(btn('owner:dc_term', 'Another command'))] }); return true; }
    const embed = ui.screen({ section: 'Discloud', title: r.exitCode === 0 ? 'Done' : 'Finished', note: `${code(p.cmd, 300)}Exit code: **${r.exitCode ?? 'none'}**` });
    if (r.stdout.trim()) embed.addFields({ name: 'Output', value: code(r.stdout.slice(-1500), 1020) });
    if (r.stderr.trim()) embed.addFields({ name: 'Errors', value: code(r.stderr.slice(-900), 1020) });
    if (!r.stdout.trim() && !r.stderr.trim()) embed.addFields({ name: 'Output', value: 'There was no output.' });
    await show(interaction, { embeds: [embed], components: [backRow(btn('owner:dc_term', 'Another command'))] });
    return true;
  }
  await show(interaction, await viewHome());
  return true;
}

module.exports = { handle, viewHome, viewVariables, viewDeploy, viewSnapshots, viewDatabase, scrub, RISKY, VARIABLES, _pending: pending, _remember: remember };
