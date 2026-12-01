/**
 * Message store — what makes the deleted / edited message logs reliable.
 *
 * Discord does not tell a bot what a deleted message said, and discord.js only remembers the last
 * 200 messages per channel in memory (gone after every restart). So, in servers that have a
 * "Message logs" channel set in /setup, new messages are kept in the database for 7 days.
 *
 *  • only servers with a Message log channel set (nothing is stored anywhere else)
 *  • never webhooks, and never ordinary messages in the log channel itself
 *  • messages from other bots only when the server turns on "Log deleted bot messages" in /setup
 *  • this bot's own messages only inside the server's log channels, so a deleted log entry is noticed
 *  • a message is removed as soon as its deletion has been logged
 *  • everything older than 7 days is deleted automatically (hourly), plus a hard row cap
 *  • clearing the Message log channel in /setup (or the bot leaving) deletes that server's rows
 */

const { run, selectOne } = require('./database');
const { getLogChannel, getGuildConfig } = require('./guildConfig');

const RETENTION_MS = 7 * 24 * 3600_000;
const MAX_ROWS     = 50_000;
const MAX_CONTENT  = 4000;

/** Does this server log messages deleted by other bots? (off unless switched on in /setup) */
const botLoggingOn = (guildId) => getGuildConfig(guildId).logBotMessages === true;

const isOwnMessage = (message) => !!message.client?.user && message.author?.id === message.client.user.id;

/** Is this one of the server's log channels (any log type)? */
const isLogChannel = (guildId, channelId) => {
  const c = getGuildConfig(guildId);
  return Object.values(c.logChannels || {}).includes(channelId) || Object.values(c.logRoutes || {}).includes(channelId);
};

/** This bot's own post inside a log channel: kept so that deleting a log entry is itself logged. */
const wantsOwn = (message) => isOwnMessage(message) && !!message.guild && isLogChannel(message.guild.id, message.channelId);

/** Whether a message from another bot should be kept and logged. */
const wantsBot = (message) => !!message.author?.bot && !message.webhookId && !isOwnMessage(message) && !!message.guild && botLoggingOn(message.guild.id);

function shouldStore(message) {
  if (!message.guild || !message.author || message.webhookId) return false;
  if (wantsOwn(message)) return !!getLogChannel(message.guild.id, 'messages');
  if (message.author.bot && !wantsBot(message)) return false;
  if (require('./logs').authorIgnored(message.guild, message.author.id, message.member)) return false;   // ignored people's text is never kept
  const logChannel = getLogChannel(message.guild.id, 'messages');
  return !!logChannel && message.channelId !== logChannel;
}

/** Bots mostly post embeds, so keep a short text version of them. */
function describe(message) {
  const parts = (message.embeds || []).slice(0, 2).map(e => [e.title, e.description, ...(e.fields || []).slice(0, 4).map(f => `${f.name}: ${f.value}`)].filter(Boolean).join(' · ')).filter(Boolean);
  return parts.length ? `Embed: ${parts.join(' | ')}`.slice(0, 1000) : '';
}

const attachmentsOf = (message) => [...(message.attachments?.values?.() || [])].map(a => ({ name: a.name, url: a.url, type: a.contentType || null, size: a.size || 0 }));

/** Remember a new message (no-op unless this server logs messages). */
async function record(message) {
  if (!shouldStore(message)) return false;
  const attachments = attachmentsOf(message);
  const content = String(message.content || (message.author.bot ? describe(message) : '')).slice(0, MAX_CONTENT);
  if (!content && !attachments.length) return false;
  await run(`INSERT INTO message_store (id, guild_id, channel_id, author_id, author_tag, content, attachments, created_at, edited_at, author_bot) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
       ON CONFLICT(id) DO UPDATE SET guild_id = excluded.guild_id, channel_id = excluded.channel_id, author_id = excluded.author_id, author_tag = excluded.author_tag,
         content = excluded.content, attachments = excluded.attachments, created_at = excluded.created_at, edited_at = NULL, author_bot = excluded.author_bot`,
    [message.id, message.guild.id, message.channelId, message.author.id, message.author.tag, content, attachments.length ? JSON.stringify(attachments) : null, message.createdTimestamp || Date.now(), message.author.bot ? 1 : 0]);
  return true;
}

async function get(id) {
  const row = await selectOne('SELECT * FROM message_store WHERE id = ?', [String(id)]);
  if (!row) return null;
  let attachments = []; try { attachments = JSON.parse(row.attachments || '[]'); } catch { /* ignore */ }
  return { ...row, attachments };
}

/** Save an edit; returns the text it replaced (or null if the message wasn't stored). */
async function updateContent(message, newContent) {
  const row = await get(message.id);
  if (!row) { await record(message); return null; }
  await run('UPDATE message_store SET content = ?, edited_at = ? WHERE id = ?', [String(newContent || '').slice(0, MAX_CONTENT), Date.now(), String(message.id)]);
  return row.content;
}

async function remove(id) { await run('DELETE FROM message_store WHERE id = ?', [String(id)]); }
/** Forget stored bot messages (when the server switches bot logging off). */
async function purgeBots(guildId) { await run('DELETE FROM message_store WHERE guild_id = ? AND author_bot = 1 AND author_id != ?', [String(guildId), String(require('./client').user?.id || '')]); }
/** Forget stored messages from chosen people (when they are added to the ignore list). */
async function purgeUsers(guildId, userIds) { for (const id of userIds) await run('DELETE FROM message_store WHERE guild_id = ? AND author_id = ?', [String(guildId), String(id)]); }
async function purgeGuild(guildId) { await run('DELETE FROM message_store WHERE guild_id = ?', [String(guildId)]); }

/** Delete anything past retention, and trim to the row cap. */
async function purgeOld() {
  await run('DELETE FROM message_store WHERE created_at < ?', [Date.now() - RETENTION_MS]);
  const over = ((await selectOne('SELECT COUNT(*) AS n FROM message_store'))?.n || 0) - MAX_ROWS;
  if (over > 0) await run('DELETE FROM message_store WHERE id IN (SELECT id FROM message_store ORDER BY created_at ASC LIMIT ?)', [over]);
}

let timer = null;
async function start() {
  if (timer) return;
  await purgeOld();
  timer = setInterval(purgeOld, 3600_000);
  timer.unref?.();
}
function stop() { clearInterval(timer); timer = null; }

const count = async (guildId) => (await selectOne('SELECT COUNT(*) AS n FROM message_store' + (guildId ? ' WHERE guild_id = ?' : ''), guildId ? [guildId] : []))?.n || 0;

module.exports = { botLoggingOn, wantsBot, isLogChannel, describe, purgeBots, purgeUsers, record, get, updateContent, remove, purgeGuild, purgeOld, start, stop, count, shouldStore, RETENTION_MS };
