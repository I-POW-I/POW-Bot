const { SlashCommandBuilder, PermissionFlagsBits, InteractionContextType } = require('discord.js');

// One command, one panel: plan an event, see the planned ones and cancel one (src/commandPanels.js).
module.exports = {
  data: new SlashCommandBuilder().setName('event').setDescription('Plan server events. People press Interested to RSVP.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageEvents).setContexts(InteractionContextType.Guild),
  async execute(interaction) { return require('../src/commandPanels').open(interaction, 'event'); },
};
