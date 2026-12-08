/**
 * The one look every /owner page uses, matching /setup: author line "Owner · Section", a title, a state line,
 * one plain sentence and a block of settings. The Help button on a page opens a short explanation (owner:help:<page>).
 */

const { EmbedBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const BLUE = 0x5865F2, AMBER = 0xFAA61A, RED = 0xED4245;
const STATES = { on: 'On', off: 'Off', setup: 'Needs setup', locked: 'Switched off' };

/** `fields` is a list of [name, value]; `inline` puts them in two columns (short values only). */
function screen({ section, title, state = null, intro = null, fields = [], note = null, colour = null, footer = null, inline = false }) {
  const e = new EmbedBuilder().setColor(colour ?? (state === 'setup' ? AMBER : BLUE)).setAuthor({ name: `Owner · ${section}` }).setTitle(String(title).slice(0, 256));
  const lines = [note, state ? `**${STATES[state]}**` : null, intro].filter(Boolean);
  if (lines.length) e.setDescription(lines.join('\n\n').slice(0, 4000));
  if (fields.length) e.addFields(fields.slice(0, 24).map(([name, value]) => ({ name: String(name).slice(0, 256), value: String(value ?? 'none').slice(0, 1024) || 'none', inline })));
  if (footer) e.setFooter({ text: String(footer).slice(0, 2048) });
  return e;
}

const HELP = new Map();
const helpFor = (key, text) => { HELP.set(key, String(text)); };
/** A Help button for a page, or null when the page has no help text (so it can sit in a row without a hole). */
const helpButton = (key) => (HELP.has(key) ? new ButtonBuilder().setCustomId(`owner:help:${key}`).setLabel('Help').setStyle(ButtonStyle.Secondary) : null);
const helpEmbed = (key, section) => screen({ section: section || 'Help', title: 'How this page works', intro: HELP.get(key) || 'There is no extra help for this page.' });

module.exports = { screen, helpFor, helpButton, helpEmbed, HELP, STATES, BLUE, AMBER, RED };
