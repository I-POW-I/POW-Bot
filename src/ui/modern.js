/**
 * The new look for /setup and /owner: Discord's own "components" layout (a container with text, dividers and the buttons
 * inside it) instead of an embed. It reads better on a phone, the text can be selected and nothing has to be drawn first.
 *
 * Nothing in the screens themselves changes. They keep building an embed and rows of buttons; the send methods of an
 * interaction are wrapped once (like ui/patch.js does for cards) and the embed is turned into the new layout on its way out.
 *
 * Things Discord decides, and what is done about them:
 *   - A message in the new layout can never go back to a classic one, and a classic one is left as it is. So every open
 *     screen keeps the look it started with: the choice is made when a screen is first opened, and later edits follow it.
 *   - The new layout has no `content` or `embeds`, at most 40 components in all (buttons and menus count) and 4000
 *     characters of text in the whole message. Text is trimmed to fit and the layout is simplified if it is still too big.
 *   - If Discord refuses a message either way, the other look is tried once. A screen that is already in the new layout
 *     and still cannot be sent gets a short "open it again" card, so nobody is left with a dead panel.
 *
 * It applies only to messages that are screens of /setup or /owner (they carry buttons whose ids start with setup: or owner:).
 * Previews of real posts, replies to other commands and everything in a channel stay exactly as they were.
 *
 * Switched off bot-wide with the "New panel look" switch in /owner, or per server by choosing Classic embeds for Setup
 * screens in /setup > Display.
 */

const discord = require('discord.js');
const { log } = require('../logger');
const style = require('./style');

const { MessageFlags, MessageFlagsBitField, ComponentType } = discord;
const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;

const MAX_TEXT = 3900;          // Discord allows 4000 characters of text in one message; a little is kept back
const MAX_COMPONENTS = 40;      // everything counts: containers, text, dividers, rows, buttons, menus
const KEEP_MIN = 60;
const EMPTY = '-# (nothing to show)';   // a message in the new layout needs some text or a component            // text is never trimmed below this unless it has to go entirely

const supported = () => typeof discord.ContainerBuilder === 'function' && typeof discord.TextDisplayBuilder === 'function' && !!V2;

// ── Flags ─────────────────────────────────────────────────────────────────────

const bits = (f) => { try { return Number(new MessageFlagsBitField(f ?? 0).bitfield); } catch { return 0; } };
const hasV2 = (f) => (bits(f) & V2) !== 0;

// ── Text ──────────────────────────────────────────────────────────────────────

/** Cut to n characters, without leaving half a mention or emoji code at the end. */
function clip(text, n) {
  if (text.length <= n) return text;
  return `${text.slice(0, Math.max(0, n - 1)).replace(/<[^>\s]{0,40}$/, '').replace(/\s+$/, '')}…`;
}

const toJSON = (x) => (typeof x?.toJSON === 'function' ? x.toJSON() : x?.data && typeof x.data === 'object' ? { ...x.data } : x);

/** A field with a short, one-line value reads as "Name: value"; anything longer keeps the name above it. */
const isShort = (f) => !/\n/.test(String(f.value)) && String(f.name).length + String(f.value).length <= 64;

/** One embed as the pieces of text it becomes: the top (title and description), the fields and the footer. */
function pieces(e, first) {
  const top = [];
  if (e.author?.name) top.push(`-# ${e.author.name}`);
  if (e.title) top.push(`${first ? '##' : '###'} ${e.url ? `[${e.title}](${e.url})` : e.title}`);
  if (e.description) top.push(e.description);

  let fields = '', last = null;
  for (const f of e.fields || []) {
    if (!f?.name || f.value == null || f.value === '') continue;
    const short = isShort(f);
    const line = short ? `**${f.name}:** ${f.value}` : `**${f.name}**\n${f.value}`;
    fields += fields ? (short && last === true ? '\n' : '\n\n') + line : line;
    last = short;
  }

  const foot = [e.footer?.text, e.timestamp ? `<t:${Math.floor(Date.parse(e.timestamp) / 1000)}:R>` : null].filter(Boolean).join(' · ');
  return { top: top.join('\n'), fields, foot: foot ? `-# ${foot}` : '' };
}

