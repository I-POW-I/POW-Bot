const { SlashCommandBuilder, MessageFlags, InteractionContextType } = require('discord.js');
const { viewHome } = require('../src/setup');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Set up the bot: panel, logs, welcome, verification and alerts')
    .setContexts(InteractionContextType.Guild),

  async execute(interaction) {
    return interaction.reply({ ...await viewHome(interaction.guild, undefined, require('../src/featureAccess').setupPagesFor(interaction)), flags: [MessageFlags.Ephemeral] });
  },
};