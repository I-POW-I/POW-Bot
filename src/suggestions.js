/**
 * Suggestions: members post an idea (a form with a title and the details, or /suggest new idea:...), everyone votes with
 * buttons, and staff decide with the Manage button on the post (or /suggestion). Each post is Suggestion #number.
 *
 * What a server can set (all in /setup > Community tools > Suggestions, kept in the server settings):
 *   suggestOn, suggestChannelId, suggestThreads, suggestDm
 *   suggestVotes        'both' (up and down) or 'up' (upvote only)
 *   suggestAnon         members may post without their name on it (staff can still see who)
 *   suggestCooldownMin  minutes a member waits between suggestions · suggestMaxOpen  most waiting at once (0 = no limit)
 *   suggestRoleId       only this role may post · suggestVoteRoleId  only this role may vote (nothing = everyone)
 *   suggestAutoUp / suggestAutoDown  approve or deny by itself once this many up or down votes are in (0 = off)
 *   suggestUpEmoji, suggestDownEmoji, suggestUpText, suggestDownText, suggestColour, suggestCounts, suggestHide
 *   suggestReviewOn + suggestReviewChannelId   staff look at each one first; it is only posted once they approve it
 *   suggestDecisionChannelId   decisions are also announced here · suggestPingRoleId  role pinged on a new suggestion
 *
 * Statuses: pending (waiting for staff, review mode) · open · approved · considered · denied · implemented · duplicate · withdrawn
 * One vote per member (pressing the other button switches it, pressing the same one takes it back).
 * customIds: sg:up|down:<id> · sg:mg:<id> · sg:d:<status>:<id> · sg:dm:<status>:<id> · sg:re|ed|em|wd|del|delok:<id> · sg:rv:ok|no:<id> · sg:nm:<0|1>
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } = require('discord.js');
const database = require('./database');
const { getGuildConfig } = require('./guildConfig');
const messages = require('./messages');
const { sentFrom } = require('./serverButton');
const { log } = require('./logger');

const GREY = 0x747F8D;
const STATUS = {
  pending:     { label: 'Waiting for staff', colour: GREY },
  open:        { label: 'Open',              colour: 0x5865F2 },
  approved:    { label: 'Approved',          colour: 0x57F287 },
  denied:      { label: 'Denied',            colour: 0xED4245 },
  considered:  { label: 'Considered',        colour: 0xFEE75C },
  implemented: { label: 'Implemented',       colour: 0x2ECC71 },
  duplicate:   { label: 'Duplicate',         colour: GREY },
  withdrawn:   { label: 'Withdrawn',         colour: GREY },
};
/** What staff can choose (the others happen by themselves). */
const DECISIONS = ['approved', 'considered', 'denied', 'implemented', 'duplicate'];
const MAX_TEXT = 1500, MAX_TITLE = 100, MAX_REASON = 500;
const DEFAULTS = { up: '👍', down: '👎', upText: 'Agree', downText: 'Disagree' };
const ephemeral = [MessageFlags.Ephemeral];

