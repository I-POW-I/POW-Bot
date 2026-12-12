const { SlashCommandBuilder, MessageFlags, InteractionContextType } = require('discord.js');
const tickets = require('../src/tickets');
const features = require('../src/features');

const eph = [MessageFlags.Ephemeral];

module.exports = {
  data: new SlashCommandBuilder().setName('ticket').setDescription('Your tickets, and tools for staff inside a ticket.').setContexts(InteractionContextType.Guild)
    .addSubcommand(s => s.setName('mine').setDescription('Your tickets in this server.'))
    .addSubcommand(s => s.setName('stats').setDescription('Ticket numbers for this server (staff only).'))
    .addSubcommand(s => s.setName('info').setDescription('Details of the ticket you are in.'))
    .addSubcommand(s => s.setName('close').setDescription('Close the ticket you are in.')
      .addStringOption(o => o.setName('reason').setDescription('Why it is being closed').setMaxLength(500)))
    .addSubcommand(s => s.setName('closerequest').setDescription('Ask the person who opened the ticket if it can be closed (staff only).'))
    .addSubcommand(s => s.setName('open').setDescription('Reopen a closed ticket (staff only).'))
    .addSubcommand(s => s.setName('delete').setDescription('Delete a closed ticket for good (staff only).'))
    .addSubcommand(s => s.setName('claim').setDescription('Take the ticket you are in (staff only).'))
    .addSubcommand(s => s.setName('unclaim').setDescription('Hand the ticket back so anyone can claim it (staff only).'))
    .addSubcommand(s => s.setName('assign').setDescription('Hand the ticket to another staff member (staff only).')
      .addUserOption(o => o.setName('person').setDescription('Who takes over').setRequired(true)))
    .addSubcommand(s => s.setName('add').setDescription('Add a person or a role to the ticket you are in (staff only).')
      .addUserOption(o => o.setName('person').setDescription('Who to add'))
      .addRoleOption(o => o.setName('role').setDescription('Or a role to add')))
    .addSubcommand(s => s.setName('remove').setDescription('Remove a person or a role from the ticket you are in (staff only).')
      .addUserOption(o => o.setName('person').setDescription('Who to remove'))
      .addRoleOption(o => o.setName('role').setDescription('Or a role to remove')))
    .addSubcommand(s => s.setName('rename').setDescription('Rename the ticket you are in (staff only).')
      .addStringOption(o => o.setName('name').setDescription('The new name').setRequired(true).setMaxLength(90)))
    .addSubcommand(s => s.setName('move').setDescription('Change the kind of ticket, for example from Support to Report (staff only).')
      .addStringOption(o => o.setName('category').setDescription('The kind of ticket to move it to').setRequired(true).setAutocomplete(true)))
    .addSubcommand(s => s.setName('escalate').setDescription('Send the ticket on to another kind of ticket and its team (staff only).')
      .addStringOption(o => o.setName('category').setDescription('The kind of ticket to send it to').setRequired(true).setAutocomplete(true))
      .addStringOption(o => o.setName('reason').setDescription('Why it is being escalated').setMaxLength(500)))
    .addSubcommand(s => s.setName('priority').setDescription('Set how urgent the ticket is (staff only).')
      .addStringOption(o => o.setName('level').setDescription('How urgent').setRequired(true).addChoices(
        { name: 'Low', value: 'low' }, { name: 'Normal', value: 'normal' }, { name: 'High', value: 'high' }, { name: 'Urgent', value: 'urgent' })))
    .addSubcommand(s => s.setName('note').setDescription('Add a note only staff can read (staff only).')
      .addStringOption(o => o.setName('text').setDescription('The note').setRequired(true).setMaxLength(500)))
    .addSubcommand(s => s.setName('notes').setDescription('Read the notes on this ticket (staff only).'))
    .addSubcommand(s => s.setName('transcript').setDescription('Save a transcript of the ticket you are in (staff only).')
      .addStringOption(o => o.setName('format').setDescription('The file to make (the server\'s own choice if you leave this)').addChoices(
        ...Object.entries(tickets.FORMATS).map(([value, f]) => ({ name: f.label, value })))))
    .addSubcommand(s => s.setName('reply').setDescription('Send one of the saved replies (staff only).')
      .addStringOption(o => o.setName('name').setDescription('Which saved reply').setRequired(true).setAutocomplete(true))),

  async autocomplete(interaction) {
    if (!interaction.guild) return interaction.respond([]);
    const st = tickets.settings(interaction.guild.id), focus = interaction.options.getFocused(true), q = String(focus.value || '').toLowerCase();
    const list = focus.name === 'category'
      ? st.categories.map(c => ({ name: c.label, value: c.key }))
      : st.replies.map(r => ({ name: r.name, value: r.key || r.name }));
    return interaction.respond(list.filter(x => x.name.toLowerCase().includes(q)).slice(0, 25).map(x => ({ name: x.name.slice(0, 100), value: String(x.value).slice(0, 100) })));
  },

  async execute(interaction) {
    if (!features.on('tickets', interaction.guild.id)) return interaction.reply({ ...features.offReply('tickets', interaction.guild.id, interaction.guild.name), flags: eph });
    const sub = interaction.options.getSubcommand(), st = tickets.settings(interaction.guild.id);
    const opt = (n) => interaction.options.getString(n);
    if (sub === 'mine') return interaction.reply(await tickets.mine(interaction.guild, interaction.user));
    if (sub === 'stats') {
      if (!tickets.may(interaction.member, st, null, 'tickets.stats', interaction.memberPermissions)) return interaction.reply({ content: 'Only staff can see ticket stats.', flags: eph });
      return interaction.reply(await tickets.stats(interaction.guild));
    }
    if (sub === 'close') return tickets.askClose(interaction, opt('reason'));
    if (sub === 'closerequest') return tickets.askOpener(interaction);
    if (sub === 'open') return tickets.reopen(interaction);
    if (sub === 'delete') return tickets.deleteTicket(interaction);
    if (sub === 'claim') return tickets.claim(interaction);
    if (sub === 'unclaim') return tickets.unclaim(interaction);
    if (sub === 'transcript') return tickets.transcriptNow(interaction, opt('format'));
    if (sub === 'info') return tickets.showInfo(interaction);
    if (sub === 'notes') return tickets.showNotes(interaction);
    if (sub === 'note') return tickets.addNote(interaction, opt('text'));
    if (sub === 'rename') return tickets.renameTo(interaction, opt('name'));
    if (sub === 'priority') return tickets.setPriority(interaction, opt('level'));
    if (sub === 'move') return tickets.moveCategory(interaction, opt('category'));
    if (sub === 'escalate') return tickets.moveCategory(interaction, opt('category'), { reason: (opt('reason') || '').trim() });
    if (sub === 'reply') return tickets.sayReply(interaction, opt('name'));
    if (sub === 'assign') return tickets.userPicked(interaction, 'move', [interaction.options.getUser('person').id]);
    // add and remove: a person or a role
    const person = interaction.options.getUser('person'), role = interaction.options.getRole('role');
    if (!person && !role) return interaction.reply({ content: 'Pick a person or a role.', flags: eph });
    if (person && role) return interaction.reply({ content: 'Pick a person or a role, not both at once.', flags: eph });
    if (role) return tickets.peopleRole(interaction, sub, role);
    return tickets.userPicked(interaction, sub, [person.id]);
  },
};
