/**
 * /owner > Logs: how much the console prints.
 * A level for everything, and a different level for single categories (STREAM, VOICE…). Warnings and errors are never hidden.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const globalConfig = require('./globalConfig');
const logger = require('./logger');
const { audit } = require('./diagnostics');

const BLUE = 0x5865F2;
const ui = require('./ownerUi');
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const WHAT = { TRACE: 'Everything, including very fine detail', DEBUG: 'Detail that helps when something is wrong', INFO: 'The normal amount', WARN: 'Only warnings and errors' };
const cap = (w) => w.charAt(0) + w.slice(1).toLowerCase();

const logging = () => globalConfig.get().logging || { level: null, tags: {} };
const fromVariable = () => !logging().level && /^(trace|debug|info|warn)$/i.test(process.env.LOG_LEVEL || '');
const defaultLevel = () => logging().level ? logging().level.toUpperCase() : (fromVariable() ? process.env.LOG_LEVEL.toUpperCase() : 'INFO');

ui.helpFor('logs', 'How much the console prints. Trace shows everything, Debug adds detail for fixing problems, Info is the normal amount, and Warn hides everything but problems. Warnings and errors always show.\n\nPick a level for everything, or a different level for one category. Changes apply within a few seconds.');
function view(note) {
  const tags = Object.entries(logging().tags || {});
  const embed = ui.screen({ section: 'Logs', title: 'Logs', note, intro: 'How much the console prints. Warnings and errors always show, whatever you pick.',
    fields: [['Everything', `${cap(defaultLevel())}. ${WHAT[defaultLevel()] || ''}${fromVariable() ? ' (from the LOG_LEVEL variable until you pick one here)' : ''}`],
      ['Different for one category', tags.length ? tags.map(([t, l]) => `${t}: ${cap(String(l).toUpperCase())}`).join(', ') : 'None']] });
  const level = new StringSelectMenuBuilder().setCustomId('owner:lg_level').setPlaceholder('Level for everything…')
    .addOptions(logger.LEVELS.map(l => ({ label: cap(l), value: l, description: WHAT[l], default: defaultLevel() === l })));
  const tag = new StringSelectMenuBuilder().setCustomId('owner:lg_tag').setPlaceholder('A different level for one category…')
    .addOptions(logger.TAGS.map(t => ({ label: t, value: t, description: logging().tags?.[t] ? `Now: ${cap(String(logging().tags[t]).toUpperCase())}` : 'Uses the level for everything' })));
  return { embeds: [embed], components: [row(level), row(tag), row(btn('owner:lg_reset', 'Reset to default', ButtonStyle.Danger, !logging().level && !tags.length), ui.helpButton('logs'), btn('owner:to:grp_monitor', 'Back'))] };
}

function viewTag(t) {
  const cur = logging().tags?.[t] ? String(logging().tags[t]).toUpperCase() : null;
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Logs: ${t}`).setDescription(`Pick how much **${t}** lines show. ${cur ? `Now: **${cap(cur)}**.` : `Now it follows the level for everything (**${cap(defaultLevel())}**).`}`);
  const menu = new StringSelectMenuBuilder().setCustomId(`owner:lg_taglevel:${t}`).setPlaceholder('Level…')
    .addOptions([{ label: 'Follow the level for everything', value: 'default', default: !cur }, ...logger.LEVELS.map(l => ({ label: cap(l), value: l, description: WHAT[l], default: cur === l }))]);
  return { embeds: [embed], components: [row(menu), row(btn('owner:lg_back', 'Back'))] };
}

async function handle(interaction) {
  const id = interaction.customId, parts = id.split(':'), action = parts[1], by = interaction.user;
  const go = async (v) => { await interaction.update(v); return true; };
  if (interaction.isStringSelectMenu()) {
    const v = interaction.values[0];
    if (action === 'lg_level') {
      if (!logger.LEVELS.includes(v)) return go(view('That is not a level.'));
      globalConfig.update(s => { s.logging = { ...(s.logging || {}), level: v.toLowerCase(), tags: { ...(s.logging?.tags || {}) } }; });
      logger.resetLevelCache(); audit({ action: 'Log level changed', actor: by, details: `everything: ${cap(v)}` });
      return go(view(`Everything now shows **${cap(v)}** and up.`));
    }
    if (action === 'lg_tag') return logger.TAGS.includes(v) ? go(viewTag(v)) : go(view('That is not a category.'));
    if (action === 'lg_taglevel') {
      const t = parts[2];
      if (!logger.TAGS.includes(t) || (v !== 'default' && !logger.LEVELS.includes(v))) return go(view('That is not available.'));
      globalConfig.update(s => { s.logging = { level: s.logging?.level || null, tags: { ...(s.logging?.tags || {}) } }; if (v === 'default') delete s.logging.tags[t]; else s.logging.tags[t] = v.toLowerCase(); });
      logger.resetLevelCache(); audit({ action: 'Log level changed', actor: by, details: `${t}: ${v === 'default' ? 'follows the default' : cap(v)}` });
      return go(view(v === 'default' ? `**${t}** follows the level for everything.` : `**${t}** now shows **${cap(v)}** and up.`));
    }
    return false;
  }
  if (action === 'lg_reset') { globalConfig.update(s => { s.logging = { level: null, tags: {} }; }); logger.resetLevelCache(); audit({ action: 'Log levels reset', actor: by }); return go(view('Back to the normal amount.')); }
  if (action === 'lg_back') return go(view());
  return false;
}

module.exports = { view, viewTag, handle };
