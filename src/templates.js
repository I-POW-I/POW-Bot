/**
 * Server templates: a saved copy of a server's roles, categories, channels and permissions, and optionally some of the
 * bot's own settings, that another server (or the same one later) can add.
 */

const crypto = require('node:crypto');
const { ChannelType: T, PermissionFlagsBits: P } = require('discord.js');
const { selectAll, selectOne, run } = require('./database');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const snapshots = require('./snapshots');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

class TemplateError extends Error {}

const MAX_ROLES = 100, MAX_CHANNELS = 200;
const DISCORD_MAX_ROLES = 250, DISCORD_MAX_CHANNELS = 500;
const NAME_MAX = 40, DESC_MAX = 200;
const KINDS = new Set([T.GuildText, T.GuildVoice, T.GuildCategory, T.GuildAnnouncement, T.GuildStageVoice, T.GuildForum]);
const COMMUNITY_ONLY = new Set([T.GuildAnnouncement, T.GuildStageVoice, T.GuildForum]);
const SETTINGS_MAX_BYTES = 60_000;

const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const int = (v, lo, hi, fallback) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback; };
const ALL_BITS = (1n << 64n) - 1n;
/** A permission number from untrusted input, with Administrator taken out. */
function perms(v) {
  let b; try { b = BigInt(String(v ?? '0')); } catch { b = 0n; }
  if (b < 0n) b = 0n;
  return String((b & ALL_BITS) & ~P.Administrator);
}
const plainBits = (v) => { try { const b = BigInt(String(v ?? '0')); return String(b < 0n ? 0n : b & ALL_BITS); } catch { return '0'; } };

/** Forum tags: up to twenty, a name of up to twenty characters, an optional plain emoji, and whether only staff may use it. */
function cleanTags(raw) {
  const out = [];
  for (const t of Array.isArray(raw) ? raw.slice(0, 20) : []) {
    const name = clip(t?.name, 20); if (!name || out.some(x => x.name.toLowerCase() === name.toLowerCase())) continue;
    out.push({ name, emoji: t.emoji ? clip(t.emoji, 8) || null : null, moderated: !!t.moderated });
  }
  return out;
}

/**
 * The layout, rebuilt from anything: a saved row, another server's share, or a starter. Throws TemplateError when it is
 * not a layout at all; quietly drops or clamps single bad entries.
 */
function sanitise(raw, { allowEmpty = false, uncapped = false } = {}) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1 || !Array.isArray(raw.roles) || !Array.isArray(raw.channels)) throw new TemplateError('That template is damaged.');
  if (!uncapped && (raw.roles.length > MAX_ROLES || raw.channels.length > MAX_CHANNELS)) throw new TemplateError(`A template can hold up to ${MAX_ROLES} roles and ${MAX_CHANNELS} channels.`);

  const roles = [], roleIds = new Set();
  for (const r of raw.roles) {
    const id = String(r?.id ?? ''), name = clip(r?.name, 100);
    if (!/^r\d{1,3}$/.test(id) || roleIds.has(id) || !name || /^@(everyone|here)$/i.test(name)) continue;
    roleIds.add(id);
    roles.push({ id, name, colour: int(r.colour, 0, 0xFFFFFF, 0), hoist: !!r.hoist, mentionable: !!r.mentionable, permissions: perms(r.permissions), position: int(r.position, 0, 1000, 0) });
  }

  const channels = [], ids = new Set(), categories = new Set();
  for (const c of raw.channels) {
    const id = String(c?.id ?? '');
    if (/^c\d{1,3}$/.test(id) && !ids.has(id) && Number(c.type) === T.GuildCategory && clip(c.name, 100)) { ids.add(id); categories.add(id); }
  }
  ids.clear();
  for (const c of raw.channels) {
    const id = String(c?.id ?? ''), type = Number(c?.type), name = clip(c?.name, 100);
    if (!/^c\d{1,3}$/.test(id) || ids.has(id) || !KINDS.has(type) || !name) continue;
    ids.add(id);
    const overwrites = [];
    for (const o of Array.isArray(c.overwrites) ? c.overwrites.slice(0, 60) : []) {
      if (!o || Number(o.type) !== 0 || !(o.id === '@everyone' || roleIds.has(String(o.id)))) continue;   // roles and @everyone only: never a person
      if (overwrites.some(x => x.id === o.id)) continue;
      overwrites.push({ id: String(o.id), type: 0, allow: plainBits(o.allow), deny: plainBits(o.deny) });
    }
    channels.push({
      id, name, type, parent: type !== T.GuildCategory && categories.has(String(c.parent)) ? String(c.parent) : null,
      position: int(c.position, 0, 1000, 0), topic: c.topic ? String(c.topic).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, 1024) : null,
      nsfw: !!c.nsfw, slow: int(c.slow, 0, 21_600, 0), bitrate: c.bitrate ? int(c.bitrate, 8000, 384_000, null) : null, limit: c.limit ? int(c.limit, 0, 99, null) : null, overwrites,
      ...(type === T.GuildForum && cleanTags(c.tags).length ? { tags: cleanTags(c.tags) } : {}),
    });
  }
  if (!roles.length && !channels.length && !allowEmpty) throw new TemplateError('That template is empty.');
  return { v: 1, roles, channels };
}

/**
 * The layout of a live server. Member overrides are left out and every id is replaced by a local one.
 * pick: { roles: Set of role ids, channels: Set of channel ids } to leave out whatever is not ticked (null = everything).
 * A category is kept when it or anything in it is ticked.
 */
function captureLayout(guild, pick = null, { allowEmpty = false, uncapped = false } = {}) {
  const snap = snapshots.capture(guild);
  const ofRole = new Map(), ofChannel = new Map();
  let snapRoles = snap.roles, snapChannels = snap.channels.filter(c => KINDS.has(c.type));
  if (pick?.roles) snapRoles = snapRoles.filter(r => pick.roles.has(r.id));
  if (pick?.channels) {
    const keep = new Set(snapChannels.filter(c => pick.channels.has(c.id) && c.type !== T.GuildCategory).map(c => c.id));
    const cats = new Set(snapChannels.filter(c => keep.has(c.id) && c.parent).map(c => c.parent));
    snapChannels = snapChannels.filter(c => keep.has(c.id) || (c.type === T.GuildCategory && (pick.channels.has(c.id) || cats.has(c.id))));
  }
  const roles = [...snapRoles].sort((a, b) => a.position - b.position);
  roles.forEach((r, i) => ofRole.set(r.id, `r${i + 1}`));
  const order = [...snapChannels].sort((a, b) => (a.type === T.GuildCategory ? 0 : 1) - (b.type === T.GuildCategory ? 0 : 1) || a.position - b.position);
  order.forEach((c, i) => ofChannel.set(c.id, `c${i + 1}`));
  if (!uncapped && (roles.length > MAX_ROLES || order.length > MAX_CHANNELS)) throw new TemplateError(`This is ${roles.length} roles and ${order.length} channels. A template can hold up to ${MAX_ROLES} roles and ${MAX_CHANNELS} channels.`);
  return sanitise({
    v: 1,
    roles: roles.map(r => ({ ...r, id: ofRole.get(r.id) })),
    channels: order.map(c => ({
      ...c, id: ofChannel.get(c.id), parent: ofChannel.get(c.parent) || null,
      overwrites: c.overwrites.filter(o => o.type === 0).map(o => ({ ...o, id: o.id === guild.id ? '@everyone' : ofRole.get(o.id) })).filter(o => o.id),
    })),
  }, { allowEmpty, uncapped });
}

