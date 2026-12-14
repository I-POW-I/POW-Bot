/**
 * Adding a template with a verdict for every item.
 *
 * `buildPlan` compares a template with a live server and gives every role and channel a verdict:
 *   create   not in the server, so it is made
 *   keep     the server's own item stays exactly as it is
 *   update   the same name exists but differs: it is changed to match the template (shown to people as "Replace")
 *   rename   an item the server already has becomes the template's item (same channel or role, same messages and members)
 *   replace  the template's item is made new and the server's item is deleted afterwards
 *   skip     the template's item is left out
 * and, for what the server has that the template does not, `plan.del` lists what to delete (nothing, to start with).
 *
 * Nothing changes until `applyPlan`. It compares again first, saves a copy of the layout, works in the order
 * roles → renames and changes → new items → deletes last, and records how to put things back (`undoLayout`).
 * Also here: reading and making Discord's own server templates (discord.new links).
 */

const { ChannelType: T, PermissionFlagsBits: P } = require('discord.js');
const tpl = require('./templates');
const snapshots = require('./snapshots');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const { clip, sanitise, roleNamed, realChannels, giveBotAccess, COMMUNITY_ONLY, DISCORD_MAX_ROLES, DISCORD_MAX_CHANNELS, POWERFUL, TemplateError } = tpl;

const UNDO_MS = 24 * 3_600_000;
const EDIT_WINDOW = 10 * 60_000, EDITS_PER_WINDOW = 2;   // Discord: 2 name or topic changes per channel every 10 minutes
let RENAME_PATIENCE = 20_000;                             // how long one rename may take before it is reported as waiting

// ---------- small helpers ----------
const classOf = (type) => (type === T.GuildCategory ? 'category' : type === T.GuildVoice || type === T.GuildStageVoice ? 'voice' : type === T.GuildForum ? 'forum' : 'text');
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const same = (a, b) => norm(a) === norm(b) || String(a).toLowerCase() === String(b).toLowerCase();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const idTime = (id) => { try { return Number((BigInt(id) >> 22n) + 1420070400000n); } catch { return null; } };

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
/** 0 to 1: how alike two names are, ignoring case and symbols. */
function similarity(x, y) {
  const a = norm(x), b = norm(y);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = new Set(a.split(' ')), tb = new Set(b.split(' '));
  const inter = [...ta].filter(t => tb.has(t)).length, jaccard = inter / (ta.size + tb.size - inter);
  const edit = 1 - levenshtein(a, b) / Math.max(a.length, b.length);
  const contains = (a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a))) ? 0.5 : 0;
  return Math.max(jaccard, edit, contains);
}

// ---------- name and topic changes: Discord allows 2 per channel every 10 minutes ----------
const edits = new Map();   // channel id → [{ at, key }]
/** Called from the channelUpdate event, and for the bot's own changes (the same change is only counted once). */
function noteEdit(channelId, key = '', at = Date.now()) {
  const list = (edits.get(channelId) || []).filter(e => at - e.at < EDIT_WINDOW);
  if (key && list.some(e => e.key === key && at - e.at < 5000)) { edits.set(channelId, list); return; }
  list.push({ at, key }); edits.set(channelId, list);
}
/** Milliseconds until this channel may have its name changed again (0 = now). */
function waitFor(channelId, now = Date.now()) {
  const list = (edits.get(channelId) || []).filter(e => now - e.at < EDIT_WINDOW);
  edits.set(channelId, list);
  if (list.length < EDITS_PER_WINDOW) return 0;
  return Math.max(0, list[list.length - EDITS_PER_WINDOW].at + EDIT_WINDOW - now);
}
const lastEditAt = (channelId) => { const l = edits.get(channelId); return l?.length ? l[l.length - 1].at : null; };
setInterval(() => { const now = Date.now(); for (const [k, v] of edits) { const l = v.filter(e => now - e.at < EDIT_WINDOW); if (l.length) edits.set(k, l); else edits.delete(k); } }, 5 * 60_000).unref?.();

// ---------- who uses a channel or role (bot settings that point at it) ----------
const LABELS = {
  welcomeChannelId: 'Welcome posts', leaveChannelId: 'Leave posts', birthdayChannelId: 'Birthday posts', logChannelId: 'Logs', logChannels: 'Logs', logRoutes: 'Logs',
  modLogChannelId: 'Moderation log', panelChannelId: 'Voice panel', announceChannelId: 'Announcements', suggestChannelId: 'Suggestions', suggestReviewChannelId: 'Suggestion review',
  suggestDecisionChannelId: 'Suggestion decisions', eventsChannelId: 'Events', verifyChannelId: 'Verification', digestChannelId: 'Staff digest', introChannelId: 'Introductions',
  onboardChannelId: 'Onboarding', onboardIntroChannelId: 'Onboarding', autoLogChannelId: 'Automatic log', afkChannelId: 'AFK channel', alertChannelId: 'Alerts', rulesChannelId: 'Rules',
  openCategoryId: 'Tickets', closedCategoryId: 'Tickets', transcriptChannelId: 'Ticket transcripts', reviewChannelId: 'Application review', postChannelId: 'Application posts',
  acceptedChannelId: 'Applications', deniedChannelId: 'Applications', decisionChannelId: 'Applications', autopostChannelId: 'Automatic posts', destChannelId: 'Feeds',
  statChannels: 'Stat channels', tempVoice: 'Join to create', groups: 'Who can do what', autoRoles: 'Auto roles', welcomeRoleIds: 'Welcome roles', verifiedRoleId: 'Verification',
};
const humanKey = (k) => String(k).replace(/(Channel|Category|Role)(Ids?)?$/, ' $1').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim().replace(/^./, c => c.toUpperCase());
/** The bot settings that point at this channel or role id, as plain labels. */
function usedBy(guildId, id) {
  const found = new Set();
  const walk = (v, top, depth = 0) => {
    if (depth > 8 || v == null) return;
    if (typeof v === 'string') { if (v === id) found.add(LABELS[top] || humanKey(top)); return; }
    if (Array.isArray(v)) { v.forEach(x => walk(x, top, depth + 1)); return; }
    if (typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === id) found.add(LABELS[top] || humanKey(top)); walk(x, top, depth + 1); }
  };
  const c = getGuildConfig(guildId);
  for (const [k, v] of Object.entries(c)) if (k !== 'templateUndo' && k !== 'layoutUndo') walk(v, k);
  return [...found];
}

