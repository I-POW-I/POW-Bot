const { Events } = require('discord.js');
const { log }    = require('../src/logger');

// Discord only lets a channel's name or topic change twice every 10 minutes. Templates count every change (the bot's own and
// other people's) so a rename that has to wait is shown as waiting, rather than failing.
module.exports = {
  name: Events.ChannelUpdate,
  once: false,

  async execute(oldChannel, newChannel) {
    try {
      if (oldChannel.name !== newChannel.name || (oldChannel.topic ?? null) !== (newChannel.topic ?? null)) {
        require('../src/templatePlan').noteEdit(newChannel.id, `${newChannel.name}|${newChannel.topic ?? ''}`);
      }
    } catch (err) { log('WARN', 'Channel edit tracking failed', { err }); }
  },
};
