/**
 * /setup > Verification > Look and wording: what the verification message looks like.
 * A ready-made look, your own button text and colours, and a jump to the wording (presets or your own text).
 * The posted message changes in place after every change, and can be posted again if it was deleted.
 * The bot owner can lock the wording (/owner > Messages); the look is locked with it.
 *
 * customIds: setup:verifylook[:<action>]
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const kit = require('./setupKit');
const verification = require('./verification');
const messages = require('./messages');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');

const { BLUE, noteBad, noteGood, backButton, respond } = kit;
const PAGES = ['verifylook'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const STYLE_WORDS = { green: 'success', blue: 'primary', grey: 'secondary', gray: 'secondary', red: 'danger' };
const STYLE_NAMES = { success: 'green', primary: 'blue', secondary: 'grey', danger: 'red' };
const hex = (n) => `#${Number(n).toString(16).padStart(6, '0').toUpperCase()}`;
const locked = () => !messages.setting('verify.prompt').serversMayChange;

function viewLook(guild, user, note) {
  const s = verification.settings(guild.id), lock = locked();
  const current = verification.LOOKS.find(([, , label, style, colour]) => label === s.buttonLabel && style === s.buttonStyle && colour === s.colour);
  const preview = messages.embedOf('verify.prompt', guild.id, { server: guild.name }).setColor(s.colour);
  const info = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Verification' }).setTitle('Look and wording').setDescription([note,
    'What members see on the verification message. Pick a ready-made look, set your own button text and colours, or change the wording. The message you posted changes in place.', '',
    `**Look:** ${current ? current[1] : 'your own'} · **Button:** "${s.buttonLabel}" (${STYLE_NAMES[s.buttonStyle]}) · **Message colour:** ${hex(s.colour)}`,
    lock ? '\n🔒 The bot owner has locked the wording and look of this message.' : null,
    '', '**Preview** (the button is added under it)'].filter(v => v != null).join('\n'));
  const menu = new StringSelectMenuBuilder().setCustomId('setup:verifylook:pick').setPlaceholder('Pick a ready-made look…').setDisabled(lock)
    .addOptions(verification.LOOKS.map(([id, name, label, style, colour]) => ({ label: name, value: id, description: `Button "${label}", ${STYLE_NAMES[style]}, ${hex(colour)}`, default: current?.[0] === id })));
  return { embeds: [info, preview], components: [
    row(menu),
    row(button('setup:verifylook:own', 'Button and colours…', ButtonStyle.Primary, lock), button('setup:wording:go:verify.prompt', 'Wording…'), button('setup:wording:go:verify.why', '"Why?" wording…'), button('setup:wording:go:verify.codeAsk', 'Code screen wording…')),
    row(button('setup:verifylook:upd', 'Update the posted message', ButtonStyle.Success, !s.messageId), button('setup:verifylook:repost', 'Post it again', ButtonStyle.Secondary, !s.channelId), button('setup:verifylook:reset', 'Reset the look', ButtonStyle.Danger, lock), backButton('verify', 'Back to Verification')),
  ] };
}

const VIEWS = { verifylook: (g, u, n) => viewLook(g, u, n) };

async function handle(interaction, { guild, by, action }) {
  const view = (note) => respond(interaction, viewLook(guild, by, note));
  const done = (what, details) => audit({ action: `Setup: verification look, ${what}`, actor: by, guild, details });
  if (!action) return view();
  if (locked() && ['pick', 'own', 'ownsave', 'reset'].includes(action)) return view(noteBad('The bot owner has locked this message.'));
  const refresh = async () => (await verification.updatePrompt(guild)) ? ' The posted message was updated.' : '';

  if (action === 'pick') {
    await interaction.deferUpdate(); const l = verification.LOOKS.find(x => x[0] === interaction.values[0]); if (!l) return view();
    setGuildConfig(guild.id, { verifyButtonLabel: l[2], verifyButtonStyle: l[3], verifyColour: l[4] }); done('look', l[1]);
    return view(noteGood(`Look set to **${l[1]}**.${await refresh()}`));
  }
  if (action === 'own') {
    const s = verification.settings(guild.id);
    return interaction.showModal(new ModalBuilder().setCustomId('setup:verifylook:ownsave').setTitle('Button and colours').addComponents(
      row(new TextInputBuilder().setCustomId('label').setLabel('Button text').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(80).setValue(s.buttonLabel)),
      row(new TextInputBuilder().setCustomId('style').setLabel('Button colour: green, blue, grey or red').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(10).setValue(STYLE_NAMES[s.buttonStyle])),
      row(new TextInputBuilder().setCustomId('colour').setLabel('Message colour, like #2F6FD6').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(7).setValue(hex(s.colour))))), true;
  }
  if (action === 'ownsave') {
    const label = interaction.fields.getTextInputValue('label').trim(), style = STYLE_WORDS[interaction.fields.getTextInputValue('style').trim().toLowerCase()], colour = interaction.fields.getTextInputValue('colour').trim();
    if (!label) return view(noteBad('The button needs some text.'));
    if (!style) return view(noteBad('Button colour has to be green, blue, grey or red.'));
    if (!/^#?[0-9a-f]{6}$/i.test(colour)) return view(noteBad('Message colour has to look like #2F6FD6.'));
    setGuildConfig(guild.id, { verifyButtonLabel: label, verifyButtonStyle: style, verifyColour: parseInt(colour.replace('#', ''), 16) }); done('own look', label);
    return view(noteGood(`Saved.${await refresh()}`));
  }
  if (action === 'upd') { await interaction.deferUpdate(); return view((await verification.updatePrompt(guild)) ? noteGood('The posted message is updated.') : noteBad('I could not find the posted message. Use **Post it again**.')); }
  if (action === 'repost') {
    await interaction.deferUpdate(); const id = getGuildConfig(guild.id).verifyChannelId, ch = id ? await guild.channels.fetch(id).catch(() => null) : null;
    if (!ch) return view(noteBad('The verification channel is gone. Pick it again on the Verification page.'));
    try { await verification.postPrompt(ch); } catch (err) { return view(noteBad(`Discord refused the message: ${err.message}`)); }
    done('posted again'); return view(noteGood(`Posted again in ${ch}.`));
  }
  if (action === 'reset') { await interaction.deferUpdate(); setGuildConfig(guild.id, { verifyButtonLabel: null, verifyButtonStyle: null, verifyColour: null }); done('look reset'); return view(noteGood(`Back to the Classic look.${await refresh()}`)); }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
