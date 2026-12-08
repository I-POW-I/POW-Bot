/**
 * "Sent from <server>": a link button for the bottom of a direct message the bot sends for a server, so the person can
 * tell which server it came from (a DM has no server name of its own). Pass it as `components` on the DM.
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

/** A list holding one row with the link button, or an empty list when there is nothing to link to. */
function sentFrom(guild, channelId = null, messageId = null) {
  if (!guild?.id) return [];
  const url = `https://discord.com/channels/${guild.id}${channelId ? `/${channelId}${messageId ? `/${messageId}` : ''}` : ''}`;
  return [new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel(`Sent from ${guild.name || 'a server'}`.slice(0, 80)).setStyle(ButtonStyle.Link).setURL(url))];
}

module.exports = { sentFrom };
