/**
 * /owner > Templates: the review queue for server templates other servers want to share.
 *
 * A server can share a template with a code, and optionally list it in the library. Nothing is shared until it is approved
 * here. You see the layout (role and channel names, who can see what) and the names of any bot settings it carries, never
 * anything about the server's members. A shared template can be taken down later; its code stops working at once.
 */
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const tpl = require('./templates');
const lib = require('./templateLibrary');

const BLUE = 0x5865F2, GREEN = 0x57F287, AMBER = 0xFAA61A;
const row = (...c) => new ActionRowBuilder().addComponents(...c.filter(Boolean));
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const clip = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
const ago = (ms) => (ms ? `<t:${Math.floor(Number(ms) / 1000)}:R>` : 'never');
const how = (t) => (t.visibility === 'library' ? 'share code and library' : 'share code only');

const ui = require('./ownerUi');
ui.helpFor('templates', 'Servers can share a template with a code and list it in the library. Nothing works for anyone else until you approve it here.\n\nReview a waiting template to see what it would add, then approve or refuse it. Shared templates can be opened again later.');
async function viewList(note) {
  const waiting = await tpl.pending(), shared = await tpl.approved(), reported = await lib.reported();
  const embed = ui.screen({ section: 'Templates', title: 'Templates', note, colour: waiting.length ? AMBER : BLUE,
    intro: 'Servers can share a template with a code, and list it in the library. Nothing works for anyone else until you approve it here.',
    fields: [[`Waiting for review (${waiting.length})`, waiting.length ? [...waiting.slice(0, 8).map(t => `• **${clip(t.name, 60)}** from ${clip(t.guild_name || t.guild_id, 40)} (${how(t)}) · sent ${ago(t.updated_at)}`), waiting.length > 8 ? `…and ${waiting.length - 8} more` : null].filter(Boolean).join('\n') : 'None'],
      [`Reported (${reported.length})`, reported.length ? [...reported.slice(0, 6).map(t => `• **${clip(t.name, 60)}** · ${t.reports} report${t.reports === 1 ? '' : 's'} · from ${clip(t.guild_name || t.guild_id, 40)}`), reported.length > 6 ? `…and ${reported.length - 6} more` : null].filter(Boolean).join('\n') : 'None'],
      ['Shared', `${shared.length} (${shared.filter(t => t.visibility === 'library').length} in the library, ${shared.filter(t => t.featured).length} featured)`]] });
  const comps = [];
  if (waiting.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('owner:tp_open').setPlaceholder('Review a template…')
    .addOptions(waiting.slice(0, 25).map(t => ({ label: clip(t.name, 100), value: String(t.id), description: clip(`${t.guild_name || t.guild_id} · ${how(t)}`, 100) })))));
  if (reported.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('owner:tp_open').setPlaceholder('Look at a reported template…')
    .addOptions(reported.slice(0, 25).map(t => ({ label: clip(t.name, 100), value: String(t.id), description: clip(`${t.reports} report${t.reports === 1 ? '' : 's'} · ${t.guild_name || t.guild_id}`, 100) })))));
  if (shared.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('owner:tp_open').setPlaceholder('Look at a shared template…')
    .addOptions(shared.slice(0, 25).map(t => ({ label: clip(t.name, 100), value: String(t.id), description: clip(`${t.guild_name || t.guild_id} · added ${t.uses} time${t.uses === 1 ? '' : 's'}`, 100) })))));
  comps.push(row(ui.helpButton('templates'), btn('owner:to:grp_bot', 'Back')));
  return { embeds: [embed], components: comps };
}

