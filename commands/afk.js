const { SlashCommandBuilder, InteractionContextType, MessageFlags } = require('discord.js');

// Sets an AFK note for this server. Anyone who mentions you gets it, and it comes off the next time you write here (src/afk.js).
module.exports = {
  data: new SlashCommandBuilder().setName('afk').setDescription('Tell people who mention you that you are away.')
    .addStringOption(o => o.setName('reason').setDescription('Why you are away (optional)').setMaxLength(100))
    .setContexts(InteractionContextType.Guild),

  async execute(interaction) {
    const afk = require('../src/afk');
    if (!afk.isOn(interaction.guild.id)) return interaction.reply({ content: 'AFK notes are not switched on in this server. A server admin can turn them on in **/setup > AFK**.', flags: [MessageFlags.Ephemeral] });
    const a = await afk.setAfk(interaction.guild.id, interaction.user.id, interaction.options.getString('reason'));
    return interaction.reply({ content: `💤 You are AFK${a.reason ? `: ${a.reason}` : ''}. I will tell people who mention you, and take it off the next time you write here.`, flags: [MessageFlags.Ephemeral] });
  },
};