/** Trim the text of the whole message until it fits Discord's limit: the longest piece first, footers last. */
function fit(parts, budget = MAX_TEXT) {
  const slots = [];
  for (const p of parts) for (const k of ['top', 'fields', 'foot']) if (p[k]) slots.push([p, k]);
  const total = () => slots.reduce((a, [p, k]) => a + p[k].length, 0);
  for (let guard = 0; total() > budget && guard < 50; guard++) {
    const over = total() - budget;
    const body = slots.filter(([p, k]) => k !== 'foot' && p[k].length > KEEP_MIN);
    if (body.length) {
      const [p, k] = body.reduce((a, b) => (b[0][b[1]].length > a[0][a[1]].length ? b : a));
      p[k] = clip(p[k], Math.max(KEEP_MIN, p[k].length - over));
    } else {
      const foot = slots.find(([p, k]) => k === 'foot' && p[k]);
      if (!foot) break;
      foot[0].foot = '';
      slots.splice(slots.indexOf(foot), 1);
    }
  }
}

// ── Building ──────────────────────────────────────────────────────────────────

const text = (s) => new discord.TextDisplayBuilder().setContent(s);
const divider = () => new discord.SeparatorBuilder().setDivider(true).setSpacing(discord.SeparatorSpacingSize.Small);

const rowJSON = (r) => toJSON(r);
const isRow = (j) => j && (j.type === ComponentType.ActionRow || Array.isArray(j.components));

/** How many components Discord will count in a message (every nested one too). */
function count(c) {
  if (!c || typeof c !== 'object') return 0;
  let n = 1;
  if (Array.isArray(c.components)) n += c.components.reduce((a, x) => a + count(x), 0);
  if (c.accessory) n += count(c.accessory);
  if (Array.isArray(c.items)) n += c.items.length;
  return n;
}

const mediaUrl = (u) => (typeof u === 'string' && /^(https?:\/\/|attachment:\/\/)/.test(u) ? u : null);

/**
 * One container for one embed. `level` 0 is the full layout; 1 drops the dividers and extras and puts all the text in one
 * block; the caller moves up a level when the message has too many components.
 */
function container(e, part, rows, first, level) {
  const c = new discord.ContainerBuilder();
  if (typeof e.color === 'number') c.setAccentColor(e.color);

  const thumb = level === 0 ? mediaUrl(e.thumbnail?.url) : null;
  const image = level === 0 ? mediaUrl(e.image?.url) : null;
  const blocks = level === 0 ? [part.top, part.fields, part.foot] : [[part.top, part.fields, part.foot].filter(Boolean).join('\n\n')];

  let any = false;
  blocks.filter(Boolean).forEach((b, i) => {
    if (i > 0 && level === 0) c.addSeparatorComponents(divider());
    if (i === 0 && thumb) {
      c.addSectionComponents(new discord.SectionBuilder().addTextDisplayComponents(text(b)).setThumbnailAccessory(new discord.ThumbnailBuilder().setURL(thumb)));
    } else c.addTextDisplayComponents(text(b));
    any = true;
  });
  if (image) c.addMediaGalleryComponents(new discord.MediaGalleryBuilder().addItems(new discord.MediaGalleryItemBuilder().setURL(image)));
  if (!any) c.addTextDisplayComponents(text('​'));

  if (rows.length) {
    if (level === 0 && any) c.addSeparatorComponents(divider());
    for (const r of rows) c.addActionRowComponents(r);
  }
  return c;
}

/**
 * The payload with its embeds and text turned into the new layout. Rows of buttons go inside the card when there is one
 * card, and under the cards when there are several (a page with a preview of the message it edits).
 */
