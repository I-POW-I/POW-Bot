/**
 * /owner > Messages: the wording of what the bot says.
 * Pick a ready-made preset, change its text, or write your own. Open a message to servers, or lock it.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const messages = require('./messages');
const ui = require('./ownerUi');
const { audit } = require('./diagnostics');

const BLUE = 0x5865F2;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const clip = (t, n) => String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t);

function stateText(key) {
  const s = messages.setting(key), m = messages.get(key), t = messages.ownerText(key);
  const base = s.preset === 'custom' ? 'your own text' : `${messages.preset(m, s.preset).label} preset${t.source === 'edited' ? ' (edited)' : ''}`;
  return `${base}${s.serversMayChange ? '' : ', locked'}`;
}

const areaList = () => [...new Set(messages.REGISTRY.map(m => m.area))];

ui.helpFor('messages', 'The wording of what the bot says. Pick a group, then open a message to choose a preset, change the text or write your own. A message can be locked so servers cannot change it.\n\nWhat servers can reword themselves is shown on each message, with the place in /setup where they do it.');
function viewList(note) {
  const embed = ui.screen({ section: 'Messages', title: 'Messages', note, intro: 'The wording of what the bot says. Pick a group, then open a message to choose a preset, change its text or write your own.',
    fields: [...areaList().slice(0, 20).map(a => { const all = messages.REGISTRY.filter(m => m.area === a), changed = all.filter(m => messages.isChanged(m.key)).length; return [a, `${all.length} message${all.length === 1 ? '' : 's'}${changed ? `, ${changed} changed` : ''}`]; }),
      ['Already here', messages.COVERAGE.on.join(' · ')], ['Still worded in the code', messages.COVERAGE.still.join(' · ')]], inline: true });
  const menu = new StringSelectMenuBuilder().setCustomId('owner:msg_area').setPlaceholder('Pick a group of messages…')
    .addOptions(areaList().slice(0, 25).map(a => ({ label: clip(a, 100), value: a })));
  return { embeds: [embed], components: [row(menu), row(ui.helpButton('messages'), btn('owner:to:grp_bot', 'Back'))] };
}

function viewArea(area, note) {
  const list = messages.REGISTRY.filter(m => m.area === area);
  if (!list.length) return viewList('That group does not exist.');
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(area).setDescription([note, ...list.map(m => `${messages.isChanged(m.key) ? '✏️' : '▫️'} ${clip(m.label, 70)}: ${stateText(m.key)}`)].filter(Boolean).join('\n').slice(0, 4000));
  const menu = new StringSelectMenuBuilder().setCustomId('owner:msg_open').setPlaceholder('Open a message…')
    .addOptions(list.slice(0, 25).map(m => ({ label: clip(m.label, 100), value: m.key, description: clip(stateText(m.key), 100) })));
  return { embeds: [embed], components: [row(menu), row(btn('owner:msg_list', 'Back to groups'))] };
}

function viewMessage(key, note) {
  const m = messages.get(key);
  if (!m) return viewList('That message does not exist.');
  const s = messages.setting(key), view = messages.render(key, null, messages.sampleVars(key));
  const info = new EmbedBuilder().setColor(BLUE).setTitle(m.label).setDescription([note, m.desc, '',
    `**In use:** ${stateText(key)}`, `**Servers can change it:** ${!messages.serverPlace(key) ? 'no, owner only (servers have no place to edit this one)' : s.serversMayChange ? `yes, in /setup > ${messages.serverPlace(key)}` : 'no, owner only (this is where a premium option can go later)'}`,
    messages.serversWithOwn(key) ? `**Servers with their own wording:** ${messages.serversWithOwn(key)}${s.serversMayChange ? '' : ' (kept, but not shown while this is locked)'}` : null,
    `**Placeholders:** ${m.vars.map(v => `\`{${v}}\` ${messages.VARS[v]?.label || ''}`).join(' · ')}`, '', '**Preview** (with sample values)'].filter(x => x !== undefined && x !== null && x !== false).join('\n'));
  const preview = new EmbedBuilder().setColor(view.colour ?? BLUE).setDescription(m.plain ? view.description : `**${view.title}**\n${view.description}`);
  const presetMenu = new StringSelectMenuBuilder().setCustomId(`owner:msg_preset:${key}`).setPlaceholder('Pick a preset…')
    .addOptions([...m.presets.map(p => ({ label: p.label, value: p.id, description: clip(p.title, 100), default: s.preset === p.id })), { label: 'My own text', value: 'custom', description: 'Write it yourself', default: s.preset === 'custom' }]);
  const buttons = [btn(`owner:msg_edit:${key}`, 'Edit text…', ButtonStyle.Primary), btn(`owner:msg_new:${key}`, 'Write from scratch…'), btn(`owner:msg_lock:${key}`, s.serversMayChange ? 'Lock for servers' : 'Let servers change it', ButtonStyle.Secondary, !messages.serverPlace(key)), btn(`owner:msg_reset:${key}`, 'Reset', ButtonStyle.Danger, !messages.isChanged(key))];
  const rows = [row(presetMenu), row(...buttons)];
  const extra = [];
  if (key === 'checkpoint.warning') extra.push(btn('owner:msg_push', 'Update posted warnings'));
  if (key === 'verify.prompt' || key === 'onboarding.prompt') extra.push(btn(`owner:msg_pushmsg:${key}`, 'Update posted messages'));
  extra.push(btn(`owner:msg_back:${key}`, 'Back'));
  rows.push(row(...extra));
  return { embeds: [info, preview], components: rows };
}

function textModal(kind, key) {
  const m = messages.get(key), cur = kind === 'edit' ? messages.ownerText(key) : { title: '', body: '' };
  const title = new TextInputBuilder().setCustomId('title').setLabel('Title').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(messages.TITLE_MAX);
  const body = new TextInputBuilder().setCustomId('body').setLabel(`Text (placeholders: ${m.vars.map(v => `{${v}}`).join(' ')})`.slice(0, 45)).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(4000);
  if (cur.title) title.setValue(cur.title.slice(0, messages.TITLE_MAX)); if (cur.body) body.setValue(cur.body.slice(0, 4000));
  return new ModalBuilder().setCustomId(`owner:msg_${kind}save:${key}`).setTitle(kind === 'edit' ? 'Edit the text' : 'Write your own').addComponents(row(title), row(body));
}

/** Re-post or refresh the warning in every server that has the Check Point on. */
async function pushWarnings(client) {
  const cp = require('./checkpoint'), { listGuildIds } = require('./guildConfig'); let done = 0, failed = 0;
  for (const id of listGuildIds()) {
    const guild = client.guilds.cache.get(id), s = guild && cp.settings(id);
    if (!s?.enabled || !s.channelId || !s.messageId) continue;
    try { const ch = await client.channels.fetch(s.channelId).catch(() => null); if (ch) { await cp.postWarning(guild, ch, s); done++; } else failed++; } catch { failed++; }
  }
  return { done, failed };
}