const num = (v, min, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min; };
const hexOf = (v) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(v || '').trim()); return m ? parseInt(m[1], 16) : null; };
const cleanEmoji = (v) => require('./roleMenus').cleanEmoji(v);
const clip = (t, n) => { const s = String(t ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const snippet = (s, n = 70) => clip((s.title || s.text || '').replace(/\s+/g, ' ').trim(), n);

/** Every setting with its limits applied and its default filled in. */
function settings(guildId) {
  const c = getGuildConfig(guildId);
  return {
    on: c.suggestOn === true, channelId: c.suggestChannelId || null, threads: c.suggestThreads === true, dm: c.suggestDm !== false,
    votes: c.suggestVotes === 'up' ? 'up' : 'both', anon: c.suggestAnon === true,
    cooldown: num(c.suggestCooldownMin, 0, 1440), maxOpen: num(c.suggestMaxOpen, 0, 50),
    roleId: c.suggestRoleId || null, voteRoleId: c.suggestVoteRoleId || null,
    autoUp: num(c.suggestAutoUp, 0, 1000), autoDown: num(c.suggestAutoDown, 0, 1000),
    upEmoji: cleanEmoji(c.suggestUpEmoji) || DEFAULTS.up, downEmoji: cleanEmoji(c.suggestDownEmoji) || DEFAULTS.down,
    upText: c.suggestUpText == null ? DEFAULTS.upText : String(c.suggestUpText).slice(0, 20), downText: c.suggestDownText == null ? DEFAULTS.downText : String(c.suggestDownText).slice(0, 20),
    colour: hexOf(c.suggestColour), counts: c.suggestCounts !== false, hide: c.suggestHide === true,
    reviewChannelId: c.suggestReviewChannelId || null, review: c.suggestReviewOn === true && !!c.suggestReviewChannelId,
    decisionChannelId: c.suggestDecisionChannelId || null, pingRoleId: c.suggestPingRoleId || null,
  };
}
const get = (id) => database.selectOne('SELECT * FROM suggestions WHERE id = ?', [id]);
const tallyRows = (rows) => { const n = (v) => Number(rows.find(r => Number(r.vote) === v)?.n || 0); return { up: n(1), down: n(-1) }; };
async function tally(id) { return tallyRows(await database.selectAll('SELECT vote, COUNT(*) AS n FROM suggestion_votes WHERE suggestion_id = ? GROUP BY vote', [id])); }
const link = (s) => s.message_id && s.channel_id ? `https://discord.com/channels/${s.guild_id}/${s.channel_id}/${s.message_id}` : null;
const roleThere = (guild, id) => !!id && guild.roles.cache.has(id);
const hasRole = (member, id) => !!member?.roles?.cache?.has?.(id);
const isStaff = (interaction) => require('./featureAccess').canInteraction(interaction, 'suggestion');

async function embed(s, votes = null, st = settings(s.guild_id)) {
  const v = votes || await tally(s.id), meta = STATUS[s.status] || STATUS.open, open = s.status === 'open';
  const look = messages.render('suggest.post', s.guild_id, { id: s.id, text: s.text, status: meta.label.toLowerCase() });
  const e = new EmbedBuilder().setColor(open && st.colour != null ? st.colour : meta.colour).setTitle(look.title)
    .setDescription(`${s.title ? `**${s.title}**\n\n` : ''}${look.description}`.slice(0, 4000));
  if (Number(s.created_at)) e.setTimestamp(Number(s.created_at));
  const decided = !['open', 'pending', 'withdrawn'].includes(s.status) && s.decided_by ? ` · by <@${s.decided_by}>` : '';
  e.addFields({ name: 'Status', value: `${meta.label}${decided}`, inline: true });
  if (s.status !== 'pending') {
    const shown = st.hide && open ? '*hidden until it is decided*' : `${st.upEmoji} ${v.up}${st.votes === 'both' ? `  ·  ${st.downEmoji} ${v.down}` : ''}`;
    e.addFields({ name: 'Votes', value: shown, inline: true });
  }
  e.addFields({ name: 'From', value: Number(s.anon) ? '*Anonymous*' : `<@${s.author_id}>`, inline: true });
  if (s.status === 'duplicate' && s.dup_of) {
    const orig = await get(s.dup_of), url = orig && link(orig);
    e.addFields({ name: 'Repeats', value: url ? `[Suggestion #${s.dup_of}](${url})` : `Suggestion #${s.dup_of}`, inline: true });
  }
  if (s.reason) e.addFields({ name: `Reason (${meta.label.toLowerCase()})`, value: clip(s.reason, 1000) });
  return e;
}

/** The buttons under a public suggestion: the votes, Manage (staff and the author), and a link to the thread if there is one. */
function rows(s, votes, st = settings(s.guild_id)) {
  const open = s.status === 'open', counts = st.counts && (!st.hide || !open);
  const label = (text, n) => [text, counts ? String(n) : null].filter(Boolean).join(' · ').slice(0, 80);
  const vote = (id, emoji, text, n) => { const b = new ButtonBuilder().setCustomId(`sg:${id}:${s.id}`).setEmoji(emoji).setStyle(ButtonStyle.Secondary).setDisabled(!open), l = label(text, n); if (l) b.setLabel(l); return b; };
  const parts = [vote('up', st.upEmoji, st.upText, votes.up)];
  if (st.votes === 'both') parts.push(vote('down', st.downEmoji, st.downText, votes.down));
  parts.push(new ButtonBuilder().setCustomId(`sg:mg:${s.id}`).setEmoji('⚙️').setLabel('Manage').setStyle(ButtonStyle.Secondary).setDisabled(s.status === 'withdrawn'));
  if (s.thread_id) parts.push(new ButtonBuilder().setEmoji('💬').setLabel('Discuss').setStyle(ButtonStyle.Link).setURL(`https://discord.com/channels/${s.guild_id}/${s.thread_id}`));
  return [new ActionRowBuilder().addComponents(parts)];
}
const buttons = (s, votes, st) => rows(s, votes || { up: 0, down: 0 }, st);

/** The post as the channel shows it now. */
async function render(s) { const st = settings(s.guild_id), v = await tally(s.id); return { embeds: [await embed(s, v, st)], components: rows(s, v, st) }; }

async function refresh(guild, s) {
  const ch = await guild.channels.fetch(s.channel_id).catch(() => null), msg = ch?.isTextBased() && s.message_id ? await ch.messages.fetch(s.message_id).catch(() => null) : null;
  if (msg) await msg.edit(await render(s)).catch(() => {});
}

/** Can this member post a suggestion right now? Checked before the form opens and again when it is sent. */
async function canSubmit(guild, member, anon = false) {
  const st = settings(guild.id), say = (key, vars = {}) => ({ ok: false, text: messages.plain(key, guild.id, vars) });
  if (!st.on || !st.channelId) return say('suggest.notSetUp');
  if (roleThere(guild, st.roleId) && !hasRole(member, st.roleId)) return say('suggest.needRole', { role: `<@&${st.roleId}>` });
  if (anon && !st.anon) return say('suggest.anonOff');
  const uid = member.id || member.user?.id;
  if (st.cooldown) {
    const last = await database.selectOne('SELECT created_at FROM suggestions WHERE guild_id = ? AND author_id = ? ORDER BY id DESC LIMIT 1', [guild.id, uid]);
    const wait = last ? Number(last.created_at) + st.cooldown * 60_000 - Date.now() : 0;
    if (wait > 0) return say('suggest.cooldown', { minutes: String(Math.max(1, Math.ceil(wait / 60_000))) });
  }
  if (st.maxOpen) {
    const n = Number((await database.selectOne("SELECT COUNT(*) AS n FROM suggestions WHERE guild_id = ? AND author_id = ? AND status IN ('open', 'pending')", [guild.id, uid]))?.n || 0);
    if (n >= st.maxOpen) return say('suggest.tooMany', { limit: String(st.maxOpen) });
  }
  return { ok: true };
}

/** Post a suggestion (or send it to staff first in review mode). */
async function submit(guild, member, { title = null, text, anon = false }) {
  const st = settings(guild.id), user = member.user || member, gone = () => ({ ok: false, text: messages.plain('suggest.gone', guild.id, {}) });
  const can = await canSubmit(guild, member, anon); if (!can.ok) return can;
  const ch = await guild.channels.fetch(st.channelId).catch(() => null);
  if (!ch?.isTextBased()) return gone();
  const reviewCh = st.review ? await guild.channels.fetch(st.reviewChannelId).catch(() => null) : null;
  if (st.review && !reviewCh?.isTextBased()) return gone();
  const saved = await database.run('INSERT INTO suggestions (guild_id, channel_id, author_id, title, text, status, anon, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [guild.id, ch.id, user.id, title ? String(title).trim().slice(0, MAX_TITLE) || null : null, String(text).trim().slice(0, MAX_TEXT), st.review ? 'pending' : 'open', anon ? 1 : 0, Date.now()]);
  if (!saved) return gone();   // the save failed: never show an older suggestion in its place
  const s = await database.selectOne('SELECT * FROM suggestions WHERE guild_id = ? AND author_id = ? ORDER BY id DESC LIMIT 1', [guild.id, user.id]);
  if (st.review) {
    const msg = await reviewCh.send(await reviewPost(s)).catch(() => null);
    if (!msg) { await database.run('DELETE FROM suggestions WHERE id = ?', [s.id]); return gone(); }
    await database.run('UPDATE suggestions SET review_channel_id = ?, review_message_id = ? WHERE id = ?', [reviewCh.id, msg.id, s.id]);
    require('./botLog').note(guild, 'useSuggest', { user, member: member.user ? member : null, title: `Suggestion ${s.id} sent for review`, message: { content: `${title ? `**${title}**\n` : ''}${text}` }, fields: [{ name: 'Where', value: `<#${reviewCh.id}>` }] });
    return { ok: true, id: s.id, channel: ch, review: true };
  }
  const r = await publish(guild, s);
  if (r.ok) require('./botLog').note(guild, 'useSuggest', { user, member: member.user ? member : null, title: `Suggestion ${s.id} posted`, message: { content: `${title ? `**${title}**\n` : ''}${text}` }, fields: [{ name: 'Where', value: `<#${ch.id}>` }] });
  return r.ok ? { ok: true, id: s.id, channel: ch } : gone();
}

/** Put a suggestion in the suggestions channel and make it open. */
async function publish(guild, s) {
  const st = settings(guild.id), ch = await guild.channels.fetch(st.channelId || s.channel_id).catch(() => null);
  if (!ch?.isTextBased()) return { ok: false };
  const open = { ...s, status: 'open', channel_id: ch.id }, v = { up: 0, down: 0 };
  const ping = roleThere(guild, st.pingRoleId) ? st.pingRoleId : null;
  const msg = await ch.send({ content: ping ? `<@&${ping}>` : undefined, embeds: [await embed(open, v, st)], components: rows(open, v, st), allowedMentions: { roles: ping ? [ping] : [] } }).catch(err => { log('WARN', 'Suggestions: could not post', { guild: guild.name, err }); return null; });
  if (!msg) { if (s.status === 'open') await database.run('DELETE FROM suggestions WHERE id = ?', [s.id]); return { ok: false }; }   // could not post: the idea is not kept without a post
  let threadId = null;
  if (st.threads && msg.startThread) threadId = (await msg.startThread({ name: clip(`#${s.id} ${snippet(s, 60)}`, 90) }).catch(() => null))?.id || null;
  await database.run("UPDATE suggestions SET status = 'open', channel_id = ?, message_id = ?, thread_id = ? WHERE id = ?", [ch.id, msg.id, threadId, s.id]);
  if (threadId) await msg.edit({ components: rows({ ...open, thread_id: threadId }, v, st) }).catch(() => {});
  return { ok: true, message: msg };
}

/** What staff see in the review channel: the whole suggestion (with the name, even if it will be posted anonymously) and Post / Reject. */
async function reviewPost(s) {
  const meta = STATUS[s.status] || STATUS.pending;
  const e = messages.embedOf('suggest.review', s.guild_id, { id: s.id, text: s.text, user: `<@${s.author_id}>` }).setColor(meta.colour);
  if (s.title) e.setDescription(`**${s.title}**\n\n${e.data.description || ''}`.slice(0, 4000));
  e.addFields({ name: 'From', value: `<@${s.author_id}>${Number(s.anon) ? ' (will be posted as anonymous)' : ''}`, inline: true }, { name: 'Status', value: meta.label + (s.status !== 'pending' && s.decided_by ? ` · by <@${s.decided_by}>` : ''), inline: true });
  if (s.reason) e.addFields({ name: 'Reason', value: clip(s.reason, 1000) });
  const waiting = s.status === 'pending', url = link(s);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`sg:rv:ok:${s.id}`).setLabel('Post it').setStyle(ButtonStyle.Success).setDisabled(!waiting),
    new ButtonBuilder().setCustomId(`sg:rv:no:${s.id}`).setLabel('Reject').setStyle(ButtonStyle.Danger).setDisabled(!waiting));
  if (url) row.addComponents(new ButtonBuilder().setLabel('View post').setStyle(ButtonStyle.Link).setURL(url));
  return { embeds: [e], components: [row], allowedMentions: { parse: [] } };
}
async function refreshReview(guild, s) {
  const ch = s.review_channel_id ? await guild.channels.fetch(s.review_channel_id).catch(() => null) : null, msg = ch?.isTextBased() && s.review_message_id ? await ch.messages.fetch(s.review_message_id).catch(() => null) : null;
  if (msg) await msg.edit(await reviewPost(s)).catch(() => {});
}

/** The vote buttons. */
async function vote(interaction) {
  const guild = interaction.guild, [, dir, rawId] = interaction.customId.split(':'), id = Number(rawId), s = await get(id), st = settings(guild.id);
  if (!s || s.guild_id !== guild.id || s.status !== 'open') return interaction.reply({ content: messages.plain('suggest.closed', guild.id, {}), flags: ephemeral });
  if (roleThere(guild, st.voteRoleId) && !hasRole(interaction.member, st.voteRoleId)) return interaction.reply({ content: messages.plain('suggest.voteNeedRole', guild.id, { role: `<@&${st.voteRoleId}>` }), flags: ephemeral });
  if (dir === 'down' && st.votes === 'up') return interaction.update(await render(s));   // the server went upvote-only after this was posted: show it as it is now
  const want = dir === 'up' ? 1 : -1, cur = await database.selectOne('SELECT vote FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?', [id, interaction.user.id]);
  if (cur && Number(cur.vote) === want) await database.run('DELETE FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?', [id, interaction.user.id]);
  else await database.run('INSERT INTO suggestion_votes (suggestion_id, user_id, vote) VALUES (?, ?, ?) ON CONFLICT (suggestion_id, user_id) DO UPDATE SET vote = excluded.vote', [id, interaction.user.id, want]);
  const v = await tally(id);
  const auto = st.autoUp && v.up >= st.autoUp ? ['approved', `It reached ${st.autoUp} ${st.autoUp === 1 ? 'vote' : 'votes'} for.`] : st.votes === 'both' && st.autoDown && v.down >= st.autoDown ? ['denied', `It reached ${st.autoDown} ${st.autoDown === 1 ? 'vote' : 'votes'} against.`] : null;
  if (auto) { await interaction.deferUpdate().catch(() => {}); await decide(guild, id, auto[0], auto[1], guild.client.user); return true; }
  await interaction.update({ embeds: [await embed(s, v, st)], components: rows(s, v, st) });
  return true;
}

/** Staff decision. status: approved | denied | considered | implemented | duplicate | open (reopen) | withdrawn. opts.dupOf: the number it repeats. */
async function decide(guild, id, status, reason, by, opts = {}) {
  const s = await get(id), say = (key, vars = {}) => ({ ok: false, text: messages.plain(key, guild.id, vars) });
  if (!s || s.guild_id !== guild.id) return say('suggest.cmdNotFound');
  if (!STATUS[status] || status === 'pending') return say('suggest.cmdBadStatus');
  const wasPending = s.status === 'pending';
  if (wasPending && !['denied', 'open'].includes(status)) return say('suggest.cmdBadStatus');   // one that has not been posted can only be posted or rejected
  if (s.status === 'withdrawn' && status !== 'open') return say('suggest.notOpen');
  let dupOf = null;
  if (status === 'duplicate') {
    const orig = Number.isInteger(opts.dupOf) && opts.dupOf !== id ? await get(opts.dupOf) : null;
    if (!orig || orig.guild_id !== guild.id) return say('suggest.badDuplicate');
    dupOf = orig.id;
  }
  const note = reason ? String(reason).trim().slice(0, MAX_REASON) || null : null;
  if (status === 'open' && wasPending) {   // staff approved it for posting
    const p = await publish(guild, s); if (!p.ok) return say('suggest.gone');
    await database.run('UPDATE suggestions SET decided_by = ?, decided_at = ? WHERE id = ?', [by.id, Date.now(), id]);
    await refreshReview(guild, await get(id));
    require('./botLog').note(guild, 'useSuggest', { user: by, title: `Suggestion ${id} approved for posting` });
    if (settings(guild.id).dm) { const u = await guild.client.users.fetch(s.author_id).catch(() => null); if (u) u.send({ content: messages.plain('suggest.dmPosted', guild.id, { id, server: guild.name }), components: sentFrom(guild, p.message.channelId, p.message.id) }).catch(() => {}); }
    return { ok: true, text: messages.plain('suggest.cmdDone', guild.id, { id, status: 'posted' }) };
  }
  await database.run('UPDATE suggestions SET status = ?, reason = ?, decided_by = ?, decided_at = ?, dup_of = ? WHERE id = ?', [status, note, status === 'open' ? null : by.id, status === 'open' ? null : Date.now(), dupOf, id]);
  const n = { ...s, status, reason: note, decided_by: status === 'open' ? null : by.id, dup_of: dupOf };
  if (wasPending) await refreshReview(guild, n); else await refresh(guild, n);
  if (settings(guild.id).dm && !['open', 'withdrawn'].includes(status)) {
    const u = await guild.client.users.fetch(s.author_id).catch(() => null);
    if (u) u.send({ embeds: [messages.embedOf('suggest.dm', guild.id, { server: guild.name, id, status: STATUS[status].label.toLowerCase(), reason: note || '' })], components: sentFrom(guild, s.channel_id, s.message_id) }).catch(() => {});
  }
  if (!wasPending && !['open', 'withdrawn'].includes(status)) await announce(guild, n);
  require('./botLog').note(guild, 'useSuggest', { user: by, title: `Suggestion ${id}: ${STATUS[status].label.toLowerCase()}`, fields: [...(note ? [{ name: 'Reason', value: note, inline: false }] : [])] });
  return { ok: true, text: messages.plain('suggest.cmdDone', guild.id, { id, status: STATUS[status].label.toLowerCase() }) };
}

/** The decision, posted in the decisions channel too (if the server set one). */
async function announce(guild, s) {
  const st = settings(guild.id); if (!st.decisionChannelId) return;
  const ch = await guild.channels.fetch(st.decisionChannelId).catch(() => null); if (!ch?.isTextBased()) return;
  const meta = STATUS[s.status], url = link(s);
  const e = messages.embedOf('suggest.decided', guild.id, { id: s.id, status: meta.label.toLowerCase(), text: clip(`${s.title ? `**${s.title}**\n` : ''}${s.text}`, 900), reason: s.reason || '', by: s.decided_by ? `<@${s.decided_by}>` : '', user: Number(s.anon) ? 'Anonymous' : `<@${s.author_id}>` }).setColor(meta.colour);
  await ch.send({ embeds: [e], components: url ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('View suggestion').setStyle(ButtonStyle.Link).setURL(url))] : [], allowedMentions: { parse: [] } }).catch(() => {});
}