function toModern(payload, { withFlags }) {
  const embeds = (Array.isArray(payload.embeds) ? payload.embeds : []).slice(0, 3).map(toJSON).filter(Boolean);
  const content = typeof payload.content === 'string' && payload.content.trim() ? payload.content : '';
  const rows = (Array.isArray(payload.components) ? payload.components : []).map(rowJSON).filter(r => isRow(r) && r.components?.length);

  const parts = embeds.map((e, i) => pieces(e, i === 0));
  const lead = { top: content, fields: '', foot: '' };
  fit([lead, ...parts]);

  const build = (level) => {
    if (!embeds.length) {
      // plain text, perhaps with buttons: one card around them so they stay together
      if (!rows.length) return [text(lead.top || EMPTY)];
      const c = new discord.ContainerBuilder().addTextDisplayComponents(text(lead.top || EMPTY));
      if (level === 0) c.addSeparatorComponents(divider());
      for (const r of rows) c.addActionRowComponents(r);
      return [c];
    }
    const out = lead.top ? [text(lead.top)] : [];
    const inside = embeds.length === 1;
    embeds.forEach((e, i) => out.push(container(e, parts[i], inside ? rows : [], i === 0, level)));
    if (!inside) for (const r of rows) out.push(new discord.ActionRowBuilder(r));
    return out;
  };

  let components = [];
  for (const level of [0, 1]) {
    components = build(level);
    if (components.reduce((a, c) => a + count(toJSON(c)), 0) <= MAX_COMPONENTS) break;
  }

  const { content: _c, embeds: _e, plainEmbeds: _p, showpiece: _s, liveStamp: _l, ephemeral, flags, ...rest } = payload;
  void _c; void _e; void _p; void _s; void _l;
  // a new message keeps what it was (private to the person who opened it); an edit only needs to say it is in the new layout
  let f = V2;
  if (withFlags) f |= bits(flags) | (ephemeral ? EPHEMERAL : 0);
  return { ...rest, components, flags: f };
}

/** What replaces a screen that cannot be shown. */
const notice = () => ({
  components: [new discord.ContainerBuilder().addTextDisplayComponents(text('## This screen could not be shown\nOpen it again from the command to carry on.'))],
  flags: V2,
});

// ── Which look ────────────────────────────────────────────────────────────────

function featureOn() {
  try { return require('../globalConfig').featureEnabled('modernPanels'); } catch { return true; }
}

/** Is the new look wanted for the screens this interaction opens? */
function wanted(source) {
  try {
    if (!supported() || !featureOn()) return false;
    const area = style.areaOf(source);
    if (area === 'owner') return true;
    if (area !== 'setup') return false;
    const gid = source.guildId;
    if (!gid) return true;
    const s = style.settings(gid);
    const forced = require('../globalConfig').get().uiOverrides?.[gid];
    if (forced === 'embed') return false;
    return !(s.setup === 'embed' || (!s.setup && s.all === 'embed'));
  } catch { return false; }
}

/** True when the message is already in the new layout, false when it is classic, null when it cannot be told. */
function messageIsV2(message) {
  if (!message) return null;
  try {
    if (message.flags && typeof message.flags.has === 'function') { if (message.flags.has(V2)) return true; }
    const kinds = [ComponentType.Container, ComponentType.TextDisplay, ComponentType.Section];
    if ((message.components || []).some(c => kinds.includes(c.type))) return true;
    return message.flags ? false : null;
  } catch { return null; }
}

const idsOf = (components) => (Array.isArray(components) ? components : []).flatMap(r => { const j = toJSON(r); return (j?.components || []).map(c => String(c.custom_id || c.customId || '')); });
/** A screen of /setup or /owner: it has a button or menu with one of their ids. */
const isScreen = (payload) => idsOf(payload.components).some(id => id.startsWith('setup:') || id.startsWith('owner:'));

const MODE = new WeakMap();       // interaction -> 'v2' | 'classic': the look of the message it answered
const DEFER = new WeakMap();      // interaction -> 'reply' | 'update': how it was deferred

/**
 * Which look this send should use. `op` is what is really being done: a new message (reply, followUp), or something that
 * lands in a message that exists already (update, editReply). An existing message keeps the look it has; a new one gets
 * the new look when it is a screen of /setup or /owner and the new look is wanted.
 */
function choose(source, op, payload) {
  if (hasV2(payload.flags)) return 'v2';
  const existing = op === 'update' || (op === 'editReply' && (MODE.has(source) || DEFER.get(source) === 'update' || (!source.deferred && source.replied)));
  if (!existing) return wanted(source) && isScreen(payload) ? 'v2' : 'classic';
  const known = MODE.get(source);
  if (known) return known;
  return messageIsV2(source.message) === true ? 'v2' : 'classic';
}

// ── Wrapping ──────────────────────────────────────────────────────────────────

