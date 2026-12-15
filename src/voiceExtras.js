/**
 * Extra voice panels: the other calls in the server, listed in messages under the main voice panel.
 *
 * These panels are separate messages in the same channel, posted only while people are in other calls and deleted when those calls
 * end. While they show, they also list the bot's own call, and the main panel (src/statusUpdater.js) keeps just its numbers. Which calls are listed, how many fit on a panel and what a
 * panel says are all settings of the server (/setup > Voice panel > Other calls).
 */

const { ChannelType, PermissionFlagsBits, EmbedBuilder, ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize, MessageFlags, escapeMarkdown } = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { duration } = require('./duration');
const { log } = require('./logger');
const store = require('./connectionStore');

const GREEN = 0x57F287;
const MAX_PANELS = 10, DEFAULT_PANELS = 5, MAX_CALLS = 10, MAX_PEOPLE = 15, LABEL_MAX = 24, DEFAULT_LABEL = 'Also in voice';
// A panel is split before it gets too big to read. As a picture: Discord shows a picture at most about 550 by 400, so a card taller than
// 400 / MIN_SMART_SCALE would be shrunk below what Smart display accepts. As text (embed or container) the limit is Discord's text length.
const PICTURE_MAX_HEIGHT = Math.floor(400 / require('./ui/style').MIN_SMART_SCALE), TEXT_MAX = 3400;
const REFRESH_MS = 5 * 60_000;   // an unchanged panel is drawn again this often, so the running times stay right

const MODES = {
  off:    { label: 'Off',         desc: 'No extra panels' },
  counts: { label: 'Counts only', desc: 'Each call with how many people are in it and how long it has run. No names' },
  names:  { label: 'Names',       desc: 'Each call with the people in it and how long each has been there' },
};
const VISIBILITY = {
  everyone: { label: 'Channels everyone can see', desc: 'Only voice channels that @everyone can see' },
  roles:    { label: 'Channels chosen roles can see', desc: 'Channels that at least one of the roles you pick can see. For servers where @everyone sees nothing' },
  all:      { label: 'Every channel I can see',   desc: 'Includes hidden and staff channels. Everyone who reads the panel sees them' },
};
const SORTS = {
  people:  { label: 'Most people first',   desc: 'The busiest calls on top' },
  longest: { label: 'Longest running first', desc: 'The calls that have been going the longest on top' },
  order:   { label: 'Channel list order',  desc: 'The order of the server\'s channel list' },
};

const ids = (list, max) => (Array.isArray(list) ? [...new Set(list.filter(v => typeof v === 'string' && /^\d{15,25}$/.test(v)))].slice(0, max) : []);
const whole = (v, min, max, def) => (Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : def);

/** A server's settings for the extra panels, with a safe value for anything missing or out of range. */
function settings(guildId) {
  const c = getGuildConfig(guildId).panelExtras || {};
  return {
    mode: MODES[c.mode] ? c.mode : 'off',
    visibility: VISIBILITY[c.visibility] ? c.visibility : 'everyone',
    roles: ids(c.roles, 10),
    skip: ids(c.skip, 25),
    sort: SORTS[c.sort] ? c.sort : 'people',
    panels: whole(c.panels, 1, MAX_PANELS, DEFAULT_PANELS),
    calls: whole(c.calls, 0, MAX_CALLS, 0),   // at most this many calls on a panel; 0 = as many as fit
    people: whole(c.people, 1, MAX_PEOPLE, 4),
    times: c.times !== false,
    label: typeof c.label === 'string' ? c.label.replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX) : '',
  };
}

/** Change some of the settings; the rest stay as they are. */
function save(guildId, changes) {
  setGuildConfig(guildId, { panelExtras: { ...(getGuildConfig(guildId).panelExtras || {}), ...changes } });
}

/** May this call be listed? The bot has to see the channel, and the server's choice of who can see it has to agree. */
function canList(guild, channel, s) {
  if (!channel.viewable) return false;
  if (s.visibility === 'all') return true;
  const sees = (target) => channel.permissionsFor(target)?.has(PermissionFlagsBits.ViewChannel) === true;
  if (s.visibility === 'roles') {
    const roles = s.roles.map(id => guild.roles.cache.get(id)).filter(Boolean);
    return roles.some(sees);
  }
  return sees(guild.roles.everyone);
}

const order = {
  people: (a, b) => b.people.length - a.people.length || b.running - a.running,
  longest: (a, b) => b.running - a.running,
  order: (a, b) => (a.channel.parent?.rawPosition ?? -1) - (b.channel.parent?.rawPosition ?? -1) || a.channel.rawPosition - b.channel.rawPosition,
};

