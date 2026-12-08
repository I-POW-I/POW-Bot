/**
 * /setup > Fix guides: the usual problems, each with what you see, why, and the steps (the text lives in fixGuides.js).
 * customIds: setup:fixes  ·  setup:fixes:pick (the menu)  ·  setup:fixes:go:<guide id>
 */
const { ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');
const kit = require('./setupKit');
const guides = require('./fixGuides');
const invites = require('./invites');

const { noteBad, respond, screen, bar } = kit;
const PAGES = ['fixes'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);

function viewList(guild, user, note) {
  const embed = screen({ section: 'Fix guides', title: 'Fix guides', state: null, note,
    intro: 'Pick what is going wrong. Each guide says what you see, why it happens and exactly what to press in Discord.',
    fields: guides.GUIDES.map(g => [g.title, g.see]) });
  const menu = new StringSelectMenuBuilder().setCustomId('setup:fixes:pick').setPlaceholder('What is going wrong?')
    .addOptions(guides.GUIDES.map(g => ({ label: g.title.slice(0, 100), value: g.id, description: g.see.slice(0, 100) })));
  return { embeds: [embed], components: [row(menu), bar({ back: ['check', 'Back to the check'] })] };
}

function viewGuide(guild, user, id, note) {
  const g = guides.get(id);
  if (!g) return viewList(guild, user, noteBad('That guide does not exist.'));
  const embed = screen({ section: 'Fix guides', title: g.title, state: null, note,
    fields: [['What you see', g.see], ['Why it happens', g.why], ['How to fix it', g.steps.map((x, i) => `${i + 1}. ${x}`).join('\n')], ...(g.note ? [['Good to know', g.note]] : [])] });
  const links = g.link ? invites.buttons(guild.id, [g.link]) : [];
  return { embeds: [embed], components: [...(links.length ? [row(...links.slice(0, 5))] : []), bar({ back: ['fixes', 'All guides'] })] };
}

const VIEWS = { fixes: (guild, user, note) => viewList(guild, user, note) };

async function handle(interaction, { guild, by, action, arg }) {
  if (!action) return respond(interaction, viewList(guild, by));
  if (action === 'pick') return respond(interaction, viewGuide(guild, by, interaction.values[0]));
  if (action === 'go') return respond(interaction, viewGuide(guild, by, arg));
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS, viewList, viewGuide };