// ---------- the plan ----------
const roleCandidates = (guild) => [...guild.roles.cache.values()].filter(r => !r.managed && r.id !== guild.id);
const roleBlock = (guild, r) => (r.managed ? 'Discord or an integration manages this role' : r.id === guild.id ? '@everyone cannot be changed' : !r.editable ? 'this role is above mine' : null);
const channelBlock = (ch) => (!ch.manageable ? 'I cannot manage this channel' : null);
/** Channels Discord will not let a Community server lose. */
const needed = (guild) => new Set([guild.rulesChannelId, guild.publicUpdatesChannelId, guild.safetyAlertsChannelId, guild.systemChannelId].filter(Boolean));

/** What differs between a template role and the real one, as short phrases. */
function roleDiffs(t, r, mine) {
  const out = [];
  if ((r.color ?? r.colour ?? 0) !== t.colour) out.push('colour');
  if (!!r.hoist !== !!t.hoist) out.push('shown separately');
  if (!!r.mentionable !== !!t.mentionable) out.push('Mention setting');
  const want = BigInt(t.permissions) | (r.permissions.bitfield & P.Administrator);
  if (r.permissions.bitfield !== want && (mine === true || (want & mine) !== (r.permissions.bitfield & mine))) out.push('permissions');
  return out;
}
/** What differs between a template channel and the real one. `roleOf` turns a template role id into a real one. */
function channelDiffs(t, ch, roleOf, parentReal) {
  const out = [];
  const view = (arr, id) => arr.find(o => o.id === id);
  const wanted = t.overwrites.map(o => ({ id: roleOf(o.id), allow: BigInt(o.allow), deny: BigInt(o.deny) })).filter(o => o.id && (o.id === ch.guild.id || ch.guild.roles.cache.has(o.id)));
  const now = [...(ch.permissionOverwrites?.cache?.values() || [])].filter(o => o.type === 0).map(o => ({ id: o.id, allow: o.allow.bitfield, deny: o.deny.bitfield }));
  const differ = wanted.length !== now.length || wanted.some(w => { const o = view(now, w.id); return !o || o.allow !== w.allow || o.deny !== w.deny; });
  if (differ) {
    const every = ch.guild.id, wantsHidden = !!(wanted.find(o => o.id === every)?.deny & P.ViewChannel), isHidden = !!(now.find(o => o.id === every)?.deny & P.ViewChannel);
    out.push(wantsHidden !== isHidden ? 'who can see it' : 'permissions');
  }
  if (t.topic && 'topic' in ch && (ch.topic || '') !== t.topic) out.push('topic');
  if (t.type !== T.GuildCategory && t.slow !== (ch.rateLimitPerUser || 0) && 'rateLimitPerUser' in ch) out.push('slowmode');
  if (t.type !== T.GuildCategory && parentReal !== undefined && (ch.parentId || null) !== (parentReal || null)) out.push('category');
  return out;
}

const DEFAULT_OPTS = () => ({ perms: 'keep', move: false, topic: 'keep', look: false });

/**
 * Compare a template with this server.
 * → { v, roles, channels, del: { roles: [], channels: [] }, notes }
 * Each template item: { t, kind, name, type?, parent?, state: 'exact'|'new', real, suggest, verdict, differs, blocked, o }
 */
function buildPlan(guild, raw) {
  const layout = sanitise(raw);
  const me = guild.members.me, admin = !!me?.permissions?.has?.(P.Administrator), mine = admin ? true : (me?.permissions?.bitfield ?? 0n);
  const community = !!guild.features?.includes?.('COMMUNITY');
  const notes = [];

  // ---- roles ----
  const realRoles = roleCandidates(guild), usedRole = new Set();
  const roles = layout.roles.map(r => {
    const have = realRoles.find(x => !usedRole.has(x.id) && same(x.name, r.name));
    if (have) usedRole.add(have.id);
    return { t: r.id, kind: 'role', name: r.name, state: have ? 'exact' : 'new', real: have?.id || null, suggest: null, verdict: 'keep', differs: have ? roleDiffs(r, have, mine) : [], blocked: have ? roleBlock(guild, have) : null, o: DEFAULT_OPTS(), _t: r };
  });
  // a role whose name is close to one the server has: suggested as a rename (only roles that no other template role matched)
  const spare = realRoles.filter(r => !usedRole.has(r.id));
  const pairs = [];
  for (const it of roles.filter(x => x.state === 'new')) for (const r of spare) { const s = similarity(it.name, r.name); if (s >= 0.6) pairs.push({ it, r, s }); }
  pairs.sort((a, b) => b.s - a.s);
  for (const p of pairs) { if (p.it.suggest || usedRole.has(p.r.id)) continue; p.it.suggest = p.r.id; p.it.real = p.r.id; usedRole.add(p.r.id); }
  for (const it of roles) { if (it.state === 'new') { it.verdict = 'create'; it.blocked = it.real ? roleBlock(guild, guild.roles.cache.get(it.real)) : null; } else if (it.differs.length) it.verdict = 'keep'; }

  // ---- channels ----
  const real = realChannels(guild);
  const convert = (type) => (!community && COMMUNITY_ONLY.has(type) ? (type === T.GuildStageVoice ? T.GuildVoice : T.GuildText) : type);
  let converted = 0;
  const usedCh = new Set();
  const channels = layout.channels.map(c => {
    const type = convert(c.type); if (type !== c.type) converted++;
    return { t: c.id, kind: 'channel', name: c.name, type, parent: c.parent, state: 'new', real: null, suggest: null, verdict: 'create', differs: [], blocked: null, o: DEFAULT_OPTS(), _t: c };
  });
  if (converted) notes.push(`${converted} announcement, stage or forum channel${converted === 1 ? '' : 's'} will be made as ordinary text or voice channels, because this server is not a Community server.`);
  const byId = new Map(channels.map(c => [c.t, c]));
  const exact = (it) => real.find(x => !usedCh.has(x.id) && classOf(x.type) === classOf(it.type) && same(x.name, it.name));
  // categories first, then everything inside them, so "the same place" can be judged by the category it sits in
  for (const group of ['category', null]) {
    const items = channels.filter(c => (group ? classOf(c.type) === 'category' : classOf(c.type) !== 'category'));
    for (const it of items) { const h = exact(it); if (h && h.type === it.type) { it.state = 'exact'; it.real = h.id; usedCh.add(h.id); } }
    for (const it of items) { if (it.state === 'exact') continue; const h = exact(it); if (h) { it.state = 'exact'; it.real = h.id; usedCh.add(h.id); } }
    const realParentOf = (it) => (it.parent ? byId.get(it.parent)?.real || undefined : null);
    const indexIn = (list, id) => list.findIndex(x => x.id === id);
    const sib = (parentId, cls) => real.filter(x => (x.parentId || null) === (parentId || null) && classOf(x.type) === cls).sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0));
    const tsib = (it) => channels.filter(c => c.parent === it.parent && classOf(c.type) === classOf(it.type) && classOf(c.type) !== 'category').sort((a, b) => a._t.position - b._t.position);
    const cands = [];
    for (const it of items.filter(x => x.state === 'new')) {
      const cls = classOf(it.type);
      for (const r of real.filter(x => !usedCh.has(x.id) && classOf(x.type) === cls)) {
        let spot = 0;
        if (cls === 'category') {
          const tcats = channels.filter(c => classOf(c.type) === 'category').sort((a, b) => a._t.position - b._t.position), rcats = real.filter(x => x.type === T.GuildCategory).sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0));
          if (tcats.indexOf(it) === rcats.indexOf(r)) spot = 0.3;
        } else {
          const rp = realParentOf(it);
          if (rp !== undefined && (r.parentId || null) === (rp || null)) {
            spot = 0.35;
            if (tsib(it).indexOf(it) === indexIn(sib(r.parentId, cls), r.id)) spot += 0.25;
          }
        }
        const s = similarity(it.name, r.name) * 0.7 + spot;
        if (s >= 0.45) cands.push({ it, r, s });
      }
    }
    cands.sort((a, b) => b.s - a.s);
    for (const c of cands) { if (c.it.suggest || usedCh.has(c.r.id)) continue; c.it.suggest = c.r.id; c.it.real = c.r.id; usedCh.add(c.r.id); }
  }
  const roleOfT = new Map(roles.map(r => [r.t, r.real]));
  const roleOf = (id) => (id === '@everyone' ? guild.id : roleOfT.get(id) || null);
  for (const it of channels) {
    const ch = it.real ? guild.channels.cache.get(it.real) : null;
    if (it.state === 'exact' && ch) {
      const parentReal = it.parent ? (byId.get(it.parent)?.real || undefined) : null;
      it.differs = channelDiffs(it._t, ch, roleOf, parentReal);
      it.blocked = channelBlock(ch); it.verdict = 'keep';
    } else if (ch) it.blocked = channelBlock(ch);
  }
  // a pair that is only suggested starts as "create", until the person accepts it
  for (const it of [...roles, ...channels]) if (it.state === 'new') it.verdict = 'create';
  return { v: 2, at: Date.now(), roles, channels, del: { roles: [], channels: [] }, notes };
}

