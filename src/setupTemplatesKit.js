/**
 * Shared parts of the /setup > Templates screens: the small helpers, the in-progress state a person has open (kept in memory
 * for 30 minutes), who may do what, and finding a template by its reference.
 *
 * A template reference is the last part of a customId:  s_<starter>   t_<saved or shared template id>   x_<Discord template code>
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, TextInputBuilder, TextInputStyle } = require('discord.js');
const tpl = require('./templates');
const { STARTERS } = require('./templates/starters');
const access = require('./featureAccess');
const { getGuildConfig } = require('./guildConfig');
const kit = require('./setupKit');

const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(String(label).slice(0, 80)).setStyle(style).setDisabled(disabled);
const row = (...parts) => new ActionRowBuilder().addComponents(...parts.filter(Boolean));
const clip = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const input = (id, label, style, { value = '', max = 100, required = true, placeholder = '' } = {}) => {
  const i = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max);
  if (value) i.setValue(String(value).slice(0, max));
  if (placeholder) i.setPlaceholder(placeholder);
  return row(i);
};
const short = TextInputStyle.Short, long = TextInputStyle.Paragraph;
const back = (to, label = 'Back') => kit.backButton(to, label);

// ---------- what a person has open ----------
const drafts = new Map();
const DRAFT_TTL = 30 * 60_000;
function draftOf(guildId, userId) {
  const now = Date.now();
  for (const [k, v] of drafts) if (v.expires < now) drafts.delete(k);
  const key = `${guildId}:${userId}`;
  let d = drafts.get(key);
  if (!d) { d = { withSettings: false, groups: {}, share: {}, build: null, plan: null, discord: {}, lib: { query: '', category: null, sort: 'used', page: 0 } }; drafts.set(key, d); }
  d.expires = now + DRAFT_TTL;
  return d;
}

// ---------- who may do what ----------
const KEYS = { look: 'setup:templates', save: 'setup:templates.save', share: 'setup:templates.share', apply: 'setup:templates.apply', delete: 'setup:templates.delete' };
const NAMES = { look: 'look at templates', save: 'save and edit templates', share: 'share templates', apply: 'add a template to this server', delete: 'delete things through a template' };
const can = (interaction, what) => access.canInteraction(interaction, KEYS[what]);
const ownerOnlyDelete = (guildId) => !!getGuildConfig(guildId).templateDeleteOwnerOnly;
/** Deleting needs the delete entry, and the server owner when that switch is on. */
const canDelete = (interaction) => can(interaction, 'delete') && (!ownerOnlyDelete(interaction.guild.id) || interaction.user.id === interaction.guild.ownerId);
const notAllowed = (what) => ({
  embeds: [new EmbedBuilder().setColor(kit.AMBER).setTitle('Templates').setDescription(`You are not allowed to ${NAMES[what]}. ${what === 'apply' || what === 'share' || what === 'delete' ? 'It needs the **Administrator** permission, or a bot manager role that was given this.' : 'It needs the **Manage Server** permission, or a bot manager role that was given this.'}\n\nThe server owner can change this under **Setup > Who can do what > Templates**.`)],
  components: [row(back('templates'))],
});

// ---------- finding a template ----------
/** → { ref, kind: 'starter' | 'own' | 'shared' | 'discord', name, description, layout, settings, row, credit, error? } or null */
async function find(guild, ref, user = null) {
  const [type, ...rest] = String(ref || '').split('_'), key = rest.join('_');
  if (type === 's' && STARTERS[key]) {
    const s = STARTERS[key];
    return { ref, kind: 'starter', name: s.name, description: s.description, layout: tpl.sanitise(s.data), settings: null, row: null, credit: 'Made by POW-Bot', category: s.category };
  }
  if (type === 't' && /^\d+$/.test(key)) {
    const r = await tpl.visibleTo(Number(key), guild.id);
    if (!r) return null;
    const own = String(r.guild_id) === guild.id;
    let opened; try { opened = tpl.open(r); } catch (err) { return { ref, error: err.message, name: r.name, row: r, kind: own ? 'own' : 'shared' }; }
    return { ref, kind: own ? 'own' : 'shared', name: r.name, description: r.description, layout: opened.layout, settings: opened.settings, row: r, credit: own ? null : tpl.creditOf(r), category: r.category };
  }
  if (type === 'x' && user) {
    const d = draftOf(guild.id, user.id).discord[key];
    return d ? { ref, kind: 'discord', ...d } : null;
  }
  return null;
}

const STATE = {
  none:     () => '🔒 Private to this server',
  pending:  (t) => `⏳ Waiting for the bot owner to look at it (${t.visibility === 'library' ? 'share code and library' : 'share code'})`,
  approved: (t) => `✅ Shared${t.visibility === 'library' ? ' and in the library' : ''} · code **${t.code}**`,
  rejected: (t) => `⚠️ Not approved${t.review_note ? `: ${t.review_note}` : ''}`,
};
const stateOf = (t) => (STATE[t.review] || STATE.none)(t);
const pill = (t) => (t.review === 'approved' ? '✅' : t.review === 'pending' ? '⏳' : t.review === 'rejected' ? '⚠️' : '🔒');

const confirmView = (title, text, yesId, yesLabel, noId, style = ButtonStyle.Primary, noLabel = 'Cancel') =>
  ({ embeds: [new EmbedBuilder().setColor(kit.AMBER).setTitle(title).setDescription(text)], components: [row(button(yesId, yesLabel, style), button(noId, noLabel))] });

const nameModal = (ModalBuilder, id, title, name = '', description = '') => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(
  input('name', 'Name', short, { value: name, max: tpl.NAME_MAX, placeholder: 'e.g. My gaming server' }),
  input('desc', 'What it is for (optional)', long, { value: description, max: tpl.DESC_MAX, required: false }));

module.exports = {
  button, row, clip, plural, input, short, long, back, drafts, draftOf, DRAFT_TTL,
  KEYS, can, canDelete, ownerOnlyDelete, notAllowed, find, STATE, stateOf, pill, confirmView, nameModal,
};

// ---------- small shared pieces ----------
const { PermissionsBitField } = require('discord.js');
/** Names of the strong permissions a role carries ("Administrator, Manage Roles"), or ''. */
function strongOf(bits) {
  try {
    const have = new PermissionsBitField(BigInt(bits || 0)), strong = new PermissionsBitField(tpl.POWERFUL);
    const names = have.toArray().filter(n => strong.has(n)).map(n => n.replace(/([a-z])([A-Z])/g, '$1 $2'));
    if (have.has('Administrator')) names.unshift('Administrator (left out of the template)');
    return names.join(', ');
  } catch { return ''; }
}
module.exports.strongOf = strongOf;
