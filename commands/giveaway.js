const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, InteractionContextType, ChannelType, EmbedBuilder } = require('discord.js');
const gw = require('../src/giveaways');
const mod = require('../src/moderation');
const messages = require('../src/messages');

const eph = [MessageFlags.Ephemeral];
module.exports = {
  data: new SlashCommandBuilder().setName('giveaway').setDescription('Run giveaways.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setContexts(InteractionContextType.Guild)
    .addSubcommand(s => s.setName('start').setDescription('Start a giveaway.')
      .addStringOption(o => o.setName('prize').setDescription('What is being given away').setRequired(true).setMaxLength(200))
      .addStringOption(o => o.setName('length').setDescription('How long, like 1h, 2d or 1w').setRequired(true))
      .addIntegerOption(o => o.setName('winners').setDescription('How many winners (default 1)').setMinValue(1).setMaxValue(gw.MAX_WINNERS))
      .addChannelOption(o => o.setName('channel').setDescription('Where to post it (default: here)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addRoleOption(o => o.setName('role').setDescription('Only people with this role can enter'))
      .addIntegerOption(o => o.setName('voice_minutes').setDescription('Minutes in voice on this server needed to enter').setMinValue(1))
      .addIntegerOption(o => o.setName('account_days').setDescription('Account age in days needed to enter').setMinValue(1))
      .addStringOption(o => o.setName('starts_in').setDescription('Start later, like 30m or 1d (default: now)')))
    .addSubcommand(s => s.setName('end').setDescription('End one now and pick winners.').addIntegerOption(o => o.setName('id').setDescription('The giveaway number').setRequired(true)))
    .addSubcommand(s => s.setName('reroll').setDescription('Pick another winner.').addIntegerOption(o => o.setName('id').setDescription('The giveaway number').setRequired(true)).addIntegerOption(o => o.setName('count').setDescription('How many new winners (default 1)').setMinValue(1).setMaxValue(10)))
    .addSubcommand(s => s.setName('list').setDescription('Giveaways running or waiting to start.')),
  async execute(interaction) {
    const { guild } = interaction, sub = interaction.options.getSubcommand();
    if (sub === 'list') {
      const rows = await gw.list(guild.id);
      return interaction.reply({ flags: eph, embeds: [new EmbedBuilder().setColor(0xF5B642).setTitle('Giveaways').setDescription(rows.length ? rows.map(g => `**${g.id}** · ${g.prize} · ${g.status === 'scheduled' ? `starts <t:${Math.floor(Number(g.start_at) / 1000)}:R>` : `ends <t:${Math.floor(Number(g.ends_at) / 1000)}:R>`}`).join('\n') : 'None running.')] });
    }
    await interaction.deferReply({ flags: eph });
    const say = (key, vars = {}) => messages.plain(key, guild.id, vars), who = (ids) => ids.map(w => `<@${w}>`).join(' ');
    if (sub === 'end') { const r = await gw.end(guild, interaction.options.getInteger('id')); return interaction.editReply({ content: !r ? say('giveaway.cmdNotFound') : r.winners.length ? say('giveaway.cmdEnded', { winners: who(r.winners) }) : say('giveaway.cmdEndedNone'), allowedMentions: { parse: [] } }); }
    if (sub === 'reroll') { const r = await gw.reroll(guild, interaction.options.getInteger('id'), interaction.options.getInteger('count') || 1); return interaction.editReply({ content: !r ? say('giveaway.cmdRerollNotFound') : r.winners.length ? say('giveaway.cmdRerolled', { winners: who(r.winners) }) : say('giveaway.cmdNobodyElse'), allowedMentions: { parse: [] } }); }
    const ms = mod.parseDuration(interaction.options.getString('length')), startMs = interaction.options.getString('starts_in') ? mod.parseDuration(interaction.options.getString('starts_in')) : 0;
    if (!ms || ms < gw.MIN_MS || ms > gw.MAX_MS) return interaction.editReply({ content: say('giveaway.cmdBadLength') });
    if (startMs === null) return interaction.editReply({ content: say('giveaway.cmdBadStart') });
    const channel = interaction.options.getChannel('channel') || interaction.channel, me = guild.members.me;
    if (!channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) return interaction.editReply({ content: say('giveaway.cmdCannotPost', { channel: `${channel}` }) });
    const startAt = startMs ? Date.now() + startMs : null;
    let g; try { g = await gw.create({ guildId: guild.id, channelId: channel.id, prize: interaction.options.getString('prize'), winners: interaction.options.getInteger('winners') || 1, endsAt: (startAt || Date.now()) + ms, startAt, hostId: interaction.user.id, reqRole: interaction.options.getRole('role')?.id || null, reqVoiceMin: interaction.options.getInteger('voice_minutes'), reqAgeDays: interaction.options.getInteger('account_days') }); }
    catch (err) { return interaction.editReply({ content: err.said ? err.message : `⚠️ ${err.message}` }); }
    if (g.status === 'running') await gw.post(guild, g);
    return interaction.editReply({ content: g.status === 'running' ? say('giveaway.cmdLive', { id: g.id, channel: `${channel}` }) : say('giveaway.cmdScheduled', { id: g.id, time: `<t:${Math.floor(startAt / 1000)}:R>`, channel: `${channel}` }) });
  },
};
