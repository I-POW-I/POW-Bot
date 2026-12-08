/**
 * /owner > Database: which storage the bot is using, and the owner-controlled move between the file and PostgreSQL.
 * Bot owner only (the ids start with `owner:db_`), and every change is written to the owner audit by dbMigrate.js.
 */
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const crypto = require('crypto');
const zlib   = require('zlib');
const dbMigrate = require('./dbMigrate');
const database  = require('./database');
const { audit } = require('./diagnostics');
const restore = require('./restore');
const tidy = require('./dbTidy');
const { log } = require('./logger');

const BLUE = 0x5865F2, GREEN = 0x57F287, AMBER = 0xFAA61A;
const ephemeral = 64;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const ts = (t, f = 'R') => `<t:${Math.floor(t / 1000)}:${f}>`;

const confirms = new Map();   // nonce → { kind, userId, expires }
function remember(kind, userId) {
  const now = Date.now();
  for (const [k, v] of confirms) if (v.expires < now) confirms.delete(k);
  const nonce = crypto.randomBytes(5).toString('hex');
  confirms.set(nonce, { kind, userId, expires: now + 5 * 60_000 });
  return nonce;
}

const ui = require('./ownerUi');
ui.helpFor('database', 'Where the bot keeps its data: the PostgreSQL database on Discloud or the file database. Check connection tests the address, Dry run shows what a move would copy without writing anything, and Test import copies everything across and compares it while the bot stays on the file.\n\nSwitch does the real move (a full backup is sent to your DMs first) and Switch back copies it into the file again. Restore from a backup and Tidy up old copies are at the bottom.');
async function view(note) {
  const s = await dbMigrate.status();
  const pg = s.backend === 'postgres';
  const grew = (() => { const h = tidy.history(); return h.grew && h.grew.days > 0 ? `${h.grew.rows >= 0 ? '+' : ''}${h.grew.rows.toLocaleString('en-GB')} rows, ${h.grew.size >= 0 ? '+' : '-'}${tidy.mb(Math.abs(h.grew.size))} over ${h.grew.days} day${h.grew.days === 1 ? '' : 's'}` : null; })();
  const embed = ui.screen({ section: 'Database', title: 'Database', note, colour: s.last && !s.last.ok ? AMBER : pg ? GREEN : BLUE,
    intro: pg ? 'Everything is saved to PostgreSQL as it happens. Switch back copies it into the file database if you ever want to leave.' : 'The bot still uses the file. Check tests the connection, Dry run shows what a move would copy, Test import copies and compares while the bot stays on the file, and Switch does the real move.',
    fields: [['Using now', pg ? 'PostgreSQL, the managed database on Discloud' : 'The file database (data/pow-bot.db)'], ['PostgreSQL address (DATABASE_URL)', s.configured ? 'Set' : 'Not set'],
      ...(s.rows != null ? [['Stored', `${s.rows.toLocaleString('en-GB')} rows${s.size ? `, ${s.size}` : ''}, plus every server's settings`]] : []), ...(grew ? [['Growth', grew]] : []), ...(s.busy ? [['Running now', s.busy]] : [])], inline: true });
  if (s.last) embed.addFields({ name: `Last: ${s.last.action} ${s.last.ok ? '(ok)' : '(did not complete)'} ${ts(s.last.at)}`, value: s.last.lines.join('\n').slice(0, 1000) || '—', inline: false });
  const busy = !!s.busy;
  return { embeds: [embed], components: [
    row(btn('owner:db_check', 'Check connection', ButtonStyle.Secondary, busy || !s.configured), btn('owner:db_dry', 'Dry run', ButtonStyle.Secondary, busy || pg || !s.configured), btn('owner:db_test', 'Test import', ButtonStyle.Secondary, busy || pg || !s.configured)),
    row(btn('owner:db_switch', 'Switch to PostgreSQL…', ButtonStyle.Primary, busy || pg || !s.configured), btn('owner:db_back', 'Switch back to the file…', ButtonStyle.Danger, busy || !pg), btn('owner:db_export', 'Export a copy'), btn('owner:db_refresh', 'Refresh'), btn('owner:home', 'Back')),
    row(btn('owner:db_restore', 'Restore from a backup…', ButtonStyle.Danger, busy || restore.isBusy()), btn('owner:db_tidy', `Tidy up old copies${tidy.leftovers().length ? ` (${tidy.leftovers().length})` : ''}`), ui.helpButton('database')),
  ] };
}

