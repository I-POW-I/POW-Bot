const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, InteractionContextType, ChannelType } = require('discord.js');
const ev = require('../src/serverEvents');
const mod = require('../src/moderation');
const { duration } = require('../src/duration');

module.exports = {
  data: new SlashCommandBuilder().setName('event').setDescription('Plan server events. People press Interested to RSVP.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageEvents).setContexts(InteractionContextType.Guild)
    .addSubcommand(s => s.setName('create').setDescription('Plan an event.')
      .addStringOption(o => o.setName('name').setDescription('What it is called').setRequired(true).setMaxLength(100))
      .addStringOption(o => o.setName('starts_in').setDescription('When it starts from now, like 2h, 1d or 3d12h').setRequired(true))
      .addStringOption(o => o.setName('type').setDescription('Where it happens').setRequired(true).addChoices({ name: 'A voice channel', value: 'voice' }, { name: 'A stage channel', value: 'stage' }, { name: 'Somewhere else', value: 'external' }))
      .addChannelOption(o => o.setName('channel').setDescription('The voice or stage channel').addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice))
      .addStringOption(o => o.setName('location').setDescription('For "somewhere else": the place or link').setMaxLength(100))
      .addStringOption(o => o.setName('description').setDescription('What to expect').setMaxLength(1000))
      .addStringOption(o => o.setName('length').setDescription('How long it lasts, like 1h30m (default 1 hour)'))
      .addStringOption(o => o.setName('repeat').setDescription('Make the next one by itself').addChoices(...Object.entries(ev.REPEATS).map(([value, name]) => ({ name, value }))))
      .addIntegerOption(o => o.setName('remind').setDescription('Remind people this many minutes before it starts').setMinValue(5).setMaxValue(1440)))
    .addSubcommand(s => s.setName('list').setDescription('Planned events.'))
    .addSubcommand(s => s.setName('cancel').setDescription('Cancel a planned event.').addStringOption(o => o.setName('name').setDescription('Which one').setRequired(true).setAutocomplete(true))),
  async autocomplete(interaction) {
    const typed = String(interaction.options.getFocused() || '').toLowerCase();
    const list = [...(await interaction.guild.scheduledEvents.fetch()).values()].filter(e => e.name.toLowerCase().includes(typed)).slice(0, 25);
    return interaction.respond(list.map(e => ({ name: e.name.slice(0, 100), value: e.id })));
  },
  async execute(interaction) {
    const { guild } = interaction, sub = interaction.options.getSubcommand(), eph = [MessageFlags.Ephemeral], say = (key, vars = {}) => require('../src/messages').plain(key, guild.id, vars);
    await interaction.deferReply({ flags: eph });
    if (sub === 'list') { const l = [...(await guild.scheduledEvents.fetch()).values()]; return interaction.editReply({ content: l.length ? l.map(e => `**${e.name}** · <t:${Math.floor(e.scheduledStartTimestamp / 1000)}:R> · ${e.userCount ?? 0} interested`).join('\n') : say('event.cmdNone') }); }
    if (sub === 'cancel') { const e = await guild.scheduledEvents.fetch(interaction.options.getString('name')).catch(() => null); if (!e) return interaction.editReply({ content: say('event.cmdNotFound') }); await e.delete().catch(() => {}); ev.forget(guild.id, e.id); return interaction.editReply({ content: say('event.cmdCancelled', { name: e.name }) }); }
    const type = interaction.options.getString('type'), ch = interaction.options.getChannel('channel'), start = mod.parseDuration(interaction.options.getString('starts_in')), len = interaction.options.getString('length') ? mod.parseDuration(interaction.options.getString('length')) : null;
    if (!start) return interaction.editReply({ content: say('event.cmdBadStart') });
    if (type !== 'external' && !ch) return interaction.editReply({ content: say('event.cmdNeedChannel') });
    if (!guild.members.me.permissions.has(PermissionFlagsBits.ManageEvents)) return interaction.editReply({ content: say('event.cmdNeedPerm') });
    try {
      const e = await ev.create(guild, { name: interaction.options.getString('name'), startMs: Date.now() + start, type, channelId: ch?.id, location: interaction.options.getString('location'), description: interaction.options.getString('description'), durationMs: len, repeat: interaction.options.getString('repeat') || 'none', remind: interaction.options.getInteger('remind') || 0 });
      return interaction.editReply({ content: say('event.cmdPlanned', { name: e.name, time: duration(start), link: e.url, note: !ev.settings(guild.id).channelId && interaction.options.getInteger('remind') ? say('event.cmdNeedRemindChannel') : '' }) });
    } catch (err) { return interaction.editReply({ content: `⚠️ ${err.message}` }); }
  },
};
