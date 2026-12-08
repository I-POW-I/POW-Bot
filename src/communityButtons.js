/** Buttons on community posts: giveaway entry (gw:enter:<id>), claiming a prize (gw:claim:<id>), and everything on a suggestion (sg:..., see src/suggestions.js: votes, Manage, decisions, forms) and on an event post (ev:..., see src/serverEvents.js: Going, Maybe, Can't go, Manage). */
const features = require('./features');

async function handleInteraction(interaction) {
  if (!interaction.guild || !(interaction.isButton() || (interaction.isModalSubmit() && /^(sg|ev):/.test(interaction.customId)))) return false;
  const id = interaction.customId;
  if (id.startsWith('gw:enter:')) {
    if (!features.on('giveaways', interaction.guild.id)) return interaction.reply({ content: require('./messages').plain('system.featureOff', interaction.guild.id, { server: interaction.guild.name, feature: 'Giveaways' }), flags: [64] }), true;
    await require('./giveaways').enter(interaction); return true;
  }
  if (id.startsWith('gw:claim:')) { await require('./giveaways').claim(interaction); return true; }
  if (id.startsWith('sg:')) {
    if (!features.on('suggestions', interaction.guild.id)) return interaction.reply({ content: require('./messages').plain('system.featureOff', interaction.guild.id, { server: interaction.guild.name, feature: 'Suggestions' }), flags: [64] }), true;
    return require('./suggestions').handle(interaction);
  }
  if (id.startsWith('ev:')) {
    if (!features.on('events', interaction.guild.id)) return interaction.reply({ content: require('./messages').plain('system.featureOff', interaction.guild.id, { server: interaction.guild.name, feature: 'Events' }), flags: [64] }), true;
    return require('./serverEvents').handle(interaction);
  }
  return false;
}
module.exports = { handleInteraction };
