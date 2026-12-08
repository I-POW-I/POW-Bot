const { SlashCommandBuilder, MessageFlags, InteractionContextType } = require('discord.js');
const tickets = require('../src/tickets');
const features = require('../src/features');

const eph = [MessageFlags.Ephemeral];

module.exports = {
  data: new SlashCommandBuilder().setName('ticket').setDescription('Your tickets, and tools for staff inside a ticket.').setContexts(InteractionContextType.Guild)
    .addSubcommand(s => s.setName('mine').setDescription('Your tickets in this server.'))
    .addSubcommand(s => s.setName('stats').setDescription('Ticket numbers for this server (staff only).'))
    .addSubcommand(s => s.setName('close').setDescription('Close the ticket you are in.')
      .addStringOption(o => o.setName('reason').setDescription('Why it is being closed').setMaxLength(500)))
    .addSubcommand(s => s.setName('add').setDescription('Add someone to the ticket you are in (staff only).')
      .addUserOption(o => o.setName('person').setDescription('Who to add').setRequired(true)))
    .addSubcommand(s => s.setName('remove').setDescription('Remove someone from the ticket you are in (staff only).')
      .addUserOption(o => o.setName('person').setDescription('Who to remove').setRequired(true))),

  async execute(interaction) {
    if (!features.on('tickets', interaction.guild.id)) return interaction.reply({ ...features.offReply('tickets', interaction.guild.id, interaction.guild.name), flags: eph });
    const sub = interaction.options.getSubcommand(), st = tickets.settings(interaction.guild.id);
    if (sub === 'mine') return interaction.reply(await tickets.mine(interaction.guild, interaction.user));
    if (sub === 'stats') {
      if (!tickets.isStaff(interaction.member, st)) return interaction.reply({ content: 'Only staff can see ticket stats.', flags: eph });
      return interaction.reply(await tickets.stats(interaction.guild));
    }
    if (sub === 'close') {
      const reason = interaction.options.getString('reason');
      return tickets.askClose(interaction, reason);
    }
    return tickets.userPicked(interaction, sub, [interaction.options.getUser('person').id]);
  },
};
