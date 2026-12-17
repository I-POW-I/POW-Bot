/**
 * The two bot logs: "Bot settings changes" (who changed what in the bot) and "Bot activity" (what members did with the bot,
 * and what the bot did by itself).
 *
 * Every entry is one kind (src/logs.js EVENTS.botset and EVENTS.bot). It is only written when the kind is switched on and
 * its log has a channel, with the same who-filter and ignore lists as the other logs, so staff choose exactly what they get.
 *
 *   note(guild, kind, { user, member, channelId, title, text, fields })   write one entry (never throws, never waits)
 *   fromAudit({ action, actor, guild, details })                          called by diagnostics.audit for every recorded change
 *   classify(action)                                                      which kind a recorded change belongs to
 */

const { EmbedBuilder } = require('discord.js');
const logs = require('./logs');
const { log } = require('./logger');

const COLOUR = { set: 0xFAA61A, use: 0x5865F2, auto: 0x95A5A6 };
const colourOf = (kind) => COLOUR[String(kind).slice(0, 3)] || COLOUR.use;

// A server that switches on a busy kind can fill a channel in minutes: after this many entries in a minute the rest are dropped.
const PER_MINUTE = 40;
const windows = new Map();   // guildId -> { start, n, warned }
function allowed(guildId, now = Date.now()) {
  let w = windows.get(guildId);
  if (!w || now - w.start >= 60_000) { w = { start: now, n: 0, warned: false }; windows.set(guildId, w); if (windows.size > 500) windows.delete(windows.keys().next().value); }
  w.n++;
  if (w.n <= PER_MINUTE) return true;
  if (!w.warned) { w.warned = true; log('WARN', 'Bot logs: too many entries in a minute, dropping the rest for now', { tag: 'LOG', guildId }); }
  return false;
}

