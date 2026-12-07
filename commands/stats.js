const { SlashCommandBuilder, InteractionContextType } = require('discord.js');

// Voice stats in one private panel: your card, a member's card, busy times, the weekly recap and Wrapped (src/statsPanel.js).
// A server can limit it to one channel and let people choose between "Just me" and "Post for everyone" (/setup > Stats command).
module.exports = {
  data: new SlashCommandBuilder().setName('stats').setDescription('Look at voice stats: your card, busy times, the weekly recap and Wrapped.').setContexts(InteractionContextType.Guild),
  async execute(interaction) { return require('../src/commandPanels').open(interaction, 'stats'); },
};
