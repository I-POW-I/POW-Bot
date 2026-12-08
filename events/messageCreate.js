const { Events }  = require('discord.js');
const store       = require('../src/messageStore');
const { log }     = require('../src/logger');

// Keeps new messages for 7 days (only in servers with a Message log channel) so deleted / edited
// messages can always be logged — see src/messageStore.js
module.exports = {
  name: Events.MessageCreate,
  once: false,

  async execute(message) {
    if (!message.guild) return;   // direct messages (applications by DM) are read by their own collector, never by the server tools below
    require('../src/tickets').noteMessage(message).catch(err => log('WARN', 'Ticket message note failed', { err }));
    require('../src/checkpoint').handleMessage(message).catch(err => log('WARN', 'Security Check Point error', { err }));
    require('../src/automod').handleMessage(message).catch(err => log('WARN', 'AutoMod error', { err }));
    require('../src/customReplies').handleMessage(message).catch(err => log('WARN', 'Custom reply error', { err }));
    try { await require('../src/activity').recordMessage(message); } catch { /* counting is best-effort */ }
    try { await store.record(message); }
    catch (err) { log('WARN', 'Could not store a message for the delete log', { err }); }
  },
};
