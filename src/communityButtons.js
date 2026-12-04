/** Buttons on community posts: giveaway entry (gw:enter:<id>), claiming a prize (gw:claim:<id>) and suggestion votes (sg:up|down:<id>). */
const features = require('./features');

async function handleInteraction(interaction) {
  if (!interaction.isButton() || !interaction.guild) return false;
  const id = interaction.customId;
  if (id.startsWith('gw:enter:')) {
    if (!features.on('giveaways', interaction.guild.id)) return interaction.reply({ content: require('./messages').plain('system.featureOff', interaction.guild.id, { server: interaction.guild.name, feature: 'Giveaways' }), flags: [64] }), true;
    await require('./giveaways').enter(interaction); return true;
  }
  if (id.startsWith('gw:claim:')) { await require('./giveaways').claim(interaction); return true; }
  if (id.startsWith('sg:')) {
    if (!features.on('suggestions', interaction.guild.id)) return interaction.reply({ content: require('./messages').plain('system.featureOff', interaction.guild.id, { server: interaction.guild.name, feature: 'Suggestions' }), flags: [64] }), true;
    await require('./suggestions').vote(interaction); return true;
  }
  return false;
}
module.exports = { handleInteraction };
