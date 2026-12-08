const { SlashCommandBuilder, InteractionContextType } = require('discord.js');

// One command, one panel: plan an event, see the planned ones and cancel one (src/commandPanels.js).
module.exports = {
  data: new SlashCommandBuilder().setName('event').setDescription("Plan server events with an RSVP post (Going, Maybe, Can't go).").setContexts(InteractionContextType.Guild),
  async execute(interaction) { return require('../src/commandPanels').open(interaction, 'event'); },
};
