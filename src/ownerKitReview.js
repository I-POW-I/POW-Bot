/**
 * /owner > Support server > 1. Roles and channels: the review before anything is changed.
 *
 * Every role and channel of the kit is compared with what is in the server and sorted:
 *   Matches    already as the kit has it
 *   You edited differs from the kit and was changed by hand since the kit last set it (or the kit never set it)
 *   Untouched  differs from the kit but is exactly as the kit last left it, so only the kit has changed
 *   Missing    not here yet
 *   Renamed    the role or channel the kit made earlier is here under another name
 * Each one gets Keep mine, Use new or Skip. Nothing is changed until Apply, and Apply takes a snapshot first.
 */

const crypto = require('crypto');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ChannelType: T, PermissionsBitField, PermissionFlagsBits: P } = require('discord.js');
const tpl = require('./templates');
const kit = require('./templates/supportKit');
const expiry = require('./expiry');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const BLUE = 0x5865F2, AMBER = 0xFAA61A;
const row = (...c) => new ActionRowBuilder().addComponents(...c.filter(Boolean));
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const clip = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
const PAGE = 25;

const state = (guildId) => getGuildConfig(guildId).supportKit || {};
const saveState = (guildId, patch) => setGuildConfig(guildId, { supportKit: { ...state(guildId), ...patch } });

/** The switches for this step. Saved, so they stay as they were set. */
const options = (guildId) => {
  const s = state(guildId);
  return { memberAccess: s.memberAccess !== false, additive: s.additive === true, order: s.order !== false };
};

const STATUS = {
  matches: 'Matches', edited: 'You edited', untouched: 'Kit changed', missing: 'Missing', renamed: 'Renamed', locked: 'Out of reach',
};
const DEFAULT = { matches: 'new', edited: 'mine', untouched: 'new', missing: 'new', renamed: 'mine', locked: 'skip' };
const CHOICE = { mine: 'keep mine', new: 'use new', skip: 'skip' };
const CHOICE_MISSING = { new: 'add it', skip: 'do not add' };
const choiceName = (it, c) => (it.status === 'missing' ? CHOICE_MISSING[c] : CHOICE[c]);

// ── What each choice is for this session ─────────────────────────────────────

const sessions = new Map();
expiry.track('ownerKit.review', sessions, { stale: expiry.olderThan(30 * 60_000) });
const session = (guildId) => {
  let s = sessions.get(guildId);
  if (!s) { s = { at: Date.now(), over: new Map(), page: 0 }; sessions.set(guildId, s); }
  s.at = Date.now();
  return s;
};
// A role the kit only ever adds to (Member) is put right by default: that takes nothing away from what the owner set.
const defaultOf = (it) => (it.kind === 'role' && it.status === 'edited' && kit.ADDITIVE.includes(it.name) ? 'new' : DEFAULT[it.status]);
const choiceOf = (s, it) => (it.status === 'matches' || it.status === 'locked' ? DEFAULT[it.status] : s.over.get(it.key) ?? defaultOf(it));

// ── Comparing ────────────────────────────────────────────────────────────────

const fp = (o) => crypto.createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 12);
const words = (bits) => new PermissionsBitField(bits).toArray().map(n => n.replace(/([a-z])([A-Z])/g, '$1 $2')).join(', ');
const roleLabel = (guild, id) => (id === guild.id ? '@everyone' : guild.roles.cache.get(id)?.name || 'a role');

/**
 * Every role and channel of the kit with how it compares. Nothing is changed.
 * → { items[], plan, layout } (items are in the kit's order: roles, then channels)
 */
