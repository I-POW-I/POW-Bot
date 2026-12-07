/**
 * /owner > a server > Settings: look at everything one server has saved, change the common settings, reset an area or the
 * whole server (with an undo for 7 days). All the rules live in src/serverSettings.js; this file is only the screens.
 *
 * Why this exists: /setup works from inside a server, and Discord's channel and role pickers only list the server you
 * are in. From here you choose from that server's own channels and roles, listed by name.
 *
 * customIds: owner:ss_<action>:<serverId>[:<arg>[:<arg>]]
 * Only the bot owner (and bot admins the owner gave "Server settings" to) can use these.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const settings = require('./serverSettings');

const BLUE = 0x5865F2, AMBER = 0xFAA61A, RED = 0xED4245;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const clip = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
const ALL = '__all', NONE = '__none';
const ago = (at) => `<t:${Math.floor(at / 1000)}:R>`;
const AREA = new Map(settings.AREAS.map(a => [a.key, a]));

const gone = { embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Server not found').setDescription('The bot is not in that server any more.')], components: [] };
const choose = (customId, placeholder, options) => row(new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).addOptions(options.slice(0, 25)));

// ── Screens ───────────────────────────────────────────────────────────────────

async function viewHome(guild, note) {
  const groups = await settings.describe(guild), undo = settings.undoable(guild.id);
  const shown = new Set(groups.map(g => g.area));
  const lines = groups.map(g => `**${g.label}**: ${g.lines.length ? `${g.lines.length} setting${g.lines.length === 1 ? '' : 's'}` : ''}${g.lines.length && g.tables.length ? ', ' : ''}${g.tables.map(t => `${t.rows} ${settings.tableWords(t.name)}`).join(', ')}`);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Settings: ${guild.name}`).setDescription([note,
    'Everything this server has saved in the bot. Pick an area to read it in plain words and change the common settings. A reset only touches settings: never members\' data, and messages the bot already posted stay where they are.',
    '', lines.length ? lines.join('\n') : 'This server has nothing saved yet.',
    undo.length ? `\n${undo.length} reset${undo.length === 1 ? '' : 's'} can still be undone.` : null].filter(v => v !== null && v !== undefined && v !== '').join('\n').slice(0, 4000));
  const options = settings.AREAS.filter(a => shown.has(a.key) || settings.editableIn(a.key).length).map(a => ({ label: a.label, value: a.key, description: clip(a.desc, 100) }));
  return { embeds: [embed], components: [choose(`owner:ss_area:${guild.id}`, 'Open an area…', options),
    row(btn(`owner:ss_resetask:${guild.id}:${ALL}`, 'Reset the whole server…', ButtonStyle.Danger, !lines.length), btn(`owner:ss_undos:${guild.id}`, 'Undo a reset', ButtonStyle.Secondary, !undo.length), btn(`owner:ss_back:${guild.id}`, 'Back'))] };
}

async function viewArea(guild, areaKey, note) {
  const area = AREA.get(areaKey); if (!area) return viewHome(guild, 'That area does not exist.');
  const g = (await settings.describe(guild)).find(x => x.area === areaKey) || { lines: [], tables: [] };
  const saved = new Map(g.lines.map(l => [l.key, l]));
  const editable = settings.editableIn(areaKey);
  const lines = [...g.lines.map(l => `**${l.label}**: ${l.text}`), ...g.tables.map(t => `**${settings.tableWords(t.name).replace(/^./, c => c.toUpperCase())}**: ${t.rows}`)];
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`${area.label}: ${guild.name}`).setDescription([note, area.desc, '',
    lines.length ? lines.join('\n') : 'Nothing is saved in this area. The bot uses its defaults.',
    editable.length ? '' : null, editable.length ? '-# You can change the settings in the list below from here. The rest are changed in /setup inside the server, or reset here.' : '-# These are changed in /setup inside the server, or reset here.'].filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000));
  const components = [];
  if (editable.length) components.push(choose(`owner:ss_field:${guild.id}:${areaKey}`, 'Change a setting…', editable.map(k => ({ label: settings.labelOf(k), value: k, description: saved.has(k) ? clip(saved.get(k).text, 100) : 'Not saved: the default is used' }))));
  components.push(row(btn(`owner:ss_resetask:${guild.id}:${areaKey}`, 'Reset this area…', ButtonStyle.Danger, !lines.length), btn(`owner:ss_home:${guild.id}`, 'Back to settings')));
  return { embeds: [embed], components };
}

/** One setting you can change: what it is now, and the right control for it. */
async function viewField(guild, areaKey, key, note) {
  const f = settings.FIELDS[key]; if (!f) return viewArea(guild, areaKey, 'That setting cannot be changed from here.');
  const raw = require('./guildConfig').getGuildConfig(guild.id)[key], now = settings.current(guild.id, key);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(settings.labelOf(key)).setDescription([note, `**Now:** ${settings.say(guild, key, now === undefined ? null : now)}${raw === undefined || raw === null ? ' *(default)*' : ''}`].filter(Boolean).join('\n'));
  const back = btn(`owner:ss_area:${guild.id}:${areaKey}`, 'Back');
  const id = `owner:ss_set:${guild.id}:${key}`;
  if (f.type === 'channel') {
    const list = settings.postableChannels(guild), shown = list.slice(0, raw ? 23 : 24);
    embed.setDescription([embed.data.description, shown.length < list.length ? `-# Showing ${shown.length} of ${list.length} channels the bot can post in. Use "Enter an ID" for the others.` : null, !list.length ? 'The bot cannot post in any channel here.' : null].filter(Boolean).join('\n'));
    return { embeds: [embed], components: [...(shown.length ? [choose(id, 'Pick a channel…', [...(raw ? [{ label: 'Not set (clear it)', value: NONE }] : []), ...shown.map(c => ({ label: `#${c.name}`.slice(0, 100), value: c.id, default: c.id === raw }))])] : []),
      row(btn(`owner:ss_idask:${guild.id}:${key}`, 'Enter an ID…'), back)] };
  }
  if (f.type === 'role') {
    const list = settings.pickableRoles(guild, key), shown = list.slice(0, raw ? 23 : 24);
    embed.setDescription([embed.data.description, shown.length < list.length ? `-# Showing ${shown.length} of ${list.length} roles. Use "Enter an ID" for the others.` : null, f.give ? '-# Roles the bot hands out must pass the same safety check as in /setup, so powerful roles are not listed.' : null, !list.length ? 'There is no role that can be used.' : null].filter(Boolean).join('\n'));
    return { embeds: [embed], components: [...(shown.length ? [choose(id, 'Pick a role…', [...(raw ? [{ label: 'Not set (clear it)', value: NONE }] : []), ...shown.map(r => ({ label: `@${r.name}`.slice(0, 100), value: r.id, default: r.id === raw }))])] : []),
      row(btn(`owner:ss_idask:${guild.id}:${key}`, 'Enter an ID…'), back)] };
  }
  if (f.type === 'bool') return { embeds: [embed], components: [row(btn(`owner:ss_tog:${guild.id}:${key}`, now === false ? 'Turn on' : 'Turn off', now === false ? ButtonStyle.Success : ButtonStyle.Danger), back)] };
  if (f.type === 'choice') return { embeds: [embed], components: [choose(id, 'Choose…', Object.entries(f.choices).map(([v, label]) => ({ label: clip(label, 100), value: String(v), default: String(v) === String(now) }))), row(back)] };
  embed.setDescription([embed.data.description, `-# A whole number from ${f.min} to ${f.max}, in ${f.unit}.`].join('\n'));
  return { embeds: [embed], components: [row(btn(`owner:ss_numask:${guild.id}:${key}`, 'Change…', ButtonStyle.Primary), back)] };
}

