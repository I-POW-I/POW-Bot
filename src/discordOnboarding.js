/**
 * Discord's own onboarding (Server Settings > Onboarding): read it, change a working copy, write it back.
 *
 * The bot used to have a "Get started" message of its own. It is gone: "onboarding" only ever means Discord's.
 * /setup > Discord Onboarding (src/setupOnboarding.js) is a front end for it.
 *
 *   read(guild)               what Discord has right now, as a plain model, or { ok: false, error }
 *   open / save / restore     the working copy a person edits, saving it, and putting back what was there before
 *   check(guild, model)       Discord's rule for switching it on (7 default channels, 5 of them open to @everyone)
 *   problems(guild, model)    what stops a save (an answer that gives nothing, a question with no answers)
 *   summaryLine(guild)        one read-only line for other pages (Auto roles, the home checklist)
 *   the edit helpers          addQuestion, addAnswer, setRoles ... all work on the model and never touch Discord
 *
 * The write is Discord's `PUT /guilds/{id}/onboarding` (guild.editOnboarding). It needs Manage Server and Manage Roles.
 * A model is: { enabled, mode, defaultChannelIds, prompts: [{ id, title, singleSelect, required, inOnboarding, type,
 *   options: [{ id, title, description, emoji, roleIds, channelIds }] }] }. Ids that are not all digits are new and
 *   are never sent to Discord.
 *
 * Old "Get started" buttons that are still posted in some servers answer with a short note (handleInteraction).
 */

const { ChannelType, PermissionFlagsBits, MessageFlags } = require('discord.js');
const expiry = require('./expiry');
const guard = require('./roleGuard');

const NEED_CHANNELS = 7, NEED_OPEN = 5;
const MAX_QUESTIONS = 15, MAX_ANSWERS = 25, MAX_FIELD_ITEMS = 25;
const TITLE_MAX = 100, ANSWER_MAX = 50, DESC_MAX = 100;
const DEFAULT_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia].filter(t => t !== undefined);
const ANSWER_TYPES = [...DEFAULT_TYPES, ChannelType.GuildVoice, ChannelType.GuildStageVoice];

const WORKING_MS = 30 * 60_000, UNDO_MS = 60 * 60_000, SEEN_MS = 2 * 60_000;
const drafts = expiry.track('discordOnboarding.drafts', new Map(), { stale: expiry.olderThan(WORKING_MS) });
const undos = expiry.track('discordOnboarding.undo', new Map(), { stale: expiry.olderThan(UNDO_MS) });
const seen = expiry.track('discordOnboarding.seen', new Map(), { stale: expiry.olderThan(SEEN_MS * 5) });

let seq = 0;
const freshId = () => `n${++seq}`;
const isFresh = (id) => !/^\d+$/.test(String(id));
const clone = (m) => JSON.parse(JSON.stringify(m));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ── reading ──────────────────────────────────────────────────────────────────────────────────────────

function emojiOf(e) {
  if (!e || (!e.id && !e.name)) return null;
  return e.id ? { id: e.id, name: e.name || null, animated: !!e.animated } : e.name;
}
const showEmoji = (e) => !e ? '' : typeof e === 'string' ? e : `<${e.animated ? 'a' : ''}:${e.name || '_'}:${e.id}>`;

function fromApi(o) {
  return {
    enabled: !!o.enabled, mode: o.mode,
    defaultChannelIds: [...o.defaultChannels.keys()],
    prompts: [...o.prompts.values()].map(p => ({
      id: p.id, title: p.title, singleSelect: !!p.singleSelect, required: !!p.required, inOnboarding: p.inOnboarding !== false, type: p.type,
      options: [...p.options.values()].map(x => ({ id: x.id, title: x.title, description: x.description || '', emoji: emojiOf(x.emoji), roleIds: [...x.roles.keys()], channelIds: [...x.channels.keys()] })),
    })),
  };
}

const hasPerms = (guild) => { const p = guild.members?.me?.permissions; return !!p && p.has(PermissionFlagsBits.ManageGuild) && p.has(PermissionFlagsBits.ManageRoles); };
const NEEDS_PERMS = 'Discord only lets me see and change onboarding with **Manage Server** and **Manage Roles**. Give my role both in Server Settings > Roles.';