/** A few numbers about a layout, for lists. */
function counts(data) {
  const ch = data.channels;
  return { roles: data.roles.length, categories: ch.filter(c => c.type === T.GuildCategory).length, text: ch.filter(c => c.type === T.GuildText || c.type === T.GuildAnnouncement || c.type === T.GuildForum).length, voice: ch.filter(c => c.type === T.GuildVoice || c.type === T.GuildStageVoice).length };
}
const countLine = (c) => `${c.roles} role${c.roles === 1 ? '' : 's'} · ${c.categories} categor${c.categories === 1 ? 'y' : 'ies'} · ${c.text} text · ${c.voice} voice`;

const MARK = { [T.GuildText]: '#', [T.GuildAnnouncement]: '📢', [T.GuildVoice]: '🔊', [T.GuildStageVoice]: '🎤', [T.GuildForum]: '💬' };
/** The layout as text, for people to read before they add it. */
function outline(data, max = 3200) {
  const lines = [];
  const roles = [...data.roles].sort((a, b) => b.position - a.position);
  if (roles.length) lines.push(`**Roles** (${roles.length}): ${roles.map(r => r.name).join(', ')}`);
  const kids = (id) => data.channels.filter(c => c.parent === id && c.type !== T.GuildCategory).sort((a, b) => a.position - b.position);
  const show = (c) => `${MARK[c.type] || '#'}${c.name}`;
  const loose = data.channels.filter(c => !c.parent && c.type !== T.GuildCategory).sort((a, b) => a.position - b.position);
  if (loose.length) lines.push('', `**No category:** ${loose.map(show).join(' · ')}`);
  for (const cat of data.channels.filter(c => c.type === T.GuildCategory).sort((a, b) => a.position - b.position)) {
    const hidden = cat.overwrites.some(o => o.id === '@everyone' && (BigInt(o.deny) & P.ViewChannel));
    lines.push('', `**${cat.name}**${hidden ? ' 🔒' : ''}`, kids(cat.id).map(show).join(' · ') || '*empty*');
  }
  let text = lines.join('\n');
  if (text.length > max) text = `${text.slice(0, max).replace(/\n[^\n]*$/, '')}\n…and more`;
  return text;
}

/** Roles that carry permissions worth a second look (an owner should know before adding them). */
const POWERFUL = P.ManageGuild | P.ManageRoles | P.ManageChannels | P.BanMembers | P.KickMembers | P.ManageWebhooks | P.MentionEveryone | P.ModerateMembers;
const powerfulRoles = (data) => data.roles.filter(r => BigInt(r.permissions) & POWERFUL).map(r => r.name);

const running = new Set();
const isRunning = (guildId) => running.has(String(guildId));

/** The words of a name with symbols, spacing and capitals left out, so "｜INFO｜", "◜📖｜INFO◝" and "info" read the same. */
const nameWords = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/**
 * The item called `name`. When `like` is given (the support server kit), an item with the same words or one of the other names listed
 * for it in `like.aliases` counts too. `taken` holds the ids that already belong to another item.
 */
function pickNamed(list, name, like, taken) {
  const free = (x) => !taken || !taken.has(x.id);
  const exact = list.find(x => x.name === name && free(x));
  if (exact || !like) return exact;
  const w = nameWords(name);
  const same = w && list.find(x => nameWords(x.name) === w && free(x));
  if (same) return same;
  for (const a of like.aliases?.[name] || []) { const f = list.find(x => nameWords(x.name) === nameWords(a) && free(x)); if (f) return f; }
  return undefined;
}
const roleNamed = (guild, name, like, taken) => pickNamed([...guild.roles.cache.values()].filter(r => !r.managed && r.id !== guild.id), name, like, taken);
const realChannels = (guild) => [...guild.channels.cache.values()].filter(c => !c.isThread?.());

/**
 * What adding this layout would do here. Nothing is changed.
 * → { snap, add: { roles, channels }, have: { roles, channels }, notes[], blockers[] }
 */
