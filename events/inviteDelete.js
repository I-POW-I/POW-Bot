const { Events } = require('discord.js');

module.exports = {
  name: Events.InviteDelete,
  once: false,
  async execute(invite) { require('../src/inviteTracker').onInviteDelete(invite); },
};
