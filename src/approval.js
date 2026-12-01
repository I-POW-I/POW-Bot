/**
 * Approval for new servers. Off by default. When it is on, a server that adds the bot is "waiting" until the owner approves it:
 * its commands answer with the waiting message, and the owner gets a DM with Approve / Block buttons.
 * Switching it on approves every server the bot is already in, so nothing stops working.
 */

const globalConfig = require('./globalConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const state = () => globalConfig.get().approval || { on: false, approved: {}, pending: {} };
const isOn = () => !!state().on;
const isPending = (guildId) => isOn() && !!state().pending[String(guildId)];
const pendingList = () => Object.entries(state().pending).map(([id, v]) => ({ id, ...v }));

function turnOn(client) {
  const now = Date.now();
  globalConfig.update(s => {
    s.approval = { on: true, approved: { ...(s.approval?.approved || {}) }, pending: { ...(s.approval?.pending || {}) } };
    for (const g of client.guilds.cache.values()) if (!s.approval.pending[g.id]) s.approval.approved[g.id] = { at: now, by: 'existing' };
  });
}
const turnOff = () => globalConfig.update(s => { s.approval = { on: false, approved: s.approval?.approved || {}, pending: {} }; });

function approve(id, by) {
  globalConfig.update(s => { s.approval = s.approval || { on: false, approved: {}, pending: {} }; delete s.approval.pending[id]; s.approval.approved[id] = { at: Date.now(), by: by || null }; });
}

/** Block a server by ID, and leave it if the bot is in it. Returns the server name if it left. */
async function block(client, id, reason, by) {
  globalConfig.update(s => { s.blacklist.guilds[id] = { reason: reason || null, at: Date.now(), by: by || null }; if (s.approval) delete s.approval.pending[id]; });
  const guild = client.guilds.cache.get(id);
  if (!guild) return null;
  try { await guild.leave(); } catch (err) { log('ERROR', 'Could not leave a blocked server', { guild: guild.name, err }); }
  return guild.name;
}

/** A server just added the bot with approval on: note it, tell the server, tell the owners. */
async function onJoin(guild, client) {
  if (!isOn() || state().approved[guild.id]) return false;
  globalConfig.update(s => { s.approval.pending[guild.id] = { name: guild.name, members: guild.memberCount, owner: guild.ownerId, at: Date.now() }; });
  audit({ action: 'New server waiting for approval', guild, details: `${guild.memberCount} members · owner ${guild.ownerId}` });
  const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  const messages = require('./messages');
  try {
    const v = messages.render('system.pending', guild.id, { server: guild.name });
    const channel = require('../events/guildCreate').findPostableChannel?.(guild);
    if (channel) await channel.send({ embeds: [new EmbedBuilder().setColor(v.colour).setTitle(v.title).setDescription(v.description)] });
  } catch (err) { log('WARN', 'Could not post the waiting message', { guild: guild.name, err }); }
  const embed = new EmbedBuilder().setColor(0xFAA61A).setTitle('A new server wants the bot')
    .setDescription(`**${guild.name}**\n\`${guild.id}\` · ${guild.memberCount} members · owner <@${guild.ownerId}>\n\nIt can't use the bot until you approve it.`);
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`owner:ap_ok:${guild.id}`).setLabel('Approve').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`owner:ap_no:${guild.id}`).setLabel('Block and leave').setStyle(ButtonStyle.Danger));
  for (const id of require('./permissions').ownerIds()) {
    try { const u = await client.users.fetch(id); await u.send({ embeds: [embed], components: [buttons] }); }
    catch (err) { log('WARN', 'Could not tell the owner about a new server', { user: id, err }); }
  }
  return true;
}

module.exports = { isOn, isPending, pendingList, turnOn, turnOff, approve, block, onJoin };
