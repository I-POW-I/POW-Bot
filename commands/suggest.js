const { SlashCommandBuilder, MessageFlags, InteractionContextType } = require('discord.js');
const sg = require('../src/suggestions');

module.exports = {
  data: new SlashCommandBuilder().setName('suggest').setDescription('Post a suggestion for this server. Everyone can vote on it.').setContexts(InteractionContextType.Guild)
    .addStringOption(o => o.setName('idea').setDescription('Your suggestion').setRequired(true).setMaxLength(sg.MAX_TEXT)),
  async execute(interaction) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const r = await sg.submit(interaction.guild, interaction.user, interaction.options.getString('idea'));
    return interaction.editReply({ content: r.ok ? require('../src/messages').plain('suggest.posted', interaction.guild.id, { id: r.id, channel: `${r.channel}` }) : `⚠️ ${r.text}` });
  },
};