function prepare(guild, raw, like = null) {
  const t = sanitise(raw);
  const me = guild.members.me, myBits = me?.permissions?.bitfield ?? 0n, admin = !!me?.permissions?.has?.(P.Administrator);
  const community = !!guild.features?.includes?.('COMMUNITY');
  const notes = [], blockers = [];
  const maxBitrate = guild.maximumBitrate || 96_000;

  let trimmed = 0, converted = 0;
  const roleReal = new Map();   // template id → the real role it matches by name
  // with `like`, a name that matches exactly is settled first, so a looser match never takes another item's role or channel
  const foundRole = new Map(), takenRole = new Set();
  if (like) for (const r of t.roles) { const x = pickNamed([...guild.roles.cache.values()].filter(y => !y.managed && y.id !== guild.id), r.name, null, takenRole); if (x) { foundRole.set(r.id, x); takenRole.add(x.id); } }
  for (const r of t.roles) { if (foundRole.has(r.id)) continue; const x = roleNamed(guild, r.name, like, like ? takenRole : null); if (x) { foundRole.set(r.id, x); takenRole.add(x.id); } }
  const roles = t.roles.map(r => {
    const have = foundRole.get(r.id);
    if (have) { roleReal.set(r.id, have.id); return { ...r, id: have.id, have: true }; }
    let bits = BigInt(r.permissions);
    if (!admin) { const kept = bits & myBits; if (kept !== bits) trimmed++; bits = kept; }
    return { ...r, permissions: String(bits), have: false };
  });
  if (trimmed) notes.push(`${trimmed} new role${trimmed === 1 ? '' : 's'} will be made without the permissions I do not have myself.`);

  const everyone = guild.id;
  const mapRole = (id) => (id === '@everyone' ? everyone : roleReal.get(id) || id);

  const chanReal = new Map();   // template id → the real channel that matches by type and name
  const list = realChannels(guild);
  const typed = t.channels.map(c => {
    let type = c.type;
    if (!community && COMMUNITY_ONLY.has(type)) { type = type === T.GuildStageVoice ? T.GuildVoice : T.GuildText; converted++; }
    return { c, type };
  });
  const foundChan = new Map(), takenChan = new Set();
  if (like) for (const { c, type } of typed) { const x = list.find(y => y.type === type && y.name === c.name && !takenChan.has(y.id)); if (x) { foundChan.set(c.id, x); takenChan.add(x.id); } }
  for (const { c, type } of typed) {
    if (foundChan.has(c.id)) continue;
    const x = like ? pickNamed(list.filter(y => y.type === type), c.name, like, takenChan) : list.find(y => y.type === type && y.name === c.name);
    if (x) { foundChan.set(c.id, x); takenChan.add(x.id); }
  }
  const channels = typed.map(({ c, type }) => {
    const have = foundChan.get(c.id);
    if (have) chanReal.set(c.id, have.id);
    return { ...c, type, id: have ? have.id : c.id, have: !!have };
  });
  if (converted) notes.push(`${converted} announcement, stage or forum channel${converted === 1 ? '' : 's'} will be made as ordinary text or voice channels, because this server is not a Community server.`);

  const snap = {
    roles: roles.map(({ have, ...r }) => ({ ...r, have })),
    channels: channels.map(c => ({
      ...c, parent: c.parent ? chanReal.get(c.parent) || c.parent : null,
      bitrate: c.bitrate ? Math.min(c.bitrate, maxBitrate) : null,
      overwrites: c.overwrites.map(o => ({ ...o, id: mapRole(o.id) })),
    })),
  };

  const add = { roles: snap.roles.filter(r => !r.have).length, channels: snap.channels.filter(c => !c.have).length };
  const have = { roles: snap.roles.length - add.roles, channels: snap.channels.length - add.channels };

  if (add.roles && !me?.permissions?.has?.(P.ManageRoles)) blockers.push('I need the **Manage Roles** permission to add roles.');
  if (add.channels && !me?.permissions?.has?.(P.ManageChannels)) blockers.push('I need the **Manage Channels** permission to add channels.');
  const roleCount = guild.roles.cache.size + add.roles, channelCount = realChannels(guild).length + add.channels;
  if (roleCount > DISCORD_MAX_ROLES) blockers.push(`That would make ${roleCount} roles, and Discord allows ${DISCORD_MAX_ROLES}.`);
  if (channelCount > DISCORD_MAX_CHANNELS) blockers.push(`That would make ${channelCount} channels, and Discord allows ${DISCORD_MAX_CHANNELS}.`);
  if (!add.roles && !add.channels) notes.push('This server already has everything in it, matched by name, so there is nothing to add.');
  return { snap, add, have, notes, blockers };
}

/** What the bot needs in a channel that other people are kept out of or may not write in: it can then post there with no Administrator. */
const BOT_IN_CHANNEL = P.ViewChannel | P.SendMessages | P.SendMessagesInThreads | P.EmbedLinks | P.AttachFiles | P.ReadMessageHistory
  | P.ManageMessages | P.ManageThreads | P.AddReactions | P.CreatePublicThreads | P.Connect | P.Speak | P.MentionEveryone;

/**
 * A channel that hides from, or is read-only for, @everyone would also shut out the bot (unless it has Administrator), so the
 * bot's own role gets an explicit allow there. Changes the channel list it is given.
 */
function giveBotAccess(guild, channels) {
  const me = guild.members?.me; if (!me || me.permissions?.has?.(P.Administrator)) return;
  const role = me.roles?.botRole; if (!role) return;
  const keep = BOT_IN_CHANNEL & (me.permissions?.bitfield ?? 0n);
  for (const c of channels) {
    if (c.type === T.GuildCategory) continue;
    const every = c.overwrites.find(o => o.id === guild.id);
    if (!every || !(BigInt(every.deny) & (P.ViewChannel | P.SendMessages))) continue;
    if (c.overwrites.some(o => o.id === role.id)) continue;
    c.overwrites.push({ id: role.id, type: 0, allow: String(keep), deny: '0' });
  }
}

/**
 * The role overwrites of a channel with the layout's added on top: every overwrite that is there stays, the layout only adds what
 * it allows, and lifts a deny that would block that. `now` are discord.js overwrites, `wanted` are { id, type, allow, deny } in BigInt.
 */
function mergeOverwrites(now, wanted) {
  const merged = [...now].map(o => ({ id: o.id, type: 0, allow: o.allow.bitfield, deny: o.deny.bitfield }));
  for (const w of wanted) {
    const m = merged.find(x => x.id === w.id);
    if (!m) merged.push({ ...w }); else { m.allow |= w.allow; m.deny &= ~w.allow; }
  }
  return merged;
}

/**
 * Put what already exists right: the permissions and look of roles, and where channels sit, their topic, tags and who may
 * see them. Only what the layout names, only by name, and nothing is deleted. Administrator on a role is left as it is.
 * skip: ids of roles and channels to leave exactly as they are. additive: only ever add (permissions are OR-ed, overwrites are
 * merged, a topic is set only when empty, nothing moves). Roles named in keepRoles are always treated that way.
 * Returns { changed, failed, notes }.
 */
