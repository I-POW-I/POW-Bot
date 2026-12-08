const { Events } = require('discord.js');

module.exports = {
  name: Events.InviteCreate,
  once: false,
  async execute(invite) { require('../src/inviteTracker').onInviteCreate(invite); },
};
