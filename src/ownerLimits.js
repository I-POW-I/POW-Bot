/**
 * /owner > Servers > (a server) > Limits: what this server may create, with the bot-wide default beside each number.
 * Pick a limit, type a number (empty goes back to the default). The engine is limits.js.
 *
 * customIds: owner:lm_srv:<guild> · owner:lm_pick:<guild> · owner:lm_save:<guild>:<key> · owner:lm_reset:<guild>
 */
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const limits = require('./limits');
const { audit } = require('./diagnostics');

const BLUE = 0x5865F2;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

function view(client, guildId, note) {
  const name = client?.guilds?.cache?.get(guildId)?.name || `Server ${guildId}`;
  const list = limits.all(guildId);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Limits · ${name}`).setDescription([note,
    'What this server may create. Every server gets the default. A number set here is only for this server. The most a limit can be raised to is what its screens can list.', '',
    ...list.map(l => `${limits.isRaised(guildId, l.key) ? '✏️' : '▫️'} **${l.label}**: ${l.value}${l.value === l.def ? ' (default)' : ` (default ${l.def})`} · up to ${l.max}\n-# ${l.desc}`)].filter(Boolean).join('\n'));
  const menu = new StringSelectMenuBuilder().setCustomId(`owner:lm_pick:${guildId}`).setPlaceholder('Change a limit…')
    .addOptions(list.map(l => ({ label: l.label, value: l.key, description: `Now ${l.value} · default ${l.def} · up to ${l.max}` })));
  const any = list.some(l => limits.isRaised(guildId, l.key));
  return { embeds: [embed], components: [row(menu), row(btn(`owner:lm_reset:${guildId}`, 'Back to the defaults', ButtonStyle.Danger, !any), btn(`owner:lm_back:${guildId}`, 'Back to the server'))] };
}

function modal(guildId, key) {
  const l = limits.LIMITS.find(x => x.key === key);
  return new ModalBuilder().setCustomId(`owner:lm_save:${guildId}:${key}`).setTitle(l.label.slice(0, 45)).addComponents(row(
    new TextInputBuilder().setCustomId('n').setLabel(`A number from 1 to ${l.max} (empty = default ${l.def})`.slice(0, 45)).setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(3).setValue(String(limits.of(guildId, key)))));
}

async function handle(interaction, client) {
  const [, action, guildId, key] = interaction.customId.split(':');
  const go = async (v) => { if (interaction.deferred || interaction.replied) await interaction.editReply(v); else await interaction.update(v); return true; };
  if (action === 'lm_srv') return go(view(client, guildId));
  if (action === 'lm_back') {
    const guild = client.guilds.cache.get(guildId);
    return go(guild ? await require('./ownerHub')._views.viewServer(guild, 0, interaction.user.id) : { content: 'I\'m not in that server any more.', embeds: [], components: [] });
  }
  if (action === 'lm_pick') return interaction.showModal(modal(guildId, interaction.values[0])), true;
  if (action === 'lm_save') {
    const raw = interaction.fields.getTextInputValue('n').trim();
    const res = limits.set(guildId, key, raw === '' ? null : raw);
    if (!res.ok) return go(view(client, guildId, `⚠️ ${res.error}`));
    audit({ action: 'Server limit changed', actor: interaction.user, details: `${guildId}: ${key} = ${raw === '' ? 'default' : raw}` });
    return go(view(client, guildId, '✅ Saved.'));
  }
  if (action === 'lm_reset') {
    limits.clear(guildId);
    audit({ action: 'Server limits reset', actor: interaction.user, details: guildId });
    return go(view(client, guildId, '✅ Every limit is back to its default.'));
  }
  return false;
}

module.exports = { view, handle };