/** Clean plan data to keep between button presses (drops the template's own copy of each item). */
const strip = (plan) => ({ ...plan, roles: plan.roles.map(({ _t, ...r }) => r), channels: plan.channels.map(({ _t, ...r }) => r) });
/** Put the template's own data back on a stored plan. */
function attach(plan, raw) {
  const layout = sanitise(raw), r = new Map(layout.roles.map(x => [x.id, x])), c = new Map(layout.channels.map(x => [x.id, x]));
  return { ...plan, roles: plan.roles.filter(x => r.has(x.t)).map(x => ({ ...x, _t: r.get(x.t) })), channels: plan.channels.filter(x => c.has(x.t)).map(x => ({ ...x, _t: c.get(x.t) })) };
}

/** Which verdicts an item may have. */
function verdictsFor(it) {
  if (it.state === 'exact') return it.differs.length ? ['keep', 'update'] : ['keep'];
  return it.real ? ['rename', 'keep', 'replace', 'create'] : ['create', 'skip'];
}
/** Change one item's verdict. Returns false when that verdict is not possible for it. */
function setVerdict(plan, kind, t, verdict) {
  const it = (kind === 'role' ? plan.roles : plan.channels).find(x => x.t === t);
  if (!it || !verdictsFor(it).includes(verdict)) return false;
  if (it.blocked && verdict !== 'keep' && verdict !== 'create' && verdict !== 'skip') return false;
  it.verdict = verdict; return true;
}
/** Everything with a suggested match becomes a rename ("Match what I have"), or goes back to create. */
function acceptSuggestions(plan, on = true) {
  let n = 0;
  for (const it of [...plan.roles, ...plan.channels]) if (it.state === 'new' && it.suggest && !it.blocked) { it.verdict = on ? 'rename' : 'create'; n++; }
  return n;
}
/** Pair a template item with another of the server's items (or none). */
function setPair(guild, plan, kind, t, realId) {
  const list = kind === 'role' ? plan.roles : plan.channels, it = list.find(x => x.t === t);
  if (!it || it.state === 'exact') return false;
  if (!realId) { it.real = null; it.suggest = null; it.verdict = 'create'; it.blocked = null; return true; }
  const ok = kind === 'role' ? roleCandidates(guild).some(r => r.id === realId) : realChannels(guild).some(c => c.id === realId && classOf(c.type) === classOf(it.type));
  if (!ok || list.some(x => x !== it && x.real === realId)) return false;
  it.real = realId; it.suggest = realId; it.verdict = 'rename';
  it.blocked = kind === 'role' ? roleBlock(guild, guild.roles.cache.get(realId)) : channelBlock(guild.channels.cache.get(realId));
  if (it.blocked) it.verdict = 'create';
  return true;
}

/** What is in the server that no kept, renamed or replaced item uses: the things that could be deleted. */
function extras(guild, plan) {
  const claimed = new Set([...plan.roles, ...plan.channels].filter(x => x.real && ['keep', 'update', 'rename', 'replace'].includes(x.verdict) && (x.state === 'exact' || x.suggest)).map(x => x.real));
  const locked = needed(guild);
  const roles = roleCandidates(guild).filter(r => !claimed.has(r.id)).map(r => ({ kind: 'role', id: r.id, name: r.name, members: r.members?.size ?? null, blocked: roleBlock(guild, r), used: usedBy(guild.id, r.id) }));
  const channels = realChannels(guild).filter(c => !claimed.has(c.id)).map(c => ({
    kind: 'channel', id: c.id, name: c.name, type: c.type, lastAt: c.lastMessageId ? idTime(c.lastMessageId) : null, children: c.type === T.GuildCategory ? realChannels(guild).filter(x => x.parentId === c.id).length : 0,
    blocked: channelBlock(c) || (locked.has(c.id) ? 'Discord needs this channel for a Community server' : null), used: usedBy(guild.id, c.id),
  }));
  return { roles, channels };
}
const toggleDelete = (plan, kind, id, on) => {
  const list = kind === 'role' ? plan.del.roles : plan.del.channels, has = list.includes(id);
  if (on && !has) list.push(id); else if (!on && has) list.splice(list.indexOf(id), 1);
};

