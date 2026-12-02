/**
 * /owner > Support: look at one server the way you would when its admin says "it's not working",
 * and send its owner a message from the bot. For the bot owner and the bot admins you allow (ADMIN_IDS), nobody else.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const globalConfig = require('./globalConfig');
const features = require('./features');
const messages = require('./messages');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const BLUE = 0x5865F2, GREEN = 0x57F287, AMBER = 0xFAA61A;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const clip = (t, n) => String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t);
const ts = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

const askedAt = new Map();                       // server id → when its owner was last messaged
const COOLDOWN = 3600_000;

function viewList(client, note) {
  const list = [...client.guilds.cache.values()].sort((a, b) => b.memberCount - a.memberCount).slice(0, 25);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Support').setDescription([note,
    'Open a server to see what is switched on, what is missing and what changed lately, and to message its owner. The list shows the 25 biggest servers; use **Find by ID** for any other.'].filter(Boolean).join('\n\n'));
  const rows = [];
  if (list.length) rows.push(row(new StringSelectMenuBuilder().setCustomId('owner:sp_pick').setPlaceholder('Pick a server…').addOptions(list.map(g => ({ label: clip(g.name, 100), value: g.id, description: `${g.memberCount} members` })))));
  rows.push(row(btn('owner:sp_find', 'Find by ID…', ButtonStyle.Primary), btn('owner:to:grp_servers', 'Back')));
  return { embeds: [embed], components: rows };
}

async function viewServer(client, guildId, note) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return viewList(client, 'The bot is not in that server.');
  const setup = await require('./setup').summary(guild).catch(() => []);
  const notDone = setup.filter(i => i.core && !i.done), missing = require('./botPermissions').missingServerWide(guild);
  const off = features.offFor(guild.id), cfg = globalConfig.get();
  const uses = require('./usageStats').guildUses(guild.id, 30);
  const recent = (cfg.audit || []).filter(r => r.guild === guild.name).slice(-4).reverse();
  const status = cfg.blacklist.guilds[guild.id] ? '⛔ blocked' : require('./approval').isPending(guild.id) ? '⏳ waiting for approval' : '✅ allowed';
  const perm = await require('./setup').checkPermissions(guild).catch(() => ({ problems: [] })), seen = require('./diagnostics').getGuildProblems(guild.name);
  const problems = [...perm.problems.slice(0, 6).map(p => p.replace(/\*\*/g, '')), ...notDone.map(i => `Not set up: ${require('./setup').PAGES?.find?.(p => p.value === i.key)?.label || i.key}`), ...missing.map(m => `Missing permission: ${m}`)];
  const embed = new EmbedBuilder().setColor(problems.length ? AMBER : GREEN).setTitle(clip(guild.name, 200)).setDescription([note,
    `\`${guild.id}\` · ${guild.memberCount} members · owner <@${guild.ownerId}> · added ${ts(guild.joinedTimestamp)}`].filter(Boolean).join('\n'))
    .addFields(
      { name: 'Status', value: status, inline: true },
      { name: 'Used in 30 days', value: `${uses} times`, inline: true },
      { name: 'Switched off for it', value: off.length ? off.map(features.label).join(', ').slice(0, 900) : 'nothing', inline: false },
      { name: 'What looks wrong', value: problems.length ? problems.join('\n').slice(0, 1000) : 'nothing found', inline: false },
      { name: 'Recent warnings and errors', value: seen.length ? seen.map(r => `${ts(r.at)} ${r.level}: ${clip(r.text, 100)}`).join('\n').slice(0, 1000) : 'none since the bot last started', inline: false },
      { name: 'Recent changes', value: recent.length ? recent.map(r => `${ts(r.at)} ${r.action}${r.details ? ` · ${clip(r.details, 60)}` : ''}`).join('\n').slice(0, 1000) : 'none recorded', inline: false },
    );
  const last = askedAt.get(guild.id);
  return { embeds: [embed], components: [row(btn(`owner:sp_ask:${guild.id}`, last && Date.now() - last < COOLDOWN ? 'Messaged recently' : 'Message the server owner…', ButtonStyle.Primary, !!(last && Date.now() - last < COOLDOWN)), btn(`owner:sp_pick2:${guild.id}`, 'Refresh'), btn('owner:sp_list', 'Back'))] };
}

const findModal = () => new ModalBuilder().setCustomId('owner:sp_findgo').setTitle('Find a server').addComponents(
  row(new TextInputBuilder().setCustomId('id').setLabel('Server ID').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(25)));
const askModal = (guildId) => new ModalBuilder().setCustomId(`owner:sp_askgo:${guildId}`).setTitle('Message the server owner').addComponents(
  row(new TextInputBuilder().setCustomId('text').setLabel('Your message').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000).setPlaceholder('Hi, I noticed the welcome channel was deleted. Pick a new one in /setup.')));

/** Send the message. Returns { ok, error }. */
async function ask(client, by, guildId, text) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return { ok: false, error: 'The bot is not in that server.' };
  const last = askedAt.get(guildId);
  if (last && Date.now() - last < COOLDOWN) return { ok: false, error: 'That server\'s owner was messaged less than an hour ago.' };
  const v = messages.render('support.ask', guildId, { server: guild.name, message: text });
  try {
    const owner = await client.users.fetch(guild.ownerId);
    const support = (process.env.SUPPORT_URL || '').trim();
    await owner.send({ embeds: [new EmbedBuilder().setColor(v.colour).setTitle(v.title).setDescription(v.description).setFooter({ text: support ? `Replies are not read here. Support server: ${support}` : 'Replies to this message are not read.' })] });
  } catch (err) {
    log('WARN', 'Could not message a server owner', { guild: guild.name, err });
    return { ok: false, error: 'Their DMs are closed, so Discord would not deliver it.' };
  }
  askedAt.set(guildId, Date.now());
  audit({ action: 'Support: server owner messaged', actor: by, guild, details: clip(text, 120) });
  return { ok: true };
}

async function handle(interaction, client) {
  const parts = interaction.customId.split(':'), action = parts[1], arg = parts[2], by = interaction.user;
  const go = async (v) => { if (interaction.deferred || interaction.replied) await interaction.editReply(v); else await interaction.update(v); return true; };
  const idOf = (t) => (String(t).match(/\d{15,25}/) || [])[0];

  if (interaction.isModalSubmit()) {
    if (action === 'sp_findgo') { const id = idOf(interaction.fields.getTextInputValue('id')); return go(id && client.guilds.cache.has(id) ? await viewServer(client, id) : viewList(client, 'The bot is not in a server with that ID.')); }
    if (action === 'sp_askgo') {
      await interaction.deferUpdate();
      const res = await ask(client, by, arg, interaction.fields.getTextInputValue('text').trim());
      return go(await viewServer(client, arg, res.ok ? 'Sent. Their owner has the message in their DMs.' : `Not sent. ${res.error}`));
    }
    return false;
  }
  if (interaction.isStringSelectMenu() && action === 'sp_pick') { await interaction.deferUpdate(); return go(await viewServer(client, interaction.values[0])); }
  switch (action) {
    case 'sp_list': return go(viewList(client));
    case 'sp_find': return interaction.showModal(findModal()).then(() => true);
    case 'sp_pick2': await interaction.deferUpdate(); return go(await viewServer(client, arg));
    case 'sp_ask': return interaction.showModal(askModal(arg)).then(() => true);
  }
  return false;
}

module.exports = { viewList, viewServer, handle, ask, _askedAt: askedAt };
