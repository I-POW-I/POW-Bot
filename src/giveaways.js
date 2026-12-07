/**
 * Giveaways, run from the /giveaway panel.
 *
 * What a giveaway can have (all optional):
 *   prizes        one prize, or several: each prize has its own number of winners (tiers)
 *   entry rules   a role, voice time, account age, time in this server, messages sent, roles that may not enter, roles that skip the rules
 *   bonus         extra entries for members with certain roles and/or for server boosters. Off unless the creator turns it on
 *   the post      ping roles on start, embed colour, button text/colour/emoji, a banner picture, look A or B, its own title and text
 *   minimum       a minimum number of entrants: cancel the giveaway, or extend it once
 *   winners       roles given to winners, a direct message, a time to claim the prize (then someone else is picked automatically)
 *   running ones  edit, end now, delete without drawing, reroll any number, see who entered, repeat every so often
 *
 * Everything beyond the basics is kept as one JSON text (`opts`) on the giveaway so old giveaways keep working.
 * A check every 30 seconds starts scheduled ones, ends finished ones and replaces winners who did not claim in time.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const database = require('./database');
const { log } = require('./logger');
const { duration } = require('./duration');
const messages = require('./messages');

const MAX_RUNNING = 10, MAX_WINNERS = 50, MIN_MS = 10_000, MAX_MS = 60 * 86_400_000, MAX_TEMPLATES = 25, MAX_ROUNDS = 5, MAX_BONUS = 10;
const REPEAT_MIN_MS = 3_600_000, REPEAT_MAX_MS = 365 * 86_400_000;
const STYLES = { primary: ButtonStyle.Primary, secondary: ButtonStyle.Secondary, success: ButtonStyle.Success, danger: ButtonStyle.Danger };
const MEDALS = ['🥇', '🥈', '🥉'];
const stamp = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;
const plural = (n, word) => `${n} ${n === 1 ? word : /[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`}`;   // 1 extra entry, 2 extra entries
const get = (id) => database.selectOne('SELECT * FROM giveaways WHERE id = ?', [id]);
const entries = (id) => database.selectAll('SELECT user_id FROM giveaway_entries WHERE giveaway_id = ?', [id]).then(r => r.map(x => x.user_id));
const entryCount = async (id) => Number((await database.selectOne('SELECT COUNT(*) AS n FROM giveaway_entries WHERE giveaway_id = ?', [id]))?.n || 0);
const ids = (v, max = 5) => [...new Set((Array.isArray(v) ? v : []).map(String).filter(x => /^\d{15,25}$/.test(x)))].slice(0, max);
const nat = (v, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, max) : null; };
const text = (v, max) => { const t = String(v ?? '').trim(); return t ? t.slice(0, max) : null; };
const csv = (v) => String(v || '').split(',').filter(Boolean);

// ── The options of one giveaway ───────────────────────────────────────────────

/** Clean up whatever came in: unknown keys are dropped and every value is kept inside its limits. Returns the options to store. */
function cleanOpts(raw = {}) {
  const o = {};
  const tiers = (Array.isArray(raw.tiers) ? raw.tiers : []).map(t => ({ prize: text(t?.prize, 200), winners: nat(t?.winners, MAX_WINNERS) || 1 })).filter(t => t.prize).slice(0, 10);
  if (tiers.length) o.tiers = tiers;
  const pings = ids(raw.pingRoleIds); if (pings.length) o.pingRoleIds = pings;
  if (Number.isInteger(raw.colour) && raw.colour >= 0 && raw.colour <= 0xFFFFFF) o.colour = raw.colour;
  const label = text(raw.btnLabel, 40); if (label) o.btnLabel = label;
  if (STYLES[raw.btnStyle]) o.btnStyle = raw.btnStyle;
  const emoji = text(raw.btnEmoji, 60); if (emoji) o.btnEmoji = emoji;
  if (raw.look === 'B') o.look = 'B';
  const image = text(raw.image, 500); if (image && /^https:\/\/\S+$/.test(image)) o.image = image;
  const title = text(raw.title, 250); if (title) o.title = title;
  const body = text(raw.text, 1500); if (body) o.text = body;
  const winText = text(raw.winText, 1500); if (winText) o.winText = winText;   // this giveaway's own winner announcement
  const serverDays = nat(raw.serverDays, 3650); if (serverDays) o.serverDays = serverDays;
  const msgs = nat(raw.messages, 100000); if (msgs) o.messages = msgs;
  const deny = ids(raw.denyRoleIds), bypass = ids(raw.bypassRoleIds); if (deny.length) o.denyRoleIds = deny; if (bypass.length) o.bypassRoleIds = bypass;
  // Bonus entries are off unless the creator chose who gets them: members with certain roles, and/or people boosting the server
  const bonusRoles = ids(raw.bonusRoleIds), extra = nat(raw.bonusExtra, MAX_BONUS);
  if (extra && (bonusRoles.length || raw.bonusBoosters)) { o.bonusExtra = extra; if (bonusRoles.length) o.bonusRoleIds = bonusRoles; if (raw.bonusBoosters) o.bonusBoosters = true; }
  const min = nat(raw.minEntrants, 100000); if (min) { o.minEntrants = min; o.onShort = raw.onShort === 'extend' ? 'extend' : 'cancel'; }
  const win = ids(raw.winRoleIds); if (win.length) o.winRoleIds = win;
  if (raw.dm) o.dm = true;
  const claim = nat(raw.claimMin, 10080); if (claim) o.claimMin = claim;
  if (Number.isFinite(raw.durationMs) && raw.durationMs > 0) o.durationMs = Math.floor(raw.durationMs);
  const passed = ids(raw.passed, 200); if (passed.length) o.passed = passed;
  const rounds = nat(raw.rounds, 50); if (rounds) o.rounds = rounds;
  return o;
}
/** The stored options of a giveaway row. */
function optsOf(g) { try { return cleanOpts(JSON.parse(g.opts || '{}') || {}); } catch { return {}; } }
const setOpts = (id, o) => database.run('UPDATE giveaways SET opts = ? WHERE id = ?', [JSON.stringify(cleanOpts(o)), id]);