function explain(err) {
  const code = err?.code;
  if (code === 50013 || code === 50001 || err?.status === 403) return NEEDS_PERMS;
  if (code === 10004 || err?.status === 404) return 'Discord does not have onboarding for this server. Onboarding belongs to Community servers: switch Community on in Server Settings > Enable Community, then try again.';
  const text = String(err?.message || err || 'unknown error').replace(/\s+/g, ' ').trim();
  return `Discord said: ${text.slice(0, 400)}`;
}

async function read(guild) {
  if (!hasPerms(guild)) return { ok: false, error: NEEDS_PERMS };
  try {
    const model = fromApi(await guild.fetchOnboarding());
    remember(guild, model);
    return { ok: true, model };
  } catch (err) { return { ok: false, error: explain(err) }; }
}

function remember(guild, model) {
  seen.set(guild.id, { at: Date.now(), enabled: model.enabled, channels: model.defaultChannelIds.length, questions: model.prompts.length });
}

/** One line about what Discord's onboarding is doing, for other pages. Uses the last read when it is under two minutes old. */
async function summaryLine(guild) {
  let s = seen.get(guild.id);
  if (!s || Date.now() - s.at > SEEN_MS) { await read(guild); s = seen.get(guild.id); }
  if (!s) return { ok: false, line: 'I cannot read Discord\'s onboarding right now. Look at Server Settings > Onboarding.' };
  return { ok: true, enabled: s.enabled, line: `Discord's onboarding **${s.enabled ? 'On' : 'Off'}** · ${plural(s.channels, 'default channel')} · ${plural(s.questions, 'question')}. Change it in /setup > Discord Onboarding, or in Server Settings > Onboarding.` };
}
/** The last read, without asking Discord (for screens that cannot wait). */
const lastSeen = (guild) => seen.get(guild.id) || null;

// ── Discord's rule for switching it on ───────────────────────────────────────────────────────────────

const writable = (guild, ch) => !!ch && [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia].includes(ch.type)
  && !!ch.permissionsFor?.(guild.roles.everyone)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]);

function check(guild, model) {
  const ids = model.defaultChannelIds.filter(id => guild.channels.cache.has(id));
  const open = ids.filter(id => writable(guild, guild.channels.cache.get(id))).length;
  const moreChannels = Math.max(0, NEED_CHANNELS - ids.length), moreOpen = Math.max(0, NEED_OPEN - open);
  const asks = [];
  if (moreChannels) asks.push(`add ${plural(moreChannels, 'more channel')}`);
  if (moreOpen) asks.push(`${moreOpen === 1 ? 'one more has' : `${moreOpen} more have`} to let @everyone send messages`);
  return {
    have: ids.length, open, ok: !moreChannels && !moreOpen,
    text: `Discord needs at least ${NEED_CHANNELS} default channels, and ${NEED_OPEN} of them must let @everyone send messages.${asks.length ? ` Right now you have ${ids.length}, with ${open} open to everyone: ${asks.join(' and ')}.` : ''}`,
  };
}

/** What stops a save. */
function problems(guild, model) {
  const out = [];
  if (model.prompts.length > MAX_QUESTIONS) out.push(`Discord allows ${MAX_QUESTIONS} questions at most.`);
  model.prompts.forEach((p, i) => {
    const q = p.title.trim() ? `“${p.title.trim().slice(0, 40)}”` : `Question ${i + 1}`;
    if (!p.title.trim()) out.push(`${q} needs a title.`);
    if (!p.options.length) out.push(`${q} needs at least one answer.`);
    for (const o of p.options) {
      if (!o.title.trim()) out.push(`${q} has an answer without a title.`);
      else if (!o.roleIds.length && !o.channelIds.length) out.push(`${q}: the answer “${o.title.trim().slice(0, 30)}” gives no role and adds no channel. Discord wants at least one of them.`);
    }
  });
  if (model.enabled) { const c = check(guild, model); if (!c.ok) out.push(c.text); }
  return out;
}