async function tidy(guild, snap, idMap, { sync, order, reason, skip = null, additive = false, keepRoles = null }) {
  const out = { changed: 0, failed: 0, notes: [] };
  const me = guild.members.me, admin = !!me?.permissions?.has?.(P.Administrator), mine = me?.permissions?.bitfield ?? 0n;
  const real = (id) => idMap.get(id) || id;
  const skipped = (id) => !!skip && (skip.has(id) || skip.has(real(id)));
  const attempt = async (what, fn) => { try { await fn(); out.changed++; } catch (err) { out.failed++; log('WARN', `Template: could not change ${what}`, { tag: 'TEMPLATES', guild: guild.name, err }); } };

  if (sync) {
    for (const r of snap.roles.filter(x => x.have)) {
      const role = guild.roles.cache.get(r.id);
      if (!role || role.managed || !role.editable || skipped(r.id)) continue;
      const adds = additive || !!keepRoles?.has(r.name);
      let want = BigInt(r.permissions) | (role.permissions.bitfield & P.Administrator);
      if (adds) want |= role.permissions.bitfield;
      if (!admin) want = (want & mine) | (role.permissions.bitfield & ~mine);
      const patch = {};
      if (!adds && (role.color ?? role.colour) !== r.colour) patch.colors = { primaryColor: r.colour };
      if (!adds && role.hoist !== r.hoist) patch.hoist = r.hoist;
      if (!adds && role.mentionable !== r.mentionable) patch.mentionable = r.mentionable;
      if (role.permissions.bitfield !== want) patch.permissions = want;
      if (Object.keys(patch).length) await attempt(`the role ${r.name}`, () => role.edit({ ...patch, reason }));
    }
    for (const c of snap.channels.filter(x => x.have)) {
      const ch = guild.channels.cache.get(c.id); if (!ch || !ch.manageable || skipped(c.id)) continue;
      const patch = {};
      const parent = c.parent ? real(c.parent) : null;
      if (!additive && c.type !== T.GuildCategory && (ch.parentId || null) !== parent && (!c.parent || guild.channels.cache.has(parent))) patch.parent = parent;
      if (c.topic && 'topic' in ch && ch.topic !== c.topic && (!additive || !ch.topic)) patch.topic = c.topic;
      let wanted = c.overwrites.filter(o => o.id === guild.id || guild.roles.cache.has(o.id)).map(o => ({ id: o.id, type: 0, allow: BigInt(o.allow), deny: BigInt(o.deny) }));
      const people = [...ch.permissionOverwrites.cache.values()].filter(o => o.type !== 0).map(o => ({ id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield }));
      const nowRoles = [...ch.permissionOverwrites.cache.values()].filter(o => o.type === 0);
      if (additive) {
        wanted = mergeOverwrites(nowRoles, wanted);
      }
      const same = nowRoles.length === wanted.length && wanted.every(w => { const o = nowRoles.find(x => x.id === w.id); return o && o.allow.bitfield === w.allow && o.deny.bitfield === w.deny; });
      if (!same) patch.permissionOverwrites = [...wanted, ...people];
      if (c.type === T.GuildForum && c.tags?.length && ch.availableTags && c.tags.some(t => !ch.availableTags.some(x => x.name === t.name))) {
        patch.availableTags = [...ch.availableTags, ...c.tags.filter(t => !ch.availableTags.some(x => x.name === t.name)).map(t => ({ name: t.name, moderated: t.moderated, emoji: t.emoji ? { id: null, name: t.emoji } : null }))];
      }
      if (Object.keys(patch).length) await attempt(`the channel ${c.name}`, () => ch.edit({ ...patch, reason }));
    }
  }

  if (order && !additive) {
    const cats = snap.channels.filter(c => c.type === T.GuildCategory && !skipped(c.id)).sort((a, b) => a.position - b.position);
    const list = [], moves = [];
    cats.forEach((cat, i) => {
      const id = real(cat.id); if (!guild.channels.cache.has(id)) return;
      list.push({ channel: id, position: i });
      snap.channels.filter(c => c.parent === cat.id && !skipped(c.id)).sort((a, b) => a.position - b.position).forEach((c, j) => {
        const cid = real(c.id), now = guild.channels.cache.get(cid); if (!now) return;
        list.push({ channel: cid, position: j });
        // Discord changes only one channel's category per request, so a channel in the wrong category is moved on its own first
        if ((now.parentId ?? null) !== id) moves.push({ channel: cid, position: j, parent: id, lockPermissions: false, name: c.name });
      });
    });
    for (const m of moves) { const { name, ...move } = m; await attempt(`the category of ${name}`, () => guild.channels.setPositions([move])); }
    if (list.length) await attempt('the channel order', () => guild.channels.setPositions(list));

    // the roles in the layout sit in its order, directly under the bot's own role. Anything at or above the bot cannot be moved.
    const top = me?.roles?.highest?.position ?? 0;
    const mineRoles = [...snap.roles].sort((a, b) => b.position - a.position)
      .filter(r => !skipped(r.id)).map(r => guild.roles.cache.get(real(r.id))).filter(r => r && !r.managed && r.position < top);
    if (mineRoles.length && top > mineRoles.length) {
      await attempt('the role order', () => guild.roles.setPositions(mineRoles.map((role, i) => ({ role, position: top - 1 - i }))));
    } else if (mineRoles.length) out.notes.push('The bot\'s own role is too low in the list to put the roles in order. Drag it up and run this again.');
    const above = snap.roles.filter(r => { const x = guild.roles.cache.get(real(r.id)); return x && !x.managed && x.position >= top; }).map(r => r.name);
    if (above.length) out.notes.push(`${above.join(', ')} ${above.length === 1 ? 'sits' : 'sit'} above the bot's role, so I left ${above.length === 1 ? 'it' : 'them'} where ${above.length === 1 ? 'it is' : 'they are'}.`);
  }
  return out;
}

/**
 * Add what is missing. Returns { ok, made: { roles, channels, failed }, add, have, notes } or { ok: false, error }.
 * Roles are made highest first: Discord puts each new role at the bottom of the list, so this keeps their order.
 */
async function apply(guild, raw, { by = null, label = 'a template', sync = false, order = false, skip = null, additive = false, keepRoles = null, like = null } = {}) {
  if (running.has(guild.id)) return { ok: false, error: 'A template is already being added to this server. Wait for it to finish.' };
  running.add(guild.id);
  try {
    const plan = prepare(guild, raw, like);
    if (plan.blockers.length) return { ok: false, error: plan.blockers.join(' ') };
    const reason = `Template "${clip(label, 60)}" added${by?.tag ? ` by ${by.tag}` : ''}`;
    const made = { roles: 0, channels: 0, failed: 0 }, newIds = new Map();

    for (const r of plan.snap.roles.filter(x => !x.have).sort((a, b) => b.position - a.position)) {
      try {
        const role = await guild.roles.create({ name: r.name, colors: { primaryColor: r.colour }, hoist: r.hoist, mentionable: r.mentionable, permissions: BigInt(r.permissions), reason });
        newIds.set(r.id, role.id); made.roles++;
      } catch (err) { made.failed++; log('WARN', 'Template: could not make a role', { tag: 'TEMPLATES', guild: guild.name, err }); }
    }
    const snap = {
      roles: plan.snap.roles.map(r => ({ ...r, id: newIds.get(r.id) || r.id })),
      channels: plan.snap.channels.map(c => ({ ...c, overwrites: c.overwrites.map(o => ({ ...o, id: newIds.get(o.id) || o.id })) })),
    };
    giveBotAccess(guild, snap.channels);
    // roles that failed to be made are no longer in the guild: their overrides are dropped by the restore, the channel is still made
    const res = await snapshots.restore(guild, snap, { roles: false, reason });
    made.channels = res.channels; made.failed += res.failed;
    if (sync || order) {
      const done = await tidy(guild, snap, res.map || new Map(), { sync, order, reason, skip, additive, keepRoles });
      made.changed = done.changed; made.failed += done.failed; made.notes = done.notes;
    }
    audit({ action: 'Server template added', actor: by, guild, details: `${clip(label, 60)}: ${made.roles} roles, ${made.channels} channels${made.failed ? `, ${made.failed} failed` : ''}` });
    return { ok: true, made, add: plan.add, have: plan.have, notes: plan.notes };
  } catch (err) {
    if (err instanceof TemplateError) return { ok: false, error: err.message };
    log('ERROR', 'Template could not be added', { tag: 'TEMPLATES', guild: guild.name, err });
    return { ok: false, error: 'Something went wrong while adding it. Nothing that was already here was changed.' };
  } finally { running.delete(guild.id); }
}

