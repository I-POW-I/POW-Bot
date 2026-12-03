const { SlashCommandBuilder, InteractionContextType } = require('discord.js');

// One command, one panel: set, lock, remove, time zone, a friend's birthday and the coming ones (src/commandPanels.js).
module.exports = {
  data: new SlashCommandBuilder().setName('birthday').setDescription('Save birthdays so the bot can celebrate them.').setContexts(InteractionContextType.Guild),
  async execute(interaction) { return require('../src/commandPanels').open(interaction, 'birthday'); },
};
