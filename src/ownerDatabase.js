/**
 * /owner > Database: which storage the bot is using, and the owner-controlled move between the file and PostgreSQL.
 * Bot owner only (the ids start with `owner:db_`), and every change is written to the owner audit by dbMigrate.js.
 */
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const crypto = require('crypto');
const zlib   = require('zlib');
const dbMigrate = require('./dbMigrate');
const database  = require('./database');
const { audit } = require('./diagnostics');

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

async function view(note) {
  const s = await dbMigrate.status();
  const pg = s.backend === 'postgres';
  const lines = [note,
    `**Using now:** ${pg ? '**PostgreSQL**, the managed database on Discloud' : '**the file database** (data/pow-bot.db)'}`,
    `**PostgreSQL address (\`DATABASE_URL\`):** ${s.configured ? 'set' : 'not set'}`,
    s.rows != null ? `**Stored:** ${s.rows.toLocaleString('en-GB')} rows${s.size ? `, ${s.size}` : ''}, plus every server's settings` : null,
    s.busy ? `**Running now:** ${s.busy}` : null,
    '',
    pg ? 'Everything is saved to PostgreSQL as it happens. **Switch back** copies it into the file database if you ever want to leave.'
       : 'The bot still uses the file. **Check** tests the connection, **Dry run** shows what a move would copy without writing anything, **Test import** copies everything across and compares it while the bot stays on the file, and **Switch** does the real move.'].filter(l => l !== null && l !== undefined);
  const embed = new EmbedBuilder().setColor(s.last && !s.last.ok ? AMBER : pg ? GREEN : BLUE).setTitle('Database').setDescription(lines.join('\n'));
  if (s.last) embed.addFields({ name: `Last: ${s.last.action} ${s.last.ok ? '(ok)' : '(did not complete)'} ${ts(s.last.at)}`, value: s.last.lines.join('\n').slice(0, 1000) || '—', inline: false });
  const busy = !!s.busy;
  return { embeds: [embed], components: [
    row(btn('owner:db_check', 'Check connection', ButtonStyle.Secondary, busy || !s.configured), btn('owner:db_dry', 'Dry run', ButtonStyle.Secondary, busy || pg || !s.configured), btn('owner:db_test', 'Test import', ButtonStyle.Secondary, busy || pg || !s.configured)),
    row(btn('owner:db_switch', 'Switch to PostgreSQL…', ButtonStyle.Primary, busy || pg || !s.configured), btn('owner:db_back', 'Switch back to the file…', ButtonStyle.Danger, busy || !pg), btn('owner:db_export', 'Export a copy'), btn('owner:db_refresh', 'Refresh'), btn('owner:home', 'Back')),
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

module.exports = { view, handle };
