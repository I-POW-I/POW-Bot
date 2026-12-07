/**
 * The two invite links for the bot.
 *
 *   standard  the permissions the bot needs, and nothing more (botPermissions.js is the one list). This is the link to share, and the
 *             one to use again when a server is missing a permission: opening it for a server the bot is already in updates its role.
 *   full      the same, plus Administrator. Only for servers that want the strongest anti-nuke: Administrator ignores channel and
 *             category permission blocks, so lockdown and putting things back always work. It is never the default.
 *
 * Both need CLIENT_ID (the bot's application id, set where the bot runs).
 */
const { PermissionFlagsBits } = require('discord.js');
const botPermissions = require('./botPermissions');

const BASE = 'https://discord.com/oauth2/authorize';
const SCOPES = 'bot applications.commands';

/** The application id, or null when it is not set (the links then cannot be built). */
const clientId = () => process.env.CLIENT_ID || null;

function build(id, permissions, guildId) {
  const q = new URLSearchParams({ client_id: id, permissions: String(permissions), integration_type: '0', scope: SCOPES });
  if (guildId) { q.set('guild_id', guildId); q.set('disable_guild_select', 'true'); }
  return `${BASE}?${q.toString()}`;
}

/**
 * @param {string} [guildId]  when given, the link is pinned to that server so nobody picks the wrong one by mistake
 * @returns {{ standard: string, full: string } | null}
 */
function links(guildId, id = clientId()) {
  if (!id) return null;
  return { standard: build(id, botPermissions.permissionInteger(), guildId), full: build(id, PermissionFlagsBits.Administrator, guildId) };
}

/** Link buttons for a message, or an empty list when the application id is missing. `which` is 'standard', 'full' or both. */
function buttons(guildId, which = ['standard']) {
  const { ButtonBuilder, ButtonStyle } = require('discord.js');
  const l = links(guildId);
  if (!l) return [];
  const label = { standard: 'Update permissions', full: 'Full protection invite (Administrator)' };
  return which.filter(k => l[k]).map(k => new ButtonBuilder().setLabel(label[k]).setStyle(ButtonStyle.Link).setURL(l[k]));
}

module.exports = { links, buttons, build, clientId };
