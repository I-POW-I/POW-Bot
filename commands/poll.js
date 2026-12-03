const { SlashCommandBuilder, PermissionFlagsBits, InteractionContextType } = require('discord.js');

// One command, one panel: write the question and choices, pick how long it stays open (src/commandPanels.js).
module.exports = {
  data: new SlashCommandBuilder().setName('poll').setDescription('Post a poll that members vote on with one click.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages).setContexts(InteractionContextType.Guild),
  async execute(interaction) { return require('../src/commandPanels').open(interaction, 'poll'); },
};
