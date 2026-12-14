/**
 * The messages the bot has posted in a server that it can update later, and whether each one is still there.
 *
 * Covers the posts that already have an "update" action in /setup: the verification message, ticket panels, application panels,
 * Message builder posts, role menus and the voice panel. Anything else the bot posts (a log line, an announcement, a rule
 * card) is not listed, because there is nothing to update.
 *
 *   list(guild)          [{ id, kind, label, channelId, messageId, state, ok }]   checked against Discord, one fetch each
 *   update(guild, id)    brings that one message up to date, or posts it again when it is gone. { ok, text }
 *
 * `id` is "verify", "voice", "ticket:<panel>", "apps:<panel>", "builder:<key>" or "roles:<menu>".
 */
const { getGuildConfig } = require('./guildConfig');

const MAX_LIST = 40;

/** The saved posts, without asking Discord anything. */
function saved(guild) {
  const g = guild.id, out = [];
  const add = (id, kind, label, channelId, messageId) => out.push({ id, kind, label: String(label || kind).slice(0, 60), channelId: channelId || null, messageId: messageId || null });
  try {
    const v = require('./verification').settings(g);
    if (v.channelId || v.messageId) add('verify', 'Verification', 'Verification message', v.channelId, v.messageId);
  } catch { /* a feature that is switched off or broken is just not listed */ }
  try {
    const c = getGuildConfig(g);
    if (c.panelChannelId || c.panelMessageId) add('voice', 'Voice panel', 'Voice panel', c.panelChannelId, c.panelMessageId);
  } catch { /* skipped */ }
  try { for (const p of require('./tickets').settings(g).panels || []) add(`ticket:${p.id}`, 'Ticket panel', p.title || p.id, p.channelId, p.messageId); } catch { /* skipped */ }
  try { for (const p of require('./applications').settings(g).panels || []) add(`apps:${p.id}`, 'Application panel', p.title || p.id, p.channelId, p.messageId); } catch { /* skipped */ }
  try { for (const i of require('./messageBuilder').items(g)) add(`builder:${i.key}`, 'Message builder', i.name || i.key, i.channelId, i.messageId); } catch { /* skipped */ }
  try { for (const m of require('./roleMenus').menus(g)) add(`roles:${m.id}`, 'Role menu', m.title || m.id, m.channelId, m.messageId); } catch { /* skipped */ }
  return out.slice(0, MAX_LIST);
}

const STATES = {
  ok:        { ok: true,  text: 'Posted' },
  notposted: { ok: true,  text: 'Not posted yet' },
  nochannel: { ok: false, text: 'The channel was deleted' },
  gone:      { ok: false, text: 'The message was deleted' },
  noaccess:  { ok: false, text: 'The bot cannot see it' },
  notmine:   { ok: false, text: 'The message is not the bot\'s any more' },
  unknown:   { ok: false, text: 'Could not check it' },
};

/** Is this one still there? */
async function check(guild, entry) {
  if (!entry.messageId) return 'notposted';
  const channel = entry.channelId ? (guild.channels.cache.get(entry.channelId) || await guild.channels.fetch(entry.channelId).catch(() => null)) : null;
  if (!channel) return 'nochannel';
  if (!channel.isTextBased?.()) return 'nochannel';
  try {
    const me = guild.members.me;
    const perms = me && channel.permissionsFor?.(me);
    if (perms && !perms.has(['ViewChannel', 'ReadMessageHistory'])) return 'noaccess';
    const message = await channel.messages.fetch(entry.messageId);
    return message.author?.id === guild.client.user?.id ? 'ok' : 'notmine';
  } catch (err) {
    if (err?.code === 10008) return 'gone';
    if (err?.code === 10003) return 'nochannel';
    if (err?.code === 50001 || err?.code === 50013) return 'noaccess';
    return 'unknown';
  }
}

async function list(guild) {
  const entries = saved(guild), out = [];
  for (const e of entries) { const state = await check(guild, e); out.push({ ...e, state, ...STATES[state] }); }
  return out;
}

const fail = (text) => ({ ok: false, text });

/** Bring one post up to date (the same action as its "Update" button in /setup). */
async function update(guild, id) {
  try {
    const [kind, key] = String(id).split(/:(.*)/s);
    if (kind === 'verify') return (await require('./verification').updatePrompt(guild)) ? { ok: true, text: 'Updated.' } : fail('The message is gone, so there is nothing to update. It has to be posted again from /setup > Verification.');
    if (kind === 'voice') { await require('./statusUpdater').updateGuildPanel(guild.client, guild); return { ok: true, text: 'Updated.' }; }
    if (kind === 'ticket') { const r = await require('./tickets').postPanel(guild, key); return r.ok ? { ok: true, text: 'Updated.' } : fail(r.text); }
    if (kind === 'apps') { const r = await require('./applications').postPanel(guild, key); return r.ok ? { ok: true, text: 'Updated.' } : fail(r.text); }
    if (kind === 'builder') { const r = await require('./messageBuilder').post(guild, key); return r.ok ? { ok: true, text: 'Updated.' } : fail(r.text); }
    if (kind === 'roles') {
      const roleMenus = require('./roleMenus'), menu = roleMenus.menus(guild.id).find(m => m.id === key);
      if (!menu) return fail('That role menu no longer exists.');
      const r = await roleMenus.refresh(guild, menu);
      if (r.ok && r.messageId && r.messageId !== menu.messageId) roleMenus.saveMenus(guild.id, roleMenus.menus(guild.id).map(m => (m.id === key ? { ...m, messageId: r.messageId } : m)));
      return r.ok ? { ok: true, text: 'Updated.' } : fail(r.error);
    }
  } catch (err) { return fail(`That did not work: ${String(err?.message || err).slice(0, 120)}`); }
  return fail('The bot does not know that kind of message.');
}

/** How many of the saved posts are broken, without asking Discord (a saved post with no channel or message is "not posted"). */
const countSaved = (guild) => saved(guild).filter(e => e.messageId).length;

module.exports = { saved, list, update, check, countSaved, STATES, MAX_LIST };
