/**
 * /setup > Fix guides: the usual problems, each with what you see, why, and the steps (the text lives in fixGuides.js).
 * customIds: setup:fixes  ·  setup:fixes:pick (the menu)  ·  setup:fixes:go:<guide id>
 */
const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');
const kit = require('./setupKit');
const guides = require('./fixGuides');
const invites = require('./invites');

const { BLUE, noteBad, backButton, respond } = kit;
const PAGES = ['fixes'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);

function viewList(guild, user, note) {
  const embed = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Fix guides' }).setTitle('Fix guides')
    .setDescription([note, 'Pick what is going wrong. Each guide says what you see, why it happens and exactly what to press in Discord.', '',
      ...guides.GUIDES.map(g => `**${g.title}**\n-# ${g.see}`)].filter(Boolean).join('\n').slice(0, 4000));
  const menu = new StringSelectMenuBuilder().setCustomId('setup:fixes:pick').setPlaceholder('What is going wrong?')
    .addOptions(guides.GUIDES.map(g => ({ label: g.title.slice(0, 100), value: g.id, description: g.see.slice(0, 100) })));
  return { embeds: [embed], components: [row(menu), row(backButton('check', 'Back to the check'))] };
}

function viewGuide(guild, user, id, note) {
  const g = guides.get(id);
  if (!g) return viewList(guild, user, noteBad('That guide does not exist.'));
  const embed = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Fix guides' }).setTitle(g.title)
    .setDescription([note, `**What you see**\n${g.see}`, `**Why it happens**\n${g.why}`, `**How to fix it**\n${g.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`, g.note ? `-# ${g.note}` : null].filter(Boolean).join('\n\n').slice(0, 4000));
  const links = g.link ? invites.buttons(guild.id, [g.link]) : [];
  const buttons = [...links, backButton('fixes', 'All guides')].slice(0, 5);
  return { embeds: [embed], components: [row(...buttons)] };
}

const VIEWS = { fixes: (guild, user, note) => viewList(guild, user, note) };

async function handle(interaction, { guild, by, action, arg }) {
  if (!action) return respond(interaction, viewList(guild, by));
  if (action === 'pick') return respond(interaction, viewGuide(guild, by, interaction.values[0]));
  if (action === 'go') return respond(interaction, viewGuide(guild, by, arg));
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS, viewList, viewGuide };