async function viewOne(id, note) {
  const t = await tpl.row(id);
  if (!t) return { ...(await viewList()), content: 'That template no longer exists.' };
  let body;
  try {
    const { layout, settings } = tpl.open(t);
    const groups = settings ? Object.entries(settings.groups).map(([g, v]) => `${tpl.GROUPS[g].label} (${Object.keys(v).length} setting${Object.keys(v).length === 1 ? '' : 's'})`) : [];
    const power = tpl.powerfulRoles(layout);
    body = [tpl.countLine(tpl.counts(layout)), '', tpl.outline(layout, 2000), '', power.length ? `Roles with powerful permissions: ${power.join(', ')}` : 'No role has powerful permissions.', groups.length ? `Bot settings carried: ${groups.join(', ')}` : 'No bot settings carried.'];
  } catch (err) { body = [`⚠️ ${err.message}`]; }
  const credit = tpl.creditOf(t);
  const state = { none: 'private', pending: 'waiting for review', approved: `approved · code ${t.code}`, rejected: `not approved${t.review_note ? `: ${t.review_note}` : ''}` }[t.review] || t.review;
  const checkList = t.visibility === 'private' ? [] : await lib.checks(t);
  const reports = t.reports ? await lib.reportsFor(t.id) : [];
  const embed = new EmbedBuilder().setColor(t.review === 'approved' ? GREEN : AMBER).setTitle(clip(t.name, 100)).setDescription([
    note,
    t.review === 'pending' ? '**Waiting for review**' : null,
    t.description || '*No description.*',
    `From **${t.guild_name || 'unknown'}** (${t.guild_id}) · asked for: ${how(t)} · shown as: ${credit ? `**${credit}**` : 'no name'} · category: ${t.category || 'Other'}`,
    `Status: ${state}${t.featured ? ' · ⭐ featured' : ''} · added ${t.uses} time${t.uses === 1 ? '' : 's'} · ♥ ${t.likes || 0} · version ${t.version || 1} · saved ${ago(t.updated_at)}`,
    checkList.length ? `\n**Automatic checks**\n${checkList.map(c => `${c.level === 'ok' ? '✅ OK' : '👀 Look'} · ${c.text}`).join('\n')}` : null,
    reports.length ? `\n**Reports**\n${reports.slice(0, 5).map(r => `• server ${r.guild_id}: ${clip(r.reason || 'no reason given', 150)}`).join('\n')}` : null,
    '',
    ...body,
  ].filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000));
  const waiting = t.review === 'pending', live = t.review === 'approved', inLib = t.visibility === 'library';
  return { embeds: [embed], components: [row(
    waiting ? btn(`owner:tp_ok:${t.id}`, 'Approve', ButtonStyle.Success) : null,
    waiting && inLib ? btn(`owner:tp_okf:${t.id}`, 'Approve and feature', ButtonStyle.Success) : null,
    waiting || live ? btn(`owner:tp_no:${t.id}`, waiting ? 'Not approved…' : 'Take down…', ButtonStyle.Danger) : null,
    live && inLib ? btn(`owner:tp_feat:${t.id}`, t.featured ? 'Stop featuring' : 'Feature') : null,
    t.reports ? btn(`owner:tp_clear:${t.id}`, 'Clear reports') : null,
  ), row(btn('owner:tp_list', 'Back'))] };
}

const reasonModal = (id, live) => new ModalBuilder().setCustomId(`owner:tp_reason:${id}`).setTitle(live ? 'Take it down' : 'Not approved').addComponents(
  row(new TextInputBuilder().setCustomId('why').setLabel('What the server sees as the reason').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(300)
    .setPlaceholder('For example: channel names are not suitable for a public library')));

async function handle(interaction) {
  const parts = interaction.customId.split(':'), action = parts[1], by = interaction.user;
  const go = async (v) => { await interaction.update(v); return true; };
  if (action === 'tp_list') return go(await viewList());
  if (action === 'tp_open') return go(await viewOne(Number(interaction.isStringSelectMenu() ? interaction.values[0] : parts[2])));
  const id = Number(parts[2]);
  if (action === 'tp_ok') {
    const res = await tpl.approve(id, by);
    return go(await viewOne(id, res.ok ? `Approved. The code is **${res.template.code}**${res.template.visibility === 'library' ? ' and it is in the library' : ''}.` : res.error));
  }
  if (action === 'tp_okf') {
    const res = await tpl.approve(id, by);
    if (res.ok && res.template.visibility === 'library') await lib.setFeatured(id, true, by);
    return go(await viewOne(id, res.ok ? `Approved${res.template.visibility === 'library' ? ' and featured' : ''}. The code is **${res.template.code}**.` : res.error));
  }
  if (action === 'tp_feat') { const t = await tpl.row(id); const res = await lib.setFeatured(id, !(t && t.featured), by); return go(await viewOne(id, res.ok ? (t.featured ? 'No longer featured.' : 'Featured. It shows first in the library.') : res.error)); }
  if (action === 'tp_clear') { await lib.clearReports(id, by); return go(await viewOne(id, 'The reports are cleared.')); }
  if (action === 'tp_no') { const t = await tpl.row(id); if (!t) return go(await viewList()); await interaction.showModal(reasonModal(id, t.review === 'approved')); return true; }
  if (action === 'tp_reason') {
    await interaction.deferUpdate();
    const res = await tpl.reject(id, interaction.fields.getTextInputValue('why'), by);
    await interaction.editReply(await viewOne(id, res.ok ? 'Done. The code no longer works, and the server can see why.' : res.error));
    return true;
  }
  return false;
}

module.exports = { viewList, viewOne, handle };
