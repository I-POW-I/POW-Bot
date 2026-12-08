const { Events } = require('discord.js');
const { log }            = require('../src/logger');

module.exports = {
  name: Events.GuildMemberAdd,
  once: false,
  async execute(member) {
    const { guild } = member;
    const user      = member.user;

    const tracked = require('../src/inviteTracker').onJoin(member).catch(err => log('WARN', 'Invite tracking failed', { guild: guild.name, err }));   // starts now; the welcome waits for it a moment so {inviter} is known

    try { if (await require('../src/raid').onJoin(member)) return; }
    catch (err) { log('WARN', 'Raid protection failed', { guild: guild.name, err }); }

    await Promise.race([tracked, new Promise(r => setTimeout(r, 3000).unref?.())]);
    try { await require('../src/welcome').onJoin(member); }
    catch (err) { log('WARN', 'Welcome handling failed', { guild: guild.name, err }); }

    try {
      await require('../src/verification').onMemberJoin(member);
    } catch (err) {
      log('ERROR', 'Member join handling failed', { guild: guild.name, user: user.tag, err });
    }
  },
};
