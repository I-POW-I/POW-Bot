/**
 * The controls of a Join to create room: the card in its chat and the buttons on it.
 *
 * customIds: tv:<rename|limit|lock|chat|claim>:<channelId>   and the forms  tv:rename_m:<channelId>  tv:limit_m:<channelId>
 *
 * The room's creator runs it; so can anyone with Manage Channels. When the creator has left the room and others are still
 * in it, one of them can take it over with Claim.
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits: P, MessageFlags } = require('discord.js');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const ephemeral = [MessageFlags.Ephemeral];
const lazy = () => require('./tempVoice');
const msg = (key, guildId, vars) => require('./messages').plain(key, guildId, vars);

const button = (id, channelId, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(`tv:${id}:${channelId}`).setLabel(label).setStyle(style);

/** The row of buttons under the card. The chat button is only there when the server leaves that to the creator. */
function cardRows(channel, s) {
  const st = lazy().state(channel);
  const buttons = [
    button('rename', channel.id, 'Rename', ButtonStyle.Primary),
    button('limit', channel.id, 'Limit'),
    button('lock', channel.id, st.locked ? 'Unlock' : 'Lock'),
  ];
  if (s.chat === 'creator') buttons.push(button('chat', channel.id, st.chatOff ? 'Chat: off' : 'Chat: on'));
  buttons.push(button('claim', channel.id, 'Claim'));
  return [new ActionRowBuilder().addComponents(buttons)];
}

const reply = (interaction, content) => interaction.reply({ content, flags: ephemeral, allowedMentions: { parse: [] } });

/** May this member change the room? Its creator can, and so can staff who can manage channels. */
function canRun(member, userId, ownerId) {
  return userId === ownerId || !!member?.permissions?.has?.(P.ManageChannels);
}

const modal = (action, channelId, title, input) => new ModalBuilder().setCustomId(`tv:${action}_m:${channelId}`).setTitle(title).addComponents(new ActionRowBuilder().addComponents(input));