/**
 * The groups a template can carry. Each lists exactly which saved settings belong to it: nothing outside these is ever
 * read, and the things that are about people or that mean "right now" (strikes caught, raid in progress, rooms open,
 * user ids, message ids, who is trusted) are never included. Verification is left out on purpose: it needs its message
 * posted by the bot in the new server and changes who can see what, so it is set up by hand there.
 */
const only = (...keys) => { const s = new Set(keys); return (k) => s.has(k); };
const GROUPS = {
  welcome:    { label: 'Welcome and leave', desc: 'Welcome and leave posts, the welcome DM and roles given on join', has: (k) => /^(welcome|leave)[A-Z]/.test(k) },
  protection: { label: 'Protection', desc: 'AutoMod, raid protection and anti-nuke settings', has: only('automod', 'raid', 'nukeEnabled', 'nukeLevel', 'nukeResponse', 'nukeRestore', 'nukeLimits', 'snapshotsOn', 'snapshotHours', 'nukeSnapFirst'),
    strip: { automod: ['caught'], raid: ['active', 'until', 'startedBy', 'startedAt', 'invitesPausedByUs', 'caught', 'raids'] } },
  logs:       { label: 'Logs', desc: 'Which logs are on and where they go', has: only('logChannels', 'logRoutes', 'logOff', 'logIncludeOwn', 'logWhoOff', 'logBotMessages', 'logIgnoreChannelIds', 'logIgnoreRoleIds', 'logsClarified', 'otherLogOff', 'profileLogOff', 'voiceKindsSplit') },
  look:       { label: 'Look and wording', desc: 'Images or embeds, the accent colour and any messages you reworded', has: only('uiStyle', 'accent', 'messageOverrides') },
  tempvoice:  { label: 'Join to create', desc: 'Voice room names, limits and blocked words', has: only('tempVoice'), strip: { tempVoice: ['rooms'] } },
  digest:     { label: 'Staff digest', desc: 'The weekly summary for staff', has: only('digestOn', 'digestChannelId', 'digestDay', 'digestHour') },
};
const GROUP_KEYS = Object.keys(GROUPS);

const SNOWFLAKE = /^\d{15,21}$/;
const enc = encodeURIComponent, dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Channel and role ids in settings become names, so they can be found again in another server. */
function refsOf(guild) {
  return {
    role: (id) => { const r = guild.roles.cache.get(id); return r && !r.managed && r.id !== guild.id ? r.name : null; },
    channel: (id) => { const c = guild.channels.cache.get(id); return c && !c.isThread?.() ? { type: c.type, name: c.name } : null; },
  };
}

function tokenise(v, refs, depth = 0) {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (depth > 6) return undefined;
  if (typeof v === 'string') {
    if (SNOWFLAKE.test(v)) {
      const r = refs.role(v); if (r) return { $r: r };
      const c = refs.channel(v); if (c) return { $c: `${c.type}:${c.name}` };
      return undefined;   // an id that is neither (a person, a message): dropped
    }
    return v.slice(0, 4000)
      .replace(/<#(\d{15,21})>/g, (m, id) => { const c = refs.channel(id); return c ? `⟦c:${c.type}:${enc(c.name)}⟧` : ''; })
      .replace(/<@&(\d{15,21})>/g, (m, id) => { const r = refs.role(id); return r ? `⟦r:${enc(r)}⟧` : ''; })
      .replace(/<@!?\d{15,21}>/g, '');
  }
  if (Array.isArray(v)) return v.slice(0, 200).map(x => tokenise(x, refs, depth + 1)).filter(x => x !== undefined);
  if (typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v).slice(0, 200)) { if (SNOWFLAKE.test(k)) continue; const t = tokenise(x, refs, depth + 1); if (t !== undefined) out[k] = t; }
    return out;
  }
  return undefined;
}

const omit = (obj, keys) => { if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj; const o = { ...obj }; for (const k of keys) delete o[k]; return o; };

/** The bot settings of a server, as groups. Returns null when it has none to share. */
function captureSettings(guild, only = null) {
  const c = getGuildConfig(guild.id), refs = refsOf(guild), groups = {};
  for (const [id, g] of Object.entries(GROUPS)) {
    if (only && !only.includes(id)) continue;
    const values = {};
    for (const key of Object.keys(c)) {
      if (!g.has(key)) continue;
      const v = tokenise(g.strip?.[key] ? omit(c[key], g.strip[key]) : c[key], refs);
      if (v !== undefined) values[key] = v;
    }
    if (Object.keys(values).length) groups[id] = values;
  }
  const out = Object.keys(groups).length ? { v: 1, groups } : null;
  if (out && Buffer.byteLength(JSON.stringify(out)) > SETTINGS_MAX_BYTES) throw new TemplateError('This server\'s settings are too large to put in a template.');
  return out;
}

/** Settings from a saved row or from another server, rebuilt so only known groups and keys, plain values and name references remain. */
function sanitiseSettings(raw) {
  if (!raw || raw.v !== 1 || typeof raw.groups !== 'object') return null;
  const clean = (v, depth = 0) => {
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    if (typeof v === 'string') return v.slice(0, 4000);
    if (depth > 6) return undefined;
    if (Array.isArray(v)) return v.slice(0, 200).map(x => clean(x, depth + 1)).filter(x => x !== undefined);
    if (typeof v === 'object') {
      const keys = Object.keys(v);
      if (keys.length === 1 && (keys[0] === '$r' || keys[0] === '$c') && typeof v[keys[0]] === 'string') return { [keys[0]]: v[keys[0]].slice(0, 200) };
      const o = {};
      for (const k of keys.slice(0, 200)) { if (k === '__proto__' || SNOWFLAKE.test(k)) continue; const x = clean(v[k], depth + 1); if (x !== undefined) o[k] = x; }
      return o;
    }
    return undefined;
  };
  const groups = {};
  for (const [id, values] of Object.entries(raw.groups)) {
    if (!GROUPS[id] || !values || typeof values !== 'object') continue;
    const out = {};
    for (const [k, v] of Object.entries(values)) { if (!GROUPS[id].has(k)) continue; const x = clean(v); if (x !== undefined) out[k] = x; }
    if (Object.keys(out).length) groups[id] = out;
  }
  return Object.keys(groups).length ? { v: 1, groups } : null;
}