function confirmView(kind, userId) {
  const nonce = remember(kind, userId);
  const toPg = kind === 'switch';
  const embed = new EmbedBuilder().setColor(AMBER).setTitle(toPg ? 'Switch to PostgreSQL?' : 'Switch back to the file?').setDescription((toPg ? [
    '1. A full backup is sent to your DMs first. If that fails, nothing changes.',
    '2. The bot holds still for a few seconds while everything is copied and every table is compared.',
    '3. Only if every table matches does the bot start using PostgreSQL. Otherwise it stays exactly as it is.',
    '', 'The file stays where it is, with a dated extra copy, so you can always go back.',
  ] : [
    '1. A full backup is sent to your DMs first.',
    '2. The bot holds still for a few seconds while PostgreSQL is copied into a new file and compared.',
    '3. Only if it matches does the bot go back to the file. PostgreSQL keeps its copy.',
  ]).join('\n'));
  return { embeds: [embed], components: [row(btn(`owner:db_go:${nonce}`, toPg ? 'Switch now' : 'Switch back now', ButtonStyle.Danger), btn('owner:db_cancel', 'Cancel'))] };
}

/** Edit the screen with progress while a long step runs (at most once a second). */
function progress(interaction) {
  let at = 0;
  return (text) => { const now = Date.now(); if (now - at < 1000) return; at = now; interaction.editReply({ embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Database').setDescription(`Working: ${text}…\n-# The bot keeps answering, except for a few seconds during the final copy.`)], components: [] }).catch(() => {}); };
}

async function handle(interaction, client) {
  const id = interaction.customId, parts = id.split(':'), action = parts[1];
  const redo = async (note) => interaction.editReply(await view(note));

  if (action === 'db_refresh') { await interaction.deferUpdate(); await redo(); return true; }
  if (action === 'db_cancel')  { await interaction.update(await view()); return true; }

  if (['db_check', 'db_dry', 'db_test'].includes(action)) {
    await interaction.deferUpdate();
    const onStep = progress(interaction);
    if (action === 'db_check') await dbMigrate.check();
    else if (action === 'db_dry') await dbMigrate.dryRun();
    else await dbMigrate.testImport(onStep);
    await redo(); return true;
  }

  if (action === 'db_switch') { await interaction.update(confirmView('switch', interaction.user.id)); return true; }
  if (action === 'db_back')   { await interaction.update(confirmView('back', interaction.user.id)); return true; }

  if (action === 'db_go') {
    const p = confirms.get(parts[2]);
    if (!p || p.userId !== interaction.user.id || p.expires < Date.now()) { await interaction.update(await view('That confirmation expired. Start again.')); return true; }
    confirms.delete(parts[2]);
    await interaction.deferUpdate();
    const args = { client, by: interaction.user, onStep: progress(interaction) };
    if (p.kind === 'switch') await dbMigrate.switchToPostgres(args); else await dbMigrate.switchToFile(args);
    await redo(); return true;
  }

  if (action === 'db_tidy') { await interaction.update(tidyView(interaction.user.id)); return true; }
  if (action === 'db_tidygo') {
    const p = confirms.get(parts[2]);
    if (!p || p.kind !== 'tidy' || p.userId !== interaction.user.id || p.expires < Date.now()) { await interaction.update(await view('That confirmation expired. Start again.')); return true; }
    confirms.delete(parts[2]);
    const r = tidy.removeLeftovers(interaction.user);
    await interaction.update(await view(`Deleted ${r.deleted} old cop${r.deleted === 1 ? 'y' : 'ies'} and freed ${tidy.mb(r.bytes)}.`)); return true;
  }

  if (action === 'db_restore') {
    await interaction.deferUpdate();
    const r = await askForFile(interaction.user, client);
    await interaction.editReply(await view(r)); return true;
  }
  if (action === 'db_rgo') {
    const p = confirms.get(parts[2]);
    if (!p || p.kind !== 'restore' || p.userId !== interaction.user.id || p.expires < Date.now()) { await interaction.update({ embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Restore').setDescription('That confirmation expired. Press Restore from a backup again.')], components: [] }); return true; }
    confirms.delete(parts[2]);
    await interaction.deferUpdate();
    const onStep = progress(interaction);
    const res = await restore.apply({ client, by: interaction.user, parsed: p.parsed, onStep });
    await interaction.editReply({ embeds: [new EmbedBuilder().setColor(res.ok ? GREEN : AMBER).setTitle(res.ok ? 'Restore finished' : 'Restore did not finish').setDescription(res.lines.join('\n'))], components: [] });
    return true;
  }
  if (action === 'db_rone' || action === 'db_rback' || action === 'db_rpick' || action === 'db_rid' || action === 'db_ridsave' || action === 'db_rgoone') {
    const expired = { embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Restore').setDescription('That confirmation expired. Press Restore from a backup again.')], components: [] };
    const p = restoreEntry(parts[2], interaction.user.id);
    if (!p) { await (interaction.isModalSubmit?.() ? interaction.reply({ ...expired, flags: [64] }) : interaction.update(expired)); return true; }
    if (action === 'db_rback') { await interaction.update(await restorePlanView(parts[2], p.parsed)); return true; }
    if (action === 'db_rone') { await interaction.update(restoreOneView(parts[2], p.parsed, client)); return true; }
    if (action === 'db_rid') { await interaction.showModal(idModal(parts[2])); return true; }
    if (action === 'db_rpick') { await interaction.deferUpdate(); await interaction.editReply(await restoreOneAsk(parts[2], p.parsed, client, interaction.values[0])); return true; }
    if (action === 'db_ridsave') {
      const gid = interaction.fields.getTextInputValue('id').trim();
      await interaction.deferUpdate();
      await interaction.editReply(/^\d{15,25}$/.test(gid) ? await restoreOneAsk(parts[2], p.parsed, client, gid) : restoreOneView(parts[2], p.parsed, client, 'That is not a server ID.')); return true;
    }
    // db_rgoone
    confirms.delete(parts[2]);
    await interaction.deferUpdate();
    const onStep = progress(interaction);
    const res = await restore.applyGuild({ client, by: interaction.user, parsed: p.parsed, guildId: parts[3], onStep });
    await interaction.editReply({ embeds: [new EmbedBuilder().setColor(res.ok ? GREEN : AMBER).setTitle(res.ok ? 'Restore finished' : 'Restore did not finish').setDescription(res.lines.join('\n'))], components: [] });
    return true;
  }
  if (action === 'db_rno') { confirms.delete(parts[2]); await interaction.update({ embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Restore').setDescription('Cancelled. Nothing was changed.')], components: [] }); return true; }

  if (action === 'db_export') {
    await interaction.deferUpdate();
    try {
      const b = database.active();
      const data = await require('./db/migrate').exportAll(b);
      data.settings = { 'guild-config': require('./guildConfig')._snapshot(), 'global-config': require('./globalConfig').get() };
      const file = zlib.gzipSync(Buffer.from(JSON.stringify(data)));
      audit({ action: 'Database exported', actor: interaction.user, details: `${(file.length / 1048576).toFixed(1)} MB` });
      await interaction.followUp({ content: 'A full copy of the database and every server\'s settings. Keep it private: it contains member IDs and message content.', files: [new AttachmentBuilder(file, { name: `pow-bot-export-${new Date().toISOString().slice(0, 10)}.json.gz` })], flags: ephemeral });
    } catch (err) { await interaction.followUp({ content: `Could not export: ${err.message}`, flags: ephemeral }); }
    await redo(); return true;
  }
  return false;
}

function tidyView(userId) {
  const list = tidy.leftovers(), total = list.reduce((a, f) => a + f.size, 0);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Tidy up old copies').setDescription([
    list.length ? `These dated copies were left behind by earlier moves and restores. They take **${tidy.mb(total)}**:\n${list.slice(0, 15).map(f => `• \`${f.name}\` (${tidy.mb(f.size)})`).join('\n')}${list.length > 15 ? `\n…and ${list.length - 15} more` : ''}` : 'There are no old copies to remove.',
    '', `**Never touched:** ${tidy.kept().map(f => `\`${f.name}\``).join(', ') || 'the live files'}.`,
    '-# Old copies are only worth keeping while you are unsure about a move. Deleting them cannot be undone.'].join('\n'));
  const comps = list.length ? [row(btn(`owner:db_tidygo:${remember('tidy', userId)}`, `Delete ${list.length} cop${list.length === 1 ? 'y' : 'ies'}`, ButtonStyle.Danger), btn('owner:db_cancel', 'Back'))] : [row(btn('owner:db_cancel', 'Back'))];
  return { embeds: [embed], components: comps };
}

/** The "Restore this backup?" message: the whole bot, or just one server. */
async function restorePlanView(nonce, parsed) {
  const pl = await restore.plan(parsed);
  return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Restore this backup?').setDescription([
    ...pl.lines, '', pl.newer ? '**This backup holds less recent data than the bot has now.** Anything newer is lost, except for the safety backup you get first.' : null,
    '1. A safety backup of what the bot holds now is sent to you first. If that fails, nothing changes.', '2. The bot holds still for a few seconds while the data is replaced and every table is checked.', '3. If anything does not match, the previous data is put back.',
    '', '**Only one server?** Choose "Only one server…": just that server\'s data and settings come back and every other server is left as it is.'].filter(Boolean).join('\n').slice(0, 4000))],
  components: [row(btn(`owner:db_rgo:${nonce}`, 'Restore everything', ButtonStyle.Danger), btn(`owner:db_rone:${nonce}`, 'Only one server…'), btn(`owner:db_rno:${nonce}`, 'Cancel'))] };
}

/** Which server to restore: the ones in the backup that the bot is in now. */
function restoreOneView(nonce, parsed, client, note) {
  const list = restore.serversIn(parsed).filter(s => client.guilds.cache.has(s.id)).slice(0, 25);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Restore one server').setDescription([note, 'Choose the server to put back from this backup. Only its data and settings are replaced; nothing else changes. A server the bot is no longer in is not listed, because the bot cleans up after leaving.'].filter(Boolean).join('\n'));
  const components = [];
  if (list.length) components.push(row(new StringSelectMenuBuilder().setCustomId(`owner:db_rpick:${nonce}`).setPlaceholder('Choose a server…')
    .addOptions(list.map(s => ({ label: (client.guilds.cache.get(s.id)?.name || s.id).slice(0, 100), value: s.id, description: `${s.rows.toLocaleString('en-GB')} rows${s.settings ? ' and its settings' : ''}`.slice(0, 100) })))));
  else embed.setDescription([embed.data.description, '', 'The backup holds nothing for a server the bot is in.'].join('\n'));
  components.push(row(btn(`owner:db_rid:${nonce}`, 'Enter a server ID…'), btn(`owner:db_rback:${nonce}`, 'Back')));
  return { embeds: [embed], components };
}

async function restoreOneAsk(nonce, parsed, client, guildId) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return restoreOneView(nonce, parsed, client, 'The bot is not in that server.');
  const pl = await restore.planGuild(parsed, guildId);
  if (!pl.rows && !pl.hasSettings) return restoreOneView(nonce, parsed, client, `The backup holds nothing for **${guild.name}**.`);
  return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle(`Restore ${guild.name} only?`).setDescription([
    '**Rows: the backup, and what the bot holds now (this server only)**', ...pl.lines, '',
    '1. A safety backup of what the bot holds now is sent to you first. If that fails, nothing changes.', '2. This server\'s data and settings are replaced and checked. Other servers are not touched.', '3. If anything does not match, this server\'s previous data is put back.'].join('\n').slice(0, 4000))],
  components: [row(btn(`owner:db_rgoone:${nonce}:${guildId}`, `Restore ${guild.name}`.slice(0, 80), ButtonStyle.Danger), btn(`owner:db_rone:${nonce}`, 'Back'))] };
}

const idModal = (nonce) => new ModalBuilder().setCustomId(`owner:db_ridsave:${nonce}`).setTitle('Restore one server').addComponents(
  row(new TextInputBuilder().setCustomId('id').setLabel('Server ID').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(25)));

/** A restore confirmation that is still valid for this person. */
function restoreEntry(nonce, userId) {
  const p = confirms.get(nonce);
  if (!p || p.kind !== 'restore' || p.userId !== userId || p.expires < Date.now() || !p.parsed) return null;
  p.expires = Date.now() + 5 * 60_000;
  return p;
}

/** DM the owner, wait for the backup file, read it, and show what it would change. Returns the note for the Database screen. */
async function askForFile(user, client) {
  let dm;
  try { dm = await user.createDM(); await dm.send({ embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Restore from a backup').setDescription(['Send the backup file here as an attachment within **3 minutes**.', 'It can be the weekly backup zip, or an export from **Export a copy**. Nothing changes yet: you will see what it holds and confirm first.', `-# Largest file accepted: ${Math.round(restore.MAX_FILE / 1048576)} MB. Delete the file from the chat afterwards: it holds member IDs.`].join('\n'))] }); }
  catch { return 'Could not message you. Open your DMs from this server and try again.'; }
  dm.awaitMessages({ filter: m => m.author.id === user.id && m.attachments.size > 0, max: 1, time: 180_000, errors: ['time'] }).then(async (got) => {
    const att = got.first().attachments.first();
    const fail = (t) => dm.send({ embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Restore').setDescription(t)] }).catch(() => {});
    if (att.size > restore.MAX_FILE) return fail(`That file is ${(att.size / 1048576).toFixed(1)} MB, which is over the ${Math.round(restore.MAX_FILE / 1048576)} MB limit.`);
    let parsed;
    try {
      const res = await fetch(att.url); if (!res.ok) throw new Error(`Discord answered ${res.status}`);
      parsed = await restore.parse(Buffer.from(await res.arrayBuffer()), att.name || '');
    } catch (err) { log('WARN', 'Restore file could not be read', { tag: 'DATA', err }); return fail(`That file could not be used: ${err.message}`); }
    const nonce = remember('restore', user.id);
    confirms.get(nonce).parsed = parsed;
    await dm.send(await restorePlanView(nonce, parsed));
  }).catch(() => dm.send({ embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Restore').setDescription('No file arrived in 3 minutes, so this was cancelled. Nothing changed.')] }).catch(() => {}));
  return 'Check your DMs: the bot is waiting for the backup file.';
}

module.exports = { view, handle, tidyView, _confirms: confirms };
