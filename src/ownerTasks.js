/**
 * /owner > Scheduled tasks: things the bot does by itself at a time you pick (UK time).
 * Add a task: pick what it does, pick how often, type the time. Each task can be paused, run now, or deleted.
 */
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const tasks = require('./tasks');
const ui = require('./ownerUi');

const BLUE = 0x5865F2, GREEN = 0x57F287, AMBER = 0xFAA61A;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const ts = (t) => `<t:${Math.floor(t / 1000)}:f>`;
const KINDS = { daily: 'Every day', weekly: 'Every week', once: 'Once' };

function line(t) {
  const next = tasks.nextRun(t);
  const last = t.lastResult ? `${t.lastResult.ok ? '✅' : '⚠️'} ${t.lastResult.text}` : 'not run yet';
  return `${t.enabled ? '▶️' : '⏸️'} **${tasks.labelOf(t)}**: ${tasks.describe(t)}\n-# Next: ${next ? ts(next) : (t.enabled ? 'none' : 'paused')} · Last: ${last}`;
}

ui.helpFor('tasks', 'Jobs the bot does by itself at a time you pick, in UK time: backups, checks, restarts and scheduled announcements. Pick a kind to add one, then how often and the time.\n\nOpen a task to run it now, pause it or delete it. If the bot was off at the time, a task still runs when it comes back within six hours; later than that it is skipped.');
function viewList(note) {
  const list = tasks.all();
  const embed = ui.screen({ section: 'Scheduled tasks', title: 'Scheduled tasks', note,
    intro: ['Jobs the bot does by itself. Times are UK time. If the bot was off at the time, a task still runs when it comes back (within six hours); later than that it is skipped.', '',
      list.length ? list.map(line).join('\n\n') : 'No tasks yet. Pick one below to add it.'].join('\n').slice(0, 3900) });
  const add = new StringSelectMenuBuilder().setCustomId('owner:tk_type').setPlaceholder('Add a task…')
    .addOptions(Object.entries(tasks.TYPES).filter(([, v]) => !v.hidden).map(([k, v]) => ({ label: v.label, value: k, description: v.desc.slice(0, 100) })));
  const rows = [row(add)];
  if (list.length) rows.push(row(new StringSelectMenuBuilder().setCustomId('owner:tk_pick').setPlaceholder('Open a task…')
    .addOptions(list.slice(0, 25).map(t => ({ label: tasks.labelOf(t).slice(0, 100), value: t.id, description: tasks.describe(t).slice(0, 100) })))));
  rows.push(row(ui.helpButton('tasks'), btn('owner:to:grp_control', 'Back')));
  return { embeds: [embed], components: rows };
}

function viewKind(type) {
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Add: ${tasks.TYPES[type].label}`).setDescription(`${tasks.TYPES[type].desc}\n\nHow often?`);
  return { embeds: [embed], components: [row(...Object.entries(KINDS).map(([k, v]) => btn(`owner:tk_kind:${type}:${k}`, v, ButtonStyle.Primary)), btn('owner:tk_list', 'Cancel'))] };
}

function viewTask(id, note) {
  const t = tasks.find(id); if (!t) return viewList('That task no longer exists.');
  const embed = new EmbedBuilder().setColor(t.enabled ? GREEN : AMBER).setTitle(tasks.labelOf(t).slice(0, 256)).setDescription([note, line(t), t.type === 'announce' && t.data ? `-# Goes to ${t.data.guildIds?.length || 0} server(s) chosen when it was scheduled. A server that has since left or been blocked is skipped.` : null].filter(Boolean).join('\n\n'));
  return { embeds: [embed], components: [row(btn(`owner:tk_run:${id}`, 'Run now', ButtonStyle.Primary), btn(`owner:tk_tog:${id}`, t.enabled ? 'Pause' : 'Resume'), btn(`owner:tk_del:${id}`, 'Delete', ButtonStyle.Danger), btn('owner:tk_list', 'Back'))] };
}

function modal(type, kind) {
  const input = (id, label, ph) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setPlaceholder(ph).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(12));
  const fields = [input('time', 'Time (UK, 24-hour)', '03:30')];
  if (kind === 'weekly') fields.push(input('day', 'Day of the week', 'Mon, Tue, Wed…'));
  if (kind === 'once') fields.push(input('date', 'Date', '2026-12-25 or 25/12/2026'));
  return new ModalBuilder().setCustomId(`owner:tk_add:${type}:${kind}`).setTitle(`${tasks.TYPES[type].label}: ${KINDS[kind].toLowerCase()}`).addComponents(...fields);
}

async function handle(interaction, client) {
  const parts = interaction.customId.split(':'), action = parts[1], arg = parts[2];
  const go = async (v) => { await interaction.update(v); return true; };
  if (interaction.isModalSubmit() && action === 'tk_add') {
    const f = (k) => { try { return interaction.fields.getTextInputValue(k); } catch { return ''; } };
    const r = tasks.create({ type: arg, kind: parts[3], time: f('time'), day: f('day'), date: f('date'), by: interaction.user });
    await interaction.deferUpdate().catch(() => {});
    await interaction.editReply(r.ok ? viewTask(r.task.id, 'Added.') : viewKind(arg)).catch(() => {});
    if (!r.ok) await interaction.followUp({ content: r.error, flags: 64 }).catch(() => {});
    return true;
  }
  if (interaction.isStringSelectMenu()) {
    if (action === 'tk_type') return tasks.TYPES[interaction.values[0]] && !tasks.TYPES[interaction.values[0]].hidden ? go(viewKind(interaction.values[0])) : go(viewList('That is not a task type.'));
    if (action === 'tk_pick') return go(viewTask(interaction.values[0]));
    return false;
  }
  switch (action) {
    case 'tk_list': return go(viewList());
    case 'tk_kind': return tasks.TYPES[arg] && !tasks.TYPES[arg].hidden && KINDS[parts[3]] ? interaction.showModal(modal(arg, parts[3])).then(() => true) : go(viewList());
    case 'tk_tog': { const t = tasks.find(arg); if (t) tasks.setEnabled(arg, !t.enabled, interaction.user); return go(viewTask(arg, t ? (t.enabled ? 'Paused.' : 'Resumed.') : undefined)); }
    case 'tk_del': tasks.remove(arg, interaction.user); return go(viewList('Deleted.'));
    case 'tk_run': {
      await interaction.deferUpdate();
      const r = await tasks.runTask(arg, client, 'run by hand');
      await interaction.editReply(viewTask(arg, r.ok ? `Done: ${r.text}` : `Did not work: ${r.text}`)); return true;
    }
  }
  return false;
}

module.exports = { viewList, viewTask, viewKind, handle };