/** The author changes what they wrote, while it is still open. */
async function editOwn(guild, id, user, { title, text }) {
  const s = await get(id), say = (key, vars = {}) => ({ ok: false, text: messages.plain(key, guild.id, vars) });
  if (!s || s.guild_id !== guild.id || s.author_id !== user.id) return say('suggest.noManage');
  if (!['open', 'pending'].includes(s.status)) return say('suggest.notOpen');
  const n = { ...s, title: title ? String(title).trim().slice(0, MAX_TITLE) || null : null, text: String(text).trim().slice(0, MAX_TEXT) };
  await database.run('UPDATE suggestions SET title = ?, text = ? WHERE id = ?', [n.title, n.text, id]);
  if (s.status === 'pending') await refreshReview(guild, n); else await refresh(guild, n);
  return { ok: true, text: messages.plain('suggest.edited', guild.id, { id }) };
}

/** Staff remove a suggestion for good: the post, its thread and its votes. */
async function remove(guild, id) {
  const s = await get(id); if (!s || s.guild_id !== guild.id) return { ok: false, text: messages.plain('suggest.cmdNotFound', guild.id, {}) };
  const ch = s.channel_id ? await guild.channels.fetch(s.channel_id).catch(() => null) : null;
  if (s.thread_id) await (await guild.channels.fetch(s.thread_id).catch(() => null))?.delete().catch(() => {});
  if (ch?.isTextBased() && s.message_id) await (await ch.messages.fetch(s.message_id).catch(() => null))?.delete().catch(() => {});
  const rc = s.review_channel_id ? await guild.channels.fetch(s.review_channel_id).catch(() => null) : null;
  if (rc?.isTextBased() && s.review_message_id) await (await rc.messages.fetch(s.review_message_id).catch(() => null))?.delete().catch(() => {});
  await database.run('DELETE FROM suggestion_votes WHERE suggestion_id = ?', [id]);
  await database.run('DELETE FROM suggestions WHERE id = ?', [id]);
  return { ok: true, text: messages.plain('suggest.deleted', guild.id, { id }) };
}

