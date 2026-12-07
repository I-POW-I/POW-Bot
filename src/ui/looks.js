/**
 * The format of a post made by the bot, named the way Discord names them: a message, an embed, an embed with fields, or a container.
 * Used by the support-server posts and by role menus.
 *
 *   message    ordinary message text, like a person would type it
 *   embed      one embed: coloured bar, title, text
 *   fields     an embed with the server's name and icon on top, a banner image with the title, every section as its own
 *              field, and a footer
 *   container  a container (Components V2): one rounded block with the banner image, text, dividers and the buttons inside it
 *
 * A post is first described as a "spec" (title, blocks of text, optional hint and footer, optional rows of buttons), and
 * render() turns that into what Discord needs. parse() makes a spec out of the markdown text the posts are written in:
 *   # Title         the title
 *   ## Section      a section with a heading
 *   **Name**        followed by text on the same or the next lines: one entry (questions, rules)
 *   anything else   plain paragraphs
 *
 * What Discord decides: a message with a container can never be edited into an ordinary one or back. isContainer() says which
 * a message is, and the callers send a new message (and remove the old one) when the look changes between the two.
 */

const { EmbedBuilder, ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize, MediaGalleryBuilder, MediaGalleryItemBuilder, AttachmentBuilder, MessageFlags } = require('discord.js');
const banner = require('./banner');

const STYLES = { message: 'Message', embed: 'Embed', fields: 'Embed with fields', container: 'Container' };
/** Names used before the formats were named like Discord does; saved settings with them still work. */
const LEGACY = { plain: 'message', fancy: 'fields', card: 'container' };
const norm = (s) => (STYLES[s] ? s : LEGACY[s] || null);
const STYLE_HELP = {
  message: 'Ordinary message text, like someone typed it.',
  embed: 'A coloured bar with the title and text.',
  fields: 'Server name and icon, a banner image with the title, each section as a field.',
  container: 'Components V2: one block with the banner image, dividers and the buttons inside it.',
};
const COLOURS = { blue: 0x5865F2, purple: 0x9B59B6, green: 0x57F287, gold: 0xF1C40F, orange: 0xE67E22, red: 0xED4245, pink: 0xEB459E, teal: 0x1ABC9C, grey: 0x95A5A6 };
const DEFAULT_LOOK = { style: 'fields', banner: true, colour: COLOURS.blue };
const BANNER_NAME = 'banner.png';

const clip = (t, n) => { const s = String(t ?? ''); return s.length > n ? `${s.slice(0, n - 1).replace(/<[^>\s]{0,40}$/, '').trimEnd()}…` : s; };
const hex = (n) => (Number(n) & 0xFFFFFF).toString(16).padStart(6, '0');

