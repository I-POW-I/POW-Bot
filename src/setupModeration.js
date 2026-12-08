/**
 * /setup page for moderation: where the mod log goes and whether members are messaged.
 * The commands themselves (/ban, /kick, /timeout, /warn ...) work for anyone with the matching Discord permission.
 *
 * customIds: setup:moderation[:<action>]
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits: P } = require('discord.js');
const kit = require('./setupKit');
const mod = require('./moderation');
const { getLogChannel, getGuildConfig, setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');

const { chan, noteGood, respond, screen, bar } = kit;

kit.helpFor('moderation', 'Each command needs the matching Discord permission, and every action becomes a numbered case you can look up with /case and /history.\n\nThe mod log is chosen in Logs, so every log has one home. The button below opens that choice.\n\nMessage to member switches the short message that members get when something is done to them. The commands themselves are always available to staff.');

const PAGES = ['moderation'];
const owns = (page) => PAGES.includes(page);

const NEEDS = [[P.BanMembers, 'Ban Members', '/ban, /softban, /unban'], [P.KickMembers, 'Kick Members', '/kick'], [P.ModerateMembers, 'Timeout Members', '/timeout, /untimeout'], [P.ManageChannels, 'Manage Channels', '/lock, /unlock, /slowmode']];

async function viewModeration(guild, user, note) {
  const s = mod.settings(guild.id);
  const logId = getLogChannel(guild.id, 'modlog');
  const missing = NEEDS.filter(([p]) => !guild.members.me.permissions.has(p));
  const total = Number((await require('./database').selectOne('SELECT COUNT(*) AS n FROM mod_cases WHERE guild_id = ?', [guild.id]))?.n || 0);

  const embed = screen({
    section: 'Moderation', title: 'Moderation', state: missing.length || !logId ? 'setup' : 'on', note,
    intro: 'Warn, time out, kick and ban members, and every action becomes a numbered case.',
    fields: [
      ['Mod log', logId ? chan(logId) : 'Not set'],
      ['Message to the member', s.dm ? 'On, they get a short message with the reason' : 'Off'],
      ['Cases so far', String(total)],
      ['Commands', '/warn /timeout /untimeout /kick /softban /ban /unban /lock /unlock /slowmode, plus /case and /history'],
      ...(missing.length ? [['Missing permissions', `${missing.map(([, n, c]) => `${n} (${c})`).join(', ')}. Give them to my role to use those commands.`]] : []),
    ],
  });

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('setup:logs:type:modlog').setLabel('Choose the mod log channel').setStyle(logId ? ButtonStyle.Secondary : ButtonStyle.Primary)),
      bar({ extra: [new ButtonBuilder().setCustomId('setup:moderation:dm').setLabel(`Message to member: ${s.dm ? 'on' : 'off'}`).setStyle(s.dm ? ButtonStyle.Success : ButtonStyle.Secondary)], help: 'moderation', back: ['home', 'Back to setup'] }),
    ],
  };
}

const VIEWS = { moderation: async (guild, user, note) => await viewModeration(guild, user, note) };

async function handle(interaction, { guild, by, action }) {
  const show = async (note) => respond(interaction, await viewModeration(guild, by, note));
  if (!action) return await show();
  if (action === 'dm') {
    await interaction.deferUpdate();
    const s = mod.settings(guild.id);
    setGuildConfig(guild.id, { moderation: { ...(getGuildConfig(guild.id).moderation || {}), dm: !s.dm } });
    audit({ action: 'Setup: message to moderated members', actor: by, guild, details: !s.dm ? 'on' : 'off' });
    return await show(noteGood(!s.dm ? 'Members will be sent a short message when something is done to them.' : 'Members will not be messaged.'));
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
