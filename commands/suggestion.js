const { SlashCommandBuilder, PermissionFlagsBits, InteractionContextType } = require('discord.js');

// Staff: one panel to approve, deny, consider or mark a suggestion done (src/commandPanels.js).
module.exports = {
  data: new SlashCommandBuilder().setName('suggestion').setDescription('Staff: decide what happens to a suggestion.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setContexts(InteractionContextType.Guild),
  async execute(interaction) { return require('../src/commandPanels').open(interaction, 'suggestion'); },
};
