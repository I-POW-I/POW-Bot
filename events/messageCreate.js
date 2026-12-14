const { Events }  = require('discord.js');
const store       = require('../src/messageStore');
const { log }     = require('../src/logger');

// Keeps new messages for 7 days (only in servers with a Message log channel) so deleted / edited
// messages can always be logged — see src/messageStore.js
module.exports = {
  name: Events.MessageCreate,
  once: false,

  async execute(message) {
    if (!message.guild) { require('../src/verification').onDirectMessage(message); return; }   // a direct message: only a verification code is read here (applications by DM have their own collector); never the server tools below
    if (require('../src/verification').onChannelMessage(message)) return;   // a verification code typed in the channel is taken by verification and goes nowhere else
    require('../src/tickets').noteMessage(message).catch(err => log('WARN', 'Ticket message note failed', { err }));
    require('../src/checkpoint').handleMessage(message).catch(err => log('WARN', 'Security Check Point error', { err }));
    require('../src/automod').handleMessage(message).catch(err => log('WARN', 'AutoMod error', { err }));
    require('../src/customReplies').handleMessage(message).catch(err => log('WARN', 'Custom reply error', { err }));
    require('../src/levels').onMessage(message).catch(err => log('WARN', 'Levels error', { err }));
    require('../src/counting').onMessage(message).catch(err => log('WARN', 'Counting error', { err }));
    require('../src/afk').onMessage(message).catch(err => log('WARN', 'AFK error', { err }));
    try { require('../src/sticky').onMessage(message); } catch (err) { log('WARN', 'Sticky message error', { err }); }
    try { await require('../src/activity').recordMessage(message); } catch { /* counting is best-effort */ }
    try { await store.record(message); }
    catch (err) { log('WARN', 'Could not store a message for the delete log', { err }); }
  },
};
