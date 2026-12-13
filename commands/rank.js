const { SlashCommandBuilder, InteractionContextType, AttachmentBuilder, EmbedBuilder, MessageFlags } = require('discord.js');

// Shows a member's level as a picture (src/rankCard.js), or as an embed if the picture cannot be made.
module.exports = {
  data: new SlashCommandBuilder().setName('rank').setDescription('Show your level, or another member\'s.')
    .addUserOption(o => o.setName('member').setDescription('Whose level to show (default: you)'))
    .setContexts(InteractionContextType.Guild),

  async execute(interaction) {
    const levels = require('../src/levels'), guild = interaction.guild, s = levels.settings(guild.id);
    if (!s.on) return interaction.reply({ content: 'Levels are not switched on in this server. A server admin can turn them on in **/setup > Levels**.', flags: [MessageFlags.Ephemeral] });
    const user = interaction.options.getUser('member') || interaction.user;
    if (user.bot) return interaction.reply({ content: 'Bots do not have levels.', flags: [MessageFlags.Ephemeral] });
    await interaction.deferReply();
    const [me, rank] = await Promise.all([levels.get(guild.id, user.id), levels.rankOf(guild.id, user.id)]);
    const lv = levels.levelOf(me.xp), member = guild.members.cache.get(user.id) || await guild.members.fetch(user.id).catch(() => null);
    const name = member?.displayName || user.username;
    const next = s.rewards.find(r => r.level > lv.level);
    const note = next ? `Next level role: <@&${next.roleId}> at level ${next.level}` : null;
    try {
      const png = await require('../src/rankCard').draw({ name, avatarUrl: (member || user).displayAvatarURL({ extension: 'png', size: 256 }), level: lv.level, into: lv.into, need: lv.need, xp: me.xp, rank, msgs: me.msgs, voiceMs: me.voiceMs, accent: s.cardAccent, style: s.cardStyle });
      return await interaction.editReply({ content: note || undefined, files: [new AttachmentBuilder(png, { name: 'rank.png', description: `${name}: level ${lv.level}, ${me.xp} xp${rank ? `, rank ${rank}` : ''}` })], allowedMentions: { parse: [] } });
    } catch (err) {
      require('../src/logger').log('WARN', 'Could not draw a rank card', { err });
      const e = new EmbedBuilder().setColor(0x5865F2).setTitle(name).setDescription(`**Level ${lv.level}** · ${lv.into.toLocaleString('en-GB')} / ${lv.need.toLocaleString('en-GB')} xp${rank ? ` · rank #${rank}` : ''}\n${me.msgs.toLocaleString('en-GB')} messages`);
      return interaction.editReply({ embeds: [e], content: note || undefined, allowedMentions: { parse: [] } });
    }
  },
};
