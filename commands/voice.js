const { SlashCommandBuilder, PermissionFlagsBits, InteractionContextType, MessageFlags } = require('discord.js');

// Make the bot join a voice channel, move to another one or leave. Only the person who used it sees the panel.
// The buttons are the live voice panel's own (src/voicePanel.js), so who may press them is the same rule: Manage Server, or a role from /setup > Who can do what.
module.exports = {
  data: new SlashCommandBuilder().setName('voice').setDescription('Make the bot join a voice channel, move to another one or leave.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setContexts(InteractionContextType.Guild),
  async execute(interaction) {
    const access = require('../src/featureAccess');
    if (!access.canInteraction(interaction, 'voice')) return interaction.reply({ content: access.why(interaction.guild.id, 'voice'), flags: [MessageFlags.Ephemeral] });
    return interaction.reply({ ...require('../src/voicePanel').controlView(interaction.guild), flags: [MessageFlags.Ephemeral] });
  },
};
