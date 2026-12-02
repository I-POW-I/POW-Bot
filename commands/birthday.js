const { SlashCommandBuilder, MessageFlags, InteractionContextType } = require('discord.js');
const b = require('../src/birthdays');
const messages = require('../src/messages');

const eph = [MessageFlags.Ephemeral];
const monthOption = (o) => o.setName('month').setDescription('The month').setRequired(true).addChoices(...b.MONTHS.map((name, i) => ({ name, value: i + 1 })));
const dayOption = (o) => o.setName('day').setDescription('The day of the month').setRequired(true).setMinValue(1).setMaxValue(31);
const yearOption = (o) => o.setName('year').setDescription('The year, only if they want it saved (it is only shown if the server allows ages)').setMinValue(1900).setMaxValue(new Date().getFullYear());
const zoneOption = (o) => o.setName('timezone').setDescription('Their time zone, like Europe/London or America/New_York (default: the server\'s)');

module.exports = {
  data: new SlashCommandBuilder().setName('birthday').setDescription('Save birthdays so the bot can celebrate them.').setContexts(InteractionContextType.Guild)
    .addSubcommand(s => s.setName('set').setDescription('Save your own birthday.').addIntegerOption(dayOption).addIntegerOption(monthOption).addIntegerOption(yearOption).addStringOption(zoneOption))
    .addSubcommand(s => s.setName('add').setDescription('Save a friend\'s birthday. They are told, and can remove or lock it.').addUserOption(o => o.setName('member').setDescription('Whose birthday').setRequired(true)).addIntegerOption(dayOption).addIntegerOption(monthOption).addIntegerOption(yearOption).addStringOption(zoneOption))
    .addSubcommand(s => s.setName('remove').setDescription('Remove your birthday (staff can remove someone else\'s).').addUserOption(o => o.setName('member').setDescription('Whose birthday (default: yours)')))
    .addSubcommand(s => s.setName('lock').setDescription('Stop anyone else from changing your birthday. Run it again to unlock.'))
    .addSubcommand(s => s.setName('timezone').setDescription('Set the time zone your birthday is celebrated in.').addStringOption(o => o.setName('zone').setDescription('Like Europe/London or America/New_York').setRequired(true)))
    .addSubcommand(s => s.setName('show').setDescription('See a saved birthday.').addUserOption(o => o.setName('member').setDescription('Whose birthday (default: yours)')))
    .addSubcommand(s => s.setName('upcoming').setDescription('The next birthdays in this server.')),

  async execute(interaction) {
    const guild = interaction.guild, sub = interaction.options.getSubcommand(), by = interaction.user;
    const reply = (content) => interaction.reply({ content, flags: eph, allowedMentions: { parse: [] } });
    const s = b.settings(guild.id);
    const say = (key, vars) => messages.plain(key, guild.id, { server: guild.name, ...vars });
    const ask = () => {
      const day = interaction.options.getInteger('day'), month = interaction.options.getInteger('month'), year = interaction.options.getInteger('year');
      const zone = interaction.options.getString(sub === 'timezone' ? 'zone' : 'timezone');
      if (!b.validDate(month, day)) return { error: `${b.MONTHS[month - 1]} does not have a ${day}${[11, 12, 13].includes(day % 100) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[day % 10] || 'th')}. Check the day and month.` };
      if (year != null && !b.validYear(year)) return { error: 'That year does not look right.' };
      if (zone && !b.validZone(zone)) return { error: `\`${zone}\` is not a time zone I know. Use a name like \`Europe/London\` or \`America/New_York\`.` };
      return { day, month, year, zone: zone || null };
    };

    if (sub === 'set' || sub === 'add') {
      const target = sub === 'set' ? by : interaction.options.getUser('member');
      if (target.bot) return reply('Bots do not have birthdays.');
      const input = ask(); if (input.error) return reply(input.error);
      const allowed = await b.mayChange({ guild, by: interaction.member, target });
      if (!allowed.ok) return reply(allowed.why === 'locked' ? say('birthday.locked', { user: target.displayName || target.username }) : b.WHY[allowed.why]);
      await b.upsert({ guildId: guild.id, userId: target.id, month: input.month, day: input.day, year: input.year, tz: input.zone, setBy: by.id });
      const date = b.dateText(input.month, input.day);
      if (sub === 'add' && target.id !== by.id) {
        target.send({ content: say('birthday.notice', { by: interaction.member.displayName || by.username, date }) }).catch(() => {});
        return reply(say('birthday.addedFor', { user: target.displayName || target.username, date }));
      }
      return reply(say('birthday.saved', { date }));
    }

    if (sub === 'remove') {
      const target = interaction.options.getUser('member') || by, row = await b.get(guild.id, target.id);
      if (!row) return reply(target.id === by.id ? 'You have no birthday saved here.' : 'They have no birthday saved here.');
      if (target.id !== by.id && !b.isStaff(interaction.member)) return reply('Only they, or staff, can remove their birthday.');
      await b.remove(guild.id, target.id);
      return reply(say('birthday.removed', { user: target.displayName || target.username }));
    }

    if (sub === 'lock') {
      const row = await b.get(guild.id, by.id);
      if (!row) return reply('Save your birthday first with `/birthday set`, then you can lock it.');
      await b.setLocked(guild.id, by.id, !row.locked);
      return reply(row.locked ? 'Unlocked: friends and staff can change it again.' : 'Locked: only you can change it now. Run `/birthday lock` again to unlock.');
    }

    if (sub === 'timezone') {
      const input = ask(); if (input.error) return reply(input.error);
      if (!(await b.get(guild.id, by.id))) return reply('Save your birthday first with `/birthday set`.');
      await b.setZone(guild.id, by.id, input.zone);
      return reply(`Your birthday is now celebrated on your day in **${input.zone}**.`);
    }

    if (sub === 'show') {
      const target = interaction.options.getUser('member') || by, row = await b.get(guild.id, target.id);
      if (!row) return reply(target.id === by.id ? 'You have no birthday saved here. Add it with `/birthday set`.' : 'They have no birthday saved here.');
      const age = s.showAge && row.year ? ` (turning ${new Date().getFullYear() - row.year} this year)` : '';
      return reply(`**${target.displayName || target.username}**: ${b.dateText(row.month, row.day)}${age}${row.locked ? ' · locked' : ''}`);
    }

    if (sub === 'upcoming') {
      const list = await b.upcoming(guild.id, 10);
      if (!list.length) return reply('No birthdays are saved here yet. Add yours with `/birthday set`.');
      return reply(list.map(r => `**${b.dateText(r.month, r.day)}**: <@${r.user_id}>${r.in === 0 ? ' · today' : r.in === 1 ? ' · tomorrow' : ''}`).join('\n'));
    }
  },
};
