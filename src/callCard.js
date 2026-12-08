/**
 * The call card: a small control message the bot posts in a voice channel's own text chat when it joins, so the people in the
 * call can move it or send it away without leaving the call. Off until a server turns it on (/setup > Voice panel > Call card).
 *
 * What a server chooses: the look (embed or container), which buttons, the Move and Leave wording and colour, the accent colour,
 * the title and text, who can press the buttons, and whether the card is removed when the bot leaves or kept (then it says so).
 *
 * The buttons are the voice panel's own (bot_move:call, bot_leave:call, ...), so the confirmation steps are the same.
 * Posted by voicePanel.connect; removed when the connection is cleared (connectionStore). The message is remembered in the
 * server's settings so it can still be removed after a restart.
 */

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize, MessageFlags,
} = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { log } = require('./logger');

/** The buttons a call card can have. Move and Leave take their wording and colour from the settings. */
const BUTTONS = {
  move:        { label: 'Move',        id: 'bot_move:call' },
  leave:       { label: 'Leave',       id: 'bot_leave:call' },
  card:        { label: 'My card',     id: 'bot_myinfo' },
  leaderboard: { label: 'Leaderboard', id: 'bot_leaderboard' },
  busy:        { label: 'Busy times',  id: 'bot_busy' },
};
const STYLES = { blurple: ButtonStyle.Primary, grey: ButtonStyle.Secondary, green: ButtonStyle.Success, red: ButtonStyle.Danger };
const STYLE_NAMES = Object.keys(STYLES);
const LOOKS = ['embed', 'container'];
const WHO = { staff: 'Only staff who can use the voice buttons', incall: 'Anyone in the call, and staff' };
const DEFAULT_TITLE = 'Voice control';
const DEFAULT_TEXT = 'I am in **{channel}**. Use the buttons to move me to another channel or send me away.';
const DEFAULT_ACCENT = 0x5865F2;

