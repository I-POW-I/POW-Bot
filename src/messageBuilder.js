/**
 * Message builder: messages a server designs in /setup > Message builder and posts wherever it likes.
 *
 * A message has a name (only staff see it), a format (container, embed or ordinary message), a title, text, a colour, an optional
 * image and thumbnail, a footer, and up to 10 buttons. A button opens a link, gives or takes a role, or shows a short private reply.
 * The text can use {server}, {members} and {date}, and ## headings split it into sections.
 *
 * Saved in the server config under `builder.items`. A posted message remembers its channel and message so it can be updated in place.
 * customIds: mb:r:<message key>:<button number> (role), mb:t:<message key>:<button number> (reply).
 */

const {
  EmbedBuilder, ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize, MediaGalleryBuilder, MediaGalleryItemBuilder, SectionBuilder, ThumbnailBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
} = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const looks = require('./ui/looks');
const { log } = require('./logger');

const MAX_ITEMS = 25, MAX_BUTTONS = 10, TEXT_MAX = 3500;
const FORMATS = { container: 'Container', embed: 'Embed', message: 'Message' };
const KINDS = { link: 'Opens a link', role: 'Gives or takes a role', reply: 'Shows a private reply' };
const STYLES = { grey: ButtonStyle.Secondary, blue: ButtonStyle.Primary, green: ButtonStyle.Success, red: ButtonStyle.Danger };
const eph = MessageFlags.Ephemeral;
const clip = looks.clip;

const items = (guildId) => (Array.isArray(getGuildConfig(guildId).builder?.items) ? getGuildConfig(guildId).builder.items : []);
const saveItems = (guildId, list) => setGuildConfig(guildId, { builder: { items: list } });
const itemOf = (guildId, key) => items(guildId).find(i => i.key === key) || null;
const update = (guildId, key, patch) => saveItems(guildId, items(guildId).map(i => (i.key === key ? { ...i, ...patch } : i)));

function newKey(list, base = 'message') {
  const k = String(base).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 16) || 'message';
  let n = 1, key = k; while (list.some(x => x.key === key)) key = `${k}-${++n}`; return key;
}

const safeUrl = (u) => { try { const x = new URL(String(u).trim()); return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString().slice(0, 500) : null; } catch { return null; } };
const fill = (text, guild) => String(text ?? '').replace(/\{server\}/gi, guild.name).replace(/\{members\}/gi, String(guild.memberCount ?? '')).replace(/\{date\}/gi, require('./timezone').stamp(guild.id).split(',')[0]);

function buttonsOf(item, preview = false, tail = []) {
  const btns = (item.buttons || []).slice(0, MAX_BUTTONS).map((b, i) => {
    const x = new ButtonBuilder().setLabel(clip(b.label || 'Button', 80));
    if (b.emoji) x.setEmoji(b.emoji);
    if (b.kind === 'link') return x.setStyle(ButtonStyle.Link).setURL(safeUrl(b.url) || 'https://discord.com');
    return x.setStyle(STYLES[b.style] || ButtonStyle.Secondary).setCustomId(`mb:${b.kind === 'role' ? 'r' : 't'}:${item.key}:${i}`).setDisabled(preview);
  });
  btns.push(...tail);   // buttons the caller adds after the message's own (the Stop button on a direct message)
  const rows = [];
  for (let i = 0; i < btns.length; i += 5) rows.push(new ActionRowBuilder().addComponents(...btns.slice(i, i + 5)));
  return rows;
}

/** The message to send: { send, edit, container }. `tail` is a list of extra buttons to put after the message's own. */
function build(guild, item, { preview = false, tail = [] } = {}) {
  const text = fill(item.text, guild), footer = fill(item.footer, guild), spec = looks.parse(`${item.title ? `# ${fill(item.title, guild)}\n` : ''}${text}`), rows = buttonsOf(item, preview, tail);
  const title = spec.title || '';   // the title field, or a first line that starts with #
  const colour = Number.isInteger(item.colour) ? item.colour : looks.COLOURS.blue;
  const image = item.image && safeUrl(item.image), thumb = item.thumb && safeUrl(item.thumb);

  if (item.format === 'message') {
    const content = clip([title ? `**${title}**` : null, text, footer ? `-# ${footer}` : null, image || null].filter(Boolean).join('\n\n') || '​', 2000);
    return { send: { content, embeds: [], components: rows }, edit: { content, embeds: [], components: rows, files: [], attachments: [] }, container: false };
  }
  if (item.format === 'embed') {
    const e = new EmbedBuilder().setColor(colour);
    if (title) e.setTitle(clip(title, 256));
    const body = spec.blocks.map(b => (b.type === 'section' ? `**${b.name}**\n${b.value}` : b.type === 'entries' ? b.items.map(x => `**${x.name}**\n${x.value}`).join('\n\n') : b.value)).join('\n\n');
    if (body) e.setDescription(clip(body, 4000));
    if (footer) e.setFooter({ text: clip(footer, 2048) });
    if (image) e.setImage(image);
    if (thumb) e.setThumbnail(thumb);
    if (!title && !body && !image) e.setDescription('​');
    return { send: { content: undefined, embeds: [e], components: rows }, edit: { content: null, embeds: [e], components: rows, files: [], attachments: [] }, container: false };
  }
  const c = new ContainerBuilder().setAccentColor(colour);
  const T = (t) => new TextDisplayBuilder().setContent(clip(t, TEXT_MAX)), divider = () => c.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  if (image) c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(image)));
  const blocks = [...spec.blocks];
  const head = [title ? `# ${title}` : null, blocks[0]?.type === 'text' ? blocks.shift().value : null].filter(Boolean).join('\n');
  if (head) {
    if (thumb) c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(T(head)).setThumbnailAccessory(new ThumbnailBuilder().setURL(thumb)));
    else c.addTextDisplayComponents(T(head));
  }
  for (const b of blocks) { if (c.components.length) divider(); c.addTextDisplayComponents(T(b.type === 'section' ? `### ${b.name}\n${b.value}` : b.type === 'entries' ? b.items.map(x => `**${x.name}**\n${x.value}`).join('\n\n') : b.value)); }
  if (rows.length) { if (c.components.length) divider(); c.addActionRowComponents(...rows); }
  if (footer) c.addTextDisplayComponents(T(`-# ${footer}`));
  if (!c.components.length) c.addTextDisplayComponents(T('​'));
  const flags = MessageFlags.IsComponentsV2;
  return { send: { components: [c], flags }, edit: { components: [c], flags, attachments: [] }, container: true };
}