/** Name references back to this server's own ids. */
function resolveIn(guild, v, miss, depth = 0, like = null) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const keys = Object.keys(v);
    if (keys.length === 1 && keys[0] === '$r') { const r = roleNamed(guild, v.$r, like); if (!r) miss.n++; return r ? r.id : undefined; }
    if (keys.length === 1 && keys[0] === '$c') {
      const i = v.$c.indexOf(':'), type = Number(v.$c.slice(0, i)), name = v.$c.slice(i + 1);
      const all = realChannels(guild);
      const c = pickNamed(all.filter(x => x.type === type), name, like) || all.find(x => x.name === name && x.type !== T.GuildCategory && type !== T.GuildCategory);
      if (!c) miss.n++; return c ? c.id : undefined;
    }
    const out = {};
    for (const [k, x] of Object.entries(v)) { const r = resolveIn(guild, x, miss, depth + 1, like); if (r !== undefined) out[k] = r; }
    return out;
  }
  if (Array.isArray(v)) return v.map(x => resolveIn(guild, x, miss, depth + 1, like)).filter(x => x !== undefined);
  if (typeof v === 'string') {
    return v.replace(/⟦c:(\d+):([^⟧]*)⟧/g, (m, type, name) => {
      const n = dec(name), c = realChannels(guild).find(x => x.type === Number(type) && x.name === n);
      if (!c) { miss.n++; return `#${n}`; } return `<#${c.id}>`;
    }).replace(/⟦r:([^⟧]*)⟧/g, (m, name) => {
      const n = dec(name), r = roleNamed(guild, n);
      if (!r) { miss.n++; return `@${n}`; } return `<@&${r.id}>`;
    });
  }
  return v;
}

/** Which groups a settings block has, and which of those this server has already set up. */
function describeSettings(guild, settings) {
  const s = sanitiseSettings(settings); if (!s) return [];
  const c = getGuildConfig(guild.id);
  return GROUP_KEYS.filter(id => s.groups[id]).map(id => ({
    id, label: GROUPS[id].label, desc: GROUPS[id].desc, keys: Object.keys(s.groups[id]).length,
    configured: Object.keys(c).some(k => GROUPS[id].has(k) && c[k] != null && !(Array.isArray(c[k]) && !c[k].length)),
  }));
}

/**
 * Put the chosen groups into this server's settings. The old values of every key that changes are kept, so it can be undone.
 * Returns { applied: [labels], missed: n } (missed = channels or roles the template named that this server does not have).
 */
function applySettings(guild, settings, chosen, { name = 'a template', by = null, like = null } = {}) {
  const s = sanitiseSettings(settings);
  if (!s) return { applied: [], missed: 0 };
  const now = getGuildConfig(guild.id), miss = { n: 0 }, patch = {}, previous = {}, absent = [], applied = [];
  for (const id of GROUP_KEYS) {
    if (!chosen.includes(id) || !s.groups[id]) continue;
    for (const [key, v] of Object.entries(s.groups[id])) {
      const value = resolveIn(guild, v, miss, 0, like);
      patch[key] = value === undefined ? null : value;
      if (key in now) previous[key] = now[key]; else absent.push(key);
    }
    applied.push(GROUPS[id].label);
  }
  if (!applied.length) return { applied, missed: 0 };
  // a second import before undoing keeps the very first values, so undo goes back to how the server was before any template
  const kept = now.templateUndo, keptPrev = kept?.previous || {}, keptAbsent = new Set(kept?.absent || []);
  const prevAll = { ...keptPrev }, absentAll = new Set(keptAbsent);
  for (const [k, v] of Object.entries(previous)) if (!(k in keptPrev) && !keptAbsent.has(k)) prevAll[k] = v;
  for (const k of absent) if (!(k in keptPrev) && !keptAbsent.has(k)) absentAll.add(k);
  setGuildConfig(guild.id, { ...patch, templateUndo: { at: Date.now(), name: clip(name, 60), previous: prevAll, absent: [...absentAll] } });
  audit({ action: 'Template settings applied', actor: by, guild, details: `${clip(name, 60)}: ${applied.join(', ')}` });
  return { applied, missed: miss.n };
}

const canUndoSettings = (guildId) => !!getGuildConfig(guildId).templateUndo;
function undoSettings(guild, { by = null } = {}) {
  const u = getGuildConfig(guild.id).templateUndo;
  if (!u) return { ok: false, error: 'There is nothing to undo.' };
  const wipe = Object.fromEntries((u.absent || []).map(k => [k, undefined]));
  setGuildConfig(guild.id, { ...wipe, ...(u.previous || {}), templateUndo: undefined });
  audit({ action: 'Template settings undone', actor: by, guild, details: u.name || '' });
  return { ok: true, name: u.name };
}

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no 0, O, 1, I or L: nothing to mix up when reading a code out
const newCode = () => { let s = ''; for (let i = 0; i < 8; i++) s += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]; return `${s.slice(0, 4)}-${s.slice(4)}`; };
/** What a person typed as a code → the stored form, or null. */
function normaliseCode(input) {
  const s = String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length !== 8 || [...s].some(ch => !CODE_CHARS.includes(ch))) return null;
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

const LIST_COLS = 'id, guild_id, guild_name, name, description, visibility, review, review_note, reviewed_at, code, credit, credit_text, uses, created_at, updated_at, category, version, likes, reports, featured, size, (settings IS NOT NULL) AS has_settings';
const cap = (guildId) => require('./limits').of(guildId, 'templates');

/** This server's saved templates. */
const list = (guildId) => selectAll(`SELECT ${LIST_COLS} FROM server_templates WHERE guild_id = ? ORDER BY id`, [String(guildId)]);
const row = (id, guildId = null) => selectOne(`SELECT * FROM server_templates WHERE id = ?${guildId ? ' AND guild_id = ?' : ''}`, guildId ? [id, String(guildId)] : [id]);
const countOf = async (guildId) => (await selectOne('SELECT COUNT(*) AS n FROM server_templates WHERE guild_id = ?', [String(guildId)]))?.n || 0;