// ── the working copy ─────────────────────────────────────────────────────────────────────────────────

const keyOf = (guild, user) => `${guild.id}:${user.id}`;

/** The person's working copy, started from what Discord has now. `fresh` throws any earlier copy away. */
async function open(guild, user, { fresh = false } = {}) {
  const k = keyOf(guild, user), had = drafts.get(k);
  if (had && !fresh) { had.at = Date.now(); return { ok: true, draft: had }; }
  const r = await read(guild);
  if (!r.ok) { drafts.delete(k); return r; }
  const draft = { at: Date.now(), base: r.model, work: clone(r.model) };
  drafts.set(k, draft);
  return { ok: true, draft };
}
const draftOf = (guild, user) => { const d = drafts.get(keyOf(guild, user)); if (d) d.at = Date.now(); return d || null; };
const dirty = (d) => !same(d.base, d.work);
const drop = (guild, user) => drafts.delete(keyOf(guild, user));

function toApi(model) {
  return {
    prompts: model.prompts.map(p => ({
      id: isFresh(p.id) ? undefined : p.id, title: p.title.trim(), singleSelect: !!p.singleSelect, required: !!p.required, inOnboarding: p.inOnboarding !== false, type: p.type ?? 0,
      options: p.options.map(o => ({ id: isFresh(o.id) ? undefined : o.id, title: o.title.trim(), description: o.description?.trim() || null, emoji: o.emoji || null, roles: o.roleIds, channels: o.channelIds })),
    })),
    defaultChannels: model.defaultChannelIds, enabled: !!model.enabled, mode: model.mode,
  };
}

async function write(guild, model, reason) {
  if (!hasPerms(guild)) return { ok: false, error: NEEDS_PERMS };
  try {
    const out = fromApi(await guild.editOnboarding({ ...toApi(model), reason }));
    remember(guild, out);
    return { ok: true, model: out };
  } catch (err) { return { ok: false, error: explain(err) }; }
}

/** A short line on what differs between what Discord had and the working copy (for the audit log and the screen). */
function diffText(a, b) {
  const out = [];
  if (a.enabled !== b.enabled) out.push(b.enabled ? 'turned on' : 'turned off');
  if (!same([...a.defaultChannelIds].sort(), [...b.defaultChannelIds].sort())) out.push(`default channels ${a.defaultChannelIds.length} to ${b.defaultChannelIds.length}`);
  const was = new Map(a.prompts.map(p => [p.id, p])), now = new Set(b.prompts.map(p => p.id));
  const added = b.prompts.filter(p => !was.has(p.id)).length, removed = a.prompts.filter(p => !now.has(p.id)).length;
  const edited = b.prompts.filter(p => was.has(p.id) && !same(was.get(p.id), p)).length;
  if (added) out.push(`${plural(added, 'question')} added`);
  if (removed) out.push(`${plural(removed, 'question')} removed`);
  if (edited) out.push(`${plural(edited, 'question')} changed`);
  if (!added && !removed && !edited && !same(a.prompts.map(p => p.id), b.prompts.map(p => p.id))) out.push('questions reordered');
  return out.join(', ');
}

/** Save the working copy. Refuses if Discord's onboarding changed since it was opened, so nobody's edit is lost. */
async function save(guild, user, reason) {
  const d = draftOf(guild, user);
  if (!d) return { ok: false, error: 'This page was open for too long. Press Refresh and start again.' };
  const bad = problems(guild, d.work);
  if (bad.length) return { ok: false, error: bad[0], problems: bad };
  const live = await read(guild);
  if (!live.ok) return live;
  if (!same(live.model, d.base)) return { ok: false, stale: true, error: 'Discord\'s onboarding was changed somewhere else since you opened this page. Press **Refresh** to see the new version, then make your changes again.' };
  const r = await write(guild, d.work, reason);
  if (!r.ok) return r;
  const what = diffText(d.base, d.work);
  undos.set(guild.id, { at: Date.now(), model: d.base, by: user.id });
  d.base = r.model; d.work = clone(r.model); d.at = Date.now();
  return { ok: true, what: what || 'no changes' };
}