/** The prizes of a giveaway as [{ prize, winners }]: its tiers, or the single prize it was made with. */
const tiersOf = (g, o = optsOf(g)) => o.tiers?.length ? o.tiers : [{ prize: g.prize, winners: Number(g.winners) }];
const prizeSummary = (tiers) => text(tiers.length === 1 ? tiers[0].prize : tiers.map(t => t.prize).join(' + '), 200);
const totalWinners = (tiers) => Math.min(MAX_WINNERS, tiers.reduce((n, t) => n + t.winners, 0));

/** Which prize each winner gets, in the order they were drawn: [{ prize, ids }]. Extra winners (rerolls) fall into the last prize. */
function byTier(g, winnerIds, o = optsOf(g)) {
  const tiers = tiersOf(g, o), out = tiers.map(t => ({ prize: t.prize, ids: [] })); let at = 0;
  tiers.forEach((t, i) => { out[i].ids = winnerIds.slice(at, at + t.winners); at += t.winners; });
  if (at < winnerIds.length) out[out.length - 1].ids.push(...winnerIds.slice(at));
  return out;
}
/** Winners as text for a message: mentions on one line, or one line per prize when there are several. */
function winnersText(g, winnerIds, o = optsOf(g)) {
  if (tiersOf(g, o).length === 1) return winnerIds.map(w => `<@${w}>`).join(' ');
  return '\n' + byTier(g, winnerIds, o).filter(t => t.ids.length).map((t, i) => `${MEDALS[i] || '🎁'} **${t.prize}**: ${t.ids.map(w => `<@${w}>`).join(' ')}`).join('\n');
}

// ── Making one ────────────────────────────────────────────────────────────────