async function handle(interaction) {
  const id = String(interaction.customId || '');
  if (!id.startsWith('tv:') || !interaction.guild) return false;
  const [, rawAction, channelId] = id.split(':');
  const isForm = rawAction.endsWith('_m'), action = isForm ? rawAction.slice(0, -2) : rawAction;
  const { guild } = interaction, tv = lazy(), s = tv.settings(guild.id);

  if (!require('./features').on('tempVoice', guild.id)) { await interaction.reply({ ...require('./features').offReply('tempVoice', guild.id, guild.name), flags: ephemeral }); return true; }
  const channel = guild.channels.cache.get(channelId), ownerId = s.rooms[channelId];
  if (!channel || !ownerId) { await reply(interaction, 'This room is gone.'); return true; }
  const owner = guild.members.cache.get(ownerId);
  const ownerName = owner?.displayName || 'the creator';

  // taking over a room is for someone who is in it, once its creator has left
  if (action === 'claim') {
    if (interaction.member?.voice?.channelId !== channelId) { await reply(interaction, 'You need to be in the room to take it over.'); return true; }
    if (ownerId === interaction.user.id) { await reply(interaction, 'This room is already yours.'); return true; }
    if (channel.members.has(ownerId)) { await reply(interaction, msg('tempvoice.claimNo', guild.id, { user: ownerName })); return true; }
    await channel.permissionOverwrites.delete(ownerId, 'Join to create: room taken over').catch(() => {});
    await channel.permissionOverwrites.edit(interaction.user.id, Object.fromEntries(['MoveMembers', 'Connect', 'ViewChannel', 'SendMessages'].map(p => [p, true])), { reason: 'Join to create: room taken over' }).catch(() => {});
    s.rooms[channelId] = interaction.user.id; tv.save(guild.id, s);
    audit({ action: 'Join to create: room taken over', actor: interaction.user, guild, details: channel.name });
    const embed = require('./messages').embedOf('tempvoice.card', guild.id, { user: interaction.member.displayName });
    await interaction.update({ embeds: [embed], components: cardRows(channel, s) });
    await interaction.followUp({ content: msg('tempvoice.claimed', guild.id, { user: interaction.member.displayName }), allowedMentions: { parse: [] } }).catch(() => {});
    return true;
  }

  if (!canRun(interaction.member, interaction.user.id, ownerId)) { await reply(interaction, msg('tempvoice.notYours', guild.id, { user: ownerName })); return true; }

  if (action === 'rename') {
    if (!isForm) {
      const wait = tv.renameWait(channelId);
      if (wait) { await reply(interaction, msg('tempvoice.renameWait', guild.id, { time: `<t:${Math.ceil((Date.now() + wait) / 1000)}:R>` })); return true; }
      await interaction.showModal(modal('rename', channelId, 'Name this room', new TextInputBuilder().setCustomId('name').setLabel('Room name').setStyle(TextInputStyle.Short).setMinLength(1).setMaxLength(60).setValue(channel.name.slice(0, 60)).setRequired(true)));
      return true;
    }
    const name = String(interaction.fields.getTextInputValue('name') || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 100);
    if (!name) { await reply(interaction, 'A room needs a name.'); return true; }
    if (tv.blockedBy(name, guild.id)) { await reply(interaction, msg('tempvoice.nameBlocked', guild.id)); return true; }
    const wait = tv.renameWait(channelId);
    if (wait) { await reply(interaction, msg('tempvoice.renameWait', guild.id, { time: `<t:${Math.ceil((Date.now() + wait) / 1000)}:R>` })); return true; }
    await interaction.deferReply({ flags: ephemeral });
    try { await channel.setName(name, `Join to create: renamed by ${interaction.user.tag}`); tv.noteRename(channelId); await interaction.editReply({ content: `✅ This room is now called **${name.replace(/[*_`~|>]/g, '')}**.`, allowedMentions: { parse: [] } }); }
    catch (err) { log('WARN', 'Join to create: rename failed', { guild: guild.name, err }); await interaction.editReply({ content: '⚠️ Discord would not rename it. Try again in a moment.' }); }
    return true;
  }

  if (action === 'limit') {
    if (!isForm) {
      await interaction.showModal(modal('limit', channelId, 'Limit this room', new TextInputBuilder().setCustomId('limit').setLabel('How many people (0 for no limit)').setStyle(TextInputStyle.Short).setMinLength(1).setMaxLength(2).setValue(String(channel.userLimit || 0)).setRequired(true)));
      return true;
    }
    const n = Number(String(interaction.fields.getTextInputValue('limit')).trim());
    if (!Number.isInteger(n) || n < 0 || n > 99) { await reply(interaction, 'Use a whole number from 0 to 99. 0 means no limit.'); return true; }
    await channel.setUserLimit(n, `Join to create: limit set by ${interaction.user.tag}`).catch(() => {});
    await reply(interaction, n ? `✅ This room now holds up to **${n}** people.` : '✅ This room has no limit now.');
    return true;
  }

  if (action === 'lock' || (action === 'chat' && s.chat === 'creator')) {
    const st = tv.state(channel), everyone = guild.roles.everyone;
    const edit = action === 'lock' ? { Connect: st.locked ? null : false } : { SendMessages: st.chatOff ? null : false };
    try { await channel.permissionOverwrites.edit(everyone, edit, { reason: `Join to create: ${action} by ${interaction.user.tag}` }); }
    catch (err) { log('WARN', 'Join to create: could not change the room', { guild: guild.name, err }); await reply(interaction, '⚠️ I could not change that. Check my permissions on this room.'); return true; }
    await interaction.update({ components: cardRows(channel, s) });
    return true;
  }

  await reply(interaction, 'That button does nothing here.');
  return true;
}

module.exports = { cardRows, canRun, handle };