async function scores(ids) {
  if (!ids.length) return new Map();
  const rows = await database.selectAll(`SELECT suggestion_id, vote, COUNT(*) AS n FROM suggestion_votes WHERE suggestion_id IN (${ids.map(() => '?').join(',')}) GROUP BY suggestion_id, vote`, ids);
  const out = new Map(ids.map(i => [i, { up: 0, down: 0 }]));
  for (const r of rows) { const o = out.get(Number(r.suggestion_id)); if (o) o[Number(r.vote) === 1 ? 'up' : 'down'] = Number(r.n); }
  return out;
}
const lineOf = (s, v, st) => `**#${s.id}** ${snippet(s, 60) || '*no text*'} · ${st.upEmoji} ${v.up}${st.votes === 'both' ? ` ${st.downEmoji} ${v.down}` : ''}${link(s) ? ` · [open](${link(s)})` : ''}`;

/** The open suggestions with the most support, best first. */
async function top(guild, limit = 10) {
  const st = settings(guild.id), list = await database.selectAll("SELECT * FROM suggestions WHERE guild_id = ? AND status = 'open' ORDER BY id DESC LIMIT 200", [guild.id]);
  const sc = await scores(list.map(s => Number(s.id)));
  const ranked = list.map(s => ({ s, v: sc.get(Number(s.id)) })).sort((a, b) => (b.v.up - b.v.down) - (a.v.up - a.v.down) || Number(b.s.id) - Number(a.s.id)).slice(0, limit);
  return new EmbedBuilder().setColor(st.colour ?? STATUS.open.colour).setTitle('💡 Top suggestions').setDescription(ranked.length ? ranked.map(({ s, v }) => lineOf(s, v, st)).join('\n').slice(0, 4000) : 'No open suggestions yet. Post one with `/suggest new`.');
}
/** A member's own suggestions, newest first (the anonymous ones too: only they see this). */
async function mine(guild, userId, limit = 10) {
  const st = settings(guild.id), list = await database.selectAll('SELECT * FROM suggestions WHERE guild_id = ? AND author_id = ? ORDER BY id DESC LIMIT ?', [guild.id, userId, limit]);
  const sc = await scores(list.map(s => Number(s.id)));
  return new EmbedBuilder().setColor(st.colour ?? STATUS.open.colour).setTitle('💡 Your suggestions')
    .setDescription(list.length ? list.map(s => `${lineOf(s, sc.get(Number(s.id)), st)} · *${(STATUS[s.status] || STATUS.open).label.toLowerCase()}*`).join('\n').slice(0, 4000) : 'You have not posted a suggestion yet. Try `/suggest new`.');
}
const waitingCount = async (guildId) => Number((await database.selectOne("SELECT COUNT(*) AS n FROM suggestions WHERE guild_id = ? AND status = 'pending'", [guildId]))?.n || 0);

