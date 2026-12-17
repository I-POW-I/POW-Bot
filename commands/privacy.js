const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessageFlags, InteractionContextType } = require('discord.js');
const retention = require('../src/retention');
const { linkRows } = require('../src/links');
const { log } = require('../src/logger');

const BLUE = 0x5865F2, RED = 0xED4245;
const n = (v) => v.toLocaleString('en-GB');

async function viewHome(userId, client = null) {
  const hidden = await require('../src/voiceStates').isHidden(userId);
  const d = await retention.userData(userId), empty = !(d.voice || d.streams || d.states || d.events || d.messages || d.counts || d.birthdays || d.entries || d.suggestions || d.votes || d.rsvps || d.timers || d.tickets || d.applications || d.invites || d.levels || d.reminders || d.afk);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('🔒 Your data').setDescription([
    'This is everything the bot has stored about you across all servers it shares with you.',
    '',
    `**Voice sessions:** ${n(d.voice)}`,
    '*When you joined and left voice channels. Kept until the bot leaves the server, or until 1 January if the server chose a yearly reset.*',
    `**Live sessions:** ${n(d.streams)}`,
    '*When you went live in a voice channel. Kept the same way as voice sessions.*',
    `**Muted and deafened time:** ${n(d.states)} stretches`,
    '*When you were muted or deafened in voice (not in the AFK channel), with the start and end of each stretch. Kept the same way as voice sessions.*',
    `**Your hours and muted time on cards:** ${hidden ? 'Hidden from other people' : 'Shown'}`,
    '*Member cards and User lookup show the hours someone is usually in voice and their muted and deafened time. You always see your own. The button below hides yours from everyone else. Deleting your data does not change this choice.*',
    `**Join and leave history:** ${n(d.events)}`,
    '*Kept for 90 days.*',
    `**Recent messages:** ${n(d.messages)}`,
    `*Only held for servers that use the deleted and edited message logs. Kept for ${retention.messageDays} days.*`,
    `**Message and reaction counts:** ${n(d.counts)}`,
    '*Only numbers, never what you wrote: how many messages and reactions you sent per day, hour and channel. Only kept in servers that turned on Wrapped counting, and until 1 January if the server chose a yearly reset.*',
    `**Birthdays:** ${n(d.birthdays)}`,
    '*Day and month, and a year or time zone only if one was added. One per server where you or a friend added it. Kept until you remove it or the bot leaves the server.*',
    `**Giveaway entries:** ${n(d.entries)}`,
    '*Which giveaways you entered. Kept until the bot leaves the server.*',
    `**Suggestions and votes:** ${n(d.suggestions)} suggestions, ${n(d.votes)} votes`,
    '*The suggestions you posted and your votes on others. Deleting your data also removes everyone\'s votes on your suggestions. The messages already posted in the server stay there: ask staff to remove them.*',
    `**Event replies:** ${n(d.rsvps)}`,
    '*Whether you pressed Going, Maybe or Can\'t go on a server\'s event post. Removed when the event ends or is cancelled.*',
    `**Waiting roles:** ${n(d.timers)}`,
    '*A role that is waiting to be given to you or taken away from you, for example a role from a role menu that runs out. Removed once it is done.*',
    `**Tickets:** ${n(d.tickets)}`,
    '*The tickets you opened: the form answers, and a transcript of the chat if the server keeps them. A server keeps transcripts for the number of days it chose (90 unless changed), then they are deleted. The messages in the server\'s own channels stay there until staff remove them.*',
    `**Applications:** ${n(d.applications)}`,
    '*The applications you sent and your answers. Kept until you delete them here or the bot leaves the server.*',
    `**Invite records:** ${n(d.invites)}`,
    '*Only in servers that use invite tracking: which invite link you joined with, when, and who made it. If you leave, the record is deleted a year later. If you made links, the people who joined with them stay counted, without your name.*',
    `**Levels:** ${n(d.levels)}`,
    '*Only in servers that turned on levels: your xp, how many messages you sent (a number, never what you wrote) and your time in voice. Kept until you delete it here or the bot leaves the server.*',
    `**Reminders and AFK notes:** ${n(d.reminders)} reminders, ${n(d.afk)} AFK`,
    '*What you asked /remind to tell you, and the note you set with /afk. Each is removed once it has done its job.*',
    `**Server messages you stopped:** ${n(d.dmStops)}`,
    '*Servers whose staff can send messages to your DMs through the bot, where you pressed Stop on one. Kept until you allow them again below or the bot leaves that server. Deleting your data does not change this choice.*',
    '',
    '**Not listed here:** moderation cases about you. They are the server\'s own record, so ask that server\'s staff.',
  ].join('\n'));
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('privacy:ask').setLabel('Delete my data').setStyle(ButtonStyle.Danger).setDisabled(empty),
    new ButtonBuilder().setCustomId(hidden ? 'privacy:show' : 'privacy:hide').setLabel(hidden ? 'Show my hours and muted time' : 'Hide my hours and muted time').setStyle(ButtonStyle.Secondary));
  const stopped = (await require('../src/messageDms').stoppedGuilds(userId)).slice(0, 25);
  const allow = stopped.length ? [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('privacy:allow').setPlaceholder('Allow messages from a server again')
    .addOptions(stopped.map(id => ({ label: (client?.guilds.cache.get(id)?.name || 'A server the bot is no longer in').slice(0, 100), value: id }))))] : [];
  return { embeds: [embed], components: [buttons, ...allow, ...linkRows()] };
}

const viewConfirm = () => ({
  embeds: [new EmbedBuilder().setColor(RED).setTitle('Delete your data?').setDescription('This permanently removes everything listed on the previous screen, in every server. Your voice time on leaderboards starts again from zero, and any voice reward roles you hold are re-checked. This cannot be undone.')],
  components: [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('privacy:confirm').setLabel('Delete everything').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('privacy:cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary))],
});

module.exports = {
  data: new SlashCommandBuilder()
    .setName('privacy')
    .setDescription('See what the bot has stored about you, or delete it')
    .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM),

  async execute(interaction) {
    return interaction.reply({ ...await viewHome(interaction.user.id, interaction.client), flags: [MessageFlags.Ephemeral] });
  },

  /** Buttons on the /privacy screen. Returns true when handled. */
  async handleComponent(interaction) {
    if (!interaction.customId?.startsWith('privacy:')) return false;
    const action = interaction.customId.split(':')[1];
    if (interaction.isStringSelectMenu?.() && action === 'allow') {
      await require('../src/messageDms').setStopped(interaction.values[0], interaction.user.id, false);
      await interaction.update(await viewHome(interaction.user.id, interaction.client));
      return true;
    }
    if (!interaction.isButton()) return false;
    if (action === 'ask') { await interaction.update(viewConfirm()); return true; }
    if (action === 'hide' || action === 'show') {
      await require('../src/voiceStates').setHidden(interaction.user.id, action === 'hide');
      await interaction.update(await viewHome(interaction.user.id, interaction.client));
      return true;
    }
    if (action === 'cancel') { await interaction.update(await viewHome(interaction.user.id, interaction.client)); return true; }
    if (action === 'confirm') {
      await retention.forgetUser(interaction.user.id);
      log('INFO', 'A member deleted their stored data', { user: interaction.user.id });
      await interaction.update({ ...await viewHome(interaction.user.id, interaction.client), content: 'Your data has been deleted.' });
      return true;
    }
    return false;
  },
};
