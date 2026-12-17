/**
 * The guide at the top of /setup > Logs: what to do first, what is wrong, and how to fix it.
 *
 * Nothing is logged until staff choose a channel, so a new server starts with every log empty. This looks at the server as it
 * is now and says, in plain words, what is missing or broken and what to press or change. It only reads: nothing is changed here.
 */
const { PermissionFlagsBits: F } = require('discord.js');
const logs = require('./logs');
const { getLogChannel } = require('./guildConfig');

/** The logs most servers want first, in the order they are offered. */
const RECOMMENDED = ['modlog', 'messages', 'members', 'server', 'protect', 'botset'];

const NEEDS = [[F.ViewChannel, 'View Channel'], [F.SendMessages, 'Send Messages'], [F.EmbedLinks, 'Embed Links']];

/**
 * @returns {{ stage: 'empty'|'problems'|'ok', set: number, total: number, problems: {text:string, fix:string}[], tips: string[] }}
 */
function check(guild) {
  const me = guild.members?.me;
  const types = logs.LOG_TYPES;
  const withChannel = types.filter(t => getLogChannel(guild.id, t.key));
  const problems = [], tips = [];

  for (const t of withChannel) {
    const id = getLogChannel(guild.id, t.key), channel = guild.channels.cache.get(id);
    if (!channel) {
      problems.push({ text: `The channel for **${t.label}** was deleted, so nothing is being written.`, fix: 'Open that log and pick a channel, or press **Set up for me** to make a new one.' });
      continue;
    }
    if (me) {
      const have = channel.permissionsFor(me);
      const needs = t.key === 'messages' ? [...NEEDS, [F.AttachFiles, 'Attach Files']] : NEEDS;
      const missing = needs.filter(([flag]) => !have?.has(flag)).map(([, name]) => name);
      if (missing.length) problems.push({ text: `I can't post in ${channel} (**${t.label}**): I'm missing **${missing.join(', ')}** there.`, fix: `Channel settings, Permissions: add my role and allow ${missing.join(', ')}. Or pick a different channel for this log.` });
    }
    const kinds = (logs.EVENTS[t.key] || []).filter(k => !k.quiet);
    if (kinds.length && !kinds.some(k => logs.enabled(guild.id, k.key))) {
      problems.push({ text: `Every kind of event in **${t.label}** is switched off, so ${channel} stays empty.`, fix: 'Open the log and switch kinds on, or apply the **Standard** set under More options, Ready-made sets.' });
    }
  }
  if (withChannel.length && me && !me.permissions.has(F.ViewAuditLog)) {
    problems.push({ text: "I can't read the server's audit log, so entries will show what happened but not who did it.", fix: 'Server Settings, Roles, my role: turn on **View Audit Log**. Or use the invite from /setup > Update permissions.' });
  }

  if (!withChannel.length) {
    tips.push('Nothing is logged yet. Most servers start with **Moderation actions**, **Message logs**, **Member join/leave**, **Server changes**, **Bot protection** and **Bot settings changes** (who changed the bot settings).');
    tips.push('**Set up for me** makes a private Logs category with those channels. Only administrators and the roles you pick can read them.');
  } else {
    const missing = RECOMMENDED.filter(k => !getLogChannel(guild.id, k) && !(k === 'protect' && getLogChannel(guild.id, 'modlog')));
    if (missing.length) tips.push(`Not set yet: ${missing.map(k => `**${logs.LOG_TYPES.find(t => t.key === k).label}**`).join(', ')}. ${missing.includes('modlog') ? 'Without a Moderation actions log, bans and kicks are saved as cases but nobody sees them as they happen.' : ''}`.trim());
    if (getLogChannel(guild.id, 'commands') && logs.enabled(guild.id, 'cmdButton')) tips.push('**Buttons pressed** is a very busy log. Most servers switch it off and keep **Commands used**.');
    if (getLogChannel(guild.id, 'messages')) tips.push('Message logs can only show a deleted or edited message if it was sent in the last 7 days.');
  }

  return { stage: !withChannel.length ? 'empty' : problems.length ? 'problems' : 'ok', set: withChannel.length, total: types.length, problems, tips };
}

/** The guide as one embed field (value stays under Discord's 1024 limit). */
function field(guild) {
  const g = check(guild);
  const lines = [];
  if (g.stage === 'empty') lines.push(...g.tips);
  else {
    for (const p of g.problems.slice(0, 4)) lines.push(`⚠️ ${p.text}\n-# Fix: ${p.fix}`);
    if (g.problems.length > 4) lines.push(`…and ${g.problems.length - 4} more. **Run the full check** lists everything.`);
    if (g.stage === 'ok') lines.push('✅ Every log that has a channel can post there.');
    lines.push(...g.tips.slice(0, 2).map(t => `💡 ${t}`));
  }
  let value = lines.join('\n\n');
  if (value.length > 1000) value = value.slice(0, 997) + '…';
  return { name: g.stage === 'empty' ? 'Start here' : g.stage === 'problems' ? 'Needs attention' : 'Looking good', value, inline: false, stage: g.stage };
}

module.exports = { RECOMMENDED, check, field };
