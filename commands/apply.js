const { SlashCommandBuilder, MessageFlags, InteractionContextType } = require('discord.js');
const apps = require('../src/applications');
const features = require('../src/features');

const eph = [MessageFlags.Ephemeral];

module.exports = {
  data: new SlashCommandBuilder().setName('apply').setDescription('Apply for a position in this server, or see your applications.').setContexts(InteractionContextType.Guild)
    .addSubcommand(s => s.setName('new').setDescription('Pick a position to apply for.'))
    .addSubcommand(s => s.setName('mine').setDescription('Your applications in this server and what happened to them.')),

  async execute(interaction) {
    if (!features.on('applications', interaction.guild.id)) return interaction.reply({ ...features.offReply('applications', interaction.guild.id, interaction.guild.name), flags: eph });
    const sub = interaction.options.getSubcommand();
    if (sub === 'mine') return interaction.reply(await apps.mine(interaction.guild, interaction.user));
    const st = apps.settings(interaction.guild.id);
    if (!st.on) return interaction.reply({ content: 'Applications are switched off in this server right now.', flags: eph });
    return interaction.reply(await apps.chooser(interaction.guild, interaction.member));
  },
};