/** The calls that may be listed right now: [{ channel, people: [{ member, ms }], running }], in the server's chosen order. */
async function collect(guild, s) {
  const mine = store.getEntry(guild.id)?.channelId;   // the main panel already shows the call the bot is in
  const calls = [];
  for (const [channelId, people] of await require('./panelStats').inCalls(guild)) {
    const channel = guild.channels.cache.get(channelId);
    if (!channel || channel.type !== ChannelType.GuildVoice) continue;
    if (channelId === mine || channelId === guild.afkChannelId) continue;
    if (s.skip.includes(channelId) || (channel.parentId && s.skip.includes(channel.parentId))) continue;
    if (!canList(guild, channel, s)) continue;
    calls.push({ channel, people, running: people[0].ms });
  }
  return calls.sort(order[s.sort]);
}

/** The bot's own call as one more entry, or null when it is not in a healthy call, nobody is in it, or the server never lists that channel. */
async function ownCall(guild, s) {
  const entry = store.getEntry(guild.id);
  if (!entry || !require('./statusUpdater').isConnected(guild.id)) return null;
  const channel = guild.channels.cache.get(entry.channelId);
  if (!channel || s.skip.includes(channel.id) || (channel.parentId && s.skip.includes(channel.parentId))) return null;
  const people = (await require('./panelStats').inCalls(guild)).get(channel.id);
  return people?.length ? { channel, people, running: people[0].ms } : null;
}

/**
 * What the extra panels list: the other calls, and when there are any the bot's own call too, first. The main panel then leaves its
 * people out, so everyone in voice is listed in one place. Nothing is listed (and the main panel stays whole) when no other call can be.
 */
async function listing(guild, s) {
  const others = await collect(guild, s);
  if (!others.length) return { calls: [], own: null };
  const own = await ownCall(guild, s);
  return { calls: own ? [own, ...others] : others, own };
}

/** Does the main panel leave its call line and people out right now? True while extra panels listing the bot's call are showing. */
async function foldsMain(guild) {
  const s = settings(guild.id), c = getGuildConfig(guild.id);
  if (s.mode === 'off' || !c.panelChannelId || !c.panelMessageId) return false;
  return !!(await listing(guild, s)).own;
}

/** One call as the panel shows it. */
function block(s, c) {
  const n = c.people.length, shown = s.mode === 'names' ? c.people.slice(0, s.people) : [];
  return {
    id: c.channel.id, name: c.channel.name, count: n, colour: GREEN,
    status: `${n} in this call · running ${duration(c.running)}`,
    rows: shown.map(p => ({ id: p.member.id, avatar: p.member.displayAvatarURL({ extension: 'png', size: 64 }), name: p.member.displayName, text: s.times ? duration(p.ms) : '' })),
    more: s.mode === 'names' ? n - shown.length : 0,
  };
}

/** Will the panels be sent as pictures or as text (a classic embed or a container)? It decides how a panel is filled. */
function kindOf(guildId) {
  const look = getGuildConfig(guildId).panelLook;
  if (look === 'embed' || look === 'container') return 'text';
  return require('./ui/style').styleFor(guildId, 'posts', true) === 'embed' ? 'text' : 'picture';
}

const textLength = (blocks, tail) => blocks.reduce((n, c) => n + c.name.length + c.status.length + 6 + c.rows.reduce((m, r) => m + r.name.length + (r.text ? r.text.length + 3 : 0) + 1, 0) + (c.more ? 12 : 0), 0) + (tail ? tail.length : 0);

/**
 * The calls split over as many panels as they need, up to the server's limit: { pages: [[block]], tail }. A panel is filled until the next
 * call would make it too big to read (as a picture: too tall; as text: too long), or until it has the number of calls the server allows
 * on one. What does not fit within the last panel becomes one line at the end of it.
 *   kind  'picture' or 'text' (see kindOf)
 */
