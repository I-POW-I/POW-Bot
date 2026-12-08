const { SlashCommandBuilder, MessageFlags, InteractionContextType } = require('discord.js');
const apps = require('../src/applications');
const features = require('../src/features');

const eph = [MessageFlags.Ephemeral];
const position = (o) => o.setName('position').setDescription('Only this position').setAutocomplete(true);

/** Which option each subcommand needs. A bot manager role can allow or block each one; otherwise the review staff and Manage Server can. */
const NEEDS = { pending: 'apps.review', review: 'apps.review', history: 'apps.history', stats: 'apps.history', blacklist: 'apps.blacklist', export: 'apps.export' };

module.exports = {
  data: new SlashCommandBuilder().setName('application').setDescription('Tools for the people who review applications.').setContexts(InteractionContextType.Guild)
    .addSubcommand(s => s.setName('pending').setDescription('Applications waiting for a decision.').addStringOption(position))
    .addSubcommand(s => s.setName('review').setDescription('Open one application with its buttons.')
      .addIntegerOption(o => o.setName('number').setDescription('The application number').setRequired(true).setMinValue(1)))
    .addSubcommand(s => s.setName('history').setDescription('Every application from one person.')
      .addUserOption(o => o.setName('person').setDescription('Who to look up').setRequired(true)))
    .addSubcommand(s => s.setName('stats').setDescription('Numbers for the applications in this server.').addStringOption(position))
    .addSubcommandGroup(g => g.setName('blacklist').setDescription('Stop people from applying.')
      .addSubcommand(s => s.setName('add').setDescription('Stop someone from applying.')
        .addUserOption(o => o.setName('person').setDescription('Who to block').setRequired(true))
        .addStringOption(o => o.setName('reason').setDescription('Why (only staff see this)').setMaxLength(200)))
      .addSubcommand(s => s.setName('remove').setDescription('Let someone apply again.')
        .addUserOption(o => o.setName('person').setDescription('Who to unblock').setRequired(true)))
      .addSubcommand(s => s.setName('list').setDescription('Who is blocked.')))
    .addSubcommand(s => s.setName('export').setDescription('A spreadsheet file (CSV) of applications.').addStringOption(position)
      .addStringOption(o => o.setName('status').setDescription('Only these').addChoices({ name: 'Waiting', value: 'pending' }, { name: 'Accepted', value: 'accepted' }, { name: 'Denied', value: 'denied' }, { name: 'Withdrawn', value: 'withdrawn' }, { name: 'Expired', value: 'expired' }))),

  async autocomplete(interaction) {
    const st = apps.settings(interaction.guild.id), typed = String(interaction.options.getFocused() || '').toLowerCase();
    return interaction.respond(st.positions.filter(p => p.label.toLowerCase().includes(typed)).slice(0, 25).map(p => ({ name: p.label.slice(0, 100), value: p.id })));
  },

  async execute(interaction) {
    if (!features.on('applications', interaction.guild.id)) return interaction.reply({ ...features.offReply('applications', interaction.guild.id, interaction.guild.name), flags: eph });
    const group = interaction.options.getSubcommandGroup(false), sub = interaction.options.getSubcommand();
    const st = apps.settings(interaction.guild.id), key = NEEDS[group || sub];
    if (!apps.may(interaction.member, st, key)) return interaction.reply({ content: '⚠️ Only the application staff can do that.', flags: eph });
    const pos = interaction.options.getString('position');
    if (pos && !apps.positionOf(st, pos)) return interaction.reply({ content: 'I do not know that position. Pick one from the list.', flags: eph });
    if (sub === 'pending') return interaction.reply(await apps.pendingList(interaction.guild, pos));
    if (sub === 'review') return apps.reviewOne(interaction, interaction.options.getInteger('number'));
    if (sub === 'history') return interaction.reply(await apps.historyOf(interaction.guild, interaction.options.getUser('person')));
    if (sub === 'stats') return interaction.reply(await apps.statsOf(interaction.guild, pos));
    if (sub === 'export') { await interaction.deferReply({ flags: eph }); return interaction.editReply(await apps.exportOf(interaction.guild, { position: pos, status: interaction.options.getString('status') })); }
    if (group === 'blacklist') {
      if (sub === 'list') return interaction.reply(apps.blockedList(interaction.guild));
      const user = interaction.options.getUser('person');
      if (sub === 'add') {
        if (user.bot || user.id === interaction.user.id) return interaction.reply({ content: 'Pick someone else.', flags: eph });
        const r = apps.block(interaction.guild, user, interaction.options.getString('reason'), interaction.user);
        return interaction.reply({ content: `${r.ok ? '' : '⚠️ '}${r.text}`, flags: eph, allowedMentions: { parse: [] } });
      }
      const r = apps.unblock(interaction.guild, user);
      return interaction.reply({ content: `${r.ok ? '' : '⚠️ '}${r.text}`, flags: eph, allowedMentions: { parse: [] } });
    }
    return interaction.reply({ content: 'I do not know that one.', flags: eph });
  },
};