const field = (id, label, style, { value = '', max, required = true, placeholder } = {}) => new ActionRowBuilder().addComponents(
  new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max).setValue(String(value || '').slice(0, max)).setPlaceholder(placeholder || ''));
const newForm = (anon = false) => new ModalBuilder().setCustomId(`sg:nm:${anon ? 1 : 0}`).setTitle('Your suggestion').addComponents(
  field('title', 'Title (a few words)', TextInputStyle.Short, { max: MAX_TITLE, required: false, placeholder: 'What is it about?' }),
  field('text', 'What do you suggest, and why?', TextInputStyle.Paragraph, { max: MAX_TEXT, placeholder: 'Give the details so people can vote on it' }));
const editForm = (s) => new ModalBuilder().setCustomId(`sg:em:${s.id}`).setTitle(`Edit suggestion #${s.id}`).addComponents(
  field('title', 'Title', TextInputStyle.Short, { value: s.title, max: MAX_TITLE, required: false }), field('text', 'Details', TextInputStyle.Paragraph, { value: s.text, max: MAX_TEXT }));
const decisionForm = (status, id) => {
  const m = new ModalBuilder().setCustomId(`sg:dm:${status}:${id}`).setTitle(`${STATUS[status].label}: suggestion #${id}`.slice(0, 45));
  if (status === 'duplicate') m.addComponents(field('dup', 'The number of the suggestion it repeats', TextInputStyle.Short, { max: 8, placeholder: 'For example 12' }));
  return m.addComponents(field('reason', 'Reason (optional)', TextInputStyle.Paragraph, { max: MAX_REASON, required: false, placeholder: 'This is shown on the suggestion and sent to the author' }));
};