async function viewResetAsk(guild, areaKey) {
  const keys = areaKey === ALL ? settings.AREAS.map(a => a.key) : [areaKey];
  const p = await settings.preview(guild, keys), name = areaKey === ALL ? 'everything' : AREA.get(areaKey).label;
  const what = [p.keys.length ? `${p.keys.length} saved setting${p.keys.length === 1 ? '' : 's'}` : null, ...p.tables.map(t => `${t.rows} ${settings.tableWords(t.name)}`)].filter(Boolean);
  return { embeds: [new EmbedBuilder().setColor(RED).setTitle(`Reset ${name} for ${guild.name}?`).setDescription([
    what.length ? `This removes ${what.join(', ')} and the bot goes back to its defaults for ${areaKey === ALL ? 'this server' : 'this area'}.` : 'There is nothing saved to remove.',
    '', 'It does **not** touch members\' data (voice time, cases, birthdays, suggestions, counts) or messages the bot already posted.', 'You can undo it for 7 days.'].join('\n'))],
  components: [row(btn(`owner:ss_resetyes:${guild.id}:${areaKey}`, 'Reset', ButtonStyle.Danger, !what.length), btn(areaKey === ALL ? `owner:ss_home:${guild.id}` : `owner:ss_area:${guild.id}:${areaKey}`, 'Cancel'))] };
}

