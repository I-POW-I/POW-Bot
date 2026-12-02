const { SlashCommandBuilder, MessageFlags, InteractionContextType } = require('discord.js');
const cr = require('../src/customReplies');
const messages = require('../src/messages');

module.exports = {
  data: new SlashCommandBuilder().setName('reply').setDescription('Run one of this server\'s custom commands.').setContexts(InteractionContextType.Guild)
    .addStringOption(o => o.setName('name').setDescription('The command').setRequired(true).setAutocomplete(true)),
  async autocomplete(interaction) {
    const typed = String(interaction.options.getFocused() || '').toLowerCase();
    const rows = (await cr.all(interaction.guild.id)).filter(r => r.kind === 'command' && r.trigger.includes(typed)).slice(0, 25);
    return interaction.respond(rows.map(r => ({ name: r.trigger, value: r.trigger })));
  },
  async execute(interaction) {
    const { guild } = interaction, name = interaction.options.getString('name').toLowerCase();
    if (!cr.settings(guild.id).on) return interaction.reply({ content: messages.plain('reply.off', guild.id, {}), flags: [MessageFlags.Ephemeral] });
    const r = (await cr.all(guild.id)).find(x => x.kind === 'command' && x.trigger === name);
    if (!r) return interaction.reply({ content: messages.plain('reply.none', guild.id, {}), flags: [MessageFlags.Ephemeral] });
    if (!cr.allowed(r, interaction.member, interaction.channel.id)) return interaction.reply({ content: messages.plain('reply.notHere', guild.id, {}), flags: [MessageFlags.Ephemeral] });
    await cr.mark(r, interaction.channel.id);
    return interaction.reply(cr.payload(r, cr.context(guild, interaction.user, interaction.channel)));
  },
};
