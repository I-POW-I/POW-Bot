const { Events } = require('discord.js');

// Reaction roles: taking a reaction away from a role menu message takes the role away (see src/roleMenus.js). The starboard recounts too (src/starboard.js).
module.exports = {
  name: Events.MessageReactionRemove,
  once: false,

  async execute(reaction, user) {
    require('../src/starboard').onReaction(reaction, user).catch(() => {});
    try { await require('../src/roleMenus').onReaction(reaction, user, false); } catch { /* a reaction role that fails is simply not taken */ }
  },
};