async function create({ guildId, channelId, prize, winners = 1, endsAt, startAt = null, hostId, reqRole = null, reqVoiceMin = null, reqAgeDays = null, opts = {}, repeatMs = null }) {
  const running = Number((await database.selectOne("SELECT COUNT(*) AS n FROM giveaways WHERE guild_id = ? AND status IN ('running','scheduled')", [String(guildId)]))?.n || 0);
  const cap = require('./limits').of(guildId, 'giveaways');
  if (running >= cap) throw Object.assign(new Error(messages.plain('giveaway.cmdTooMany', guildId, { limit: cap })), { said: true });
  const start = startAt && startAt > Date.now() ? startAt : null;
  const clean = cleanOpts({ ...opts, durationMs: opts.durationMs || endsAt - (start || Date.now()) });
  const tiers = tiersOf({ prize, winners }, clean), total = totalWinners(tiers);
  const repeat = repeatMs && repeatMs >= REPEAT_MIN_MS && repeatMs <= REPEAT_MAX_MS ? Math.floor(repeatMs) : null;
  await database.run('INSERT INTO giveaways (guild_id, channel_id, prize, winners, ends_at, host_id, status, start_at, req_role, req_voice_min, req_age_days, opts, repeat_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [String(guildId), channelId, (prizeSummary(tiers) || String(prize)).slice(0, 200), Math.min(MAX_WINNERS, Math.max(1, total)), endsAt, hostId, start ? 'scheduled' : 'running', startAt, reqRole, reqVoiceMin, reqAgeDays, JSON.stringify(clean), repeat]);
  return database.selectOne('SELECT * FROM giveaways WHERE guild_id = ? ORDER BY id DESC LIMIT 1', [String(guildId)]);
}

// ── The post ──────────────────────────────────────────────────────────────────

/** The entry rules as short lines for the post. */
function rules(g, o = optsOf(g)) {
  return [
    g.req_role ? `Needs the <@&${g.req_role}> role` : null,
    g.req_voice_min ? `At least ${g.req_voice_min} minutes in voice here` : null,
    g.req_age_days ? `Account at least ${g.req_age_days} days old` : null,
    o.serverDays ? `In this server for at least ${plural(o.serverDays, 'day')}` : null,
    o.messages ? `At least ${plural(o.messages, 'message')} sent here` : null,
    o.denyRoleIds?.length ? `Not open to ${o.denyRoleIds.map(r => `<@&${r}>`).join(' ')}` : null,
    o.bypassRoleIds?.length ? `${o.bypassRoleIds.map(r => `<@&${r}>`).join(' ')} skip the rules above` : null,
    o.bonusRoleIds?.length || o.bonusBoosters ? `${[o.bonusBoosters ? 'Server boosters' : null, ...(o.bonusRoleIds || []).map(r => `<@&${r}>`)].filter(Boolean).join(' and ')}: ${plural(o.bonusExtra, 'extra entry')}` : null,
    o.minEntrants ? `Needs at least ${plural(o.minEntrants, 'entrant')} to go ahead` : null,
    o.claimMin ? `Winners have ${duration(o.claimMin * 60_000)} to claim` : null,
  ].filter(Boolean);
}

async function embed(g, count = 0) {
  const o = optsOf(g), done = g.status === 'ended', cancelled = g.status === 'cancelled', tiers = tiersOf(g, o);
  const winners = csv(g.winner_ids), lines = rules(g, o).map(r => `• ${r}`);
  const prizeLines = tiers.length > 1 ? tiers.map((t, i) => `${MEDALS[i] || '🎁'} **${t.prize}** × ${t.winners}`).join('\n') : null;
  const vars = { prize: tiers.length > 1 ? (prizeSummary(tiers) || g.prize) : tiers[0].prize, time: stamp(Number(g.ends_at)), host: `<@${g.host_id}>`, count: plural(Number(g.winners), 'winner'), rules: lines.join('\n'), winners: winnersText(g, winners, o).trim() };
  const v = messages.render(done ? 'giveaway.ended' : 'giveaway.post', g.guild_id, vars);
  const noWinners = done && !winners.length;
  let title = v.title, body = noWinners ? messages.plain('giveaway.endedNone', g.guild_id, vars) : v.description;
  if (!done && !cancelled) {   // the giveaway's own wording, if it has some, replaces the server's
    if (o.title) title = messages.fill(o.title, vars).trim() || title;
    if (o.text) body = messages.fill(o.text, vars).trim() || body;
  }
  if (prizeLines && !done && !cancelled && !o.text) body = `${body}\n\n${prizeLines}`;
  const colour = cancelled ? 0xED4245 : done ? v.colour : (o.colour ?? 0xF5B642);
  const footer = `${count} ${count === 1 ? 'entry' : 'entries'}${done ? ' · ended' : cancelled ? ' · cancelled' : ''}${g.status === 'ended' && g.claim_until ? ' · waiting for winners to claim' : ''}`;
  const e = new EmbedBuilder().setColor(colour).setFooter({ text: footer });
  if (cancelled) { e.setTitle(title).setDescription('This giveaway was cancelled.'); }
  else if (o.look === 'B') {
    // look B: a title and boxes (prize, end, host, rules or winners); words only when the giveaway has its own text
    e.setTitle(title.slice(0, 256));
    if (o.text && !done) e.setDescription(body.slice(0, 4000));
    const f = [{ name: tiers.length > 1 ? 'Prizes' : 'Prize', value: (prizeLines || tiers[0].prize).slice(0, 1000), inline: true }, { name: done ? 'Ended' : 'Ends', value: stamp(Number(g.ends_at)), inline: true }, { name: 'Hosted by', value: `<@${g.host_id}>`, inline: true }];
    if (done) f.push({ name: winners.length === 1 ? 'Winner' : 'Winners', value: (winners.length ? winnersText(g, winners, o).trim() : 'Nobody entered').slice(0, 1000) });
    else if (lines.length) f.push({ name: 'Rules', value: lines.join('\n').slice(0, 1000) });
    e.addFields(f);
  } else { e.setTitle(title.slice(0, 256)).setDescription(body.slice(0, 4000)); }
  if (o.image) e.setImage(o.image);
  return e;
}

const button = (g) => {
  const o = optsOf(g), over = g.status !== 'running';
  const b = new ButtonBuilder().setCustomId(`gw:enter:${g.id}`).setLabel(over ? 'Ended' : (o.btnLabel || 'Enter')).setStyle(STYLES[o.btnStyle] || ButtonStyle.Primary).setDisabled(over);
  const emoji = over ? '🎁' : (o.btnEmoji || '🎁');
  try { b.setEmoji(emoji); } catch { b.setEmoji('🎁'); }
  return new ActionRowBuilder().addComponents(b);
};
const claimRow = (g) => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`gw:claim:${g.id}`).setLabel('Claim prize').setEmoji('🏆').setStyle(ButtonStyle.Success));