const clean = (t, max) => { const v = String(t ?? '').trim(); return v ? v.slice(0, max) : null; };
const hex = (v) => (/^#?[0-9a-f]{6}$/i.test(String(v ?? '').trim()) ? parseInt(String(v).trim().replace('#', ''), 16) : null);

/** A server's call card settings, always complete and inside the limits. */
function settings(guildId) {
  const c = getGuildConfig(guildId).callCard || {};
  const buttons = Object.keys(BUTTONS).filter(k => (Array.isArray(c.buttons) ? c.buttons : ['move', 'leave']).includes(k));
  return {
    on: c.on === true,
    look: LOOKS.includes(c.look) ? c.look : 'embed',
    buttons: buttons.length ? buttons : ['move', 'leave'],
    accent: Number.isInteger(c.accent) ? c.accent : null,
    title: clean(c.title, 100), text: clean(c.text, 600),
    move:  { label: clean(c.move?.label, 40) || BUTTONS.move.label,   style: STYLES[c.move?.style] ? c.move.style : 'blurple' },
    leave: { label: clean(c.leave?.label, 40) || BUTTONS.leave.label, style: STYLES[c.leave?.style] ? c.leave.style : 'red' },
    who: c.who === 'incall' ? 'incall' : 'staff',
    keep: c.keep === true,
  };
}
function save(guildId, patch) { setGuildConfig(guildId, { callCard: { ...(getGuildConfig(guildId).callCard || {}), ...patch } }); }

const fill = (text, vars) => String(text).replace(/\{(channel|server)\}/g, (_, k) => vars[k]);

/** The message for the card. `closed` is the short version left behind when the bot has gone and the server chose to keep it. */
function build(guild, channelName, s = settings(guild.id), { closed = false, preview = false } = {}) {
  const vars = { channel: channelName, server: guild.name };
  const accent = s.accent ?? DEFAULT_ACCENT;
  const title = closed ? DEFAULT_TITLE : fill(s.title || DEFAULT_TITLE, vars);
  const text = closed ? `I left **${channelName}**.` : fill(s.text || DEFAULT_TEXT, vars);
  const rows = [];
  if (!closed) {
    const buttons = s.buttons.map((k) => {
      const b = new ButtonBuilder().setCustomId(BUTTONS[k].id).setLabel(k === 'move' || k === 'leave' ? s[k].label : BUTTONS[k].label).setDisabled(preview);   // a preview's buttons do nothing
      return b.setStyle(k === 'move' || k === 'leave' ? STYLES[s[k].style] : ButtonStyle.Secondary);
    });
    rows.push(new ActionRowBuilder().addComponents(buttons));
  }
  if (s.look === 'container') {
    const c = new ContainerBuilder().setAccentColor(accent)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${title}\n${text}`));
    if (rows.length) { c.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)); c.addActionRowComponents(rows[0]); }
    return { components: [c], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
  }
  return { embeds: [new EmbedBuilder().setColor(accent).setTitle(title).setDescription(text)], components: rows, plainEmbeds: true, allowedMentions: { parse: [] } };
}

// One thing at a time per server, so a move (leave, then join) never leaves two cards.
const chains = new Map();
const queue = (guildId, fn) => {
  const next = (chains.get(guildId) || Promise.resolve()).catch(() => {}).then(fn);
  chains.set(guildId, next);
  next.catch(() => {}).finally(() => { if (chains.get(guildId) === next) chains.delete(guildId); });
  return next;
};
let clientRef = null;
/** Give the card the bot's client at startup, so a card left in a call's chat before a restart is still cleaned up when the bot leaves. */
const attach = (client) => { clientRef = client || clientRef; };

async function messageOf(client, ref) {
  const channel = await client.channels.fetch(ref.channelId).catch(() => null);
  return { channel, message: channel?.messages ? await channel.messages.fetch(ref.messageId).catch(() => null) : null };
}

/** Post the card in the call's text chat (if the server turned it on), in place of any earlier one. */
function post(guild, voiceChannel) {
  const s = settings(guild.id);
  if (!s.on) return Promise.resolve(false);
  clientRef = guild.client || clientRef;
  return queue(guild.id, async () => {
    await retire(guild.client, guild.id);
    const me = guild.members.me, p = voiceChannel.permissionsFor?.(me);
    const missing = ['ViewChannel', 'SendMessages', ...(s.look === 'embed' ? ['EmbedLinks'] : [])].filter(x => !p?.has(x));
    if (missing.length) { log('WARN', `Call card: I cannot post in ${voiceChannel.name}: missing ${missing.join(', ')}`, { tag: 'CALLCARD', guild: guild.name }); return false; }
    try {
      const sent = await voiceChannel.send(build(guild, voiceChannel.name, s));
      setGuildConfig(guild.id, { callCardMsg: { channelId: voiceChannel.id, messageId: sent.id, name: voiceChannel.name } });
      return true;
    } catch (err) { log('WARN', 'Call card could not be posted', { tag: 'CALLCARD', guild: guild.name, err }); return false; }
  });
}

/** Take down the card the bot left in a call's chat: delete it, or (when the server keeps it) change it to say the bot has gone. */
async function retire(client, guildId) {
  const ref = getGuildConfig(guildId).callCardMsg;
  if (!ref || !client) return;
  setGuildConfig(guildId, { callCardMsg: undefined });
  try {
    const { message } = await messageOf(client, ref);
    if (!message) return;
    const guild = client.guilds.cache.get(guildId), s = settings(guildId);
    if (s.keep && guild) await message.edit({ ...build(guild, ref.name || 'the voice channel', s, { closed: true }), ...(message.flags?.has?.(MessageFlags.IsComponentsV2) ? {} : { content: null }) }).catch(() => message.delete().catch(() => {}));
    else await message.delete().catch(() => {});
  } catch (err) { log('WARN', 'Call card could not be removed', { tag: 'CALLCARD', err }); }
}

/** The bot left the call. Used by the connection store, which only knows the server. */
function removeFor(guildId) {
  if (!getGuildConfig(guildId).callCardMsg || !clientRef) return Promise.resolve();
  return queue(guildId, () => retire(clientRef, guildId));
}

/** May this member press the card's Move and Leave buttons? Staff always can (checked by the voice panel); this adds the people in the call. */
function allows(guild, member) {
  if (settings(guild.id).who !== 'incall') return false;
  const inCall = require('./connectionStore').getEntry(guild.id)?.channelId;
  return !!inCall && member.voice?.channelId === inCall;
}

module.exports = { attach, BUTTONS, STYLES, STYLE_NAMES, LOOKS, WHO, DEFAULT_TITLE, DEFAULT_TEXT, settings, save, build, post, removeFor, allows, hex, clean };
