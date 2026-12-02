const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, InteractionContextType } = require('discord.js');
const nuke = require('../src/antinuke');
const messages = require('../src/messages');

module.exports = {
  data: new SlashCommandBuilder().setName('lockdown').setDescription('Panic button: stop everyone from sending messages in every channel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setContexts(InteractionContextType.Guild)
    .addSubcommand(s => s.setName('on').setDescription('Lock every channel now.'))
    .addSubcommand(s => s.setName('off').setDescription('Put every channel back the way it was.')),
  async execute(interaction) {
    const { guild, user } = interaction, on = interaction.options.getSubcommand() === 'on';
    if (!guild.members.me.permissions.has(PermissionFlagsBits.ManageChannels)) return interaction.reply({ content: messages.plain('cmd.needChannels', guild.id, {}), flags: [MessageFlags.Ephemeral] });
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const r = on ? await nuke.lockdown(guild, user) : await nuke.unlock(guild, user);
    if (!r.ok) return interaction.editReply({ content: `⚠️ ${r.text}` });
    return interaction.editReply({ content: messages.plain(on ? 'lockdown.on' : 'lockdown.off', guild.id, { count: `${r.done} channel${r.done === 1 ? '' : 's'}`, failed: r.failed ? `, ${r.failed} I could not change` : '' }) });
  },
};