// ── Who may enter ─────────────────────────────────────────────────────────────

/** Does this member meet the giveaway's rules? → null, or the reason they do not. */
async function blocked(g, member, now = Date.now()) {
  const o = optsOf(g), have = member.roles.cache;
  if (o.denyRoleIds?.some(r => have.has(r))) return messages.plain('giveaway.denied', g.guild_id, {});
  if (o.bypassRoleIds?.some(r => have.has(r))) return null;
  if (g.req_role && !have.has(g.req_role)) return messages.plain('giveaway.needRole', g.guild_id, { role: `<@&${g.req_role}>` });
  if (g.req_age_days && now - member.user.createdTimestamp < g.req_age_days * 86_400_000) return messages.plain('giveaway.needAge', g.guild_id, { days: plural(Number(g.req_age_days), 'day') });
  if (o.serverDays && member.joinedTimestamp && now - member.joinedTimestamp < o.serverDays * 86_400_000) return messages.plain('giveaway.needServer', g.guild_id, { days: plural(o.serverDays, 'day') });
  if (g.req_voice_min) {
    const sum = Number((await database.selectOne('SELECT COALESCE(SUM(duration_ms), 0) AS ms FROM vc_sessions WHERE guild_id = ? AND user_id = ?', [g.guild_id, member.id]))?.ms || 0);
    if (sum < g.req_voice_min * 60_000) return messages.plain('giveaway.needVoice', g.guild_id, { minutes: plural(Number(g.req_voice_min), 'minute'), have: plural(Math.floor(sum / 60_000), 'minute') });
  }
  if (o.messages) {
    const sent = Number((await database.selectOne('SELECT COALESCE(SUM(messages), 0) AS n FROM activity WHERE guild_id = ? AND user_id = ?', [g.guild_id, member.id]))?.n || 0);
    if (sent < o.messages) return messages.plain('giveaway.needMessages', g.guild_id, { needed: plural(o.messages, 'message'), have: plural(sent, 'message') });
  }
  return null;
}
/** Does this member qualify for the bonus? A booster is someone with a boost date on this server right now. */
const hasBonus = (o, member) => !!(o.bonusRoleIds?.some(r => member.roles.cache.has(r)) || (o.bonusBoosters && member.premiumSinceTimestamp));
/** How many entries this member is worth: 1, plus the bonus once if they qualify (roles and boosters do not add up). */
const ticketsOf = (o, member) => 1 + (hasBonus(o, member) ? o.bonusExtra || 0 : 0);

async function post(guild, g) {
  const ch = await guild.channels.fetch(g.channel_id).catch(() => null); if (!ch?.isTextBased()) return false;
  const o = optsOf(g), pings = (o.pingRoleIds || []).filter(r => guild.roles.cache.has(r));
  const m = await ch.send({ content: pings.length ? pings.map(r => `<@&${r}>`).join(' ') : undefined, embeds: [await embed(g)], components: [button(g)], allowedMentions: pings.length ? { roles: pings } : { parse: [] } });
  await database.run("UPDATE giveaways SET message_id = ?, status = 'running' WHERE id = ?", [m.id, g.id]); return true;
}

/** The entry button. */
async function enter(interaction) {
  const id = Number(interaction.customId.split(':')[2]), g = await get(id);
  if (!g || g.status !== 'running') return interaction.reply({ content: messages.plain('giveaway.over', interaction.guild?.id, {}), flags: [64] });
  const why = await blocked(g, interaction.member); if (why) return interaction.reply({ content: why, flags: [64] });
  const have = await database.selectOne('SELECT 1 AS x FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?', [id, interaction.user.id]);
  if (have) { await database.run('DELETE FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?', [id, interaction.user.id]); await interaction.reply({ content: messages.plain('giveaway.left', g.guild_id, {}), flags: [64] }); }
  else { await database.run('INSERT INTO giveaway_entries (giveaway_id, user_id, at) VALUES (?, ?, ?)', [id, interaction.user.id, Date.now()]); await interaction.reply({ content: messages.plain('giveaway.in', g.guild_id, {}), flags: [64] }); }
  interaction.message.edit({ embeds: [await embed(g, await entryCount(id))] }).catch(() => {});
  return true;
}

// ── Drawing ───────────────────────────────────────────────────────────────────

