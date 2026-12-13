const { SlashCommandBuilder, InteractionContextType, MessageFlags } = require('discord.js');
const eph = [MessageFlags.Ephemeral];

// A note to yourself, sent back later (src/reminders.js). Works in a server, and the note can come back as a private message.
module.exports = {
  data: new SlashCommandBuilder().setName('remind').setDescription('Ask me to remind you of something later.')
    .addSubcommand(s => s.setName('me').setDescription('Set a reminder')
      .addStringOption(o => o.setName('in').setDescription('How long from now, like 30m, 2h or 1 day 4 hours').setRequired(true).setMaxLength(40))
      .addStringOption(o => o.setName('about').setDescription('What to remind you of').setRequired(true).setMaxLength(500))
      .addBooleanOption(o => o.setName('here').setDescription('Remind you in this channel instead of a private message')))
    .addSubcommand(s => s.setName('list').setDescription('Your waiting reminders'))
    .addSubcommand(s => s.setName('cancel').setDescription('Cancel a reminder').addIntegerOption(o => o.setName('number').setDescription('The number from /remind list').setRequired(true)))
    .setContexts(InteractionContextType.Guild),

  async execute(interaction) {
    const r = require('../src/reminders'), { duration } = require('../src/duration'), sub = interaction.options.getSubcommand();
    if (sub === 'me') {
      const ms = r.parseSpan(interaction.options.getString('in'));
      if (!ms) return interaction.reply({ content: 'I could not read that length of time. Try **30m**, **2h**, **1 day 4 hours** or **1w**.', flags: eph });
      if (ms < r.MIN_MS) return interaction.reply({ content: 'That is too soon. The shortest reminder is 10 seconds.', flags: eph });
      if (ms > r.MAX_MS) return interaction.reply({ content: 'That is too far away. The longest reminder is one year.', flags: eph });
      const here = interaction.options.getBoolean('here') === true;
      const out = await r.add({ userId: interaction.user.id, guildId: interaction.guildId, channelId: here ? interaction.channelId : null, text: interaction.options.getString('about'), dueAt: Date.now() + ms });
      if (!out.ok) return interaction.reply({ content: out.error, flags: eph });
      return interaction.reply({ content: `⏰ Got it. I will remind you ${here ? 'here' : 'in a private message'} <t:${Math.floor((Date.now() + ms) / 1000)}:R> (in ${duration(ms)}). Reminder **#${out.id}**.${here ? '' : '\n-# Your private messages from server members need to be open for this.'}`, flags: eph });
    }
    if (sub === 'list') {
      const rows = await r.list(interaction.user.id);
      return interaction.reply({ content: rows.length ? rows.map(x => `**#${x.id}** <t:${Math.floor(x.dueAt / 1000)}:R> · ${x.channelId ? 'in a channel' : 'private'} · ${x.text.slice(0, 80)}`).join('\n') : 'You have no reminders waiting. Set one with **/remind me**.', flags: eph, allowedMentions: { parse: [] } });
    }
    const done = await r.cancel(interaction.user.id, interaction.options.getInteger('number'));
    return interaction.reply({ content: done ? 'Cancelled.' : 'You have no reminder with that number. **/remind list** shows yours.', flags: eph });
  },
};
