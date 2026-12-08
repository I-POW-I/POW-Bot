/**
 * Which look a message gets: image cards, the classic Discord embeds, or smart (cards, but classic embeds when a message is
 * too long to read as a picture: Discord shows pictures at a limited height, so long text becomes small).
 */

const { getGuildConfig } = require('../guildConfig');

const AREAS = [
  { key: 'setup',    label: 'Setup screens',        desc: 'The /setup pages' },
  { key: 'logs',     label: 'Logs',                 desc: 'Entries in your log channels' },
  { key: 'commands', label: 'Commands and buttons', desc: 'Replies to commands, buttons and menus' },
  { key: 'posts',    label: 'Posts and alerts',     desc: 'Verification, reaction roles, announcements and anything else not made to be looked at' },
];
const STYLES = ['auto', 'card', 'embed'];
const MIN_SMART_SCALE = 0.62;   // a card Discord would shrink below this (a picture shows at most ~550x400) is sent as a classic embed in smart mode

const globalOn = () => { try { return require('../globalConfig').featureEnabled('cardPanels'); } catch { return true; } };
const ownerForced = (guildId) => { try { const v = require('../globalConfig').get().uiOverrides?.[guildId]; return STYLES.includes(v) ? v : null; } catch { return null; } };

/** The server's saved choices. */
const settings = (guildId) => {
  const u = (guildId && getGuildConfig(guildId).uiStyle) || {};
  return { all: STYLES.includes(u.all) ? u.all : null, cards: STYLES.includes(u.cards) ? u.cards : null, ...Object.fromEntries(AREAS.map(a => [a.key, STYLES.includes(u[a.key]) ? u[a.key] : null])) };
};

/**
 * 'auto' (a card, or a classic embed if it is too long to read as a picture), 'card' or 'embed' for a message.
 * `showpiece` marks the messages meant to be looked at (see the top of this file).
 */
function styleFor(guildId, area, showpiece = false) {
  if (!globalOn()) return 'embed';
  const show = showpiece;
  const resolve = (v) => (v === 'card' || v === 'embed' ? v : show ? 'auto' : 'embed');
  if (area === 'owner' || !guildId) return resolve(null);
  const forced = ownerForced(guildId);
  if (forced) return resolve(forced);
  const s = settings(guildId);
  return resolve(show ? (s.cards || s.all) : (s[area] || s.all));
}

/** Which area a send belongs to, from what is sending it. */
function areaOf(source) {
  try {
    if (!source) return 'posts';
    const id = String(source.commandName || source.customId || '');
    if (source.commandName) return source.commandName === 'setup' ? 'setup' : source.commandName === 'owner' ? 'owner' : 'commands';
    if (source.customId) return id.startsWith('setup:') ? 'setup' : id.startsWith('owner:') ? 'owner' : 'commands';
    const guild = source.guild || source.channel?.guild;
    const channelId = source.channelId || source.channel?.id || source.id;
    if (guild && channelId && require('../messageStore').isLogChannel(guild.id, channelId)) return 'logs';
  } catch { /* fall through */ }
  return 'posts';
}

const ACCENTS = { default: ['Default blue', null], green: ['Green', 0x57F287], teal: ['Teal', 0x1ABC9C], purple: ['Purple', 0x9B59B6], pink: ['Pink', 0xEB459E], red: ['Red', 0xED4245], orange: ['Orange', 0xE67E22], gold: ['Gold', 0xFFC857], grey: ['Grey', 0x99AAB5] };
/** The server's accent colour as a number, or null for the default. */
const accentOf = (guildId) => { const k = getGuildConfig(guildId).accent; return ACCENTS[k]?.[1] ?? null; };

module.exports = { ACCENTS, accentOf, AREAS, STYLES, MIN_SMART_SCALE, settings, styleFor, areaOf };