const undoOf = (guild) => undos.get(guild.id) || null;

/** Put Discord's onboarding back to how it was before the last save from this page. */
async function restore(guild, user, reason) {
  const u = undoOf(guild);
  if (!u) return { ok: false, error: 'There is nothing to put back. The last save is more than an hour old, or the bot restarted.' };
  const live = await read(guild);
  if (!live.ok) return live;
  const model = clone(u.model), livePrompts = new Map(live.model.prompts.map(p => [p.id, p]));
  for (const p of model.prompts) {
    const there = livePrompts.get(p.id);
    if (!there) { p.id = freshId(); for (const o of p.options) o.id = freshId(); continue; }   // a question that was removed comes back as a new one
    const ids = new Set(there.options.map(o => o.id));
    for (const o of p.options) if (!ids.has(o.id)) o.id = freshId();
  }
  if (model.enabled && !check(guild, model).ok) model.enabled = false;
  const r = await write(guild, model, reason);
  if (!r.ok) return r;
  undos.delete(guild.id);
  const d = draftOf(guild, user);
  if (d) { d.base = r.model; d.work = clone(r.model); }
  return { ok: true };
}

// ── editing the model ────────────────────────────────────────────────────────────────────────────────

const findQ = (m, id) => m.prompts.find(p => p.id === id) || null;
const findA = (m, qid, oid) => findQ(m, qid)?.options.find(o => o.id === oid) || null;

const slug = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
const GIVABLE = (guild, r) => r && r.id !== guild.id && !r.managed && !guard.powerful(r).length;

/** A ready-made question. Roles and channels that already have the answer's name are attached by themselves. */
const PRESETS = [
  { id: 'games', label: 'Pick your games', single: false, answers: [['Minecraft', '⛏️'], ['Valorant', '🎯'], ['Other', '🎮']] },
  { id: 'pronouns', label: 'Pick your pronouns', single: false, answers: [['He/him', null], ['She/her', null], ['They/them', null]] },
  { id: 'region', label: 'Pick your region', single: true, answers: [['Europe', '🌍'], ['North America', '🌎'], ['Other', '🌐']] },
  { id: 'reason', label: 'What brings you here?', single: false, answers: [['Chat', '💬'], ['Events', '🎉'], ['Support', '🛟']] },
  { id: 'blank', label: 'Blank question', single: false, title: 'New question', answers: [['First answer', null], ['Second answer', null]] },
];

function makeQuestion(guild, presetId) {
  const p = PRESETS.find(x => x.id === presetId) || PRESETS[PRESETS.length - 1];
  const roles = [...guild.roles.cache.values()], chans = [...guild.channels.cache.values()].filter(c => ANSWER_TYPES.includes(c.type));
  return {
    id: freshId(), title: p.title || p.label, singleSelect: p.single, required: false, inOnboarding: true, type: 0,
    options: p.answers.map(([title, emoji]) => {
      const role = roles.find(r => r.name.toLowerCase() === title.toLowerCase() && GIVABLE(guild, r));
      const ch = chans.find(c => slug(c.name) === slug(title));
      return { id: freshId(), title, description: '', emoji, roleIds: role ? [role.id] : [], channelIds: ch ? [ch.id] : [] };
    }),
  };
}

function addQuestion(model, q) { if (model.prompts.length >= MAX_QUESTIONS) return false; model.prompts.push(q); return true; }
function removeQuestion(model, id) { const i = model.prompts.findIndex(p => p.id === id); if (i < 0) return false; model.prompts.splice(i, 1); return true; }
function moveItem(list, i, by) { const j = i + by; if (i < 0 || j < 0 || j >= list.length) return false; [list[i], list[j]] = [list[j], list[i]]; return true; }
const moveQuestion = (model, id, by) => moveItem(model.prompts, model.prompts.findIndex(p => p.id === id), by);
const moveAnswer = (model, qid, oid, by) => { const q = findQ(model, qid); return !!q && moveItem(q.options, q.options.findIndex(o => o.id === oid), by); };
function addAnswer(model, qid) {
  const q = findQ(model, qid); if (!q || q.options.length >= MAX_ANSWERS) return null;
  const o = { id: freshId(), title: `Answer ${q.options.length + 1}`, description: '', emoji: null, roleIds: [], channelIds: [] };
  q.options.push(o); return o;
}
function removeAnswer(model, qid, oid) { const q = findQ(model, qid); if (!q) return false; const i = q.options.findIndex(o => o.id === oid); if (i < 0) return false; q.options.splice(i, 1); return true; }

