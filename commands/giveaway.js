const { SlashCommandBuilder, PermissionFlagsBits, InteractionContextType } = require('discord.js');

// One command, one panel: start, end, reroll and the entry rules all live in it (src/commandPanels.js).
module.exports = {
  data: new SlashCommandBuilder().setName('giveaway').setDescription('Run giveaways: start, end, reroll and see what is running.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setContexts(InteractionContextType.Guild),
  async execute(interaction) { return require('../src/commandPanels').open(interaction, 'giveaway'); },
};