async function manage(interaction, id) {
  const guild = interaction.guild, s = await get(id), staff = isStaff(interaction);
  if (!s || s.guild_id !== guild.id) return interaction.reply({ content: messages.plain('suggest.cmdNotFound', guild.id, {}), flags: ephemeral });
  const author = s.author_id === interaction.user.id && ['open', 'pending'].includes(s.status);
  if (!staff && !author) return interaction.reply({ content: messages.plain('suggest.noManage', guild.id, {}), flags: ephemeral });
  const v = await tally(id), meta = STATUS[s.status], comps = [];
  const lines = [`**${snippet(s, 100)}**`, '', `**Status:** ${meta.label}${s.reason ? ` (${clip(s.reason, 120)})` : ''}`, `**Votes:** ${v.up} for · ${v.down} against`];
  if (staff) {
    lines.push(`**From:** <@${s.author_id}>${Number(s.anon) ? ' (anonymous on the post)' : ''}`);
    if (s.status !== 'pending' && s.status !== 'withdrawn') comps.push(new ActionRowBuilder().addComponents(DECISIONS.map(d => new ButtonBuilder().setCustomId(`sg:d:${d}:${id}`).setLabel(STATUS[d].label).setStyle(d === 'approved' || d === 'implemented' ? ButtonStyle.Success : d === 'denied' ? ButtonStyle.Danger : ButtonStyle.Secondary))));
    const more = [];
    if (!['open', 'pending'].includes(s.status)) more.push(new ButtonBuilder().setCustomId(`sg:re:${id}`).setLabel('Reopen').setStyle(ButtonStyle.Primary));
    more.push(new ButtonBuilder().setCustomId(`sg:del:${id}`).setLabel('Delete').setStyle(ButtonStyle.Danger));
    comps.push(new ActionRowBuilder().addComponents(more));
  }
  if (author) comps.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`sg:ed:${id}`).setLabel('Edit mine').setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId(`sg:wd:${id}`).setLabel('Withdraw mine').setStyle(ButtonStyle.Danger)));
  return interaction.reply({ embeds: [new EmbedBuilder().setColor(meta.colour).setTitle(`Suggestion #${id}`).setDescription(lines.join('\n'))], components: comps, flags: ephemeral });
}

