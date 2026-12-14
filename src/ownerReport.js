/**
 * /owner > Servers: what is wrong in one server, and the messages the bot has posted there.
 *
 *   problemsOf(guild)    the permissions the bot is missing, what Discord refused lately, and recent errors, from memory (no calls)
 *   viewReport(guild)    one screen with all of that, the posted messages that are broken, and the latest changes
 *   viewPosted(guild)    every message the bot posted in the server, still there or not, with Update buttons
 *
 * Ids: owner:rp_open|rp_posted|rp_srv:<guild>, owner:rp_upd:<guild> (menu), owner:rp_updall:<guild>.
 * Looking is open to anyone with the Support ability; updating a post needs "Server actions".
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const globalConfig = require('./globalConfig');
const ui = require('./ownerUi');
const access = require('./access');
const posted = require('./postedMessages');
const { audit, getGuildProblems } = require('./diagnostics');

const row = (...c) => new ActionRowBuilder().addComponents(...c.filter(Boolean));
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const ts = (t, f = 'R') => `<t:${Math.floor(t / 1000)}:${f}>`;
const clip = (text, n) => (String(text).length > n ? `${String(text).slice(0, n - 1)}…` : String(text));

/** What is wrong right now, from what the bot already knows. Never asks Discord anything. */
function problemsOf(guild) {
  let missing = [], refusals = [], errors = [];
  try { missing = require('./botPermissions').missingServerWide(guild); } catch { /* not known */ }
  try { refusals = require('./serverProblems').recent(guild.id); } catch { /* not known */ }
  try { errors = getGuildProblems(guild.name).filter(e => e.level === 'ERROR' || e.level === 'WARN'); } catch { /* not known */ }
  return { missing, refusals, errors };
}
const problemCount = (guild) => { const p = problemsOf(guild); return p.missing.length + p.refusals.length + p.errors.length; };

const notHere = () => ({ embeds: [ui.screen({ section: 'Servers', title: 'Server not found', intro: 'The bot is not in that server any more.' })], components: [row(btn('owner:to:servers', 'Back to servers'))] });