function compare(guild) {
  const opt = options(guild.id), applied = state(guild.id).applied || {};
  const layout = kit.layout({ memberAccess: opt.memberAccess });
  const plan = tpl.prepare(guild, layout);
  const me = guild.members.me, admin = !!me?.permissions?.has?.(P.Administrator), mine = me?.permissions?.bitfield ?? 0n;
  const items = [];

  for (const r of plan.snap.roles) {
    const key = `r:${r.name}`, it = { idx: items.length, key, kind: 'role', name: r.name, label: `Role ${r.name}`, diffs: [], status: 'missing', real: null };
    items.push(it);
    const role = r.have ? guild.roles.cache.get(r.id) : null;
    if (!role) {
      const old = applied.ids?.[key] && guild.roles.cache.get(applied.ids[key]);
      if (old && !old.managed && old.name !== r.name) { it.status = 'renamed'; it.real = old.id; it.was = old.name; it.diffs.push(`Now called **${old.name}**.`); }
      continue;
    }
    it.real = role.id;
    if (role.managed || !role.editable) { it.status = 'locked'; it.diffs.push('This role is above mine or made by an app, so I cannot change it.'); continue; }
    const adds = opt.additive || kit.ADDITIVE.includes(r.name);
    const cur = { p: role.permissions.bitfield, c: role.color ?? role.colour, h: !!role.hoist, m: !!role.mentionable };
    let wp = BigInt(r.permissions) | (cur.p & P.Administrator);
    if (adds) wp |= cur.p;
    if (!admin) wp = (wp & mine) | (cur.p & ~mine);
    const want = adds ? { ...cur, p: wp } : { p: wp, c: r.colour, h: !!r.hoist, m: !!r.mentionable };
    if (want.p & ~cur.p) it.diffs.push(`Needs: ${words(want.p & ~cur.p)}.`);
    if (cur.p & ~want.p) it.diffs.push(`Has more than the kit: ${words(cur.p & ~want.p)}.`);
    if (want.c !== cur.c) it.diffs.push('Colour is different.');
    if (want.h !== cur.h) it.diffs.push(`Shown separately: ${cur.h ? 'yes' : 'no'}, the kit has ${want.h ? 'yes' : 'no'}.`);
    if (want.m !== cur.m) it.diffs.push(`Anyone can mention it: ${cur.m ? 'yes' : 'no'}, the kit has ${want.m ? 'yes' : 'no'}.`);
    it.curFp = fp({ p: String(cur.p), c: cur.c, h: cur.h, m: cur.m });
    it.status = !it.diffs.length ? 'matches' : applied.fp?.[key] === it.curFp ? 'untouched' : 'edited';
  }

  for (const c of plan.snap.channels) {
    const key = `c:${c.type}:${c.name}`, isCat = c.type === T.GuildCategory;
    const it = { idx: items.length, key, kind: 'channel', type: c.type, name: c.name, label: `${isCat ? 'Category' : 'Channel'} ${c.name}`, diffs: [], status: 'missing', real: null, cat: isCat, parentName: plan.snap.channels.find(x => x.id === c.parent)?.name };
    items.push(it);
    const ch = c.have ? guild.channels.cache.get(c.id) : null;
    const wanted = c.overwrites.filter(o => o.id === guild.id || guild.roles.cache.has(o.id)).map(o => ({ id: o.id, type: 0, allow: BigInt(o.allow), deny: BigInt(o.deny) }));
    if (!ch) {
      const old = applied.ids?.[key] && guild.channels.cache.get(applied.ids[key]);
      if (old && old.type === c.type && old.name !== c.name) { it.status = 'renamed'; it.real = old.id; it.was = old.name; it.diffs.push(`Now called **${old.name}**.`); }
      continue;
    }
    it.real = ch.id;
    if (!ch.manageable) { it.status = 'locked'; it.diffs.push('I cannot manage this channel (it is hidden from me, or I lack Manage Channels).'); continue; }
    const nowRoles = [...ch.permissionOverwrites.cache.values()].filter(o => o.type === 0);
    const finalOw = opt.additive ? tpl.mergeOverwrites(nowRoles, wanted) : wanted;
    const curOw = nowRoles.map(o => ({ id: o.id, allow: o.allow.bitfield, deny: o.deny.bitfield }));
    const parentWant = opt.additive || isCat || !c.parent || !guild.channels.cache.has(c.parent) ? (ch.parentId || '') : c.parent;
    const topicWant = c.topic && 'topic' in ch && (!opt.additive || !ch.topic) ? c.topic : ch.topic || '';
    if (topicWant !== (ch.topic || '')) it.diffs.push('The topic is different.');
    if (parentWant !== (ch.parentId || '')) it.diffs.push('It sits in another category.');
    for (const w of finalOw) {
      const o = curOw.find(x => x.id === w.id), who = roleLabel(guild, w.id);
      if (!o) it.diffs.push(`${who}: not set here, the kit sets it.`);
      else if (o.allow !== w.allow || o.deny !== w.deny) {
        const add = w.allow & ~o.allow, drop = o.allow & ~w.allow;
        it.diffs.push(`${who}: ${add ? `needs ${words(add)}` : ''}${add && drop ? '; ' : ''}${drop ? `has extra ${words(drop)}` : ''}${!add && !drop ? 'a deny differs' : ''}.`);
      }
    }
    for (const o of curOw) if (!finalOw.some(w => w.id === o.id)) it.diffs.push(`${roleLabel(guild, o.id)}: set here but not in the kit, and it would be removed.`);
    const curFp = fp({ t: ch.topic || '', pa: ch.parentId || '', ow: curOw.map(o => `${o.id}:${o.allow}:${o.deny}`).sort() });
    it.curFp = curFp;
    it.status = !it.diffs.length ? 'matches' : applied.fp?.[key] === curFp ? 'untouched' : 'edited';
  }
  return { items, plan, layout };
}