/** Pick winners from people who are still in the server and still meet the rules. Members who qualify for a bonus are drawn more often. */
async function draw(guild, g, count = Number(g.winners), exclude = [], rng = Math.random) {
  const o = optsOf(g), pool = [];
  for (const uid of await entries(g.id)) {
    if (exclude.includes(uid) || (o.passed || []).includes(uid)) continue;
    const m = guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null);
    if (m && !m.user.bot && !(await blocked(g, m))) pool.push({ uid, weight: ticketsOf(o, m) });
  }
  const out = [];
  while (out.length < count && pool.length) {
    let roll = rng() * pool.reduce((n, p) => n + p.weight, 0), i = 0;
    for (; i < pool.length - 1; i++) { roll -= pool[i].weight; if (roll < 0) break; }
    out.push(pool.splice(i, 1)[0].uid);
  }
  return out;
}

/** Give the winners the roles the giveaway promised. A role that became powerful, or that the bot cannot give, is skipped. */
async function giveRoles(guild, g, winnerIds) {
  const roles = optsOf(g).winRoleIds || [], guard = require('./roleGuard');
  for (const rid of roles) {
    const role = guild.roles.cache.get(rid); if (!role || guard.refusal(guild, role)) continue;
    for (const uid of winnerIds) { const m = guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null); if (m && !m.roles.cache.has(rid)) await m.roles.add(role, `Giveaway ${g.id} winner`).catch(err => log('WARN', 'Could not give a giveaway role', { guild: guild.name, err })); }
  }
}
/** Tell winners by direct message (when the giveaway asks for it). Closed messages are skipped quietly. */
async function tellWinners(guild, g, winnerIds, channel) {
  const o = optsOf(g); if (!o.dm) return;
  const link = g.message_id && channel ? `https://discord.com/channels/${g.guild_id}/${channel.id}/${g.message_id}` : '';
  for (const uid of winnerIds) {
    const m = guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null);
    const prize = byTier(g, csv(g.winner_ids), o).find(t => t.ids.includes(uid))?.prize || g.prize;
    await m?.user?.send({ content: `${messages.plain('giveaway.winDm', g.guild_id, { prize, server: guild.name, claim: o.claimMin ? duration(o.claimMin * 60_000) : '' })}${link ? `\n${link}` : ''}`.trim(), allowedMentions: { parse: [] } }).catch(() => {});
  }
}

/** Announce winners under the giveaway post, with a Claim button when winners have to claim. */
async function announce(guild, g, winnerIds, key, extra = {}) {
  const ch = await guild.channels.fetch(g.channel_id).catch(() => null); if (!ch?.isTextBased()) return null;
  const o = optsOf(g), msg = g.message_id ? await ch.messages.fetch(g.message_id).catch(() => null) : null;
  const claim = o.claimMin && winnerIds.length ? duration(o.claimMin * 60_000) : '';
  const k = claim && key === 'giveaway.won' ? 'giveaway.wonClaim' : key;
  const vars = { winners: winnersText(g, winnerIds, o), prize: g.prize, claim, ...extra };
  const content = (key === 'giveaway.won' && o.winText && messages.fill(o.winText, vars).trim()) || messages.plain(k, g.guild_id, vars);   // the giveaway's own winner wording, if it has some
  await ch.send({ content, components: claim ? [claimRow(g)] : [], allowedMentions: { users: winnerIds }, ...(msg ? { reply: { messageReference: msg.id, failIfNotExists: false } } : {}) }).catch(() => {});
  return { ch, msg };
}

async function refreshPost(guild, g) {
  const ch = await guild.channels.fetch(g.channel_id).catch(() => null);
  const msg = ch?.isTextBased() && g.message_id ? await ch.messages.fetch(g.message_id).catch(() => null) : null;
  if (msg) await msg.edit({ embeds: [await embed(g, await entryCount(g.id))], components: [button(g)] }).catch(() => {});
  return { ch, msg };
}

/** Start the next giveaway of a repeating one. Never throws. */
async function scheduleNext(guild, g) {
  try {
    if (!g.repeat_ms) return null;
    const o = optsOf(g), length = o.durationMs || Math.max(MIN_MS, Number(g.ends_at) - Number(g.start_at || Date.now()));
    const startAt = Math.max(Date.now(), Number(g.ends_at) + Math.max(0, Number(g.repeat_ms) - length));
    const keep = { ...o }; delete keep.passed; delete keep.rounds;
    const tiers = tiersOf(g, o);
    const next = await create({ guildId: g.guild_id, channelId: g.channel_id, prize: tiers[0].prize, winners: tiers[0].winners, endsAt: startAt + length, startAt, hostId: g.host_id, reqRole: g.req_role, reqVoiceMin: g.req_voice_min, reqAgeDays: g.req_age_days, opts: { ...keep, durationMs: length }, repeatMs: Number(g.repeat_ms) });
    if (next.status === 'running') await post(guild, next);
    return next;
  } catch (err) { log('WARN', 'Could not start the next repeating giveaway', { guild: guild.name, err }); return null; }
}

