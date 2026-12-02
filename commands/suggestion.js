const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, InteractionContextType } = require('discord.js');
const sg = require('../src/suggestions');

module.exports = {
  data: new SlashCommandBuilder().setName('suggestion').setDescription('Staff: decide what happens to a suggestion.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setContexts(InteractionContextType.Guild)
    .addIntegerOption(o => o.setName('number').setDescription('The suggestion number').setRequired(true))
    .addStringOption(o => o.setName('status').setDescription('The decision').setRequired(true).addChoices(...Object.entries(sg.STATUS).map(([value, s]) => ({ name: s.label, value }))))
    .addStringOption(o => o.setName('reason').setDescription('Why (shown on the suggestion and sent to the author)').setMaxLength(500)),
  async execute(interaction) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const r = await sg.decide(interaction.guild, interaction.options.getInteger('number'), interaction.options.getString('status'), interaction.options.getString('reason'), interaction.user);
    return interaction.editReply({ content: r.ok ? r.text : `⚠️ ${r.text}` });
  },
};