/** Post it, or update the message it already made. */
async function post(guild, key, channelId = null) {
  const item = itemOf(guild.id, key); if (!item) return { ok: false, text: 'That message no longer exists.' };
  const channel = guild.channels.cache.get(channelId || item.channelId);
  if (!channel?.isTextBased?.()) return { ok: false, text: 'Pick a channel to post it in first.' };
  const me = channel.permissionsFor?.(guild.members.me);
  if (me && !me.has(['ViewChannel', 'SendMessages'])) return { ok: false, text: `I can't post in ${channel}. I need View Channel and Send Messages there.` };
  const out = build(guild, item);
  let message = null;
  if (item.messageId && (!channelId || channelId === item.channelId)) {
    const old = await channel.messages.fetch(item.messageId).catch(() => null);
    if (old && old.author?.id === guild.client.user.id) {
      if (looks.isContainer(old) === out.container) message = await old.edit({ ...out.edit, allowedMentions: { parse: [] } }).catch(() => null);
      else await old.delete().catch(() => {});
    }
  }
  if (!message) message = await channel.send({ ...out.send, allowedMentions: { parse: [] } }).catch(err => { log('WARN', 'Builder message not posted', { guild: guild.name, err }); return null; });
  if (!message) return { ok: false, text: 'Discord refused the message. Check my permissions in that channel, and that every link is a real address.' };
  update(guild.id, key, { channelId: channel.id, messageId: message.id });
  return { ok: true, message, channel };
}

async function removePost(guild, key) {
  const item = itemOf(guild.id, key), ch = item?.channelId && guild.channels.cache.get(item.channelId);
  if (ch && item.messageId) await ch.messages.delete(item.messageId).catch(() => {});
  if (item) update(guild.id, key, { messageId: null });
}

/** A press on a role button or a reply button. */
async function handle(interaction) {
  const id = interaction.customId;
  if (id?.startsWith('mbdm:')) return require('./messageDms').handle(interaction);   // the Stop button on a message sent by direct message
  if (!id?.startsWith('mb:') || !interaction.isButton() || !interaction.guild) return false;
  if (!require('./features').on('messageBuilder', interaction.guild.id)) { await interaction.reply({ content: 'This button is switched off right now.', flags: eph }); return true; }
  const [, kind, key, n] = id.split(':'), item = itemOf(interaction.guild.id, key), b = item?.buttons?.[Number(n)];
  if (!b || (kind === 'r') !== (b.kind === 'role')) { await interaction.reply({ content: 'This button is no longer set up.', flags: eph }); return true; }
  if (b.kind === 'reply') { await interaction.reply({ content: clip(fill(b.text, interaction.guild) || '​', 1900), flags: eph, allowedMentions: { parse: [] } }); return true; }
  const guild = interaction.guild, role = guild.roles.cache.get(b.roleId), member = interaction.member;
  if (!role) { await interaction.reply({ content: 'That role was deleted. Tell a server admin.', flags: eph }); return true; }
  const refused = require('./roleGuard').refusal(guild, role);
  if (refused) { await interaction.reply({ content: `⚠️ ${refused}`, flags: eph }); return true; }
  const has = member.roles.cache.has(role.id);
  const ok = await (has ? member.roles.remove(role, 'Message builder button') : member.roles.add(role, 'Message builder button')).then(() => true).catch(() => false);
  await interaction.reply({ content: ok ? (has ? `Took away ${role}.` : `You now have ${role}.`) : '⚠️ I could not change your roles. Tell a server admin.', flags: eph, allowedMentions: { parse: [] } });
  return true;
}

module.exports = { MAX_ITEMS, MAX_BUTTONS, FORMATS, KINDS, STYLES, items, saveItems, itemOf, update, newKey, safeUrl, fill, build, post, removePost, handle };