/**
 * End a giveaway. → null (not found or already over), or { winners, cancelled, extended }.
 * With a minimum number of entrants that was not reached it is cancelled, or extended once, instead of drawn.
 */
async function end(guild, id, { announce: say = true, force = false } = {}) {
  const g = await get(id); if (!g || g.guild_id !== guild.id || g.status === 'ended' || g.status === 'cancelled') return null;
  const o = optsOf(g), count = await entryCount(id);
  if (o.minEntrants && count < o.minEntrants && !force) {
    if (o.onShort === 'extend' && !Number(g.extended)) {
      const endsAt = Date.now() + Math.min(MAX_MS, o.durationMs || 86_400_000);
      await database.run('UPDATE giveaways SET ends_at = ?, extended = 1 WHERE id = ?', [endsAt, id]);
      const now = { ...g, ends_at: endsAt, extended: 1 };
      await refreshPost(guild, now);
      if (say) await announce(guild, now, [], 'giveaway.extended', { time: stamp(endsAt), needed: String(o.minEntrants) });
      return { winners: [], extended: true };
    }
    await database.run("UPDATE giveaways SET status = 'cancelled' WHERE id = ?", [id]);
    const done = { ...g, status: 'cancelled' };
    await refreshPost(guild, done);
    if (say) await announce(guild, done, [], 'giveaway.cancelled', { needed: String(o.minEntrants) });
    await scheduleNext(guild, done);
    return { winners: [], cancelled: true };
  }
  const winners = await draw(guild, g, Number(g.winners));
  const claimUntil = o.claimMin && winners.length ? Date.now() + o.claimMin * 60_000 : null;
  await database.run("UPDATE giveaways SET status = 'ended', winner_ids = ?, claim_until = ?, claimed_ids = '' WHERE id = ?", [winners.join(','), claimUntil, id]);
  const ended = { ...g, status: 'ended', winner_ids: winners.join(','), claim_until: claimUntil };
  const { ch } = await refreshPost(guild, ended);
  if (say) { if (winners.length) await announce(guild, ended, winners, 'giveaway.won'); else { const c = await guild.channels.fetch(g.channel_id).catch(() => null); if (c?.isTextBased()) await c.send({ content: messages.plain('giveaway.nobody', g.guild_id, { prize: g.prize }), allowedMentions: { parse: [] } }).catch(() => {}); } }
  if (!claimUntil) await giveRoles(guild, ended, winners);
  await tellWinners(guild, ended, winners, ch);
  await scheduleNext(guild, ended);
  return { winners };
}

async function reroll(guild, id, count = 1) {
  const g = await get(id); if (!g || g.guild_id !== guild.id || g.status !== 'ended') return null;
  const prev = csv(g.winner_ids), more = await draw(guild, g, Math.min(count, MAX_WINNERS), prev);
  if (more.length) {
    const all = [...prev, ...more];
    await database.run('UPDATE giveaways SET winner_ids = ? WHERE id = ?', [all.join(','), id]);
    const now = { ...g, winner_ids: all.join(',') };
    const { ch } = await refreshPost(guild, now);
    const c = ch || await guild.channels.fetch(g.channel_id).catch(() => null);
    if (c?.isTextBased()) await c.send({ content: messages.plain('giveaway.reroll', g.guild_id, { winners: more.map(w => `<@${w}>`).join(' '), prize: g.prize }), allowedMentions: { users: more } }).catch(() => {});
    if (!g.claim_until) await giveRoles(guild, now, more);
    await tellWinners(guild, { ...now, winner_ids: more.join(',') }, more, c);
  }
  return { winners: more };
}

// ── Claiming ──────────────────────────────────────────────────────────────────

/** The Claim button. */
async function claim(interaction) {
  const id = Number(interaction.customId.split(':')[2]), g = await get(id);
  if (!g || g.status !== 'ended' || !g.claim_until || Number(g.claim_until) < Date.now()) return interaction.reply({ content: messages.plain('giveaway.claimLate', interaction.guild?.id, {}), flags: [64] });
  if (!csv(g.winner_ids).includes(interaction.user.id)) return interaction.reply({ content: messages.plain('giveaway.claimNot', g.guild_id, {}), flags: [64] });
  const claimed = new Set(csv(g.claimed_ids)); claimed.add(interaction.user.id);
  const everyone = csv(g.winner_ids).every(w => claimed.has(w));
  await database.run('UPDATE giveaways SET claimed_ids = ?, claim_until = ? WHERE id = ?', [[...claimed].join(','), everyone ? null : g.claim_until, id]);
  await interaction.reply({ content: messages.plain('giveaway.claimed', g.guild_id, {}), flags: [64] });
  if (interaction.guild) await giveRoles(interaction.guild, g, [interaction.user.id]);
  return true;
}