/** Roles an answer may give. Powerful roles, bot roles and @everyone are left out, and the left-out ones are returned so the screen can say so. */
function pickRoles(guild, roles) {
  const kept = [], dropped = [];
  for (const r of roles) (GIVABLE(guild, r) ? kept : dropped).push(r);
  return { kept: kept.map(r => r.id), dropped };
}

/** An emoji typed into a box: a normal emoji or a server one like <:name:123>. Returns null for empty, false for something that is not an emoji. */
function parseEmojiText(text) {
  const t = String(text || '').trim(); if (!t) return null;
  const custom = t.match(/^<(a?):(\w{2,32}):(\d{17,20})>$/);
  if (custom) return { id: custom[3], name: custom[2], animated: !!custom[1] };
  if (t.length <= 16 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|^[0-9#*]️?⃣$/u.test(t)) return t;
  return false;
}

// ── the old Get started feature ──────────────────────────────────────────────────────────────────────

const OLD_KEYS = ['onboardOn', 'onboardChannelId', 'onboardMessageId', 'onboardRules', 'onboardRulesOn', 'onboardRoleIds', 'onboardIntroChannelId', 'onboardFinalRoleId'];

/** Once at start-up: remove the bot's old "Get started" message where it was posted, and forget its settings. Safe to run again. */
async function retireOldSettings(client) {
  const { listGuildIds, getGuildConfig, setGuildConfig } = require('./guildConfig');
  let cleared = 0;
  for (const id of listGuildIds()) {
    const c = getGuildConfig(id);
    if (!OLD_KEYS.some(k => c[k] !== undefined && c[k] !== null)) continue;
    try {
      const guild = client.guilds.cache.get(id);
      if (guild && c.onboardChannelId && c.onboardMessageId) {
        const ch = await guild.channels.fetch(c.onboardChannelId).catch(() => null);
        const msg = await ch?.messages?.fetch(c.onboardMessageId).catch(() => null);
        if (msg && msg.author?.id === client.user.id) await msg.delete().catch(() => {});
      }
    } catch { /* the settings are still cleared */ }
    setGuildConfig(id, Object.fromEntries(OLD_KEYS.map(k => [k, null]))); cleared++;
  }
  return cleared;
}

// ── old posted messages ──────────────────────────────────────────────────────────────────────────────

/** The "Get started" buttons from earlier versions still sit in some servers. */
async function handleInteraction(interaction) {
  if (!interaction.customId?.startsWith('ob:')) return false;
  await interaction.reply({ content: 'This Get started message is no longer used. New members are now welcomed by Discord\'s own onboarding. A server admin can change it in **/setup > Discord Onboarding**.', flags: [MessageFlags.Ephemeral] }).catch(() => {});
  return true;
}

module.exports = {
  NEED_CHANNELS, NEED_OPEN, MAX_QUESTIONS, MAX_ANSWERS, MAX_FIELD_ITEMS, TITLE_MAX, ANSWER_MAX, DESC_MAX, DEFAULT_TYPES, ANSWER_TYPES, PRESETS,
  read, open, draftOf, dirty, drop, save, restore, undoOf, check, problems, diffText, summaryLine, lastSeen, hasPerms, writable, showEmoji, explain,
  findQ, findA, makeQuestion, addQuestion, removeQuestion, moveQuestion, moveAnswer, addAnswer, removeAnswer, pickRoles, parseEmojiText, handleInteraction,
  freshId, isFresh, plural, retireOldSettings, OLD_KEYS,
};