/** Change the verification or onboarding message in place in every server that has posted one. */
async function pushPrompts(client, key) {
  const { listGuildIds } = require('./guildConfig'); let done = 0, failed = 0;
  for (const id of listGuildIds()) {
    const guild = client.guilds.cache.get(id); if (!guild) continue;
    const mod = key === 'verify.prompt' ? require('./verification') : require('./onboarding'), s = mod.settings(id);
    if (!s.channelId || !s.messageId) continue;
    (await mod.updatePrompt(guild).catch(() => false)) ? done++ : failed++;
  }
  return { done, failed };
}

async function handle(interaction, client) {
  const id = interaction.customId, parts = id.split(':'), action = parts[1], key = parts[2], by = interaction.user;
  const go = async (view) => { if (interaction.deferred || interaction.replied) await interaction.editReply(view); else await interaction.update(view); return true; };

  if (interaction.isModalSubmit()) {
    const title = interaction.fields.getTextInputValue('title'), body = interaction.fields.getTextInputValue('body');
    if (!messages.get(key)) return go(viewList('That message does not exist.'));
    if (action === 'msg_editsave') messages.setText(key, title, body); else messages.setCustom(key, title, body);
    const bad = messages.unknownVars(key, title, body);
    audit({ action: 'Message wording changed', actor: by, details: messages.get(key).label });
    return go(viewMessage(key, `Saved.${bad.length ? ` These placeholders are not available in this message and will show as blank: ${bad.map(v => `\`{${v}}\``).join(', ')}.` : ''}`));
  }
  if (interaction.isStringSelectMenu()) {
    const v = interaction.values[0];
    if (action === 'msg_area') return go(viewArea(v));
    if (action === 'msg_open') return go(viewMessage(v));
    if (action === 'msg_preset') {
      if (!messages.get(key) || (v !== 'custom' && !messages.get(key).presets.some(p => p.id === v))) return go(viewMessage(key, 'That preset does not exist.'));
      if (v === 'custom' && !messages.setting(key).custom) return interaction.showModal(textModal('new', key)).then(() => true);
      messages.pickPreset(key, v);
      audit({ action: 'Message preset changed', actor: by, details: `${messages.get(key).label}: ${v}` });
      return go(viewMessage(key, 'Saved.'));
    }
    return false;
  }
  switch (action) {
    case 'msg_list': return go(viewList());
    case 'msg_back': return go(viewArea(messages.get(key)?.area));
    case 'msg_edit': return interaction.showModal(textModal('edit', key)).then(() => true);
    case 'msg_new':  return interaction.showModal(textModal('new', key)).then(() => true);
    case 'msg_lock': {
      if (!messages.serverPlace(key)) return go(viewMessage(key, 'Servers have no place to edit this message, so it stays owner only.'));
      const on = !messages.setting(key).serversMayChange;
      messages.setServersMayChange(key, on);
      audit({ action: 'Message lock changed', actor: by, details: `${messages.get(key).label}: servers ${on ? 'can' : 'cannot'} change it` });
      return go(viewMessage(key, on ? 'Servers can change this message again.' : 'Locked. Servers use your wording.'));
    }
    case 'msg_reset': messages.reset(key); audit({ action: 'Message reset', actor: by, details: messages.get(key).label }); return go(viewMessage(key, 'Back to the first preset.'));
    case 'msg_pushmsg': {
      await interaction.deferUpdate();
      const r = await pushPrompts(client, key);
      audit({ action: 'Posted messages updated', actor: by, details: `${messages.get(key).label}: ${r.done} updated, ${r.failed} failed` });
      return go(viewMessage(key, `Updated the posted message in ${r.done} server${r.done === 1 ? '' : 's'}${r.failed ? `, ${r.failed} could not be reached` : ''}.`));
    }
    case 'msg_push': {
      await interaction.deferUpdate();
      const r = await pushWarnings(client);
      audit({ action: 'Check Point warnings updated', actor: by, details: `${r.done} updated, ${r.failed} failed` });
      return go(viewMessage('checkpoint.warning', `Updated the posted warning in ${r.done} server${r.done === 1 ? '' : 's'}${r.failed ? `, ${r.failed} could not be reached` : ''}.`));
    }
  }
  return false;
}

module.exports = { viewList, viewMessage, handle, textModal, pushWarnings };
