const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, InteractionContextType, EmbedBuilder } = require('discord.js');
const snapshots = require('../src/snapshots');
const messages = require('../src/messages');

const when = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;
module.exports = {
  data: new SlashCommandBuilder().setName('snapshot').setDescription('Save or restore a copy of the server\'s roles and channels.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator).setContexts(InteractionContextType.Guild)
    .addSubcommand(s => s.setName('take').setDescription('Save a snapshot now.'))
    .addSubcommand(s => s.setName('list').setDescription('See the saved snapshots.'))
    .addSubcommand(s => s.setName('restore').setDescription('Add back roles and channels that are missing (nothing is deleted or changed).')
      .addIntegerOption(o => o.setName('id').setDescription('Which snapshot (default: the newest)')))
    .addSubcommand(s => s.setName('preview').setDescription('See what a restore would add back.').addIntegerOption(o => o.setName('id').setDescription('Which snapshot (default: the newest)'))),
  async execute(interaction) {
    const { guild } = interaction, sub = interaction.options.getSubcommand(), eph = [MessageFlags.Ephemeral], say = (key, vars = {}) => messages.plain(key, guild.id, vars);
    const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
    await interaction.deferReply({ flags: eph });
    if (sub === 'take') { const t = await snapshots.take(guild, `By ${interaction.user.username}`); return interaction.editReply({ content: say('snapshot.saved', { roles: t.roles, channels: t.channels, keep: snapshots.KEEP }) }); }
    if (sub === 'list') {
      const rows = await snapshots.list(guild.id);
      return interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x5865F2).setTitle('Snapshots').setDescription(rows.length ? rows.map(r => `**${r.id}** · ${when(r.at)} · ${r.roles} roles, ${r.channels} channels · ${r.reason}`).join('\n') : 'None yet. Run `/snapshot take`, or turn scheduled snapshots on in `/setup` > Anti-nuke.')] });
    }
    const snap = await snapshots.get(guild.id, interaction.options.getInteger('id'));
    if (!snap) return interaction.editReply({ content: say('snapshot.none') });
    const gone = snapshots.missing(guild, snap);
    if (sub === 'preview') return interaction.editReply({ content: say('snapshot.preview', { id: snap.id, time: when(snap.at), roles: `**${n(gone.roles.length, 'role')}**${gone.roles.length ? ` (${gone.roles.slice(0, 10).map(r => r.name).join(', ')})` : ''}`, channels: `**${n(gone.channels.length, 'channel')}**${gone.channels.length ? ` (${gone.channels.slice(0, 10).map(c => c.name).join(', ')})` : ''}` }) });
    if (!guild.members.me.permissions.has(PermissionFlagsBits.ManageChannels) || !guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles)) return interaction.editReply({ content: say('snapshot.needPerms') });
    await snapshots.take(guild, 'Before restore').catch(() => {});
    const r = await snapshots.restore(guild, snap);
    return interaction.editReply({ content: say('snapshot.restored', { roles: n(r.roles, 'role'), channels: n(r.channels, 'channel'), failed: r.failed ? ` ${r.failed} could not be made (check my role is high enough).` : '' }) });
  },
};