function paginate(s, calls, kind = 'picture') {
  const blocks = calls.map(c => block(s, c));
  const fits = (list, withTail) => (kind === 'picture' ? extraCard().heightOf(list, withTail) <= PICTURE_MAX_HEIGHT : textLength(list, withTail ? 'x'.repeat(40) : '') <= TEXT_MAX);
  const pages = [];
  let current = [], i = 0;
  for (; i < blocks.length; i++) {
    const last = pages.length === s.panels - 1;   // the last panel there may be keeps room for the "+ N more" line
    const full = current.length > 0 && (!fits([...current, blocks[i]], last) || (s.calls > 0 && current.length >= s.calls));
    if (!full) { current.push(blocks[i]); continue; }
    if (last) break;
    pages.push(current); current = [blocks[i]];
  }
  if (current.length) pages.push(current);
  const left = calls.slice(i), people = left.reduce((n, c) => n + c.people.length, 0);
  return { pages, tail: left.length ? `+ ${left.length} more call${left.length === 1 ? '' : 's'} · ${people} ${people === 1 ? 'person' : 'people'}` : null };
}

const extraCard = () => require('./ui/extraCard');

/** What one panel draws. `position` counts the main panel as number 1. */
const describe = (s, pages, tail, i) => ({
  kind: 'calls', accent: GREEN, label: s.label || DEFAULT_LABEL, position: i + 2, of: pages.length + 1,
  calls: pages[i], tail: i === pages.length - 1 ? tail : null,
});

const clip = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

function embedFor(d) {
  const text = d.calls.map(c => [`**${escapeMarkdown(c.name)}** · ${c.status}`, ...c.rows.map(r => `${escapeMarkdown(r.name)}${r.text ? ` · ${r.text}` : ''}`), c.more ? `+ ${c.more} more` : null].filter(Boolean).join('\n'));
  if (d.tail) text.push(d.tail);
  const embed = new EmbedBuilder().setColor(d.accent).setAuthor({ name: `${d.label} · Panel ${d.position} of ${d.of}` }).setDescription(clip(text.join('\n\n'), 4000)).setTimestamp();
  // what the card draws: hidden from the embed itself, so the classic look never sends it to Discord
  Object.defineProperty(embed.data, 'panel', { enumerable: false, value: d });
  return embed;
}

function containerFor(d) {
  const text = (t) => new TextDisplayBuilder().setContent(clip(String(t), 3800));
  const c = new ContainerBuilder().setAccentColor(d.accent);
  c.addTextDisplayComponents(text(`-# ${d.label} · Panel ${d.position} of ${d.of}`));
  for (const call of d.calls) {
    c.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));
    c.addTextDisplayComponents(text([`**${escapeMarkdown(call.name)}** · ${call.status}`, ...call.rows.map(r => `${escapeMarkdown(r.name)}${r.text ? ` · ${r.text}` : ''}`), call.more ? `+ ${call.more} more` : null].filter(Boolean).join('\n')));
  }
  if (d.tail) c.addTextDisplayComponents(text(`-# ${d.tail}`));
  c.addTextDisplayComponents(text(`-# Updated <t:${Math.floor(Date.now() / 1000)}:R>`));
  return { components: [c], flags: MessageFlags.IsComponentsV2 };
}

/** The message for one panel, in the look the main panel has (/setup > Voice panel > Buttons and look). */
function messageFor(guildId, d) {
  const look = getGuildConfig(guildId).panelLook;
  if (look === 'container') return containerFor(d);
  return look === 'embed' ? { embeds: [embedFor(d)], plainEmbeds: true } : { embeds: [embedFor(d)], liveStamp: true };
}

/** What a panel shows apart from the running times: when this is the same, there is nothing to change. */
const signature = (d, look) => JSON.stringify([look, d.label, d.position, d.of, d.tail, d.calls.map(c => [c.id, c.name, c.count, c.more, c.rows.map(r => [r.id, r.name])])]);

// ---- posting, editing and deleting ----

const locks = new Map(), warned = new Map();
function warn(guild, text, err) {
  const now = Date.now();
  if (now - (warned.get(guild.id) || 0) < 30 * 60_000) return;
  warned.set(guild.id, now);
  if (warned.size > 200) warned.delete(warned.keys().next().value);
  log('WARN', text, { tag: 'PANEL', guild: guild.name, err });
}

const gone = (err) => err?.code === 10008;

/** Delete posts from Discord and from the list (a post that is already gone is fine). */
async function trim(channel, list, from) {
  for (const post of list.splice(from)) await channel.messages.delete(post.id).catch(err => { if (!gone(err)) log('INFO', 'Could not delete an extra voice panel', { tag: 'PANEL', err }); });
}