/** A stored row's layout and settings, rebuilt safely. */
function open(r) {
  let layout, settings = null;
  try { settings = r.settings ? sanitiseSettings(JSON.parse(r.settings)) : null; } catch { settings = null; }
  try { layout = sanitise(JSON.parse(r.data), { allowEmpty: !!settings }); } catch (err) { throw err instanceof TemplateError ? err : new TemplateError('That template is damaged.'); }
  return { layout, settings };
}

const cleanName = (v) => clip(v, NAME_MAX);
const cleanDesc = (v) => clip(v, DESC_MAX) || null;

const CATEGORIES = ['Gaming', 'Community', 'Creator', 'Support', 'Study', 'Roleplay', 'Clan or team', 'Friends', 'Development', 'Other'];
const cleanCategory = (v) => CATEGORIES.find(c => c.toLowerCase() === String(v ?? '').trim().toLowerCase()) || null;
const sizeOf = (layout) => layout.roles.length + layout.channels.length;

/** Save this server as a template. `pick` leaves out what was not ticked, `settings` is the list of bot setting groups to carry. */
async function save(guild, { name, description, withSettings = false, groups = null, pick = null, layout: given = null, category = null, by = null }) {
  name = cleanName(name);
  if (!name) return { ok: false, error: 'Give the template a name.' };
  if (await countOf(guild.id) >= cap(guild.id)) return { ok: false, error: `This server has already saved ${cap(guild.id)} templates. Delete one first.` };
  if ((await list(guild.id)).some(t => t.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: 'A template with that name is already saved here.' };
  let layout, settings = null;
  try { settings = withSettings ? captureSettings(guild, groups) : null; layout = given ? sanitise(given, { allowEmpty: !!settings }) : captureLayout(guild, pick, { allowEmpty: !!settings }); }
  catch (err) { if (err instanceof TemplateError) return { ok: false, error: err.message }; throw err; }
  if (!sizeOf(layout) && !settings) return { ok: false, error: 'Nothing is ticked, so there is nothing to save.' };
  const now = Date.now();
  const r = await selectOne(
    'INSERT INTO server_templates (guild_id, guild_name, name, description, data, settings, visibility, review, credit, uses, created_at, updated_at, category, version, size) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1, ?) RETURNING id',
    [guild.id, clip(guild.name, 100), name, cleanDesc(description), JSON.stringify(layout), settings ? JSON.stringify(settings) : null, 'private', 'none', 'server', now, now, cleanCategory(category), sizeOf(layout)]);
  if (!r) return { ok: false, error: 'I could not save that template just now. Try again in a moment.' };
  audit({ action: 'Server template saved', actor: by, guild, details: `${name}: ${countLine(counts(layout))}${settings ? ', with bot settings' : ''}` });
  return { ok: true, template: await row(r.id), layout, settings };
}

/** Save the server as it is now over a template it already has. A shared one goes back to review, because what people would add has changed. */
async function recapture(guild, id, { withSettings = false, groups = null, by = null } = {}) {
  const t = await row(id, guild.id); if (!t) return { ok: false, error: 'That template no longer exists.' };
  let layout, settings = null;
  try { layout = captureLayout(guild); if (withSettings) settings = captureSettings(guild, groups); }
  catch (err) { if (err instanceof TemplateError) return { ok: false, error: err.message }; throw err; }
  const review = t.visibility === 'private' ? 'none' : 'pending';
  await run('UPDATE server_templates SET data = ?, settings = ?, review = ?, review_note = NULL, guild_name = ?, updated_at = ?, version = version + 1, size = ? WHERE id = ?', [JSON.stringify(layout), settings ? JSON.stringify(settings) : null, review, clip(guild.name, 100), Date.now(), sizeOf(layout), t.id]);
  audit({ action: 'Server template updated', actor: by, guild, details: t.name });
  return { ok: true, template: await row(t.id), layout, settings };
}

/** Change the name and description. A shared template is reviewed again, since people see both. */
async function rename(guild, id, { name, description, by = null }) {
  const t = await row(id, guild.id); if (!t) return { ok: false, error: 'That template no longer exists.' };
  name = cleanName(name); if (!name) return { ok: false, error: 'Give the template a name.' };
  if ((await list(guild.id)).some(x => x.id !== t.id && x.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: 'A template with that name is already saved here.' };
  await run('UPDATE server_templates SET name = ?, description = ?, review = ?, review_note = NULL, updated_at = ? WHERE id = ?', [name, cleanDesc(description), t.visibility === 'private' ? 'none' : 'pending', Date.now(), t.id]);
  audit({ action: 'Server template renamed', actor: by, guild, details: `${t.name} → ${name}` });
  return { ok: true, template: await row(t.id) };
}

/**
 * Ask to share a template. visibility: 'private' (stop sharing) | 'code' | 'library'. credit: 'server' | 'custom' | 'none'.
 * Nothing is shared until the bot owner approves it; until then the share code does not work.
 */
async function share(guild, id, { visibility, credit = 'server', creditText = null, category = null, by = null }) {
  const t = await row(id, guild.id); if (!t) return { ok: false, error: 'That template no longer exists.' };
  if (!['private', 'code', 'library'].includes(visibility)) return { ok: false, error: 'Choose how to share it.' };
  if (visibility === 'private') {
    await run("UPDATE server_templates SET visibility = 'private', review = 'none', review_note = NULL, code = NULL, updated_at = ? WHERE id = ?", [Date.now(), t.id]);
    audit({ action: 'Server template made private', actor: by, guild, details: t.name });
    return { ok: true, template: await row(t.id) };
  }
  if (!['server', 'custom', 'none'].includes(credit)) credit = 'server';
  const text = credit === 'custom' ? clip(creditText, 60) : null;
  if (credit === 'custom' && !text) return { ok: false, error: 'Type the name to show, or choose another way to be credited.' };
  await run("UPDATE server_templates SET visibility = ?, review = 'pending', review_note = NULL, code = NULL, credit = ?, credit_text = ?, guild_name = ?, category = ?, updated_at = ? WHERE id = ?", [visibility, credit, text, clip(guild.name, 100), cleanCategory(category) || t.category || 'Other', Date.now(), t.id]);
  audit({ action: 'Server template sent for review', actor: by, guild, details: `${t.name} (${visibility === 'library' ? 'share code and library' : 'share code'})` });
  return { ok: true, template: await row(t.id) };
}

/** How a shared template names where it came from. */
function creditOf(t) {
  if (t.credit === 'custom' && t.credit_text) return t.credit_text;
  if (t.credit === 'server' && t.guild_name) return t.guild_name;
  return null;
}

const live = (t) => t.review === 'approved' && t.visibility !== 'private';

/** Review queue for the bot owner. */
const pending = () => selectAll(`SELECT ${LIST_COLS} FROM server_templates WHERE review = 'pending' AND visibility != 'private' ORDER BY updated_at`, []);
const approved = () => selectAll(`SELECT ${LIST_COLS} FROM server_templates WHERE review = 'approved' AND visibility != 'private' ORDER BY updated_at DESC`, []);

async function approve(id, by = null) {
  const t = await row(id); if (!t || t.visibility === 'private') return { ok: false, error: 'That template is not waiting for review.' };
  let code = t.code;
  for (let i = 0; !code && i < 8; i++) {
    const c = newCode();
    if (!(await selectOne('SELECT id FROM server_templates WHERE code = ?', [c]))) code = c;
  }
  if (!code) return { ok: false, error: 'Could not make a share code. Try again.' };
  await run("UPDATE server_templates SET review = 'approved', review_note = NULL, code = ?, reviewed_at = ? WHERE id = ?", [code, Date.now(), t.id]);
  audit({ action: 'Server template approved', actor: by, details: `${t.name} (server ${t.guild_id})` });
  return { ok: true, template: await row(t.id) };
}
async function reject(id, note, by = null) {
  const t = await row(id); if (!t) return { ok: false, error: 'That template no longer exists.' };
  await run("UPDATE server_templates SET review = 'rejected', review_note = ?, code = NULL, reviewed_at = ? WHERE id = ?", [clip(note, 300) || null, Date.now(), t.id]);
  audit({ action: 'Server template not approved', actor: by, details: `${t.name} (server ${t.guild_id})` });
  return { ok: true, template: await row(t.id) };
}

/** A template someone has shared, by its code. Only approved ones answer. */
async function byCode(input) {
  const code = normaliseCode(input); if (!code) return null;
  const t = await selectOne("SELECT * FROM server_templates WHERE code = ? AND review = 'approved' AND visibility != 'private'", [code]);
  return t || null;
}

/** A template that can be added by this server: its own, or one that is shared. Returns the row, or null. */
async function visibleTo(id, guildId) {
  const t = await row(id); if (!t) return null;
  return String(t.guild_id) === String(guildId) || live(t) ? t : null;
}

const bump = (id) => run('UPDATE server_templates SET uses = uses + 1 WHERE id = ?', [id]);
async function remove(id, { guildId = null, by = null } = {}) {
  const t = await row(id, guildId); if (!t) return false;
  await run('DELETE FROM server_templates WHERE id = ?', [t.id]);
  audit({ action: 'Server template deleted', actor: by, details: `${t.name} (server ${t.guild_id})` });
  return true;
}

/** Put an edited layout (and, if it changed, its settings) back on a saved template. A shared one goes back to review. */
async function updateLayout(guild, id, layout, { by = null, note = 'edited' } = {}) {
  const t = await row(id, guild.id); if (!t) return { ok: false, error: 'That template no longer exists.' };
  let clean; try { clean = sanitise(layout, { allowEmpty: !!t.settings }); } catch (err) { if (err instanceof TemplateError) return { ok: false, error: err.message }; throw err; }
  await run('UPDATE server_templates SET data = ?, review = ?, review_note = NULL, updated_at = ?, version = version + 1, size = ? WHERE id = ?', [JSON.stringify(clean), t.visibility === 'private' ? 'none' : 'pending', Date.now(), sizeOf(clean), t.id]);
  audit({ action: 'Server template edited', actor: by, guild, details: `${t.name} (${note})` });
  return { ok: true, template: await row(t.id), layout: clean };
}

/** A private copy of one of this server's templates. */
async function duplicate(guild, id, { by = null } = {}) {
  const t = await row(id, guild.id); if (!t) return { ok: false, error: 'That template no longer exists.' };
  if (await countOf(guild.id) >= cap(guild.id)) return { ok: false, error: `This server has already saved ${cap(guild.id)} templates. Delete one first.` };
  const names = (await list(guild.id)).map(x => x.name.toLowerCase());
  let name = cleanName(`${t.name} copy`), n = 2;
  while (names.includes(name.toLowerCase())) name = cleanName(`${t.name.slice(0, NAME_MAX - 5)} copy ${n++}`);
  const now = Date.now();
  const r = await selectOne('INSERT INTO server_templates (guild_id, guild_name, name, description, data, settings, visibility, review, credit, uses, created_at, updated_at, category, version, size) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1, ?) RETURNING id',
    [guild.id, clip(guild.name, 100), name, t.description, t.data, t.settings, 'private', 'none', 'server', now, now, t.category, t.size]);
  if (!r) return { ok: false, error: 'I could not copy that just now. Try again in a moment.' };
  audit({ action: 'Server template duplicated', actor: by, guild, details: `${t.name} → ${name}` });
  return { ok: true, template: await row(r.id) };
}

/** Change a saved template's category. A shared one is looked at again, since people see it. */
async function setCategory(guild, id, category, { by = null } = {}) {
  const t = await row(id, guild.id); if (!t) return { ok: false, error: 'That template no longer exists.' };
  await run('UPDATE server_templates SET category = ?, review = ?, review_note = NULL, updated_at = ? WHERE id = ?', [cleanCategory(category), t.visibility === 'private' ? 'none' : 'pending', Date.now(), t.id]);
  return { ok: true, template: await row(t.id) };
}

module.exports = {
  TemplateError, CATEGORIES, cleanCategory, sizeOf, updateLayout, duplicate, setCategory, NAME_MAX, DESC_MAX, MAX_ROLES, MAX_CHANNELS, GROUPS, GROUP_KEYS,
  sanitise, captureLayout, counts, countLine, outline, powerfulRoles, prepare, apply, isRunning, mergeOverwrites,
  captureSettings, sanitiseSettings, describeSettings, applySettings, undoSettings, canUndoSettings,
  newCode, normaliseCode, list, row, open, save, recapture, rename, share, creditOf, live, pending, approved, approve, reject, byCode, visibleTo, bump, remove, countOf,
  _tokenise: tokenise, _refsOf: refsOf,
  // shared with templatePlan.js and templateLibrary.js
  clip, int, perms, plainBits, roleNamed, pickNamed, nameWords, realChannels, giveBotAccess, cleanName, cleanDesc, row, LIST_COLS, DISCORD_MAX_ROLES, DISCORD_MAX_CHANNELS, COMMUNITY_ONLY, KINDS, POWERFUL,
};
