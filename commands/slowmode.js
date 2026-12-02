const { SlashCommandBuilder, EmbedBuilder, MessageFlags, PermissionFlagsBits, ChannelType, InteractionContextType } = require('discord.js');
const mod = require('../src/moderation');
const { duration } = require('../src/duration');
const messages = require('../src/messages');

module.exports = {
  data: new SlashCommandBuilder().setName('slowmode').setDescription('Limit how often each member can send a message in a channel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels).setContexts(InteractionContextType.Guild)
    .addStringOption(o => o.setName('length').setDescription('Time between messages, like 10s, 5m or 1h. Use off to turn it off.').setRequired(true))
    .addChannelOption(o => o.setName('channel').setDescription('Which channel (default: this one)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),

  async execute(interaction) {
    const channel = interaction.options.getChannel('channel') || interaction.channel;
    const say = (key, vars = {}) => messages.plain(key, interaction.guild.id, { server: interaction.guild.name, channel: `${channel}`, ...vars });
    const text = interaction.options.getString('length').trim().toLowerCase();
    const ms = ['off', '0', 'none'].includes(text) ? 0 : mod.parseDuration(text);
    if (ms === null || ms > 6 * 3_600_000) return interaction.reply({ content: say('cmd.slowBad'), flags: [MessageFlags.Ephemeral] });
    if (!interaction.guild.members.me.permissions.has(PermissionFlagsBits.ManageChannels)) return interaction.reply({ content: say('cmd.needChannels'), flags: [MessageFlags.Ephemeral] });

    try { await channel.setRateLimitPerUser(Math.round(ms / 1000), `${mod.tagOf(interaction.user)}: slowmode`); }
    catch (err) { return interaction.reply({ content: say('cmd.refused', { error: err.message }), flags: [MessageFlags.Ephemeral] }); }

    await mod.sendLog(interaction.guild, new EmbedBuilder().setColor(0x5865F2).setTitle(ms ? 'Slowmode on' : 'Slowmode off')
      .addFields({ name: 'Channel', value: `${channel}`, inline: true }, { name: 'Moderator', value: `${interaction.user}`, inline: true },
        ...(ms ? [{ name: 'Every', value: duration(ms, { seconds: true }), inline: true }] : [])));
    return interaction.reply({ content: ms ? say('cmd.slowOn', { duration: duration(ms, { seconds: true }) }) : say('cmd.slowOff'), flags: [MessageFlags.Ephemeral] });
  },
};
