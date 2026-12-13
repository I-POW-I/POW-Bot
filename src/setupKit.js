/**
 * Small building blocks shared by the /setup screens (setup.js and setupAlerts.js).
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, RoleSelectMenuBuilder,
  ChannelType, PermissionFlagsBits, MessageFlags,
} = require('discord.js');

const BLUE = 0x5865F2, GREEN = 0x57F287, AMBER = 0xFAA61A, RED = 0xED4245;
const ephemeral = [MessageFlags.Ephemeral];

const chan = (id) => id ? `<#${id}>` : '*not set*';
const role = (id) => id ? `<@&${id}>` : '*not set*';
const onOff = (v) => v ? 'on' : 'off';

const noteBad  = (text) => `⚠️ **Problem:** ${text}`;
const noteGood = (text) => `✅ ${text}`;

const backButton = (page = 'home', label = 'Back') =>
  new ButtonBuilder().setCustomId(`setup:${page}`).setLabel(label).setStyle(ButtonStyle.Secondary);

const channelSelect = (id, placeholder, current, types = [ChannelType.GuildText, ChannelType.GuildAnnouncement]) => {
  const m = new ChannelSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setChannelTypes(...types).setMinValues(1).setMaxValues(1);
  if (current) m.setDefaultChannels(current);
  return new ActionRowBuilder().addComponents(m);
};

/** `optional` lets the person clear the choice by deselecting. */
const roleSelect = (id, placeholder, current, optional = false) => {
  const m = new RoleSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setMinValues(optional ? 0 : 1).setMaxValues(1);
  if (current) m.setDefaultRoles(current);
  return new ActionRowBuilder().addComponents(m);
};

const POST_PERMS = ['ViewChannel', 'SendMessages', 'EmbedLinks'];
const pretty = (flag) => flag.replace(/([a-z])([A-Z])/g, '$1 $2');   // SendMessages -> Send Messages

/** Permissions the bot lacks in a channel (empty list = fine). */
function missingIn(channel, guild, perms = POST_PERMS) {
  const p = channel.permissionsFor(guild.members.me);
  return perms.filter(x => !p?.has(PermissionFlagsBits[x])).map(pretty);
}

/**
 * The server's own announcement channel: a news (announcement) channel, or the Updates channel of a Community server.
 * Offered as a one-tap choice wherever a setup page asks for a channel.
 */
function announcementChannel(guild) {
  return guild.channels.cache.find(c => c.type === ChannelType.GuildAnnouncement && c.viewable) || guild.publicUpdatesChannel || null;
}
const announcementButton = (id, guild) => {
  const c = announcementChannel(guild);
  return c ? new ButtonBuilder().setCustomId(id).setLabel(`Use #${c.name}`.slice(0, 80)).setStyle(ButtonStyle.Secondary) : null;
};

const STATES = { on: 'On', off: 'Off', setup: 'Needs setup', locked: 'Locked by the bot owner' };

/**
 * The one look every /setup page uses: author line "Setup · Section", a title, a state pill (On, Off or Needs setup),
 * one plain sentence, and a two-column block of settings. `fields` is a list of [name, value].
 */
function screen({ section, title, state = null, intro = null, fields = [], note = null, colour = null, footer = null }) {
  const { EmbedBuilder } = require('discord.js');
  const e = new EmbedBuilder().setColor(colour ?? (state === 'setup' ? AMBER : BLUE)).setAuthor({ name: `Setup · ${section}` }).setTitle(title);
  const lines = [note, state ? `**${STATES[state]}**` : null, intro].filter(Boolean);
  if (lines.length) e.setDescription(lines.join('\n\n').slice(0, 4000));
  if (fields.length) e.addFields(fields.slice(0, 24).map(([name, value]) => ({ name: String(name).slice(0, 256), value: String(value ?? '*not set*').slice(0, 1024) || '*not set*', inline: true })));
  if (footer) e.setFooter({ text: String(footer).slice(0, 2048) });
  return e;
}

