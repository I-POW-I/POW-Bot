const { SlashCommandBuilder, InteractionContextType } = require('discord.js');
const leaderboard = require('../src/leaderboard');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('Who has spent the most time in voice channels in this server.')
    .addStringOption(o => o.setName('period').setDescription('How far back to look (default: all time)')
      .addChoices(...Object.entries(leaderboard.PERIODS).map(([value, p]) => ({ name: p.label, value }))))
    .addStringOption(o => o.setName('ranking').setDescription('What to rank by (default: time in voice)').addChoices({ name: 'Time in voice', value: 'voice' }, { name: 'Levels', value: 'levels' }))
    .setContexts(InteractionContextType.Guild),

  async execute(interaction) {
    // A public post everyone can read, so it has no personal "your position" line and nothing that would change it for others
    await interaction.deferReply();
    if (interaction.options.getString('ranking') === 'levels') {
      if (!leaderboard.levelsOn(interaction.guild.id)) return interaction.editReply({ content: 'Levels are not switched on in this server. A server admin can turn them on in **/setup > Levels**.' });
      const v = await leaderboard.levelsView(interaction.guild, null, 0, true);   // buttons answer the person who presses them, in private
      return interaction.editReply({ embeds: v.embeds, components: v.components });
    }
    const { embeds, showpiece } = await leaderboard.view(interaction.guild, interaction.options.getString('period') || 'all', null);
    await interaction.editReply({ embeds, showpiece });
  },
};
