const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, InteractionContextType } = require('discord.js');
const health = require('../src/health');

module.exports = {
  data: new SlashCommandBuilder().setName('serverhealth').setDescription('A check-up: inactive members, unused roles, powerful roles, permission problems and staff activity.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setContexts(InteractionContextType.Guild),
  async execute(interaction) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    await interaction.guild.members.fetch().catch(() => {});
    return interaction.editReply({ embeds: [health.reportEmbed(interaction.guild, await health.report(interaction.guild))] });
  },
};