/** Winners who did not claim in time are replaced by someone else (up to MAX_ROUNDS times). */
async function expireClaims(client, now = Date.now()) {
  let n = 0;
  for (const g of await database.selectAll("SELECT * FROM giveaways WHERE status = 'ended' AND claim_until IS NOT NULL AND claim_until <= ?", [now])) {
    const guild = client.guilds.cache.get(g.guild_id);
    if (!guild) { await database.run('UPDATE giveaways SET claim_until = NULL WHERE id = ?', [g.id]); continue; }
    try {
      const o = optsOf(g), winners = csv(g.winner_ids), claimed = new Set(csv(g.claimed_ids)), late = winners.filter(w => !claimed.has(w));
      if (!late.length) { await database.run('UPDATE giveaways SET claim_until = NULL WHERE id = ?', [g.id]); continue; }
      const rounds = (o.rounds || 0) + 1;
      const more = rounds > MAX_ROUNDS ? [] : await draw(guild, { ...g, opts: JSON.stringify({ ...o, passed: [...(o.passed || []), ...late] }) }, late.length, winners);
      const next = winners.map(w => claimed.has(w) ? w : more.shift()).filter(Boolean);
      const gone = [...late.filter(w => !next.includes(w))];
      const replacements = next.filter(w => !winners.includes(w));
      const newOpts = { ...o, passed: [...(o.passed || []), ...late], rounds };
      const claimUntil = replacements.length ? now + o.claimMin * 60_000 : null;
      await database.run('UPDATE giveaways SET winner_ids = ?, claim_until = ?, opts = ? WHERE id = ?', [next.join(','), claimUntil, JSON.stringify(cleanOpts(newOpts)), g.id]);
      const now2 = { ...g, winner_ids: next.join(','), claim_until: claimUntil, opts: JSON.stringify(cleanOpts(newOpts)) };
      const { ch } = await refreshPost(guild, now2);
      if (replacements.length) {
        await announce(guild, now2, replacements, 'giveaway.redraw');
        await tellWinners(guild, { ...now2, winner_ids: next.join(',') }, replacements, ch);
      } else if (gone.length && ch?.isTextBased()) await ch.send({ content: messages.plain('giveaway.nobodyLeft', g.guild_id, { prize: g.prize }), allowedMentions: { parse: [] } }).catch(() => {});
      n++;
    } catch (err) { log('WARN', 'Giveaway claim check failed', { err }); await database.run('UPDATE giveaways SET claim_until = NULL WHERE id = ?', [g.id]).catch(() => {}); }
  }
  return n;
}

// ── Editing, deleting and listing ─────────────────────────────────────────────

/** Change a giveaway that has not ended. `patch` may hold: prize/winners (or opts.tiers), endsAt, reqRole, reqVoiceMin, reqAgeDays, opts, repeatMs. → the new row, or null. */
async function edit(guild, id, patch) {
  const g = await get(id); if (!g || g.guild_id !== guild.id || !['running', 'scheduled'].includes(g.status)) return null;
  const old = optsOf(g);
  // the options sent in replace the old ones; what the bot keeps track of itself (length, who passed, rounds) stays
  const o = cleanOpts(patch.opts ? { ...patch.opts, durationMs: old.durationMs, passed: old.passed, rounds: old.rounds } : old);
  const tiers = tiersOf({ prize: patch.prize ?? g.prize, winners: patch.winners ?? g.winners }, o);
  const endsAt = patch.endsAt || Number(g.ends_at);
  if (o.durationMs && patch.endsAt) o.durationMs = Math.max(MIN_MS, patch.endsAt - Number(g.start_at || Date.now()));
  const has = (k) => k in patch;
  await database.run('UPDATE giveaways SET prize = ?, winners = ?, ends_at = ?, req_role = ?, req_voice_min = ?, req_age_days = ?, repeat_ms = ?, opts = ? WHERE id = ?',
    [(prizeSummary(tiers) || g.prize).slice(0, 200), Math.min(MAX_WINNERS, Math.max(1, totalWinners(tiers))), endsAt,
      has('reqRole') ? patch.reqRole : g.req_role, has('reqVoiceMin') ? patch.reqVoiceMin : g.req_voice_min, has('reqAgeDays') ? patch.reqAgeDays : g.req_age_days,
      has('repeatMs') ? (patch.repeatMs && patch.repeatMs >= REPEAT_MIN_MS && patch.repeatMs <= REPEAT_MAX_MS ? Math.floor(patch.repeatMs) : null) : g.repeat_ms, JSON.stringify(o), id]);
  const row = await get(id);
  if (row.status === 'running') await refreshPost(guild, row);
  return row;
}