const isDiscordRefusal = (err) => err && (err.code === 50035 || /components?|v2|legacy/i.test(String(err.message)));

function wrap(proto, name) {
  const original = proto[name];
  if (typeof original !== 'function' || original.__modern) return;
  const wrapped = async function (...args) {
    if (!supported()) return original.apply(this, args);
    let payload = args[0];
    if (typeof payload === 'string') payload = { content: payload };
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.getPrototypeOf(payload) !== Object.prototype) return original.apply(this, args);

    // a reply to an interaction that was already deferred is really the edit of that deferral
    const deferredReply = name === 'reply' && this.deferred && !this.replied;
    const op = deferredReply ? 'editReply' : name;
    const first = choose(this, op, payload);
    const newMessage = op === 'reply' || op === 'followUp';
    const existing = !newMessage && (op === 'update' || MODE.has(this) || DEFER.get(this) === 'update' || this.replied);
    const send = (body) => (deferredReply && hasV2(body.flags) ? this.editReply(body) : original.apply(this, [body, ...args.slice(1)]));

    // the usual case for everything that is not a screen: nothing to do
    if (first === 'classic' && !existing) { const sent = await original.apply(this, args); if (op !== 'followUp') MODE.set(this, 'classic'); return sent; }

    let failure = null;
    for (const mode of first === 'v2' ? ['v2', 'classic'] : ['classic', 'v2']) {
      let body;
      try { body = mode === 'v2' ? (hasV2(payload.flags) ? payload : toModern(payload, { withFlags: newMessage })) : (deferredReply ? payload : args[0]); }
      catch (err) { log('WARN', 'New panel look skipped', { err }); failure = failure || err; continue; }
      try {
        const sent = await (mode === 'classic' ? original.apply(this, [body, ...args.slice(1)]) : send(body));
        if (op !== 'followUp') MODE.set(this, mode);
        return sent;
      } catch (err) {
        failure = failure || err;
        // another look is worth a try only when Discord refused the message itself, and only where a guess about an existing message may have been wrong
        if (!isDiscordRefusal(err) || (first === 'classic' && !existing)) break;
        log('WARN', 'Discord refused a panel, trying the other look', { op, mode, err });
      }
    }
    // a screen that is already in the new layout cannot go back to a classic one: leave a card that says so
    if (first === 'v2' && existing) {
      try { const sent = await (deferredReply ? this.editReply(notice()) : original.apply(this, [notice(), ...args.slice(1)])); MODE.set(this, 'v2'); return sent; } catch { /* nothing more can be done */ }
    }
    throw failure;
  };
  wrapped.__modern = true;
  proto[name] = wrapped;
}

function tag(proto, name, kind) {
  const original = proto[name];
  if (typeof original !== 'function' || original.__modernTag) return;
  const wrapped = function (...args) { DEFER.set(this, kind); return original.apply(this, args); };
  wrapped.__modernTag = true;
  proto[name] = wrapped;
}

let installed = false;
/** Wrap the interaction send methods once, after ui/patch.js, so this runs first. Safe to call more than once. */
function install() {
  if (installed) return;
  installed = true;
  log('INFO', 'discord.js', { version: discord.version, componentsV2: supported() });
  if (!supported()) { log('WARN', 'This discord.js has no components layout: /setup and /owner keep the classic look'); return; }
  for (const exported of Object.values(discord)) {
    const proto = typeof exported === 'function' ? exported.prototype : null;
    if (!proto || !Object.prototype.hasOwnProperty.call(proto, 'deferReply')) continue;   // the interaction classes only
    for (const name of ['reply', 'followUp', 'editReply', 'update']) if (Object.prototype.hasOwnProperty.call(proto, name)) wrap(proto, name);
    if (Object.prototype.hasOwnProperty.call(proto, 'deferReply')) tag(proto, 'deferReply', 'reply');
    if (Object.prototype.hasOwnProperty.call(proto, 'deferUpdate')) tag(proto, 'deferUpdate', 'update');
  }
}

module.exports = { _wrap: wrap, _tag: tag, install, supported, wanted, choose, toModern, notice, count, fit, pieces, clip, messageIsV2, isScreen, hasV2, MAX_TEXT, MAX_COMPONENTS, _MODE: MODE, _DEFER: DEFER };
