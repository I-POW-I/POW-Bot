/**
 * "Read the rest" for long patch notes.
 *
 * A game update can be far longer than a Discord post should be. The channel gets the first part (the same look the posts
 * always had) and a button. The button opens the rest in a message only that person can see, a page at a time, so a long
 * patch note never fills the channel and nobody has to leave Discord to read it.
 *
 * The remaining pages are kept in the `patch_posts` table (see schema.js) and cleared by retention.js after 30 days.
 * If a button outlives its pages the reader says so and points to the full notes in the browser.
 */
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const database = require('./database');
const { log } = require('./logger');

const PREFIX = 'patch:';
const FALLBACK_COLOUR = 0xF0A030;

/** Keep the pages of a post so its button can open them. Returns the id for the button, or null if there is nothing to keep. */
async function save(guildId, channelId, { title, url, pages }) {
  if (!Array.isArray(pages) || !pages.length) return null;
  const row = await database.selectOne(
    'INSERT INTO patch_posts (guild_id, channel_id, title, url, pages, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
    [String(guildId), channelId ? String(channelId) : null, title ? String(title).slice(0, 250) : null, url || null, JSON.stringify(pages), Date.now()],
  );
  return row ? Number(row.id) : null;
}

/** Remember which message the pages belong to. */
async function attach(id, messageId) {
  if (!id || !messageId) return;
  await database.run('UPDATE patch_posts SET message_id = ? WHERE id = ?', [String(messageId), id]);
}

/** The post never went out, so its pages are not needed. */
async function discard(id) {
  if (!id) return;
  await database.run('DELETE FROM patch_posts WHERE id = ?', [id]);
}

/** One page of the reader, as a message payload. `index` counts from 0. */
function view(row, index, colour) {
  let pages;
  try { pages = JSON.parse(row.pages); } catch { pages = []; }
  if (!Array.isArray(pages) || !pages.length) return gone(row.url);
  const at = Math.min(Math.max(index, 0), pages.length - 1);
  const embed = new EmbedBuilder().setColor(Number.isInteger(colour) ? colour : FALLBACK_COLOUR).setDescription(pages[at])
    .setFooter({ text: `${row.title ? `${String(row.title).slice(0, 150)} · ` : ''}Part ${at + 1} of ${pages.length}` });
  const buttons = [
    new ButtonBuilder().setCustomId(`${PREFIX}${row.id}:${at - 1}`).setLabel('Back').setStyle(ButtonStyle.Secondary).setDisabled(at === 0),
    new ButtonBuilder().setCustomId(`${PREFIX}${row.id}:${at + 1}`).setLabel('Next').setStyle(ButtonStyle.Primary).setDisabled(at >= pages.length - 1),
  ];
  if (row.url) buttons.push(new ButtonBuilder().setLabel('Open in browser').setStyle(ButtonStyle.Link).setURL(row.url));
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(buttons)], plainEmbeds: true };
}

/** What the person sees when the stored pages are no longer there. */
function gone(url) {
  const text = 'These notes are no longer stored here.' + (url ? ' Use **Open in browser** to read the whole update.' : '');
  const row = url ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('Open in browser').setStyle(ButtonStyle.Link).setURL(url))] : [];
  return { content: text, embeds: [], components: row };
}

/** Handle a `patch:` button. Returns true when the interaction was one of ours. */
async function handle(interaction) {
  if (!interaction.isButton() || !interaction.customId.startsWith(PREFIX)) return false;
  const [, first, second] = interaction.customId.split(':');
  const opening = first === 'open';
  const id = Number(opening ? second : first);
  if (!Number.isInteger(id)) return true;

  const row = await database.selectOne('SELECT id, guild_id, title, url, pages FROM patch_posts WHERE id = ?', [id]);
  const colour = interaction.message?.embeds?.[0]?.color;
  try {
    if (!row) {
      const payload = gone(null);
      if (opening) await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
      else await interaction.update(payload);
      return true;
    }
    if (opening) await interaction.reply({ ...view(row, 0, colour), flags: MessageFlags.Ephemeral });
    else await interaction.update(view(row, Number(second), colour));
  } catch (err) {
    log('WARN', 'Could not show the rest of a patch note', { tag: 'UPDATES', err });
  }
  return true;
}

module.exports = { PREFIX, save, attach, discard, view, handle };