async function run(client, guild, { force }) {
  const config = getGuildConfig(guild.id), s = settings(guild.id), saved = config.panelExtraPosts || null;
  const wanted = s.mode !== 'off' && !!config.panelChannelId && !!config.panelMessageId;
  const { pages, tail } = paginate(s, wanted ? (await listing(guild, s)).calls : [], kindOf(guild.id));

  // nothing to show: take down what was posted
  if (!pages.length) {
    if (!saved) return 0;
    const old = await client.channels.fetch(saved.channelId).catch(() => null), list = [...saved.posts];
    if (old?.isTextBased()) await trim(old, list, 0);
    setGuildConfig(guild.id, { panelExtraPosts: undefined });
    return saved.posts.length;
  }

  const channel = await client.channels.fetch(config.panelChannelId).catch(() => null);
  if (!channel?.isTextBased()) return 0;

  // extra panels sit under the main panel: when the main panel is a different message (posted again, or somewhere else), they are posted again too
  let list = saved && saved.channelId === channel.id && saved.after === config.panelMessageId ? [...saved.posts] : [];
  let writes = 0;
  if (saved && !list.length && saved.posts.length) {
    const old = await client.channels.fetch(saved.channelId).catch(() => null);
    if (old?.isTextBased()) await trim(old, [...saved.posts], 0);
    writes += saved.posts.length;
  }

  const look = config.panelLook || 'auto';
  try {
    let resend = false;
    for (let i = 0; i < pages.length; i++) {
      const d = describe(s, pages, tail, i), payload = messageFor(guild.id, d), sig = signature(d, look), old = list[i];
      if (old && !resend) {
        if (!force && old.sig === sig && Date.now() - old.at < REFRESH_MS) continue;
        let message = null;
        try { message = await channel.messages.fetch(old.id); } catch (err) { if (!gone(err)) throw err; }
        // a message cannot change between a container and a classic message, so a panel in the other look is posted again
        if (message && !!message.flags?.has?.(MessageFlags.IsComponentsV2) === !!payload.flags) {
          await message.edit(payload); writes++;
          list[i] = { id: old.id, sig, at: Date.now() };
          continue;
        }
        resend = true;   // the order matters, so this panel and everything under it are posted again
        writes += list.length - i;
        await trim(channel, list, i);
      }
      const sent = await channel.send(payload); writes++;
      list.push({ id: sent.id, sig, at: Date.now() });
    }
    if (list.length > pages.length) { writes += list.length - pages.length; await trim(channel, list, pages.length); }
  } finally {
    const next = { channelId: channel.id, after: config.panelMessageId, posts: list };
    if (JSON.stringify(next) !== JSON.stringify(saved)) setGuildConfig(guild.id, { panelExtraPosts: next });
  }
  return writes;
}

/**
 * Bring a server's extra panels up to date: post, edit or delete them. One at a time per server, and it never throws, so the
 * main panel's update is never held up or broken by it. Resolves to how many messages were written or deleted.
 *   force   draw every panel again, even if nothing changed (used right after a setting changes)
 */
function sync(client, guild, { force = false } = {}) {
  const job = (locks.get(guild.id) || Promise.resolve()).then(() => run(client, guild, { force })).catch(err => { warn(guild, 'Could not update the extra voice panels', err); return 0; });
  locks.set(guild.id, job);
  job.then(() => { if (locks.get(guild.id) === job) locks.delete(guild.id); });
  return job;
}

// ---- preview ----

/** Two made-up calls, for a preview when nobody is in another call. */
function samples() {
  const person = (name, ms) => ({ member: { id: name, displayName: name, displayAvatarURL: () => null }, ms });
  const call = (id, name, people) => ({ channel: { id, name }, people, running: people[0].ms });
  return [call('1', 'Squad 1', [person('Alex', 3_960_000), person('Sam', 2_460_000), person('Jo', 600_000)]), call('2', 'Squad 2', [person('Kai', 1_800_000), person('Rhys', 1_200_000)])];
}

/** The extra panels as they would look now, for the Preview button: their embeds (drawn as cards or shown as embeds like any panel), and whether made-up people were used. */
async function preview(guild) {
  const s = settings(guild.id), shown = s.mode === 'off' ? { ...s, mode: 'names' } : s;
  const real = (await listing(guild, shown)).calls, calls = real.length ? real : samples();
  const { pages, tail } = paginate(shown, calls, kindOf(guild.id));
  return { sample: !real.length, off: s.mode === 'off', embeds: pages.map((_, i) => embedFor(describe(shown, pages, tail, i))) };
}

module.exports = { MODES, VISIBILITY, SORTS, MAX_PANELS, DEFAULT_PANELS, MAX_CALLS, MAX_PEOPLE, LABEL_MAX, DEFAULT_LABEL, settings, save, canList, collect, listing, foldsMain, kindOf, paginate, describe, messageFor, signature, sync, preview };