/** How many of each verdict. "replace" counts both kinds. */
function summary(plan) {
  const s = { create: 0, rename: 0, keep: 0, replace: 0, delete: 0 };
  for (const it of [...plan.roles, ...plan.channels]) {
    if (it.verdict === 'create') s.create++; else if (it.verdict === 'rename') s.rename++; else if (it.verdict === 'keep') s.keep++; else if (it.verdict === 'update' || it.verdict === 'replace') s.replace++;
    if (it.verdict === 'replace') s.create++;   // a replaced item is also made new
  }
  s.delete = plan.del.roles.length + plan.del.channels.length;
  return s;
}

/** Everything that stops the plan before it starts, and what to watch for. Does not change anything. */
function check(guild, plan, now = Date.now()) {
  const me = guild.members.me, blockers = [], warnings = [], blocked = [], waits = [];
  const all = [...plan.roles, ...plan.channels];
  const doing = (it) => ['create', 'rename', 'update', 'replace'].includes(it.verdict);
  const needRoles = plan.roles.some(doing) || plan.del.roles.length, needChannels = plan.channels.some(doing) || plan.del.channels.length;
  if (needRoles && !me?.permissions?.has?.(P.ManageRoles)) blockers.push('I need the **Manage Roles** permission.');
  if (needChannels && !me?.permissions?.has?.(P.ManageChannels)) blockers.push('I need the **Manage Channels** permission.');
  const creates = (list) => list.filter(it => it.verdict === 'create' || it.verdict === 'replace').length;
  const roleCount = guild.roles.cache.size + creates(plan.roles), channelCount = realChannels(guild).length + creates(plan.channels);
  if (roleCount > DISCORD_MAX_ROLES) blockers.push(`That would make ${roleCount} roles at one moment, and Discord allows ${DISCORD_MAX_ROLES}.`);
  if (channelCount > DISCORD_MAX_CHANNELS) blockers.push(`That would make ${channelCount} channels at one moment, and Discord allows ${DISCORD_MAX_CHANNELS}.`);
  for (const it of all) {
    if (!it.blocked) continue;
    if (['rename', 'update', 'replace'].includes(it.verdict)) blocked.push(it);
  }
  const ex = extras(guild, plan);
  for (const id of plan.del.roles) { const e = ex.roles.find(x => x.id === id); if (e?.blocked) blocked.push({ kind: 'role', name: e.name, blocked: e.blocked, verdict: 'delete' }); }
  for (const id of plan.del.channels) { const e = ex.channels.find(x => x.id === id); if (e?.blocked) blocked.push({ kind: 'channel', name: e.name, blocked: e.blocked, verdict: 'delete' }); }
  for (const it of plan.channels.filter(x => x.verdict === 'rename' && x.real)) {
    const ms = waitFor(it.real, now); if (ms > 0) waits.push({ it, until: now + ms, last: lastEditAt(it.real) });
  }
  const strong = plan.roles.filter(x => ['create', 'replace', 'update', 'rename'].includes(x.verdict) && BigInt(x._t?.permissions || 0) & POWERFUL).map(x => x.name);
  if (strong.length) warnings.push(`These roles carry strong permissions: ${strong.join(', ')}. Choose who gets them.`);
  const roleLosers = plan.roles.filter(x => x.verdict === 'replace' && x.real).map(x => guild.roles.cache.get(x.real)).filter(r => r && r.members?.size);
  if (roleLosers.length) warnings.push(`Replacing a role removes it from its members: ${roleLosers.map(r => `${r.name} (${r.members.size})`).join(', ')}. Rename keeps them.`);
  return { blockers, warnings, blocked, waits };
}

// ---------- applying ----------
const running = new Set();

/** The same plan, compared again with the server as it is now. Returns { plan, moved: [text] } */
function refresh(guild, raw, old) {
  const fresh = buildPlan(guild, raw), moved = [];
  const carry = (list, oldList) => {
    for (const it of list) {
      const o = oldList.find(x => x.t === it.t); if (!o) continue;
      if (!verdictsFor(it).includes(o.verdict)) { if (o.verdict !== it.verdict) moved.push(`${it.name} changed in the server, so it is now "${it.verdict}"`); continue; }
      if (it.state === 'new' && o.real !== it.real) {
        const stillThere = o.real && (it.kind === 'role' ? guild.roles.cache.has(o.real) : guild.channels.cache.has(o.real));
        if (stillThere && !list.some(x => x !== it && x.real === o.real)) { it.real = o.real; it.suggest = o.real; } else if (['rename', 'keep', 'replace'].includes(o.verdict)) { moved.push(`${it.name}: the item it was paired with is gone, so it will be created`); continue; }
      }
      it.verdict = o.verdict; it.o = { ...DEFAULT_OPTS(), ...o.o };
    }
  };
  carry(fresh.roles, old.roles); carry(fresh.channels, old.channels);
  const ex = extras(guild, fresh);
  fresh.del = { roles: old.del.roles.filter(id => ex.roles.some(e => e.id === id)), channels: old.del.channels.filter(id => ex.channels.some(e => e.id === id)) };
  const dropped = old.del.roles.length + old.del.channels.length - fresh.del.roles.length - fresh.del.channels.length;
  if (dropped > 0) moved.push(`${dropped} item${dropped === 1 ? '' : 's'} marked for deleting ${dropped === 1 ? 'is' : 'are'} no longer there or in use, so ${dropped === 1 ? 'it' : 'they'} will be left alone`);
  return { plan: fresh, moved };
}

/** Make one channel from a template item. */
async function createChannel(guild, c, parentId, overwrites, reason) {
  return guild.channels.create({
    name: c.name, type: c.type, parent: parentId || undefined, topic: c.topic || undefined, nsfw: c.nsfw, rateLimitPerUser: c.slow || undefined,
    bitrate: c.bitrate || undefined, userLimit: c.limit || undefined, permissionOverwrites: overwrites, reason,
    availableTags: c.type === T.GuildForum && c.tags?.length ? c.tags.map(t => ({ name: t.name, moderated: !!t.moderated, emoji: t.emoji ? { id: null, name: t.emoji } : null })) : undefined,
  });
}

/** The permissions a role is allowed to end up with: the template's, minus what I do not have myself, keeping Administrator as it is. */
function wantedBits(guild, t, role) {
  const me = guild.members.me, admin = !!me?.permissions?.has?.(P.Administrator), mine = me?.permissions?.bitfield ?? 0n;
  let want = BigInt(t.permissions) | (role ? role.permissions.bitfield & P.Administrator : 0n);
  if (!admin) want = (want & mine) | (role ? role.permissions.bitfield & ~mine : 0n);
  return want;
}