/** The On/Off button for a page that has one switch in the Switchboard, or null. */
const pageToggle = (guild, page) => require('./setupSwitches').pageToggle(guild, page);
/** The state of a page's feature in the Switchboard ('on', 'off', 'setup', 'locked'), or null when it has none. */
const pageState = (guild, page) => require('./setupSwitches').pageState(guild, page);

/** Long explanations for pages, shown by the Help button: page name → text. Filled by each page's file. */
const HELP = new Map();
const helpFor = (page, text) => { HELP.set(page, String(text)); };
const helpEmbed = (page, section) => screen({ section: section || (HELP.get(`${page}:section`) || 'Help'), title: 'How this page works', state: null, intro: HELP.get(page) || 'There is no extra help for this page.' });

/**
 * The bottom bar every /setup page ends with: On/Off, Preview, Reset to default, Help, Back. Leave out what a page does not have.
 *   toggle: { id, on }   preview: id   reset: id   help: page name   back: [page, label]
 * Back is always kept: when there are too many buttons, Help and then the extras give way.
 */
function bar({ toggle = null, preview = null, reset = null, help = null, back = ['home', 'Back'], extra = [] } = {}) {
  const b = [];
  if (toggle) b.push(new ButtonBuilder().setCustomId(toggle.id).setLabel(toggle.on ? 'Turn off' : 'Turn on').setStyle(toggle.on ? ButtonStyle.Secondary : ButtonStyle.Success));
  if (preview) b.push(new ButtonBuilder().setCustomId(preview).setLabel('Preview').setStyle(ButtonStyle.Primary));
  if (reset) b.push(new ButtonBuilder().setCustomId(reset).setLabel('Reset to default').setStyle(ButtonStyle.Secondary));
  b.push(...extra);
  if (help && HELP.has(help)) b.push(new ButtonBuilder().setCustomId(`setup:${help}:help`).setLabel('Help').setStyle(ButtonStyle.Secondary));
  return new ActionRowBuilder().addComponents(...b.slice(0, 4), backButton(back[0], back[1]));
}

/** The section a /setup screen belongs to, for its author line, from the button or menu that opened it. Null for the home screen and anything unknown. */
function sectionOf(interaction) {
  const [, page, action] = String(interaction.customId || '').split(':');
  const target = page === 'home' ? (action === 'go' ? interaction.values?.[0] : null) : page;
  if (!target) return null;
  try { return require('./setup').PAGES.find(p => p.value === target)?.label || null; } catch { return null; }
}

/** Every setup screen starts with "Setup · Section". Screens built with screen() already do; older ones get the line here. */
function withSection(interaction, view) {
  try {
    const first = view?.embeds?.[0]; if (!first) return view;
    const data = first.data || first;
    if (data.author?.name) return view;
    const label = sectionOf(interaction);
    if (label) { if (first.setAuthor) first.setAuthor({ name: `Setup · ${label}` }); else data.author = { name: `Setup · ${label}` }; }
  } catch { /* the screen is shown as it is */ }
  return view;
}

/** Answer a setup interaction by editing the screen in place (or opening it fresh from a command). */
async function respond(interaction, view) {
  view = await require('./discordStatus').inject(interaction, view);   // what Discord already does, read-only, on the pages that overlap with it
  view = require('./channelMakers').augment(withSection(interaction, view), interaction.guild);   // "Make #name for me" next to a channel picker
  if (interaction.deferred || interaction.replied) return interaction.editReply(view);
  if (interaction.isFromMessage?.() || interaction.isMessageComponent?.()) return interaction.update(view);
  return interaction.reply({ ...view, flags: ephemeral });
}

module.exports = {
  BLUE, GREEN, AMBER, RED, ephemeral,
  chan, role, onOff, noteBad, noteGood, backButton, channelSelect, roleSelect,
  STATES, screen, bar, HELP, helpFor, helpEmbed, pageToggle, pageState, POST_PERMS, pretty, missingIn, respond, announcementChannel, announcementButton,
};
