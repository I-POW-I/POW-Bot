/**
 * Which server is the POW-Bot support server, and the commands that exist only there (/demo).
 *
 * The server is the one named in the SUPPORT_GUILD_ID variable. Without it, it is the server the owner last opened
 * /owner > Support server in, or any server the bot finds the support kit has been used in. A command marked `guildOnly`
 * is left out of the global list and put in that one server instead, so nobody else ever sees it.
 */

const { REST, Routes } = require('discord.js');
const globalConfig = require('./globalConfig');
const { log } = require('./logger');

const stored = () => globalConfig.get().supportGuildId || null;
const id = () => (process.env.SUPPORT_GUILD_ID || '').trim() || stored();
const isSupport = (guildId) => !!guildId && !!id() && String(guildId) === String(id());

/** Remember this server as the support server (unless the variable already says which). Returns true when it changed. */
function mark(guildId) {
  if ((process.env.SUPPORT_GUILD_ID || '').trim() || stored() === String(guildId)) return false;
  globalConfig.update(c => { c.supportGuildId = String(guildId); });
  return true;
}

/** The server the support kit was used in, when nothing says which one it is. */
function findFromKit(client) {
  const { getGuildConfig } = require('./guildConfig');
  return [...client.guilds.cache.values()].find(g => getGuildConfig(g.id).supportKit)?.id || null;
}

const split = (client) => {
  const all = [...client.commands.values()];
  return { global: all.filter(c => !c.guildOnly), only: all.filter(c => c.guildOnly) };
};

/** Put the global commands in place (the one list every server sees). */
async function registerGlobal(client) {
  const rest = new REST({ version: '10' }).setToken(process.env.BOT_TOKEN);
  const body = split(client).global.map(c => c.data.toJSON());
  await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body });
  return body.length;
}

/** Put the support-server-only commands in the support server. Returns how many, or 0 when there is no such server. */
async function registerGuildOnly(client) {
  try {
    let gid = id();
    if (!gid) { gid = findFromKit(client); if (gid) mark(gid); }
    if (!gid || !client.guilds.cache.has(gid)) return 0;
    const rest = new REST({ version: '10' }).setToken(process.env.BOT_TOKEN);
    const body = split(client).only.map(c => c.data.toJSON());
    await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, gid), { body });
    return body.length;
  } catch (err) {
    log('WARN', 'Could not register the support server commands', { err });
    return 0;
  }
}

module.exports = { id, isSupport, mark, findFromKit, registerGlobal, registerGuildOnly };