const decisions = (items) => items.filter(i => ['edited', 'untouched', 'renamed', 'missing'].includes(i.status));
const count = (items) => { const n = {}; for (const i of items) n[i.status] = (n[i.status] || 0) + 1; return n; };

// ── Views ────────────────────────────────────────────────────────────────────

const mark = (opt) => `${opt ? 'On' : 'Off'}`;

function viewReview(guild, note) {
  const s = session(guild.id), opt = options(guild.id);
  let cmp;
  try { cmp = compare(guild); } catch (err) { return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Roles and channels').setDescription(`⚠️ ${err.message}`)], components: [row(btn('owner:kit_home', 'Back'))] }; }
  const { items, plan } = cmp, n = count(items), dec = decisions(items);
  const pages = Math.max(1, Math.ceil(dec.length / PAGE));
  s.page = Math.min(s.page, pages - 1);
  const lines = dec.slice(0, 40).map(i => `• **${clip(i.name, 40)}** · ${STATUS[i.status]} → ${choiceName(i, choiceOf(s, i))}`);
  const text = [
    note,
    plan.blockers.length ? plan.blockers.map(b => `⚠️ ${b}`).join('\n') : null,
    `**Matches** ${n.matches || 0} · **You edited** ${n.edited || 0} · **Kit changed, you did not** ${n.untouched || 0} · **Missing** ${n.missing || 0} · **Renamed** ${n.renamed || 0}${n.locked ? ` · **Out of reach** ${n.locked}` : ''}`,
    'Nothing is changed until you press **Apply**, and a snapshot is taken first. Nothing is ever deleted here.',
    n.edited && opt.memberAccess && !opt.additive && items.some(i => i.kind === 'channel' && i.diffs.some(d => /not set here/.test(d))) ? 'Tip: to give the Member role its access everywhere without touching anything else, turn **Only add** on and press **Use new for all**.' : null,
    opt.additive ? '**Only add** is on: permissions are added to what is there, nothing is taken away, topics are set only when empty and nothing is moved.' : null,
    dec.length ? lines.join('\n') + (dec.length > 40 ? `\n…and ${dec.length - 40} more in the list below.` : '') : 'Everything already matches. There is nothing to decide.',
    plan.notes.length ? plan.notes.map(x => `• ${x}`).join('\n') : null,
  ].filter(Boolean).join('\n\n');
  const menu = dec.length ? new StringSelectMenuBuilder().setCustomId('owner:kit_rv_pick').setPlaceholder(`Open one to see what differs${pages > 1 ? ` (page ${s.page + 1} of ${pages})` : ''}…`)
    .addOptions(dec.slice(s.page * PAGE, (s.page + 1) * PAGE).map(i => ({ label: clip(i.label, 100), value: String(i.idx), description: clip(`${STATUS[i.status]} · ${choiceName(i, choiceOf(s, i))}`, 100) }))) : null;
  const rows = [
    menu && row(menu),
    row(btn('owner:kit_rv_all:mine', 'Keep all mine'), btn('owner:kit_rv_all:untouched', 'Use new for untouched only'), btn('owner:kit_rv_all:new', 'Use new for all'), btn('owner:kit_rv_plan', 'Preview all', ButtonStyle.Primary)),
    row(btn('owner:kit_rv_opt:additive', `Only add: ${mark(opt.additive)}`), btn('owner:kit_rv_opt:memberAccess', `Member access: ${mark(opt.memberAccess)}`), btn('owner:kit_rv_opt:order', `Order: ${opt.additive ? 'unchanged' : mark(opt.order)}`, ButtonStyle.Secondary, opt.additive)),
    row(btn('owner:kit_rv_prev', 'Previous page', ButtonStyle.Secondary, s.page <= 0), btn('owner:kit_rv_next', 'Next page', ButtonStyle.Secondary, s.page >= pages - 1), btn('owner:kit_rv_apply', 'Apply', ButtonStyle.Success, !!plan.blockers.length), btn('owner:kit_home', 'Back')),
  ].filter(Boolean);
  return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle('1. Roles and channels').setDescription(text.slice(0, 4000))], components: rows };
}