/** Answer in place when the button was on an ephemeral message, otherwise with a new ephemeral reply. */
const answer = (interaction, text) => interaction.isFromMessage?.() || interaction.isMessageComponent?.() ? interaction.update({ content: text, embeds: [], components: [] }) : interaction.reply({ content: text, flags: ephemeral });

/** Everything with a custom id that starts with sg:. Returns true when it handled the interaction. */
async function handle(interaction) {
  const guild = interaction.guild, parts = interaction.customId.split(':'), kind = parts[1];
  const done = async (work) => { await work; return true; };
  const noManage = () => messages.plain('suggest.noManage', guild.id, {});
  const staffOnly = async () => { if (isStaff(interaction)) return true; await interaction.reply({ content: noManage(), flags: ephemeral }); return false; };
  if (interaction.isButton()) {
    if (kind === 'up' || kind === 'down') return vote(interaction);
    const id = Number(parts[kind === 'd' || kind === 'rv' ? 3 : 2]);
    if (!Number.isInteger(id) && kind !== 'cancel') return false;
    if (kind === 'mg') return done(manage(interaction, id));
    if (kind === 'd') { if (!DECISIONS.includes(parts[2])) return false; return (await staffOnly()) ? done(interaction.showModal(decisionForm(parts[2], id))) : true; }
    if (kind === 'rv') {
      if (!(await staffOnly())) return true;
      if (parts[2] === 'no') return done(interaction.showModal(decisionForm('denied', id)));
      await interaction.deferUpdate();
      const r = await decide(guild, id, 'open', null, interaction.user);
      if (!r.ok) await interaction.followUp({ content: `⚠️ ${r.text}`, flags: ephemeral });
      return true;
    }
    if (kind === 're') { if (!(await staffOnly())) return true; const r = await decide(guild, id, 'open', null, interaction.user); return done(answer(interaction, r.ok ? r.text : `⚠️ ${r.text}`)); }
    if (kind === 'del') {
      if (!(await staffOnly())) return true;
      return done(interaction.update({ content: `Delete suggestion **#${id}** for good? The post, its thread and its votes go.`, embeds: [], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`sg:delok:${id}`).setLabel('Yes, delete it').setStyle(ButtonStyle.Danger), new ButtonBuilder().setCustomId('sg:cancel:0').setLabel('Cancel').setStyle(ButtonStyle.Secondary))] }));
    }
    if (kind === 'delok') { if (!(await staffOnly())) return true; const r = await remove(guild, id); return done(answer(interaction, r.ok ? r.text : `⚠️ ${r.text}`)); }
    if (kind === 'cancel') return done(interaction.update({ content: 'Cancelled.', embeds: [], components: [] }));
    if (kind === 'ed' || kind === 'wd') {
      const s = await get(id);
      if (!s || s.guild_id !== guild.id || s.author_id !== interaction.user.id) return done(answer(interaction, noManage()));
      if (kind === 'ed') return done(interaction.showModal(editForm(s)));
      if (!['open', 'pending'].includes(s.status)) return done(answer(interaction, messages.plain('suggest.notOpen', guild.id, {})));
      await interaction.deferUpdate();
      await decide(guild, id, 'withdrawn', null, interaction.user);
      await interaction.editReply({ content: messages.plain('suggest.withdrawn', guild.id, { id }), embeds: [], components: [] });
      return true;
    }
    return false;
  }
  if (interaction.isModalSubmit()) {
    const text = (n) => interaction.fields.getTextInputValue(n).trim();
    if (kind === 'nm') {
      await interaction.deferReply({ flags: ephemeral });
      const r = await submit(guild, interaction.member, { title: text('title') || null, text: text('text'), anon: parts[2] === '1' });
      await interaction.editReply({ content: r.ok ? messages.plain(r.review ? 'suggest.sentToReview' : 'suggest.posted', guild.id, { id: r.id, channel: `${r.channel}` }) : `⚠️ ${r.text}` });
      return true;
    }
    if (kind === 'em') {
      await interaction.deferReply({ flags: ephemeral });
      const r = await editOwn(guild, Number(parts[2]), interaction.user, { title: text('title') || null, text: text('text') });
      await interaction.editReply({ content: r.ok ? r.text : `⚠️ ${r.text}` });
      return true;
    }
    if (kind === 'dm') {
      if (!(await staffOnly())) return true;
      const status = parts[2], id = Number(parts[3]);
      if (!DECISIONS.includes(status) || !Number.isInteger(id)) return false;
      const dup = status === 'duplicate' ? Number(text('dup').replace(/^#/, '')) : null;
      await interaction.deferUpdate().catch(() => {});
      const r = await decide(guild, id, status, text('reason') || null, interaction.user, { dupOf: Number.isInteger(dup) ? dup : null });
      if (interaction.message?.flags?.has?.(MessageFlags.Ephemeral)) await interaction.editReply({ content: r.ok ? r.text : `⚠️ ${r.text}`, embeds: [], components: [] }).catch(() => {});
      else if (!r.ok) await interaction.followUp({ content: `⚠️ ${r.text}`, flags: ephemeral }).catch(() => {});
      return true;
    }
  }
  return false;
}

module.exports = { STATUS, DECISIONS, DEFAULTS, MAX_TEXT, MAX_TITLE, settings, get, tally, embed, rows, buttons, render, canSubmit, submit, publish, vote, decide, editOwn, remove, top, mine, waitingCount, newForm, handle, hexOf };