/** Change a channel's name (and topic and permissions in the same call) without waiting longer than a moment for Discord's limit. */
async function renameChannel(guild, ch, patch, reason) {
  const wait = waitFor(ch.id);
  if (wait > 0) return { status: 'later', until: Date.now() + wait };
  noteEdit(ch.id, `${patch.name}|${patch.topic ?? ''}`);
  const done = ch.edit({ ...patch, reason });
  const raced = await Promise.race([done.then(() => 'ok', (err) => ({ err })), sleep(RENAME_PATIENCE).then(() => 'slow')]);
  if (raced === 'ok') return { status: 'done' };
  if (raced === 'slow') { done.catch(() => {}); return { status: 'later', until: Date.now() + EDIT_WINDOW, queued: true }; }
  return { status: 'failed', err: raced.err };
}
const why = (err) => (err?.code === 50013 ? 'Discord said I am missing a permission' : err?.code === 30005 ? 'the server is at its role limit' : err?.code === 30013 ? 'the server is at its channel limit' : err?.status === 429 ? 'Discord is rate limiting me' : clip(err?.message || 'Discord refused', 100));

/**
 * Apply the plan. Returns { ok, result: { created, renamed, kept, replaced, deleted }, failed: [{ what, why }], waiting: [...], moved, notes, undoAt }
 * or { ok: false, error }.
 */
