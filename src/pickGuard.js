/**
 * One shared check for every channel picker: the person choosing a channel has to be able to see it.
 *
 * Without this, someone with Manage Server could point the bot at a channel that is hidden from them (a staff-only room, say) and the bot
 * would post there for them. The bot's own permissions in the channel are checked where each picker is handled; this checks the person.
 */
const { PermissionFlagsBits, MessageFlags } = require('discord.js');

/** The channels in a channel-picker choice that the person cannot see. Empty when it is not a channel picker, or when everything is visible. */
function hiddenFrom(interaction) {
  if (!interaction?.isChannelSelectMenu?.() || !interaction.guild || !interaction.channels?.size) return [];
  const who = interaction.member || interaction.user;
  const hidden = [];
  for (const id of interaction.channels.keys()) {
    const channel = interaction.guild.channels.cache.get(id);
    const perms = channel?.permissionsFor?.(who);
    if (perms && !perms.has(PermissionFlagsBits.ViewChannel)) hidden.push(channel);   // not known (not cached): let it through, the bot's own checks still apply
  }
  return hidden;
}

/** If the person picked a channel they cannot see, answers the interaction (the screen stays as it was) and returns true. */
async function refuse(interaction) {
  const hidden = hiddenFrom(interaction);
  if (!hidden.length) return false;
  const names = hidden.map(c => `${c}`).join(', ');
  await interaction.reply({ content: `You can't see ${names} yourself, so it can't be chosen here. Pick a channel you can see, or ask someone who can see it to choose it.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {});
  return true;
}

module.exports = { hiddenFrom, refuse };
