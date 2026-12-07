const { SlashCommandBuilder, InteractionContextType, MessageFlags } = require('discord.js');

// Try the bot without installing it. Only in the support server (src/supportServer.js registers it there and nowhere else).
// Everything is a private preview: nothing is posted or saved.
module.exports = {
  guildOnly: true,
  data: new SlashCommandBuilder().setName('demo').setDescription('Try the bot: preview its alerts and posts. Only you see them and nothing is saved.').setContexts(InteractionContextType.Guild),
  async execute(interaction) {
    if (!require('../src/supportServer').isSupport(interaction.guildId)) return interaction.reply({ content: 'This one only works in the POW-Bot support server.', flags: [MessageFlags.Ephemeral] });
    return require('../src/commandPanels').open(interaction, 'demo');
  },
};