async function applyPlan(guild, raw, plan, { by = null, label = 'a template', deletesAllowed = true } = {}) {
  if (running.has(guild.id) || tpl.isRunning(guild.id)) return { ok: false, error: 'A template is already being added to this server. Wait for it to finish.' };
  running.add(guild.id);
  try {
    const { plan: now, moved } = refresh(guild, raw, plan);
    const chk = check(guild, now);
    if (chk.blockers.length) return { ok: false, error: chk.blockers.join(' ') };
    if (!deletesAllowed) {
      const had = now.del.roles.length + now.del.channels.length, swapped = [...now.roles, ...now.channels].filter(x => x.verdict === 'replace');
      for (const x of swapped) x.verdict = 'keep';
      now.del = { roles: [], channels: [] };
      if (had || swapped.length) moved.push('You are not allowed to delete through a template here, so nothing was deleted' + (swapped.length ? ' and what was to be replaced was kept' : ''));
    }
    const reason = `Template "${clip(label, 60)}" added${by?.tag ? ` by ${by.tag}` : ''}`;
    const out = { created: 0, renamed: 0, kept: 0, replaced: 0, deleted: 0 }, failed = [], waiting = [], notes = [];
    const undo = { at: Date.now(), name: clip(label, 60), snap: null, renames: [], changed: [], moved: [], created: { roles: [], channels: [] }, deleted: [], waiting: [] };
    const all = [...now.roles, ...now.channels];
    const alters = all.some(x => ['rename', 'update', 'replace'].includes(x.verdict)) || now.del.roles.length || now.del.channels.length;
    if (alters) {
      try { const s = await snapshots.take(guild, `Before template ${clip(label, 40)}`); const row = await snapshots.list(guild.id, { counts: false }); undo.snap = row[0]?.id ?? null; undo.snapAt = s.at; }
      catch (err) { log('WARN', 'Template: could not save the layout first', { tag: 'TEMPLATES', guild: guild.name, err }); return { ok: false, error: 'I could not save a copy of your layout first, so I changed nothing. Try again in a moment.' }; }
    }
    const fail = (what, err) => { failed.push({ what, why: why(err) }); log('WARN', `Template: ${what}`, { tag: 'TEMPLATES', guild: guild.name, err }); };

    // ---- roles ----
    const roleReal = new Map();   // template role id → the real role id
    for (const it of now.roles) if (it.real && ['keep', 'update', 'rename'].includes(it.verdict) && (it.state === 'exact' || it.suggest)) roleReal.set(it.t, it.real);
    for (const it of now.roles.filter(x => x.verdict === 'keep' && x.real && x.state === 'exact')) out.kept++;
    for (const it of now.roles.filter(x => x.verdict === 'keep' && x.state === 'new' && x.real)) out.kept++;
    for (const it of now.roles.filter(x => x.verdict === 'rename')) {
      const role = guild.roles.cache.get(it.real); if (!role) { fail(`rename ${it.name}`, { message: 'it is gone' }); continue; }
      const patch = { name: it.name };
      if (it.o.look) Object.assign(patch, { colors: { primaryColor: it._t.colour }, hoist: it._t.hoist, mentionable: it._t.mentionable, permissions: wantedBits(guild, it._t, role) });
      const was = { name: role.name, colour: role.color ?? role.colour ?? 0, hoist: role.hoist, mentionable: role.mentionable, permissions: String(role.permissions.bitfield) };
      try { await role.edit({ ...patch, reason }); out.renamed++; undo.renames.push({ k: 'role', id: role.id, from: was.name, to: it.name }); if (it.o.look) undo.changed.push({ k: 'role', id: role.id, was }); }
      catch (err) { fail(`rename ${role.name} to ${it.name}`, err); roleReal.delete(it.t); }
    }
    for (const it of now.roles.filter(x => x.verdict === 'update')) {
      const role = guild.roles.cache.get(it.real); if (!role) continue;
      const was = { name: role.name, colour: role.color ?? role.colour ?? 0, hoist: role.hoist, mentionable: role.mentionable, permissions: String(role.permissions.bitfield) };
      try { await role.edit({ colors: { primaryColor: it._t.colour }, hoist: it._t.hoist, mentionable: it._t.mentionable, permissions: wantedBits(guild, it._t, role), reason }); out.replaced++; undo.changed.push({ k: 'role', id: role.id, was }); }
      catch (err) { fail(`change ${role.name}`, err); }
    }
    // new roles, highest first: Discord puts each new role at the bottom, so this keeps their order
    const madeRoles = now.roles.filter(x => x.verdict === 'create' || x.verdict === 'replace').sort((a, b) => b._t.position - a._t.position);
    for (const it of madeRoles) {
      try {
        const role = await guild.roles.create({ name: it.name, colors: { primaryColor: it._t.colour }, hoist: it._t.hoist, mentionable: it._t.mentionable, permissions: wantedBits(guild, it._t, null), reason });
        roleReal.set(it.t, role.id); undo.created.roles.push(role.id);
        if (it.verdict === 'replace') out.replaced++; else out.created++;
      } catch (err) { fail(`make the role ${it.name}`, err); }
    }
    const roleOf = (id) => (id === '@everyone' ? guild.id : roleReal.get(id) || null);

    // ---- channels: renames, changes, new ones ----
    const chReal = new Map();
    for (const it of now.channels) if (it.real && ['keep', 'update', 'rename'].includes(it.verdict) && (it.state === 'exact' || it.suggest)) chReal.set(it.t, it.real);
    for (const it of now.channels.filter(x => x.verdict === 'keep' && x.real)) out.kept++;
    const overwritesFor = (c) => c.overwrites.map(o => ({ id: roleOf(o.id), type: 0, allow: BigInt(o.allow), deny: BigInt(o.deny) })).filter(o => o.id);
    const roleOverwritesOf = (ch) => [...ch.permissionOverwrites.cache.values()].filter(o => o.type === 0).map(o => ({ id: o.id, type: 0, allow: o.allow.bitfield, deny: o.deny.bitfield }));
    const peopleOf = (ch) => [...ch.permissionOverwrites.cache.values()].filter(o => o.type !== 0).map(o => ({ id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield }));

    for (const it of now.channels.filter(x => x.verdict === 'rename')) {
      const ch = guild.channels.cache.get(it.real); if (!ch) { fail(`rename ${it.name}`, { message: 'it is gone' }); chReal.delete(it.t); continue; }
      const patch = { name: it.name };
      if (it.o.topic === 'template' && it._t.topic && 'topic' in ch) patch.topic = it._t.topic;
      if (it.o.perms === 'template') patch.permissionOverwrites = [...overwritesFor(it._t), ...peopleOf(ch)];
      const from = ch.name;
      if (from === it.name && Object.keys(patch).length === 1) { out.renamed++; continue; }
      const res = await renameChannel(guild, ch, patch, reason);
      if (res.status === 'done') { out.renamed++; undo.renames.push({ k: 'channel', id: ch.id, from, to: it.name }); }
      else if (res.status === 'later') { waiting.push({ kind: 'channel', id: ch.id, from, to: it.name, until: res.until, queued: !!res.queued, patch: { name: it.name, topic: patch.topic ?? undefined } }); undo.waiting.push({ id: ch.id, from, to: it.name, topic: patch.topic ?? null }); }
      else { fail(`rename #${from} to ${it.name}`, res.err); chReal.delete(it.t); }
    }
    for (const it of now.channels.filter(x => x.verdict === 'update')) {
      const ch = guild.channels.cache.get(it.real); if (!ch) continue;
      const patch = {}, c = it._t;
      if (it.differs.includes('topic') && c.topic && 'topic' in ch) patch.topic = c.topic;
      if (it.differs.includes('slowmode') && 'rateLimitPerUser' in ch) patch.rateLimitPerUser = c.slow;
      if (it.differs.includes('who can see it') || it.differs.includes('permissions')) patch.permissionOverwrites = [...overwritesFor(c), ...peopleOf(ch)];
      if (!Object.keys(patch).length && !it.differs.includes('category')) continue;
      try {
        if (Object.keys(patch).length) { if (patch.topic != null) { const w = waitFor(ch.id); if (w > 0) { fail(`change the topic of #${ch.name}`, { message: `Discord limits topic changes, try again after ${Math.ceil(w / 60000)} min` }); delete patch.topic; } else noteEdit(ch.id, `${ch.name}|${patch.topic}`); } await ch.edit({ ...patch, reason }); }
        undo.changed.push({ k: 'channel', id: ch.id }); out.replaced++;
      } catch (err) { fail(`change #${ch.name}`, err); }
    }
    // new channels: categories first, then the rest in their order
    const madeCh = now.channels.filter(x => x.verdict === 'create' || x.verdict === 'replace');
    const catFirst = [...madeCh].sort((a, b) => (classOf(a.type) === 'category' ? 0 : 1) - (classOf(b.type) === 'category' ? 0 : 1) || a._t.position - b._t.position);
    const newBy = new Map();
    const staged = catFirst.map(it => ({ ...it._t, type: it.type, id: it.t, overwrites: overwritesFor(it._t).map(o => ({ ...o, allow: String(o.allow), deny: String(o.deny) })) }));
    giveBotAccess(guild, staged);
    for (const it of catFirst) {
      const c = staged.find(x => x.id === it.t);
      const parent = it.parent ? (chReal.get(it.parent) || newBy.get(it.parent) || null) : null;
      try {
        const ch = await createChannel(guild, { ...it._t, type: it.type }, parent, c.overwrites.map(o => ({ ...o, allow: BigInt(o.allow), deny: BigInt(o.deny) })), reason);
        newBy.set(it.t, ch.id); undo.created.channels.push(ch.id);
        if (it.verdict === 'replace') out.replaced++; else out.created++;
      } catch (err) { fail(`make ${it.type === T.GuildCategory ? 'the category ' : '#'}${it.name}`, err); }
    }
    for (const [t, id] of newBy) chReal.set(t, id);

    // renamed channels move into the template's category when that was ticked
    for (const it of now.channels.filter(x => x.verdict === 'rename' && x.o.move && x.parent && classOf(x.type) !== 'category')) {
      const ch = guild.channels.cache.get(it.real), parent = chReal.get(it.parent); if (!ch || !parent || ch.parentId === parent) continue;
      try { const was = ch.parentId || null; await ch.edit({ parent, lockPermissions: false, reason }); undo.moved.push({ id: ch.id, was }); } catch (err) { fail(`move #${ch.name}`, err); }
    }
    // updated channels that sit in another category move too
    for (const it of now.channels.filter(x => x.verdict === 'update' && x.differs.includes('category') && x.parent)) {
      const ch = guild.channels.cache.get(it.real), parent = chReal.get(it.parent); if (!ch || !parent || ch.parentId === parent) continue;
      try { const was = ch.parentId || null; await ch.edit({ parent, lockPermissions: false, reason }); undo.moved.push({ id: ch.id, was }); } catch (err) { fail(`move #${ch.name}`, err); }
    }

    // ---- deletes, last ----
    const oldOnes = { roles: now.roles.filter(x => x.verdict === 'replace' && x.real).map(x => x.real), channels: now.channels.filter(x => x.verdict === 'replace' && x.real).map(x => x.real) };
    const delChannels = [...new Set([...now.del.channels, ...oldOnes.channels])].map(id => guild.channels.cache.get(id)).filter(Boolean);
    const locked = needed(guild);
    for (const ch of [...delChannels.filter(c => c.type !== T.GuildCategory), ...delChannels.filter(c => c.type === T.GuildCategory)]) {
      if (locked.has(ch.id)) { failed.push({ what: `delete #${ch.name}`, why: 'Discord needs it for a Community server' }); continue; }
      if (channelBlock(ch)) { failed.push({ what: `delete #${ch.name}`, why: channelBlock(ch) }); continue; }
      const rec = { k: 'channel', name: ch.name, type: ch.type };
      try { await ch.delete(reason); undo.deleted.push(rec); out.deleted++; } catch (err) { fail(`delete #${ch.name}`, err); }
    }
    const delRoles = [...new Set([...now.del.roles, ...oldOnes.roles])].map(id => guild.roles.cache.get(id)).filter(Boolean);
    for (const role of delRoles) {
      if (roleBlock(guild, role)) { failed.push({ what: `delete the role ${role.name}`, why: roleBlock(guild, role) }); continue; }
      try { await role.delete(reason); undo.deleted.push({ k: 'role', name: role.name }); out.deleted++; } catch (err) { fail(`delete the role ${role.name}`, err); }
    }
    undo.waiting = waiting.map(w => ({ id: w.id, from: w.from, to: w.to, topic: w.patch.topic ?? null }));
    if (undo.renames.length || undo.changed.length || undo.moved.length || undo.deleted.length || undo.waiting.length || undo.created.roles.length || undo.created.channels.length) setGuildConfig(guild.id, { layoutUndo: undo });
    audit({ action: 'Server template plan applied', actor: by, guild, details: `${clip(label, 60)}: made ${out.created}, renamed ${out.renamed}, changed ${out.replaced}, deleted ${out.deleted}${failed.length ? `, ${failed.length} failed` : ''}` });
    return { ok: true, result: out, failed, waiting, moved, notes, undoAt: undo.at, undoable: !!(undo.renames.length || undo.changed.length || undo.moved.length || undo.deleted.length) };
  } catch (err) {
    if (err instanceof TemplateError) return { ok: false, error: err.message };
    log('ERROR', 'Template plan could not be applied', { tag: 'TEMPLATES', guild: guild.name, err });
    return { ok: false, error: 'Something went wrong while adding it. Check the server, then try again.' };
  } finally { running.delete(guild.id); }
}

