const { SlashCommandBuilder, MessageFlags, InteractionContextType } = require('discord.js');
const sg = require('../src/suggestions');
const messages = require('../src/messages');

module.exports = {
  data: new SlashCommandBuilder().setName('suggest').setDescription('Post a suggestion for this server, or see the best ones.').setContexts(InteractionContextType.Guild)
    .addSubcommand(s => s.setName('new').setDescription('Post a suggestion. Everyone can vote on it.')
      .addStringOption(o => o.setName('idea').setDescription('Write it here, or leave this out to get a form with a title and details').setMaxLength(sg.MAX_TEXT))
      .addBooleanOption(o => o.setName('anonymous').setDescription('Post it without your name on it (if this server allows that)')))
    .addSubcommand(s => s.setName('top').setDescription('The open suggestions with the most votes.'))
    .addSubcommand(s => s.setName('mine').setDescription('Your own suggestions and what happened to them.')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand(), guild = interaction.guild;
    if (sub === 'top') return interaction.reply({ embeds: [await sg.top(guild)], flags: [MessageFlags.Ephemeral] });
    if (sub === 'mine') return interaction.reply({ embeds: [await sg.mine(guild, interaction.user.id)], flags: [MessageFlags.Ephemeral] });
    const anon = interaction.options.getBoolean('anonymous') === true, idea = interaction.options.getString('idea');
    const can = await sg.canSubmit(guild, interaction.member, anon);
    if (!can.ok) return interaction.reply({ content: `⚠️ ${can.text}`, flags: [MessageFlags.Ephemeral] });
    if (!idea) return interaction.showModal(sg.newForm(anon));
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const r = await sg.submit(guild, interaction.member, { text: idea, anon });
    return interaction.editReply({ content: r.ok ? messages.plain(r.review ? 'suggest.sentToReview' : 'suggest.posted', guild.id, { id: r.id, channel: `${r.channel}` }) : `⚠️ ${r.text}` });
  },
};