/** Remove a giveaway without picking winners (and stop it repeating). The post is deleted. */
async function remove(guild, id) {
  const g = await get(id); if (!g || g.guild_id !== guild.id) return null;
  const ch = await guild.channels.fetch(g.channel_id).catch(() => null);
  const msg = ch?.isTextBased() && g.message_id ? await ch.messages.fetch(g.message_id).catch(() => null) : null;
  if (msg) await msg.delete().catch(() => {});
  await database.run('DELETE FROM giveaway_entries WHERE giveaway_id = ?', [id]);
  await database.run('DELETE FROM giveaways WHERE id = ?', [id]);
  return g;
}

/** Everyone who entered, with how many entries each is worth: [{ id, tickets }]. */
async function participants(guild, id) {
  const g = await get(id); if (!g || g.guild_id !== guild.id) return null;
  const o = optsOf(g), out = [];
  for (const uid of await entries(id)) { const m = guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null); out.push({ id: uid, tickets: m ? ticketsOf(o, m) : 1, here: !!m }); }
  return { giveaway: g, list: out };
}

const list = (guildId) => database.selectAll("SELECT * FROM giveaways WHERE guild_id = ? AND status IN ('running','scheduled') ORDER BY ends_at", [String(guildId)]);

// ── Templates ─────────────────────────────────────────────────────────────────

const templates = (guildId) => database.selectAll('SELECT * FROM giveaway_templates WHERE guild_id = ? ORDER BY name', [String(guildId)]);
async function saveTemplate(guildId, name, data, by) {
  const clean = text(name, 40); if (!clean) throw Object.assign(new Error('Give the template a name.'), { said: true });
  const body = JSON.stringify(data).slice(0, 8000);
  const existing = await database.selectOne('SELECT id FROM giveaway_templates WHERE guild_id = ? AND name = ?', [String(guildId), clean]);
  if (existing) { await database.run('UPDATE giveaway_templates SET opts = ?, created_by = ? WHERE id = ?', [body, by, existing.id]); return existing.id; }
  if ((await templates(guildId)).length >= MAX_TEMPLATES) throw Object.assign(new Error(`A server can keep ${MAX_TEMPLATES} templates. Delete one first.`), { said: true });
  await database.run('INSERT INTO giveaway_templates (guild_id, name, opts, created_by) VALUES (?, ?, ?, ?)', [String(guildId), clean, body, by]);
  return (await database.selectOne('SELECT id FROM giveaway_templates WHERE guild_id = ? AND name = ?', [String(guildId), clean])).id;
}
async function loadTemplate(guildId, id) {
  const row = await database.selectOne('SELECT * FROM giveaway_templates WHERE id = ? AND guild_id = ?', [Number(id), String(guildId)]);
  if (!row) return null; try { return { name: row.name, data: JSON.parse(row.opts) }; } catch { return null; }
}
const deleteTemplate = (guildId, id) => database.run('DELETE FROM giveaway_templates WHERE id = ? AND guild_id = ?', [Number(id), String(guildId)]);

// ── The clock ─────────────────────────────────────────────────────────────────

async function tick(client, now = Date.now()) {
  let n = 0;
  for (const g of await database.selectAll("SELECT * FROM giveaways WHERE status = 'scheduled' AND start_at <= ?", [now])) { const guild = client.guilds.cache.get(g.guild_id); if (guild && await post(guild, g).catch(() => false)) n++; else if (!guild) await database.run("UPDATE giveaways SET status = 'ended' WHERE id = ?", [g.id]); }
  for (const g of await database.selectAll("SELECT * FROM giveaways WHERE status = 'running' AND ends_at <= ?", [now])) { const guild = client.guilds.cache.get(g.guild_id); if (guild) { await end(guild, g.id).catch(err => log('WARN', 'Giveaway end failed', { err })); n++; } }
  n += await expireClaims(client, now);
  return n;
}
let timer = null;
const start = (client) => { if (timer) return; timer = setInterval(() => tick(client).catch(() => {}), 30_000); timer.unref?.(); };

module.exports = {
  MAX_RUNNING, MAX_WINNERS, MIN_MS, MAX_MS, MAX_TEMPLATES, MAX_ROUNDS, MAX_BONUS, REPEAT_MIN_MS, REPEAT_MAX_MS, STYLES,
  cleanOpts, optsOf, setOpts, tiersOf, byTier, winnersText, prizeSummary, totalWinners, rules, ticketsOf,
  create, get, entries, entryCount, embed, button, blocked, post, enter, draw, end, reroll, claim, expireClaims, edit, remove, participants, list,
  templates, saveTemplate, loadTemplate, deleteTemplate, tick, start, duration,
};
