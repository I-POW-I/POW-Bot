const { SlashCommandBuilder, MessageFlags, InteractionContextType, PermissionFlagsBits } = require('discord.js');
const tracker = require('../src/inviteTracker');
const features = require('../src/features');
const { audit } = require('../src/diagnostics');

const eph = MessageFlags.Ephemeral;
const quiet = { parse: [] };

module.exports = {
  data: new SlashCommandBuilder().setName('invites').setDescription('Who invited whom: invite counts, the leaderboard and your own link.').setContexts(InteractionContextType.Guild)
    .addSubcommand(s => s.setName('show').setDescription('How many people someone has invited.')
      .addUserOption(o => o.setName('person').setDescription('Who to look up (default: you)')))
    .addSubcommand(s => s.setName('leaderboard').setDescription('Who has brought the most people.')
      .addStringOption(o => o.setName('period').setDescription('How far back to look (default: all time)').addChoices(...Object.entries(tracker.PERIODS).map(([value, p]) => ({ name: p.label, value })))))
    .addSubcommand(s => s.setName('link').setDescription('Get your own invite link, so people you bring are counted for you.'))
    .addSubcommand(s => s.setName('who').setDescription('See how someone joined (Manage Server only).')
      .addUserOption(o => o.setName('person').setDescription('Who to look up').setRequired(true)))
    .addSubcommand(s => s.setName('adjust').setDescription('Add or take away invites by hand (Manage Server only).')
      .addUserOption(o => o.setName('person').setDescription('Whose count to change').setRequired(true))
      .addIntegerOption(o => o.setName('amount').setDescription('How many to add (negative to take away)').setMinValue(-1000).setMaxValue(1000).setRequired(true))
      .addStringOption(o => o.setName('reason').setDescription('Why (kept in the bot\'s audit log)').setMaxLength(200)))
    .addSubcommand(s => s.setName('reset').setDescription('Clear one person\'s invite records and bonus (Manage Server only).')
      .addUserOption(o => o.setName('person').setDescription('Whose records to clear').setRequired(true))),

  async execute(interaction) {
    const guild = interaction.guild, sub = interaction.options.getSubcommand();
    if (!features.on('invites', guild.id)) return interaction.reply({ ...features.offReply('invites', guild.id, guild.name), flags: eph });
    if (!tracker.settings(guild.id).on) return interaction.reply({ content: 'Invite tracking is not switched on in this server. An admin can turn it on in /setup > Invites.', flags: eph });
    const staff = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild);
    if (['who', 'adjust', 'reset'].includes(sub) && !staff) return interaction.reply({ content: 'You need the **Manage Server** permission to do that.', flags: eph });

    if (sub === 'show') {
      const person = interaction.options.getMember('person') || interaction.member || interaction.user;
      const user = person.user || person;
      if (user.bot) return interaction.reply({ content: 'Bots do not invite people.', flags: eph });
      return interaction.reply(await tracker.showCard(guild, user, person.displayName || user.username));
    }
    if (sub === 'leaderboard') { await interaction.deferReply(); return interaction.editReply(await tracker.board(guild, interaction.options.getString('period') || 'all')); }
    if (sub === 'link') {
      await interaction.deferReply({ flags: eph });
      const r = await tracker.personalLink(guild, interaction.user);
      return interaction.editReply({ content: r.ok ? `${r.made ? 'Here is your own link' : 'Your link'}: ${r.url}\nEveryone who joins with it is counted for you. It never expires.` : `⚠️ ${r.text}` });
    }
    const user = interaction.options.getUser('person');
    if (sub === 'who') return interaction.reply({ ...(await tracker.whoCard(guild, user)), flags: eph });
    if (sub === 'adjust') {
      const amount = interaction.options.getInteger('amount'), reason = interaction.options.getString('reason');
      if (!amount) return interaction.reply({ content: 'An amount of 0 changes nothing.', flags: eph });
      const bonus = await tracker.adjust(guild, user.id, amount), c = await tracker.counts(guild.id, user.id);
      audit({ action: `Invites: ${amount > 0 ? 'added' : 'took away'} ${Math.abs(amount)}`, actor: interaction.user, guild, details: `${user.tag}${reason ? `, ${reason}` : ''}` });
      return interaction.reply({ content: `${user} now has **${c.total}** invite${c.total === 1 ? '' : 's'} (bonus ${bonus > 0 ? '+' : ''}${bonus}).`, flags: eph, allowedMentions: quiet });
    }
    return interaction.reply({ content: `Clear everything recorded for ${user}: the people they invited and any bonus? The people stay in the server. This cannot be undone.`, components: [tracker.confirmRow(interaction.user.id, user.id)], flags: eph, allowedMentions: quiet });
  },
};
