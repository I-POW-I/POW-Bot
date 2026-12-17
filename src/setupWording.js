/**
 * The inline editor for the few messages a server may word itself (the editors live where the message belongs, there is no wording section in /setup):
 *   verify.prompt       from /setup > Verification > Look and wording
 *   checkpoint.warning  from /setup > Security Check Point
 * Only messages the bot owner has left open can be changed. Clearing a message goes back to the owner's wording.
 *
 * customIds: setup:wording:go:<key> | edit:<key> | save:<key> | clear:<key>   (always reached from a button on the page the message belongs to)
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const kit = require('./setupKit');
const messages = require('./messages');
const { audit } = require('./diagnostics');

const { BLUE, noteGood, noteBad, backButton, respond } = kit;
const PAGES = ['wording'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const mine = (guildId, key) => !!messages.serverText(guildId, key);
/** The page a message is worded from, so Back returns there. */
const originOf = (key) => key.startsWith('verify.') ? ['verifylook', 'Back to Look and wording'] : key.startsWith('checkpoint.') ? ['checkpoint:look', 'Back'] : ['home', 'Back'];

function viewMessage(guild, key, note) {
  const m = messages.get(key);
  if (!m) return { embeds: [new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup' }).setDescription(noteBad('That message does not exist.'))], components: [row(backButton('home'))] };
  const locked = !messages.setting(key).serversMayChange, view = messages.render(key, guild.id, messages.sampleVars(key));
  const [page, label] = originOf(key);
  const info = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Wording' }).setTitle(m.label).setDescription([note, m.desc, '',
    locked ? '🔒 The bot owner has locked this message.' : mine(guild.id, key) ? 'Using **your wording**.' : 'Using the **bot owner\'s wording**.',
    `**Placeholders:** ${m.vars.map(v => `\`{${v}}\``).join(' ')}`, '', '**Preview** (with sample values)'].filter(x => x !== null && x !== undefined && x !== false).join('\n'));
  const preview = new EmbedBuilder().setColor(view.colour ?? BLUE).setTitle(view.title).setDescription(view.description);
  return { embeds: [info, preview], components: [row(
    new ButtonBuilder().setCustomId(`setup:wording:edit:${key}`).setLabel('Write my own wording…').setStyle(ButtonStyle.Primary).setDisabled(locked),
    new ButtonBuilder().setCustomId(`setup:wording:clear:${key}`).setLabel('Use the owner\'s wording').setStyle(ButtonStyle.Secondary).setDisabled(locked || !mine(guild.id, key)),
    backButton(page, label))] };
}

function modal(guild, key) {
  const m = messages.get(key), cur = messages.serverText(guild.id, key) || messages.ownerText(key);
  const title = new TextInputBuilder().setCustomId('title').setLabel('Title').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(messages.TITLE_MAX).setValue(String(cur.title || '').slice(0, messages.TITLE_MAX));
  const body = new TextInputBuilder().setCustomId('body').setLabel(`Text (placeholders: ${m.vars.map(v => `{${v}}`).join(' ')})`.slice(0, 45)).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(4000).setValue(String(cur.body || '').slice(0, 4000));
  return new ModalBuilder().setCustomId(`setup:wording:save:${key}`).setTitle('Your wording').addComponents(row(title), row(body));
}

/** Messages that are already posted in a channel change in place when their wording changes. */
async function refreshPosted(guild, key) {
  if (key === 'verify.prompt') await require('./verification').updatePrompt(guild).catch(() => {});
}

/** The wording page is only ever opened from a button, never from the menu. */
const VIEWS = { wording: (guild) => viewMessage(guild, null) };

async function handle(interaction, { guild, by, action, arg }) {
  const show = (v) => respond(interaction, v);
  if (!action || !messages.get(arg)) return show(viewMessage(guild, null));
  if (action === 'go') return show(viewMessage(guild, arg));
  if (action === 'edit') { if (!messages.setting(arg).serversMayChange) return show(viewMessage(guild, arg, noteBad('The bot owner has locked this message.'))); return interaction.showModal(modal(guild, arg)); }
  if (action === 'save') {
    if (!messages.setting(arg).serversMayChange) return show(viewMessage(guild, arg, noteBad('The bot owner has locked this message.')));
    const was = messages.serverText(guild.id, arg) || messages.ownerText(arg);
    const res = messages.setServerText(guild.id, arg, interaction.fields.getTextInputValue('title'), interaction.fields.getTextInputValue('body'));
    if (!res.ok) return show(viewMessage(guild, arg, noteBad(res.error)));
    audit({ action: 'Setup: message wording changed', actor: by, guild, details: messages.get(arg).label,
      content: `**${interaction.fields.getTextInputValue('title')}**\n${interaction.fields.getTextInputValue('body')}`, before: `**${was?.title || ''}**\n${was?.body || ''}` });
    await refreshPosted(guild, arg);
    const bad = messages.unknownVars(arg, interaction.fields.getTextInputValue('title'), interaction.fields.getTextInputValue('body'));
    return show(viewMessage(guild, arg, noteGood(`Saved.${bad.length ? ` ${bad.map(v => `\`{${v}}\``).join(', ')} is not available here and will show as blank.` : ''}`)));
  }
  if (action === 'clear') {
    messages.setServerText(guild.id, arg, null, null);
    audit({ action: 'Setup: message wording cleared', actor: by, guild, details: messages.get(arg).label });
    await refreshPosted(guild, arg);
    return show(viewMessage(guild, arg, noteGood('Back to the bot owner\'s wording.')));
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