function viewItem(guild, idx, note) {
  const s = session(guild.id), { items } = compare(guild), it = items[idx];
  if (!it) return viewReview(guild, 'That one is no longer in the list.');
  const c = choiceOf(s, it), missing = it.status === 'missing', renamed = it.status === 'renamed';
  const text = [note, `**${it.label}** · ${STATUS[it.status]}`,
    it.diffs.length ? it.diffs.slice(0, 12).map(d => `• ${d}`).join('\n') + (it.diffs.length > 12 ? `\n• …and ${it.diffs.length - 12} more` : '') : 'It matches the kit.',
    missing ? 'It is not here yet. **Add it** makes it. **Do not add** leaves it out.'
      : renamed ? `**Keep mine** leaves **${it.was}** as it is and does not make a second one. **Use new** renames it back to **${it.name}** and puts it right.`
        : '**Keep mine** leaves it exactly as it is. **Use new** puts it right to match the kit. **Skip** leaves it as it is this time without remembering.',
    `Now: **${choiceName(it, c)}**`].filter(Boolean).join('\n\n');
  const pick = (v, label, style) => btn(`owner:kit_rv_set:${idx}:${v}`, label, c === v ? ButtonStyle.Success : style, false);
  return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle(clip(it.label, 100)).setDescription(text.slice(0, 4000))],
    components: [row(
      missing ? pick('new', 'Add it', ButtonStyle.Secondary) : pick('mine', 'Keep mine', ButtonStyle.Secondary),
      missing ? null : pick('new', 'Use new', ButtonStyle.Secondary),
      pick('skip', missing ? 'Do not add' : 'Skip', ButtonStyle.Secondary),
      btn('owner:kit_build', 'Back to the list'))] };
}

/** What Apply would do, item by item. */
function planOf(guild) {
  const s = session(guild.id), { items, plan } = compare(guild), skippedCats = new Set();
  const out = { add: [], right: [], rename: [], keep: [], leave: [], blocked: plan.blockers };
  for (const i of items) if (i.status === 'missing' && i.cat && choiceOf(s, i) === 'skip') skippedCats.add(i.name);
  for (const i of items) {
    const c = choiceOf(s, i);
    if (i.status === 'matches' || i.status === 'locked') continue;
    if (i.status === 'missing') { (c === 'new' && !skippedCats.has(i.parentName) ? out.add : out.leave).push(i); continue; }
    if (c === 'new') (i.status === 'renamed' ? out.rename : out.right).push(i);
    else out.keep.push(i);
  }
  return { ...out, items };
}

