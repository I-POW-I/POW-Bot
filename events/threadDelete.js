const { Events } = require('discord.js');
const { log }    = require('../src/logger');

// Same as channelDelete, for tickets opened as private threads.
module.exports = {
  name: Events.ThreadDelete,
  once: false,

  async execute(thread) {
    require('../src/tickets').onChannelDelete(thread).catch(err => log('WARN', 'Ticket thread cleanup failed', { err }));
  },
};