/** A colour from "5865F2", "#5865F2" or one of the names above. Returns a number, null for empty, undefined if it makes no sense. */
function parseColour(input) {
  const t = String(input ?? '').trim().toLowerCase().replace(/^#/, '');
  if (!t) return null;
  if (COLOURS[t] != null) return COLOURS[t];
  if (/^[0-9a-f]{6}$/.test(t)) return parseInt(t, 16);
  return undefined;
}
const colourName = (n) => Object.entries(COLOURS).find(([, v]) => v === n)?.[0] || `#${hex(n)}`;

/** The look to use: what was chosen, then the defaults. Unknown styles fall back to the default style. */
function resolve(...layers) {
  const out = { ...DEFAULT_LOOK };
  for (const l of layers) {
    if (!l) continue;
    if (norm(l.style)) out.style = norm(l.style);
    if (typeof l.banner === 'boolean') out.banner = l.banner;
    if (Number.isInteger(l.colour)) out.colour = l.colour & 0xFFFFFF;
  }
  return out;
}

// ── Reading the markdown ──────────────────────────────────────────────────────

function blocksOf(lines) {
  const out = []; let para = [], entries = null, ent = null;
  const flushPara = () => { const v = para.join('\n').trim(); if (v) out.push({ type: 'text', value: v }); para = []; };
  const flushEnt = () => { if (ent) { entries.push({ name: ent.name, value: ent.lines.join('\n').trim() }); ent = null; } };
  const closeEntries = () => { flushEnt(); if (entries?.length) out.push({ type: 'entries', items: entries }); entries = null; };
  for (const l of lines) {
    const m = /^\*\*(.+?)\*\*\s*(.*)$/.exec(l);
    if (m) { flushPara(); entries ||= []; flushEnt(); ent = { name: m[1], lines: m[2] ? [m[2]] : [] }; continue; }
    if (!l.trim()) { if (ent) flushEnt(); else flushPara(); continue; }
    if (ent) ent.lines.push(l);
    else { if (entries) closeEntries(); para.push(l); }
  }
  flushPara(); closeEntries();
  return out;
}

const entriesMd = (items) => items.map(i => (i.value ? `**${i.name}**\n${i.value}` : `**${i.name}**`)).join('\n\n');
const blockMd = (b, { headings = true } = {}) => {
  if (b.type === 'text') return b.value;
  if (b.type === 'entries') return entriesMd(b.items);
  return b.bare || !headings ? b.value : `## ${b.name}\n${b.value}`;
};

/** A spec from the markdown text of a post. */
function parse(text, extra = {}) {
  const chunks = [{ name: null, lines: [] }]; let title = null;
  for (const l of String(text).split('\n')) {
    const cur = chunks[chunks.length - 1];
    if (title == null && chunks.length === 1 && cur.lines.every(x => !x.trim()) && /^#\s+\S/.test(l)) { title = l.replace(/^#\s+/, '').trim(); continue; }
    const h = /^##\s+(.+)$/.exec(l);
    if (h) { chunks.push({ name: h[1].trim(), lines: [] }); continue; }
    cur.lines.push(l);
  }
  const blocks = [];
  for (const c of chunks) {
    const inner = blocksOf(c.lines);
    if (c.name == null) blocks.push(...inner);
    else blocks.push({ type: 'section', name: c.name, value: inner.map(b => blockMd(b)).join('\n\n').trim() || '​' });
  }
  if (title == null && blocks[0]?.type === 'section') { const first = blocks[0]; title = first.name; blocks[0] = { type: 'text', value: first.value }; }   // a post that opens with a section heading uses it as its title
  return { title, blocks, raw: String(text), ...extra };
}

/** The markdown of a whole spec (what a plain post or an embed shows). */
function markdown(spec, { title = true, hint = true } = {}) {
  return [title && spec.title ? `# ${spec.title}` : null, hint && spec.hint ? `-# ${spec.hint}` : null, ...spec.blocks.map(b => blockMd(b))].filter(Boolean).join('\n\n');
}

// ── Making the message ────────────────────────────────────────────────────────

const rowsOf = (spec) => (spec.rows || []).filter(Boolean);

function messageOut(spec) {
  const content = clip(spec.raw ?? markdown(spec), 2000);
  const rows = rowsOf(spec);
  return { send: { content, embeds: [], components: rows, files: [] }, edit: { content, embeds: [], components: rows, files: [], attachments: [] }, container: false };
}

function embedOut(spec, look) {
  const e = new EmbedBuilder().setColor(look.colour);
  if (spec.title) e.setTitle(clip(spec.title, 256));
  if (spec.hint) e.setAuthor({ name: clip(spec.hint, 256) });
  const body = spec.blocks.map(b => blockMd(b, { headings: true })).filter(Boolean).join('\n\n');
  if (body) e.setDescription(clip(body, 4096));
  if (spec.footer) e.setFooter({ text: clip(spec.footer, 2048) });
  const rows = rowsOf(spec);
  return { send: { content: undefined, embeds: [e], components: rows, files: [] }, edit: { content: null, embeds: [e], components: rows, files: [], attachments: [] }, container: false };
}

function bannerFile(spec, guild, look) {
  return new AttachmentBuilder(banner.make({ title: spec.title, label: spec.label ?? guild?.name, colour: look.colour }), { name: BANNER_NAME, description: clip(spec.title || 'Banner', 1000) });
}

function fieldsOut(spec, look, guild) {
  const e = new EmbedBuilder().setColor(look.colour);
  const icon = guild?.iconURL?.({ size: 128 }) || null;
  e.setAuthor(icon ? { name: clip(guild.name, 256), iconURL: icon } : { name: clip(guild?.name || 'Server', 256) });
  const files = [];
  if (look.banner) { files.push(bannerFile(spec, guild, look)); e.setImage(`attachment://${BANNER_NAME}`); }
  else {
    if (spec.title) e.setTitle(clip(spec.title, 256));
    if (icon) e.setThumbnail(icon);
  }

  const blocks = [...spec.blocks];
  if (blocks[0]?.type === 'text') { const first = blocks.shift(); e.setDescription(clip(first.value, 4096)); }
  const fields = [];
  for (const b of blocks) {
    if (b.type === 'section') fields.push({ name: clip(b.name, 256), value: clip(b.value || '​', 1024) });
    else if (b.type === 'entries') for (const i of b.items) fields.push({ name: clip(i.name.replace(/[.:]+$/, ''), 256), value: clip(i.value || '​', 1024) });
    else fields.push({ name: '​', value: clip(b.value, 1024) });
  }
  if (fields.length > 25) { const rest = fields.splice(24); fields.push({ name: '​', value: clip(rest.map(f => (f.name.trim() ? `**${f.name}**\n${f.value}` : f.value)).join('\n\n'), 1024) }); }
  if (fields.length) e.addFields(fields);

  const foot = spec.hint || spec.footer;
  if (foot) e.setFooter({ text: clip(foot, 2048), iconURL: guild?.client?.user?.displayAvatarURL?.() || undefined });
  const rows = rowsOf(spec);
  return { send: { content: undefined, embeds: [e], components: rows, files }, edit: { content: null, embeds: [e], components: rows, files, attachments: [] }, container: false };
}

function containerOut(spec, look, guild) {
  const c = new ContainerBuilder().setAccentColor(look.colour);
  const files = [];
  if (look.banner) {
    files.push(bannerFile(spec, guild, look));
    c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${BANNER_NAME}`).setDescription(clip(spec.title || 'Banner', 1000))));
  }
  const text = (t) => c.addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(t, 3500)));
  const divider = () => c.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));

  const blocks = [...spec.blocks];
  const head = [!look.banner && spec.title ? `# ${spec.title}` : null, spec.hint ? `-# ${spec.hint}` : null, blocks[0]?.type === 'text' ? blocks.shift().value : null].filter(Boolean).join('\n');
  if (head) text(head);
  for (const b of blocks) {
    if (c.components.length) divider();
    text(b.type === 'section' ? `### ${b.name}\n${b.value}` : blockMd(b));
  }
  const rows = rowsOf(spec);
  if (rows.length) { divider(); c.addActionRowComponents(...rows); }
  if (spec.footer) text(`-# ${spec.footer}`);
  if (!c.components.length) text('​');

  const flags = MessageFlags.IsComponentsV2;
  return { send: { components: [c], files, flags }, edit: { components: [c], files, attachments: [], flags }, container: true };
}

/**
 * The message for a spec in a look. Returns { send, edit, container }: `send` is for a new message, `edit` for changing an
 * existing one of the same layout (container is true for the container layout; an ordinary message cannot become one or the reverse).
 */
function render(spec, lookIn, guild) {
  const look = resolve(lookIn);
  if (look.style === 'message') return messageOut(spec);
  if (look.style === 'embed') return embedOut(spec, look);
  if (look.style === 'container') return containerOut(spec, look, guild);
  return fieldsOut(spec, look, guild);
}

/** Does this posted message use a container? */
const isContainer = (message) => !!message?.flags?.has?.(MessageFlags.IsComponentsV2);

module.exports = { STYLES, LEGACY, norm, STYLE_HELP, COLOURS, DEFAULT_LOOK, resolve, parse, markdown, render, isContainer, parseColour, colourName, hex, clip };