// ---------- waiting renames, and undo ----------
const undoOf = (guildId) => { const u = getGuildConfig(guildId).layoutUndo; return u && Date.now() - u.at < UNDO_MS ? u : null; };

/** Rename what Discord's limit held back, as far as the limit allows now. */
async function retryWaiting(guild, { by = null } = {}) {
  const u = undoOf(guild.id); if (!u?.waiting?.length) return { ok: false, error: 'Nothing is waiting.' };
  let done = 0, still = [];
  for (const w of u.waiting) {
    const ch = guild.channels.cache.get(w.id); if (!ch) continue;
    if (ch.name === w.to) { done++; continue; }
    const patch = { name: w.to }; if (w.topic) patch.topic = w.topic;
    const res = await renameChannel(guild, ch, patch, `Template "${u.name}": the rename Discord held back`);
    if (res.status === 'done') { done++; u.renames.push({ k: 'channel', id: ch.id, from: w.from, to: w.to }); } else still.push({ ...w, until: res.until });
  }
  setGuildConfig(guild.id, { layoutUndo: { ...u, waiting: still.map(({ until, ...w }) => w), renames: u.renames } });
  audit({ action: 'Server template renames finished', actor: by, guild, details: `${u.name}: ${done} done, ${still.length} still waiting` });
  return { ok: true, done, still };
}

/** Put the old names back, undo the changes and remake what was deleted (without its messages). Things the plan created stay. */
async function undoLayout(guild, { by = null } = {}) {
  const u = undoOf(guild.id); if (!u) return { ok: false, error: 'There is nothing to undo, or it was too long ago.' };
  if (running.has(guild.id)) return { ok: false, error: 'A template is being added right now. Wait for it to finish.' };
  running.add(guild.id);
  try {
    const out = { names: 0, changed: 0, moved: 0, remade: 0, waiting: 0 }, failed = [], reason = `Undo template "${u.name}"`;
    let snap = null; if (u.snap) snap = await snapshots.get(guild.id, u.snap).catch(() => null);
    for (const r of u.renames || []) {
      const target = r.k === 'role' ? guild.roles.cache.get(r.id) : guild.channels.cache.get(r.id); if (!target) continue;
      if (r.k === 'role') { try { await target.setName(r.from, reason); out.names++; } catch (err) { failed.push({ what: `put back the name ${r.from}`, why: why(err) }); } }
      else { const res = await renameChannel(guild, target, { name: r.from }, reason); if (res.status === 'done') out.names++; else { out.waiting++; failed.push({ what: `put back #${r.from}`, why: `Discord allows 2 name changes per channel every 10 minutes, so wait until <t:${Math.ceil(res.until / 1000)}:t>` }); } }
    }
    if (snap) {
      for (const c of u.changed || []) {
        try {
          if (c.k === 'role') { const role = guild.roles.cache.get(c.id); if (role && c.was) { await role.edit({ name: c.was.name, colors: { primaryColor: c.was.colour }, hoist: c.was.hoist, mentionable: c.was.mentionable, permissions: BigInt(c.was.permissions), reason }); out.changed++; } }
          else { const ch = guild.channels.cache.get(c.id), was = snap.channels.find(x => x.id === c.id); if (ch && was) { const patch = { permissionOverwrites: was.overwrites.filter(o => o.id === guild.id || o.type !== 0 || guild.roles.cache.has(o.id)).map(o => ({ id: o.id, type: o.type, allow: BigInt(o.allow), deny: BigInt(o.deny) })) }; if ('topic' in ch) patch.topic = was.topic || ''; if ('rateLimitPerUser' in ch) patch.rateLimitPerUser = was.slow || 0; if (patch.topic !== undefined && patch.topic !== (ch.topic || '') && waitFor(ch.id) > 0) delete patch.topic; await ch.edit({ ...patch, reason }); out.changed++; } }
        } catch (err) { failed.push({ what: 'change something back', why: why(err) }); }
      }
      for (const m of u.moved || []) { const ch = guild.channels.cache.get(m.id); if (!ch) continue; try { await ch.edit({ parent: m.was || null, lockPermissions: false, reason }); out.moved++; } catch (err) { failed.push({ what: `move #${ch.name} back`, why: why(err) }); } }
      if ((u.deleted || []).length) {
        const gone = { roles: new Set(u.deleted.filter(d => d.k === 'role').map(d => d.name)), channels: new Set(u.deleted.filter(d => d.k === 'channel').map(d => `${d.type}:${d.name}`)) };
        const part = { roles: snap.roles.filter(r => gone.roles.has(r.name)), channels: snap.channels.filter(c => gone.channels.has(`${c.type}:${c.name}`)) };
        // a deleted channel's category may still be there: its id is not, so it is found by name when its parent is missing
        const res = await snapshots.restore(guild, part, { roles: true, channels: true, reason });
        out.remade = res.roles + res.channels; if (res.failed) failed.push({ what: 'remake some deleted items', why: `${res.failed} refused by Discord` });
      }
    } else if ((u.changed || []).length || (u.deleted || []).length || (u.moved || []).length) failed.push({ what: 'put back changed or deleted items', why: 'the saved copy of your layout is no longer kept' });
    setGuildConfig(guild.id, { layoutUndo: undefined });
    audit({ action: 'Server template undone', actor: by, guild, details: u.name });
    return { ok: true, name: u.name, out, failed, created: u.created };
  } catch (err) { log('ERROR', 'Template undo failed', { tag: 'TEMPLATES', guild: guild.name, err }); return { ok: false, error: 'Something went wrong while undoing it.' }; }
  finally { running.delete(guild.id); }
}

