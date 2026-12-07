/**
 * /owner > Recent changes > Export: the whole change list as a CSV file you can open in a spreadsheet.
 * It holds who changed what and when (the same lines as the screen, up to the last AUDIT_KEEP). It never holds anything a
 * member wrote.
 */
const { AttachmentBuilder, MessageFlags } = require('discord.js');
const globalConfig = require('./globalConfig');
const { audit } = require('./diagnostics');

const HEAD = ['Time (UTC)', 'Time (UK)', 'What happened', 'Who', 'Who (ID)', 'Server', 'Details'];

/** One CSV cell. A cell that starts with = + - or @ is made safe so a spreadsheet does not run it as a formula. */
function cell(v) {
  let t = v === null || v === undefined ? '' : String(v).replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t]/.test(t)) t = `'${t}`;
  return /[",]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}
const uk = (at) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' }).format(new Date(at)).replace(',', '');

/** The CSV text for a list of audit entries, oldest first. */
function toCsv(entries) {
  const lines = [HEAD.map(cell).join(',')];
  for (const e of entries) lines.push([new Date(e.at).toISOString().replace('T', ' ').slice(0, 19), uk(e.at), e.action, e.actor, e.actorId, e.guild, e.details].map(cell).join(','));
  return `\ufeff${lines.join('\r\n')}\r\n`;       // the first character lets Excel read accents correctly
}

async function handle(interaction) {
  const action = interaction.customId.split(':')[1];
  if (action !== 'au_export') return false;
  const entries = [...(globalConfig.get().audit || [])];
  if (!entries.length) { await interaction.reply({ content: 'Nothing has been recorded yet.', flags: [MessageFlags.Ephemeral] }); return true; }
  const day = new Date().toISOString().slice(0, 10);
  audit({ action: 'Change list exported', actor: interaction.user, details: `${entries.length} lines` });
  await interaction.reply({ content: `The last ${entries.length} recorded change${entries.length === 1 ? '' : 's'} (the list keeps ${globalConfig.AUDIT_KEEP}).`,
    files: [new AttachmentBuilder(Buffer.from(toCsv(entries), 'utf8'), { name: `pow-bot-changes-${day}.csv` })], flags: [MessageFlags.Ephemeral] });
  return true;
}

module.exports = { handle, toCsv, cell };