const clip = (t, n) => { t = String(t ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** The words of a message that was posted: its text, embed titles, descriptions and fields, and the text inside a card. */
function describe(p) {
  const out = [], add = (t) => { t = String(t ?? '').trim(); if (t) out.push(t); };
  const walk = (c) => { if (!c) return; const j = c.toJSON ? c.toJSON() : c; if (j.type === 10) add(j.content); for (const x of j.components || []) walk(x); if (j.accessory) walk(j.accessory); };
  if (!p) return '';
  add(p.content);
  for (const e of p.embeds || []) { const j = e?.toJSON ? e.toJSON() : e || {}; if (j.title) add(`**${j.title}**`); add(j.description); for (const f of j.fields || []) add(`**${f.name}**: ${f.value}`); if (j.footer?.text) add(`-# ${j.footer.text}`); }
  for (const c of p.components || []) walk(c);
  return out.join('\n');
}
/** Text shown as a quote, so it is clear it is what was posted and not part of the entry. */
const quote = (t, n = 2800) => clip(t, n).split('\n').map(l => `> ${l}`).join('\n');

/** Write one entry. `message` is what was posted (a message payload): its words are shown in the entry. Returns a promise that always resolves (true when something was sent). */
function note(guild, kind, { user = null, member = null, channelId = null, title, text = null, message = null, bodyLabel = 'What was posted', fields = [] } = {}) {
  return (async () => {
    try {
      if (!guild?.id || !logs.KIND_TYPE[kind]) return false;
      const target = logs.dest(guild, kind, { userId: user?.id, member, user, channelId });
      if (!target || !allowed(guild.id)) return false;
      const channel = guild.channels?.cache?.get(target) || await guild.channels?.fetch?.(target).catch(() => null);
      if (!channel?.isTextBased?.()) return false;
      const info = Object.values(logs.EVENTS).flat().find(k => k.key === kind);
      const e = new EmbedBuilder().setColor(colourOf(kind)).setTitle(clip(title || info?.label || kind, 250)).setTimestamp().setFooter({ text: info?.label || kind });
      if (user) e.setAuthor({ name: user.tag || user.username || String(user.id), iconURL: user.displayAvatarURL?.({ dynamic: true }) || undefined });
      const body = message ? describe(message) : '';
      const desc = [text ? clip(text, 1200) : null, body ? `**${bodyLabel}**\n${quote(body)}` : null].filter(Boolean).join('\n\n');
      if (desc) e.setDescription(clip(desc, 4000));
      const rows = [];
      if (user?.id) rows.push({ name: 'By', value: `<@${user.id}>`, inline: true });
      for (const f of fields) if (f?.value) rows.push({ name: clip(f.name, 250), value: clip(f.value, 1000), inline: f.inline !== false });
      if (rows.length) e.addFields(rows.slice(0, 25));
      await channel.send({ embeds: [e], allowedMentions: { parse: [] } });
      return true;
    } catch (err) { log('WARN', 'Bot log entry not written', { tag: 'LOG', kind, err }); return false; }
  })();
}

/** What kind of recorded change is this? Null when it is not something a server's staff should see (the bot owner's own work, joining and leaving servers...). */
function classify(action) {
  const a = String(action || '');
  if (!a || /^Owner:/.test(a) || /by the bot owner/i.test(a)) return null;
  if (/^Setup: message builder/.test(a)) return 'useBuilder';
  if (/^Setup: who can do what/.test(a)) return 'setAccess';
  if (/^Setup: logs/.test(a)) return 'setLogs';
  if (/\(switchboard\)\s*$/.test(a)) return 'setFeature';
  if (/^Setup: (Raid protection|AutoMod|Security Check Point|protection level|message to moderated)/i.test(a)) return 'setProtect';
  if (/^Template settings (applied|undone)/.test(a)) return 'setTemplate';
  if (/^(Feed |Streamer |Free game|Game update)/.test(a)) return 'setFeeds';
  if (/^Invites: /.test(a)) return 'useInvites';
  if (/^Join to create: /.test(a)) return 'autoRoom';
  if (/^Setup: /.test(a)) return 'setSetup';
  return null;
}

/** "Setup: welcome and leave, channel set" -> { area: 'welcome and leave', what: 'channel set' } */
function split(action) {
  const a = String(action).replace(/^Setup:\s*/, ''), i = a.indexOf(', ');
  return i > 0 ? { area: a.slice(0, i), what: a.slice(i + 2) } : { area: null, what: a };
}

// The shared channel maker reports "channels created for <page>", then the page reports its own "... channels made" for the
// same click. Only the first is written, so one click is one entry.
const madeJust = new Map();
const SAME_CLICK_MS = 5000;

/** Called by diagnostics.audit for every recorded change. Only a real server (with channels) can have a log. */
function fromAudit({ action, actor, guild, details, content, before }) {
  if (!guild?.id || !guild.channels) return;
  const kind = classify(action);
  if (!kind) return;
  const user = actor && typeof actor === 'object' && actor.id ? actor : null;
  const who = `${guild.id}|${user?.id || ''}`, now = Date.now();
  if (/^Setup: channels created for /.test(action)) {
    madeJust.set(who, now);
    if (madeJust.size > 200) for (const [k, at] of madeJust) if (now - at > SAME_CLICK_MS) madeJust.delete(k);
  } else if (/channels? made$/.test(action) && now - (madeJust.get(who) || 0) < SAME_CLICK_MS) return;
  const { area, what } = split(action);
  const fields = [];
  if (area) fields.push({ name: 'Where', value: area });
  if (details) fields.push({ name: 'Details', value: details, inline: false });
  if (before) fields.push({ name: 'Before', value: quote(before, 900), inline: false });
  note(guild, kind, { user, title: clip(`${what.charAt(0).toUpperCase()}${what.slice(1)}`, 250), message: content ? { content } : null, bodyLabel: /wording/i.test(action) ? 'The new wording' : 'What was posted', fields });
}

module.exports = { note, describe, quote, fromAudit, classify, split, PER_MINUTE, _windows: windows };
