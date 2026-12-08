const { Events } = require('discord.js');
const { log }    = require('../src/logger');

// A ticket channel deleted by hand is closed in the records, so it stops counting toward a member's ticket limit.
module.exports = {
  name: Events.ChannelDelete,
  once: false,

  async execute(channel) {
    require('../src/tickets').onChannelDelete(channel).catch(err => log('WARN', 'Ticket channel cleanup failed', { err }));
  },
};
