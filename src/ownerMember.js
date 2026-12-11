/**
 * /owner > Owner tools > Erase a member: the same erase a member gets from /privacy, done by the owner for them.
 * You give the member's ID and, if you like, one server (empty = every server). You see how much is stored (counts only,
 * never what they wrote), then confirm. Moderation cases stay: they are each server's own record.
 */
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const crypto = require('crypto');
const retention = require('./retention');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const BLUE = 0x5865F2, GREEN = 0x57F287, AMBER = 0xFAA61A;
const TTL = 10 * 60_000;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const ID = /^\d{15,25}$/;
const n = (v) => Number(v || 0).toLocaleString('en-GB');

const pending = new Map();
function remember(data) {
  const now = Date.now();
  for (const [k, v] of pending) if (v.expires < now) pending.delete(k);
  const nonce = crypto.randomBytes(5).toString('hex');
  pending.set(nonce, { ...data, expires: now + TTL });
  return nonce;
}

const modal = () => new ModalBuilder().setCustomId('owner:mb_look').setTitle('Erase a member').addComponents(
  row(new TextInputBuilder().setCustomId('user').setLabel('Member ID').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(25).setPlaceholder('123456789012345678')),
  row(new TextInputBuilder().setCustomId('guild').setLabel('Server ID (leave empty for every server)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(25)));

const LABELS = [['voice', 'voice sessions'], ['streams', 'live stream sessions'], ['states', 'muted and deafened stretches'], ['events', 'join and leave records'], ['messages', 'stored message logs'], ['counts', 'message and reaction count rows'],
  ['birthdays', 'birthdays'], ['entries', 'giveaway entries'], ['suggestions', 'suggestions'], ['votes', 'suggestion votes']];

const back = () => btn('owner:x_tools', 'Back');

function viewStart(note) {
  return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Erase a member').setDescription([note,
    'Removes what the bot stores about one person, the same as when they use /privacy themselves. Choose every server, or one.',
    '', 'You only see counts, never what they wrote. Moderation cases stay, because they belong to each server.'].filter(Boolean).join('\n'))],
  components: [row(btn('owner:mb_open', 'Choose a member…', ButtonStyle.Primary), back())] };
}

async function viewLook(client, userId, guildId) {
  const data = await retention.userData(userId, guildId), cases = await retention.caseCount(userId, guildId);
  const total = LABELS.reduce((a, [k]) => a + (data[k] || 0), 0);
  const where = guildId ? `only in **${client?.guilds?.cache?.get(guildId)?.name || guildId}**` : 'in **every server**';
  const lines = LABELS.filter(([k]) => data[k]).map(([k, label]) => `• ${n(data[k])} ${label}`);
  const embed = new EmbedBuilder().setColor(total ? AMBER : BLUE).setTitle(total ? 'Erase this member?' : 'Nothing to erase')
    .setDescription([`<@${userId}> (\`${userId}\`), ${where}.`, '', total ? lines.join('\n') : 'The bot stores nothing about them there.',
      cases ? `\n${n(cases)} moderation case${cases === 1 ? '' : 's'} naming them will stay.` : null,
      total ? '\nThis cannot be undone.' : null].filter(v => v !== null).join('\n'));
  if (!total) return { embeds: [embed], components: [row(btn('owner:mb_open', 'Choose another', ButtonStyle.Primary), back())] };
  const nonce = remember({ userId, guildId });
  return { embeds: [embed], components: [row(btn(`owner:mb_yes:${nonce}`, 'Erase it', ButtonStyle.Danger), btn('owner:mb_start', 'Cancel'))] };
}

async function handle(interaction, client) {
  const parts = interaction.customId.split(':'), action = parts[1];
  if (!action.startsWith('mb_')) return false;
  const go = async (v) => { if (interaction.deferred || interaction.replied) await interaction.editReply(v); else await interaction.update(v); return true; };

  if (action === 'mb_start') return go(viewStart());
  if (action === 'mb_open') { await interaction.showModal(modal()); return true; }
  if (action === 'mb_look' && interaction.isModalSubmit()) {
    const userId = interaction.fields.getTextInputValue('user').trim(), guildId = interaction.fields.getTextInputValue('guild').trim() || null;
    if (!ID.test(userId)) return go(viewStart('That is not a member ID. It is a long number.'));
    if (guildId && !ID.test(guildId)) return go(viewStart('That is not a server ID. Leave it empty for every server.'));
    await interaction.deferUpdate().catch(() => {});
    return go(await viewLook(client, userId, guildId));
  }
  if (action === 'mb_yes') {
    const p = pending.get(parts[2]);
    if (!p || p.expires < Date.now()) return go(viewStart('That took too long. Choose the member again.'));
    pending.delete(parts[2]);
    await retention.forgetUser(p.userId, p.guildId);
    const scope = p.guildId ? `server ${client?.guilds?.cache?.get(p.guildId)?.name || p.guildId}` : 'every server';
    audit({ action: 'Owner: erased a member', actor: interaction.user, details: `${p.userId}, ${scope}` });
    log('AUDIT', 'A member was erased by the owner', { user: p.userId, scope });
    return go({ embeds: [new EmbedBuilder().setColor(GREEN).setTitle('Erased').setDescription(`What the bot stored about <@${p.userId}> is gone (${scope}). Moderation cases were left as they were.`)], components: [row(btn('owner:mb_open', 'Erase another', ButtonStyle.Secondary), back())] });
  }
  return false;
}

module.exports = { handle, viewStart, viewLook, _pending: pending };
