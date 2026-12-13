/**
 * One private message per person and button.
 *
 * A button on a public message (the Verify button, "My card", a ticket button, ...) answers with a message only that
 * person can see. Discord never removes it by itself: it stays until the person dismisses it, so pressing the button
 * twice leaves two of them on screen, and the older one still shows a code or a button that no longer works.
 *
 * watch(interaction) is called once for every button or menu press. When the press is on a public message and the bot
 * answers it privately, the private message from the same person's earlier press of the same button is deleted.
 * Presses on a private message are never touched: those edit their own message in place.
 *
 * Discord lets a bot change or delete a private message for 15 minutes after the press that made it. After that the
 * old message is left alone (nothing can be done about it) and the new one is still sent as normal.
 */
const { MessageFlags, MessageFlagsBitField } = require('discord.js');

const TOKEN_LIFE_MS = 14 * 60_000;   // a press can be used for 15 minutes; stop a minute early
const shown = new Map();             // "guild:user:button" -> the press whose private reply is on screen

function isPrivate(options) {
  if (!options || options.flags === undefined || options.flags === null) return false;
  try { return (MessageFlagsBitField.resolve(options.flags) & MessageFlags.Ephemeral) !== 0; } catch { return false; }
}

function forget() {
  const oldest = Date.now() - TOKEN_LIFE_MS;
  for (const [key, press] of shown) if ((press.createdTimestamp || 0) < oldest) shown.delete(key);
}

function replace(key, press) {
  forget();
  const earlier = shown.get(key);
  shown.set(key, press);
  if (earlier && earlier !== press) earlier.deleteReply().catch(() => { /* already dismissed or too old */ });
}

function watch(interaction) {
  if (!interaction?.guildId || !interaction.isMessageComponent?.()) return;
  if (interaction.message?.flags?.has?.(MessageFlags.Ephemeral)) return;   // pressed on a private message: it edits that message

  const key = `${interaction.guildId}:${interaction.user.id}:${interaction.customId}`;
  for (const method of ['reply', 'deferReply']) {
    const original = interaction[method];
    if (typeof original !== 'function') continue;
    interaction[method] = async function (options) {
      const result = await original.call(interaction, options);
      if (isPrivate(options)) replace(key, interaction);
      return result;
    };
  }
}

module.exports = { watch, _shown: shown };
