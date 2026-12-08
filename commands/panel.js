const { SlashCommandBuilder, MessageFlags, InteractionContextType } = require('discord.js');
const tickets = require('../src/tickets');
const features = require('../src/features');
const access = require('../src/featureAccess');

module.exports = {
  data: new SlashCommandBuilder().setName('panel').setDescription('Post or refresh a ticket panel in its channel (staff only).').setContexts(InteractionContextType.Guild)
    .addStringOption(o => o.setName('panel').setDescription('Which panel').setRequired(true).setAutocomplete(true)),

  async autocomplete(interaction) {
    if (!interaction.guild) return interaction.respond([]);
    const st = tickets.settings(interaction.guild.id), q = String(interaction.options.getFocused() || '').toLowerCase();
    return interaction.respond(st.panels.filter(p => (p.name || p.id).toLowerCase().includes(q)).slice(0, 25).map(p => ({ name: String(p.name || p.title || p.id).slice(0, 100), value: p.id })));
  },

  async execute(interaction) {
    const eph = [MessageFlags.Ephemeral];
    if (!features.on('tickets', interaction.guild.id)) return interaction.reply({ ...features.offReply('tickets', interaction.guild.id, interaction.guild.name), flags: eph });
    if (!access.canInteraction(interaction, 'tickets.panels')) return interaction.reply({ content: `⚠️ ${access.why(interaction.guild.id, 'tickets.panels')}`, flags: eph });
    return tickets.postPanelFor(interaction, interaction.options.getString('panel'));
  },
};