// ---------- Discord's own server templates (discord.new) ----------
const DISCORD_CODE = /^\s*(?:https?:\/\/)?(?:(?:www\.)?discord(?:app)?\.(?:com\/template|new)\/)?([\w-]{2,255})\/?\s*$/i;
const codeFrom = (input) => { const m = String(input ?? '').trim().match(DISCORD_CODE); return m ? m[1] : null; };

/** Turn the layout inside a Discord server template into one of ours. Roles and channels only. */
function layoutFromDiscord(serialized) {
  const roles = (serialized?.roles || []).filter(r => !(r.id === 0 || r.id === '0' || /^@everyone$/i.test(r.name)));
  const everyoneIds = new Set((serialized?.roles || []).filter(r => r.id === 0 || r.id === '0' || /^@everyone$/i.test(r.name)).map(r => String(r.id)));
  const rid = new Map(); roles.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).forEach((r, i) => rid.set(String(r.id), `r${i + 1}`));
  const chans = (serialized?.channels || []).filter(c => tpl.KINDS.has(c.type));
  const order = [...chans].sort((a, b) => (a.type === T.GuildCategory ? 0 : 1) - (b.type === T.GuildCategory ? 0 : 1) || (a.position ?? 0) - (b.position ?? 0));
  const cid = new Map(); order.forEach((c, i) => cid.set(String(c.id), `c${i + 1}`));
  return sanitise({
    v: 1,
    roles: roles.map(r => ({ id: rid.get(String(r.id)), name: r.name, colour: r.color ?? 0, hoist: !!r.hoist, mentionable: !!r.mentionable, permissions: String(r.permissions ?? 0), position: r.position ?? 0 })),
    channels: order.map(c => ({
      id: cid.get(String(c.id)), name: c.name, type: c.type, parent: c.parent_id != null ? cid.get(String(c.parent_id)) || null : null, position: c.position ?? 0,
      topic: c.topic || null, nsfw: !!c.nsfw, slow: c.rate_limit_per_user || 0, bitrate: c.bitrate || null, limit: c.user_limit || null,
      overwrites: (c.permission_overwrites || []).filter(o => Number(o.type) === 0).map(o => ({ id: everyoneIds.has(String(o.id)) ? '@everyone' : rid.get(String(o.id)), type: 0, allow: String(o.allow ?? 0), deny: String(o.deny ?? 0) })).filter(o => o.id),
    })),
  });
}

/** Read a discord.new link or code. → { ok, name, description, uses, layout } or { ok: false, error } */
async function readDiscordTemplate(client, input) {
  const code = codeFrom(input);
  if (!code) return { ok: false, error: 'That does not look like a Discord server template link or code.' };
  try {
    const t = await client.fetchGuildTemplate(code);
    const layout = layoutFromDiscord(t.serializedGuild);
    return { ok: true, code: t.code, name: clip(t.name, tpl.NAME_MAX) || 'Discord template', description: clip(t.description, tpl.DESC_MAX) || null, uses: t.usageCount ?? null, layout };
  } catch (err) {
    if (err instanceof TemplateError) return { ok: false, error: err.message === 'That template is empty.' ? 'That Discord server template has no roles or channels I can read.' : err.message };
    if (err?.status === 404 || err?.code === 10057) return { ok: false, error: 'Discord has no server template with that code. It may have been deleted.' };
    log('WARN', 'Could not read a Discord server template', { tag: 'TEMPLATES', err });
    return { ok: false, error: 'I could not read that just now. Check the link and try again.' };
  }
}

const templateLink = (code) => `https://discord.new/${code}`;
/** The Discord server template this server has, if any. */
async function discordTemplateOf(guild) {
  try { const list = await guild.fetchTemplates(); const t = list.first?.() || [...list.values()][0]; return t || null; } catch (err) { if (err?.code === 50013) return null; throw err; }
}
/** Make (or bring up to date) the server's own Discord server template. → { ok, link, created } */
async function makeDiscordTemplate(guild, { name, description = '', by = null } = {}) {
  if (!guild.members.me?.permissions?.has?.(P.ManageGuild)) return { ok: false, error: 'I need the **Manage Server** permission to make a Discord server template.' };
  try {
    const existing = await discordTemplateOf(guild);
    if (existing) { const t = await existing.sync(); audit({ action: 'Discord server template synced', actor: by, guild, details: t.code }); return { ok: true, link: templateLink(t.code), code: t.code, created: false }; }
    const t = await guild.createTemplate(clip(name || guild.name, 100) || 'Server template', clip(description, 120));
    audit({ action: 'Discord server template made', actor: by, guild, details: t.code });
    return { ok: true, link: templateLink(t.code), code: t.code, created: true };
  } catch (err) {
    if (err?.code === 50013) return { ok: false, error: 'Discord says I am missing a permission. I need **Manage Server**.' };
    if (err?.code === 30031) return { ok: false, error: 'This server already has a Discord server template. Remove it in Server Settings, or sync it from here.' };
    log('WARN', 'Could not make a Discord server template', { tag: 'TEMPLATES', guild: guild.name, err });
    return { ok: false, error: 'Discord would not make it just now. Try again in a moment.' };
  }
}
async function removeDiscordTemplate(guild, { by = null } = {}) {
  try {
    const t = await discordTemplateOf(guild); if (!t) return { ok: false, error: 'This server has no Discord server template.' };
    await t.delete(); audit({ action: 'Discord server template removed', actor: by, guild, details: t.code }); return { ok: true };
  } catch (err) { log('WARN', 'Could not remove a Discord server template', { tag: 'TEMPLATES', guild: guild.name, err }); return { ok: false, error: 'Discord would not remove it just now.' }; }
}

module.exports = {
  UNDO_MS, classOf, similarity, noteEdit, waitFor, lastEditAt, usedBy,
  buildPlan, strip, attach, verdictsFor, setVerdict, acceptSuggestions, setPair, extras, toggleDelete, summary, check, refresh, applyPlan, retryWaiting, undoLayout, undoOf,
  codeFrom, layoutFromDiscord, readDiscordTemplate, discordTemplateOf, makeDiscordTemplate, removeDiscordTemplate, templateLink, needed, idTime,
  isRunning: (id) => running.has(String(id)),
  _patience: (ms) => { RENAME_PATIENCE = ms; },
};
