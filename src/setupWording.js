/**
 * /setup > Message wording: a server words its own versions of the bot's messages.
 * Only messages the bot owner has left open can be changed here. Clearing a message goes back to the owner's wording.
 *
 * customIds: setup:wording[:area | :open | :edit:<key> | :save:<key> | :clear:<key>]
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const kit = require('./setupKit');
const messages = require('./messages');
const { audit } = require('./diagnostics');

const { BLUE, noteGood, noteBad, backButton, respond } = kit;
const PAGES = ['wording'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const clip = (t, n) => String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t);
const isOpen = (m) => messages.setting(m.key).serversMayChange;
/** Servers only see the groups that hold something they may change. */
const areas = () => [...new Set(messages.REGISTRY.filter(isOpen).map(m => m.area))];
const mine = (guildId, key) => !!messages.serverText(guildId, key);

function viewAreas(guild, note) {
  const list = areas();
  const lines = list.map(a => { const open = messages.REGISTRY.filter(m => m.area === a && isOpen(m)), own = open.filter(m => mine(guild.id, m.key)); return `**${a}**: ${open.length} you can change${own.length ? `, ${own.length} worded by you` : ''}`; });
  const embed = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Message wording' }).setTitle('Message wording')
    .setDescription([note, 'Change how the bot words the messages listed here in this server. Anything you leave alone uses the bot owner\'s wording. All other messages are set by the bot owner.', '', ...(lines.length ? lines : ['Nothing can be changed here right now.'])].filter(Boolean).join('\n'));
  if (!list.length) return { embeds: [embed], components: [row(backButton('home'))] };
  const menu = new StringSelectMenuBuilder().setCustomId('setup:wording:area').setPlaceholder('Pick a group of messages…').addOptions(list.map(a => ({ label: clip(a, 100), value: a })));
  return { embeds: [embed], components: [row(menu), row(backButton('home'))] };
}

function viewArea(guild, area, note) {
  const list = messages.REGISTRY.filter(m => m.area === area && isOpen(m));
  if (!list.length) return viewAreas(guild, noteBad('That group does not exist.'));
  const lines = list.map(m => `${messages.setting(m.key).serversMayChange ? (mine(guild.id, m.key) ? '✏️' : '▫️') : '🔒'} ${clip(m.label, 70)}${messages.setting(m.key).serversMayChange ? (mine(guild.id, m.key) ? ': your wording' : ': bot owner\'s wording') : ': locked by the bot owner'}`);
  const open = list.filter(m => messages.setting(m.key).serversMayChange);
  const embed = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Message wording' }).setTitle(area).setDescription([note, lines.join('\n')].filter(Boolean).join('\n\n').slice(0, 4000));
  const rows = [];
  if (open.length) rows.push(row(new StringSelectMenuBuilder().setCustomId('setup:wording:open').setPlaceholder('Open a message…').addOptions(open.slice(0, 25).map(m => ({ label: clip(m.label, 100), value: m.key, description: mine(guild.id, m.key) ? 'Your wording' : 'Bot owner\'s wording' })))));
  rows.push(row(backButton('wording', 'All groups')));
  return { embeds: [embed], components: rows };
}

function viewMessage(guild, key, note) {
  const m = messages.get(key);
  if (!m) return viewAreas(guild, noteBad('That message does not exist.'));
  const locked = !messages.setting(key).serversMayChange, view = messages.render(key, guild.id, messages.sampleVars(key));
  const info = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Message wording' }).setTitle(m.label).setDescription([note, m.desc, '',
    locked ? '🔒 The bot owner has locked this message.' : mine(guild.id, key) ? 'Using **your wording**.' : 'Using the **bot owner\'s wording**.',
    `**Placeholders:** ${m.vars.map(v => `\`{${v}}\``).join(' ')}`, '', '**Preview** (with sample values)'].filter(x => x !== null && x !== undefined && x !== false).join('\n'));
  const preview = new EmbedBuilder().setColor(view.colour ?? BLUE).setTitle(view.title).setDescription(view.description);
  return { embeds: [info, preview], components: [row(
    new ButtonBuilder().setCustomId(`setup:wording:edit:${key}`).setLabel('Write my own wording…').setStyle(ButtonStyle.Primary).setDisabled(locked),
    new ButtonBuilder().setCustomId(`setup:wording:clear:${key}`).setLabel('Use the owner\'s wording').setStyle(ButtonStyle.Secondary).setDisabled(locked || !mine(guild.id, key)),
    backButton(`wording:list:${encodeURIComponent(m.area).slice(0, 60)}`.replace(/%/g, '~'), 'Back'))] };
}

function modal(guild, key) {
  const m = messages.get(key), cur = messages.serverText(guild.id, key) || messages.ownerText(key);
  const title = new TextInputBuilder().setCustomId('title').setLabel('Title').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(messages.TITLE_MAX).setValue(String(cur.title || '').slice(0, messages.TITLE_MAX));
  const body = new TextInputBuilder().setCustomId('body').setLabel(`Text (placeholders: ${m.vars.map(v => `{${v}}`).join(' ')})`.slice(0, 45)).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(4000).setValue(String(cur.body || '').slice(0, 4000));
  return new ModalBuilder().setCustomId(`setup:wording:save:${key}`).setTitle('Your wording').addComponents(row(title), row(body));
}

/** Messages that are already posted in a channel change in place when their wording changes. */
async function refreshPosted(guild, key) {
  if (key === 'verify.prompt') await require('./verification').updatePrompt(guild).catch(() => {});
  if (key === 'onboarding.prompt') await require('./onboarding').updatePrompt(guild).catch(() => {});
}

const VIEWS = { wording: viewAreas };

async function handle(interaction, { guild, by, action, arg }) {
  const show = (v) => respond(interaction, v);
  if (!action) return show(viewAreas(guild));
  if (action === 'area') return show(viewArea(guild, interaction.values[0]));
  if (action === 'list') return show(viewArea(guild, areas().find(a => encodeURIComponent(a).slice(0, 60).replace(/%/g, '~') === arg) || ''));
  if (action === 'open') return show(viewMessage(guild, interaction.values[0]));
  if (action === 'go' && messages.get(arg)) return show(viewMessage(guild, arg));   // a shortcut from another setup page
  if (!messages.get(arg)) return show(viewAreas(guild, noteBad('That message does not exist.')));
  if (action === 'edit') { if (!messages.setting(arg).serversMayChange) return show(viewMessage(guild, arg, noteBad('The bot owner has locked this message.'))); return interaction.showModal(modal(guild, arg)); }
  if (action === 'save') {
    const res = messages.setServerText(guild.id, arg, interaction.fields.getTextInputValue('title'), interaction.fields.getTextInputValue('body'));
    if (!res.ok) return show(viewMessage(guild, arg, noteBad(res.error)));
    audit({ action: 'Setup: message wording changed', actor: by, guild, details: messages.get(arg).label });
    await refreshPosted(guild, arg);
    const bad = messages.unknownVars(arg, interaction.fields.getTextInputValue('title'), interaction.fields.getTextInputValue('body'));
    return show(viewMessage(guild, arg, noteGood(`Saved.${bad.length ? ` ${bad.map(v => `\`{${v}}\``).join(', ')} is not available here and will show as blank.` : ''}`)));
  }
  if (action === 'clear') {
    messages.setServerText(guild.id, arg, null, null);
    audit({ action: 'Setup: message wording cleared', actor: by, guild, details: messages.get(arg).label });
    await refreshPosted(guild, arg);
    return show(viewMessage(guild, arg, noteGood('Back to the bot owner\'s wording.')));
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