async function viewReport(guild, userId) {
  if (!guild) return notHere();
  const p = problemsOf(guild);
  let list = [];
  try { list = await posted.list(guild); } catch { /* the posted part is left out */ }
  const broken = list.filter(x => !x.ok), total = p.missing.length + p.refusals.length + p.errors.length + broken.length;
  const changes = (globalConfig.get().audit || []).filter(a => a.guild === guild.name).slice(-5).reverse();
  let used = []; try { used = require('./usageStats').featuresFor(guild.id, 30); } catch { /* not counted */ }
  const fields = [
    ['Missing permissions', p.missing.length ? p.missing.join(', ') : 'None'],
    ['Discord refused lately', p.refusals.length ? p.refusals.slice(0, 5).map(r => `${r.what}${r.needs ? ` (needs ${r.needs})` : ''}${r.channelId ? ` in <#${r.channelId}>` : ''} · ${r.count}× · ${ts(r.at)}`).join('\n') : 'Nothing'],
    ['Recent errors here', p.errors.length ? p.errors.slice(0, 5).map(e => `${ts(e.at)} ${clip(e.text.replace(/\s+/g, ' '), 140)}`).join('\n') : 'None since the last restart'],
    ['Posted messages', list.length ? `${list.length - broken.length} fine · ${broken.length} to look at${broken.length ? `\n${broken.slice(0, 6).map(b => `⚠️ ${b.kind}: ${b.label} (${b.text})`).join('\n')}` : ''}` : 'The bot has posted none that it can update'],
    ['Used in the last 30 days', used.length ? used.slice(0, 8).map(([f, n]) => `${f} (${n})`).join(', ') : 'Nothing counted yet'],
    ['Latest changes', changes.length ? changes.map(a => `${ts(a.at)} ${clip(a.action, 80)}${a.actor ? ` · ${a.actor}` : ''}`).join('\n') : 'None recorded'],
  ];
  const embed = ui.screen({ section: 'Servers', title: `${guild.name}: report`, fields, colour: total ? ui.AMBER : ui.BLUE,
    intro: total ? `⚠️ ${total} thing${total === 1 ? '' : 's'} to look at.` : '✅ Nothing looks wrong.',
    footer: 'Missing permissions, refusals and errors are what the bot has seen since it last started.' });
  return { embeds: [embed], components: [row(btn(`owner:rp_open:${guild.id}`, 'Refresh', ButtonStyle.Primary), btn(`owner:rp_posted:${guild.id}`, 'Posted messages'), btn(`owner:rp_srv:${guild.id}`, 'Back to the server'))] };
}

async function viewPosted(guild, userId, note) {
  if (!guild) return notHere();
  const list = await posted.list(guild);
  const mayUpdate = access.can(userId, 'server_actions');
  const lines = list.map(x => `${x.ok ? (x.state === 'notposted' ? '⬜' : '✅') : '⚠️'} **${x.kind}**: ${x.label}${x.channelId ? ` · <#${x.channelId}>` : ''}\n└ ${x.text}`);
  const embed = ui.screen({ section: 'Servers', title: `${guild.name}: posted messages`, note, colour: list.some(x => !x.ok) ? ui.AMBER : ui.BLUE,
    intro: lines.length ? lines.join('\n').slice(0, 3800) : 'The bot has posted nothing in this server that it can update from here.',
    footer: 'Covers the verification message, ticket and application panels, Message builder posts, role menus and the voice panel.' });
  const live = list.filter(x => x.state === 'ok');
  const menu = mayUpdate && list.length
    ? [row(new StringSelectMenuBuilder().setCustomId(`owner:rp_upd:${guild.id}`).setPlaceholder('Update one of them…').addOptions(list.slice(0, 25).map(x => ({ label: `${x.kind}: ${x.label}`.slice(0, 100), value: x.id.slice(0, 100), description: x.text.slice(0, 100) }))))]
    : [];
  return { embeds: [embed], components: [...menu, row(
    btn(`owner:rp_posted:${guild.id}`, 'Check again', ButtonStyle.Primary),
    btn(`owner:rp_updall:${guild.id}`, `Update every post that is still there (${live.length})`, ButtonStyle.Success, !mayUpdate || !live.length),
    btn(`owner:rp_open:${guild.id}`, 'Report'), btn(`owner:rp_srv:${guild.id}`, 'Back to the server'))] };
}

async function handle(interaction, client) {
  const parts = interaction.customId.split(':'), action = parts[1], guildId = parts[2], uid = interaction.user.id;
  const guild = client.guilds.cache.get(guildId);
  const show = (view) => (interaction.deferred || interaction.replied ? interaction.editReply(view) : interaction.update(view));
  if (!guild) { await show(notHere()); return true; }
  await interaction.deferUpdate();

  switch (action) {
    case 'rp_open': await show(await viewReport(guild, uid)); return true;
    case 'rp_posted': await show(await viewPosted(guild, uid)); return true;
    case 'rp_srv': await show(await require('./ownerHub')._views.viewServer(guild, 0, uid)); return true;
    case 'rp_upd': {
      const id = interaction.values[0], r = await posted.update(guild, id);
      audit({ action: 'Owner: updated a posted message', actor: interaction.user, guild, details: id });
      await show(await viewPosted(guild, uid, r.ok ? `✅ ${id.split(':')[0]}: ${r.text}` : `⚠️ ${r.text}`)); return true;
    }
    case 'rp_updall': {
      const live = (await posted.list(guild)).filter(x => x.state === 'ok');
      let good = 0; const bad = [];
      for (const x of live) { const r = await posted.update(guild, x.id); if (r.ok) good++; else bad.push(`${x.label}: ${r.text}`); }
      audit({ action: 'Owner: updated every posted message', actor: interaction.user, guild, details: `${good} of ${live.length}` });
      await show(await viewPosted(guild, uid, `${good} of ${live.length} updated.${bad.length ? `\n⚠️ ${bad.slice(0, 4).join('\n⚠️ ')}` : ''}`)); return true;
    }
    default: return false;
  }
}

module.exports = { problemsOf, problemCount, viewReport, viewPosted, handle };