function viewUndos(guild, note) {
  const list = settings.undoable(guild.id);
  if (!list.length) return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Undo a reset').setDescription([note, 'There is no reset to undo.'].filter(Boolean).join('\n'))], components: [row(btn(`owner:ss_home:${guild.id}`, 'Back to settings'))] };
  return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle(`Undo a reset: ${guild.name}`).setDescription([note, 'Resets can be undone for 7 days. Undoing puts back what that reset removed and replaces what is saved in those places now.', '',
    ...list.map(r => `**${r.scope}** · ${ago(r.at)}${r.by ? ` · ${r.by}` : ''}`)].filter(Boolean).join('\n'))],
  components: [choose(`owner:ss_undopick:${guild.id}`, 'Choose a reset…', list.map(r => ({ label: clip(r.scope, 100), value: r.id, description: new Date(r.at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' }))), row(btn(`owner:ss_home:${guild.id}`, 'Back to settings'))] };
}

function viewUndoAsk(guild, id) {
  const r = settings.undoable(guild.id).find(x => x.id === id);
  if (!r) return viewUndos(guild, 'That reset can no longer be undone.');
  const parts = [Object.keys(r.config).length ? `${Object.keys(r.config).length} setting${Object.keys(r.config).length === 1 ? '' : 's'}` : null, ...Object.entries(r.rows || {}).map(([t, rows]) => `${rows.length} ${settings.tableWords(t)}`)].filter(Boolean);
  return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle(`Undo "${clip(r.scope, 80)}"?`).setDescription([`Puts back ${parts.join(', ')}. Anything saved in those places since then is replaced.`, `Reset ${ago(r.at)}${r.by ? ` by ${r.by}` : ''}.`].join('\n'))],
    components: [row(btn(`owner:ss_undoyes:${guild.id}:${id}`, 'Undo it', ButtonStyle.Primary), btn(`owner:ss_undos:${guild.id}`, 'Cancel'))] };
}

const idModal = (guildId, key) => new ModalBuilder().setCustomId(`owner:ss_idsave:${guildId}:${key}`).setTitle(clip(settings.labelOf(key), 45)).addComponents(
  row(new TextInputBuilder().setCustomId('id').setLabel('ID (leave empty to clear)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(25).setPlaceholder('123456789012345678')));
const numModal = (guildId, key) => new ModalBuilder().setCustomId(`owner:ss_numsave:${guildId}:${key}`).setTitle(clip(settings.labelOf(key), 45)).addComponents(
  row(new TextInputBuilder().setCustomId('n').setLabel(`${settings.FIELDS[key].min} to ${settings.FIELDS[key].max}`.slice(0, 45)).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(6)));

// ── Interactions ──────────────────────────────────────────────────────────────

async function handle(interaction, client) {
  const parts = interaction.customId.split(':'), action = parts[1], gid = parts[2], arg = parts[3];
  if (!action.startsWith('ss_')) return false;
  const guild = client?.guilds?.cache?.get(gid);
  const go = async (v) => { if (interaction.deferred || interaction.replied) await interaction.editReply(v); else await interaction.update(v); return true; };
  if (!guild) return go(gone);
  const by = interaction.user;
  const areaOfKey = (key) => settings.areaOf(key);
  /** Apply a change, then show the setting again with the result. */
  const apply = async (key, value) => { const r = settings.setField(guild, key, value, by); return go(await viewField(guild, areaOfKey(key), key, r.ok ? `Saved. ${r.text}` : r.error)); };

  if (interaction.isModalSubmit()) {
    const f = (k) => { try { return interaction.fields.getTextInputValue(k).trim(); } catch { return ''; } };
    if (action === 'ss_idsave') { const v = f('id'); await interaction.deferUpdate().catch(() => {}); return apply(arg, v === '' ? null : v); }
    if (action === 'ss_numsave') { await interaction.deferUpdate().catch(() => {}); return apply(arg, f('n')); }
    return false;
  }
  if (interaction.isStringSelectMenu()) {
    const v = interaction.values[0];
    if (action === 'ss_area') return go(await viewArea(guild, v));
    if (action === 'ss_field') return go(await viewField(guild, arg, v));
    if (action === 'ss_set') return apply(arg, v === NONE ? null : v);
    if (action === 'ss_undopick') return go(viewUndoAsk(guild, v));
    return false;
  }
  switch (action) {
    case 'ss_open': case 'ss_home': return go(await viewHome(guild));
    case 'ss_area': return go(await viewArea(guild, arg));
    case 'ss_back': return go(await require('./ownerHub')._views.viewServer(guild, 0, by.id));
    case 'ss_tog': { const now = settings.current(guild.id, arg); return apply(arg, now === false ? true : false); }
    case 'ss_idask': await interaction.showModal(idModal(gid, arg)); return true;
    case 'ss_numask': await interaction.showModal(numModal(gid, arg)); return true;
    case 'ss_resetask': return go(await viewResetAsk(guild, arg));
    case 'ss_resetyes': {
      await interaction.deferUpdate().catch(() => {});
      const r = arg === ALL ? await settings.resetAll(guild, by) : await settings.resetArea(guild, arg, by);
      if (!r.ok) return go(arg === ALL ? await viewHome(guild, r.error) : await viewArea(guild, arg, r.error));
      return go(await viewHome(guild, `Reset done: removed ${r.summary}. The bot uses its defaults there now. You can undo it for 7 days.`));
    }
    case 'ss_undos': return go(viewUndos(guild));
    case 'ss_undoyes': {
      await interaction.deferUpdate().catch(() => {});
      const r = await settings.undo(guild, arg, by);
      return go(r.ok ? await viewHome(guild, `Put back: ${r.scope}.`) : viewUndos(guild, r.error));
    }
  }
  return false;
}

module.exports = { handle, viewHome, viewArea, viewField, viewResetAsk, viewUndos };