function viewPlan(guild) {
  const p = planOf(guild), opt = options(guild.id);
  const list = (a) => (a.length ? a.slice(0, 25).map(i => `• ${i.label}`).join('\n') + (a.length > 25 ? `\n…and ${a.length - 25} more` : '') : '*none*');
  const text = [
    `**Will be added** (${p.add.length})\n${list(p.add)}`,
    `**Will be put right** (${p.right.length})${opt.additive ? ' · only adding what is missing' : ''}\n${list(p.right)}`,
    p.rename.length ? `**Will be renamed back** (${p.rename.length})\n${list(p.rename)}` : null,
    `**Left exactly as it is** (${p.keep.length + p.leave.length})\n${list([...p.keep, ...p.leave])}`,
    opt.memberAccess ? 'The **Member** role gets what it needs to take part: to see the channels, read, write and join voice where the kit has them open. Anything it already has stays.' : null,
  ].filter(Boolean).join('\n\n');
  return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Preview: what Apply will do').setDescription(text.slice(0, 4000))],
    components: [row(btn('owner:kit_build', 'Back to the list'), btn('owner:kit_rv_apply', 'Apply', ButtonStyle.Success, !!p.blocked.length))] };
}

// ── Applying ─────────────────────────────────────────────────────────────────

async function apply(guild, by) {
  const s = session(guild.id), opt = options(guild.id);
  const { items, layout } = compare(guild);
  const skip = new Set(), skippedCats = new Set(), drop = { roles: new Set(), channels: new Set() };
  const renameBack = [];
  // categories that are not added take their new channels with them
  for (const i of items) if (i.cat && i.status === 'missing' && choiceOf(s, i) === 'skip') skippedCats.add(i.name);
  for (const i of items) {
    const c = choiceOf(s, i);
    if (i.status === 'missing') {
      if (c === 'skip' || skippedCats.has(i.parentName)) (i.kind === 'role' ? drop.roles : drop.channels).add(i.key);
    } else if (i.status === 'renamed') {
      if (c === 'new') renameBack.push(i); else { i.useName = i.was; skip.add(i.real); }
    } else if ((i.status === 'edited' || i.status === 'untouched') && c !== 'new') skip.add(i.real);
  }
  // a kept renamed role or channel keeps its own name, so it is matched and no second one is made
  const mine = {};
  for (const i of items) if (i.status === 'renamed' && i.useName) mine[i.key] = i.useName;
  const reason = 'POW-Bot support server kit: roles and channels';
  await require('./snapshots').take(guild, 'Before support server build').catch(err => log('WARN', 'Support kit: no snapshot', { tag: 'KIT', err }));
  const notes = [];
  for (const i of renameBack) {
    const e = i.kind === 'role' ? guild.roles.cache.get(i.real) : guild.channels.cache.get(i.real);
    try { await e.setName(i.name, reason); } catch (err) { notes.push(`Could not rename ${i.was} back (${clip(err.message || 'refused', 60)}).`); skip.add(i.real); mine[i.key] = i.was; }
  }
  const final = {
    ...layout,
    roles: layout.roles.filter(r => !drop.roles.has(`r:${r.name}`)).map(r => (mine[`r:${r.name}`] ? { ...r, name: mine[`r:${r.name}`] } : r)),
    channels: layout.channels.filter(c => !drop.channels.has(`c:${c.type}:${c.name}`)).map(c => (mine[`c:${c.type}:${c.name}`] ? { ...c, name: mine[`c:${c.type}:${c.name}`] } : c)),
  };
  const res = await tpl.apply(guild, final, { by, label: 'POW-Bot support server', sync: true, order: opt.order && !opt.additive, skip, additive: opt.additive, keepRoles: new Set(kit.ADDITIVE) });
  if (!res.ok) return viewReview(guild, `⚠️ ${res.error}`);

  // remember what the kit left, so next time "kit changed, you did not" can be told from "you edited"
  // (in Only add mode what is left over is kept on purpose, so the stored fingerprints stay as they were)
  const old = state(guild.id).applied || {}, fpMap = { ...(old.fp || {}) }, ids = { ...(old.ids || {}) };
  for (const i of compare(guild).items) {
    if (i.real) ids[i.key] = i.real;
    else if (mine[i.key] === undefined) delete ids[i.key];
    if (opt.additive) continue;
    if (i.status === 'matches' && i.curFp) fpMap[i.key] = i.curFp; else delete fpMap[i.key];
  }
  saveState(guild.id, { applied: { fp: fpMap, ids, at: Date.now() } });
  s.over.clear();
  const m = res.made;
  audit({ action: 'Support server built', actor: by, guild, details: `${m.roles} roles and ${m.channels} channels added, ${m.changed || 0} put right, ${skip.size} left as they were${m.failed ? `, ${m.failed} failed` : ''}` });
  return viewReview(guild, [`Done: ${m.roles} role${m.roles === 1 ? '' : 's'} and ${m.channels} channel${m.channels === 1 ? '' : 's'} added, ${m.changed || 0} put right, ${skip.size} left as they were${m.failed ? `, **${m.failed}** could not be changed (see the bot's log)` : ''}. A snapshot was taken first.`, ...notes, ...(m.notes || [])].join('\n'));
}

// ── Buttons ──────────────────────────────────────────────────────────────────

/** Handles the kit_rv_* buttons and select. Returns true when it did. */
async function handle(interaction, action, a, b) {
  const guild = interaction.guild, by = interaction.user, s = session(guild.id);
  const go = async (view) => { if (interaction.deferred || interaction.replied) await interaction.editReply(view); else await interaction.update(view); return true; };
  switch (action) {
    case 'kit_build': return go(viewReview(guild));
    case 'kit_rv_pick': return go(viewItem(guild, Number(interaction.values[0])));
    case 'kit_rv_set': {
      const { items } = compare(guild), it = items[Number(a)];
      if (!it || !['new', 'mine', 'skip'].includes(b) || (b === 'mine' && it.status === 'missing')) return go(viewReview(guild, 'That choice is not available for it.'));
      s.over.set(it.key, b);
      return go(viewItem(guild, it.idx));
    }
    case 'kit_rv_all': {
      const { items } = compare(guild);
      for (const i of decisions(items)) {
        if (a === 'mine') { if (i.status !== 'missing') s.over.set(i.key, 'mine'); }
        else if (a === 'new') s.over.set(i.key, 'new');
        else if (a === 'untouched') { if (i.status === 'untouched') s.over.set(i.key, 'new'); else if (i.status !== 'missing') s.over.set(i.key, 'mine'); }
      }
      return go(viewReview(guild, a === 'mine' ? 'Everything that is here stays as it is. Missing ones will still be added.' : a === 'new' ? 'Everything will be put right to match the kit.' : 'Only what you have not touched will be put right. Everything you edited stays.'));
    }
    case 'kit_rv_opt': {
      if (!['additive', 'memberAccess', 'order'].includes(a)) return false;
      const cur = options(guild.id);
      saveState(guild.id, { [a]: !cur[a] });
      return go(viewReview(guild, a === 'additive' && !cur.additive ? 'Only add is on. Nothing is taken away, and the order and categories stay as they are.' : undefined));
    }
    case 'kit_rv_prev': s.page = Math.max(0, s.page - 1); return go(viewReview(guild));
    case 'kit_rv_next': s.page += 1; return go(viewReview(guild));
    case 'kit_rv_plan': return go(viewPlan(guild));
    case 'kit_rv_apply': await interaction.deferUpdate(); return go(await apply(guild, by));
    default: return false;
  }
}

module.exports = { handle, viewReview, compare, options, _planOf: planOf, _apply: apply, _session: session, STATUS };
