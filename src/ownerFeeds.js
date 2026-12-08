/**
 * /owner > Feeds: how the feed system is doing across every server, a switch for each kind of source, and a check
 * that reads a real example of each one from the machine the bot runs on.
 *
 * The switches matter because Reddit or YouTube can start refusing the host (a cloud address, too many requests) without
 * warning. Switching a kind off stops the bot reading it for everyone straight away, and nothing is lost: the feeds stay
 * where they are and carry on from where they left off when it is switched back on.
 */
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const feeds = require('./feeds');
const sources = require('./feeds/sources');
const { selectAll } = require('./database');
const { audit } = require('./diagnostics');

const BLUE = 0x5865F2, AMBER = 0xFAA61A;
const row = (...c) => new ActionRowBuilder().addComponents(...c.filter(Boolean));
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const clip = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
const ago = (ms) => (ms ? `<t:${Math.floor(Number(ms) / 1000)}:R>` : 'not yet');

/** A real, public example of each kind, for the check. */
const SAMPLES = {
  reddit:  'announcements',
  rss:     'https://feeds.bbci.co.uk/news/rss.xml',
  youtube: 'UCX6OQ3DkcsbYNE6H8uQQuVA',
  shorts:  'UCX6OQ3DkcsbYNE6H8uQQuVA',
};

/** Read one example of every kind and say what came back. Nothing is saved. */
async function selfTest() {
  const out = [];
  for (const kind of sources.KIND_KEYS) {
    const t0 = Date.now();
    try { const items = await sources.fetchItems(kind, SAMPLES[kind]); out.push({ kind, ok: items.length > 0, count: items.length, ms: Date.now() - t0, error: items.length ? null : 'It answered, but with nothing in it.' }); }
    catch (err) { out.push({ kind, ok: false, count: 0, ms: Date.now() - t0, error: sources.friendly(err) }); }
  }
  return out;
}
let lastTest = null;   // { at, results }

async function totals() {
  const rows = await selectAll('SELECT kind, COUNT(*) AS n, SUM(CASE WHEN enabled = 0 THEN 1 ELSE 0 END) AS paused, SUM(CASE WHEN errors > 0 THEN 1 ELSE 0 END) AS failing FROM feed_subscriptions GROUP BY kind', []);
  return Object.fromEntries(rows.map(r => [r.kind, { n: Number(r.n), paused: Number(r.paused || 0), failing: Number(r.failing || 0) }]));
}

const ui = require('./ownerUi');
ui.helpFor('feeds', 'How the Reddit, RSS and YouTube feeds are doing. Each source has a switch that turns it off for every server at once; servers keep their settings.\n\nCheck sources reads a real example of each from this machine. Feeds with problems can be opened from the menu when there are any.');
async function view(client, note) {
  const by = await totals(), st = feeds.stats;
  const lines = sources.KIND_KEYS.map(k => {
    const t = by[k] || { n: 0, paused: 0, failing: 0 }, on = feeds.sourceOn(k);
    return [`${on ? 'On' : 'Off'}: ${sources.KINDS[k].label}`, `${t.n} followed${t.paused ? ` · ${t.paused} paused` : ''}${t.failing ? ` · ${t.failing} failing` : ''} · read every ${sources.KINDS[k].everyMin} min`];
  });
  const test = lastTest ? [`**Last check** ${ago(lastTest.at)}`, ...lastTest.results.map(r => `${r.ok ? '✅' : '⚠️'} ${sources.KINDS[r.kind].label}: ${r.ok ? `${r.count} items in ${r.ms} ms` : r.error}`)] : ['No check run yet. **Check sources** reads a real example of each from this machine.'];
  const embed = ui.screen({ section: 'Feeds', title: 'Feeds', note, colour: sources.KIND_KEYS.some(k => !feeds.sourceOn(k)) ? AMBER : BLUE,
    intro: [st.lastRound ? `Last round ${ago(st.lastRound)}: ${st.sources} sources due, ${st.read} read, ${st.failed} failed, ${st.posted} posts sent${st.skipped ? `, ${st.skipped} feeds skipped (source off)` : ''}.` : 'Last round: none yet since the bot started.', '', ...test].join('\n').slice(0, 3000),
    fields: lines });

  const problems = await selectAll('SELECT id, guild_id, kind, label, target, enabled, errors FROM feed_subscriptions WHERE enabled = 0 OR errors > 0 ORDER BY errors DESC, id LIMIT 25', []);
  const comps = [row(...sources.KIND_KEYS.map(k => btn(`owner:fd_kind:${k}`, `${sources.KINDS[k].short}: ${feeds.sourceOn(k) ? 'on' : 'off'}`, feeds.sourceOn(k) ? ButtonStyle.Success : ButtonStyle.Danger)))];
  if (problems.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('owner:fd_open').setPlaceholder(`Feeds with problems (${problems.length})…`).addOptions(problems.map(p => ({
    label: clip(p.label || p.target, 100), value: String(p.id), description: clip(`${client.guilds.cache.get(p.guild_id)?.name || p.guild_id} · ${sources.KINDS[p.kind]?.short || p.kind} · ${p.enabled ? `${p.errors} failed in a row` : 'paused'}`, 100) })))));
  comps.push(row(btn('owner:fd_test', 'Check sources', ButtonStyle.Primary), ui.helpButton('feeds'), btn('owner:to:grp_bot', 'Back')));
  return { embeds: [embed], components: comps };
}

async function viewOne(client, id, note) {
  const f = await feeds.one(id);
  if (!f) return { ...(await view(client)), content: 'That feed no longer exists.' };
  const guild = client.guilds.cache.get(f.guild_id);
  const embed = new EmbedBuilder().setColor(f.enabled ? BLUE : AMBER).setTitle(clip(f.label || f.target, 100)).setDescription([
    note,
    `${sources.KINDS[f.kind]?.label || f.kind} · \`${clip(f.target, 120)}\``,
    `Server: **${guild?.name || 'unknown'}** (${f.guild_id}) · channel ${guild?.channels.cache.get(f.channel_id)?.name ? `#${guild.channels.cache.get(f.channel_id).name}` : 'missing'}`,
    `Status: ${f.enabled ? 'on' : 'paused'} · failed ${f.errors} round${f.errors === 1 ? '' : 's'} in a row`,
    f.error ? `Last problem: ${clip(f.error, 300)}` : null,
    `Last checked ${ago(f.last_checked)} · last post ${ago(f.last_posted)} · added ${ago(f.created_at)}`,
  ].filter(Boolean).join('\n'));
  return { embeds: [embed], components: [row(
    f.enabled ? btn(`owner:fd_pause:${f.id}`, 'Pause') : btn(`owner:fd_resume:${f.id}`, 'Resume', ButtonStyle.Success),
    btn(`owner:fd_rm:${f.id}`, 'Remove', ButtonStyle.Danger),
    btn('owner:fd_list', 'Back'),
  )] };
}

async function handle(interaction, client) {
  const parts = interaction.customId.split(':'), action = parts[1], arg = parts[2], by = interaction.user;
  const go = async (v) => { if (interaction.deferred || interaction.replied) await interaction.editReply(v); else await interaction.update(v); return true; };
  if (action === 'fd_list') return go(await view(client));
  if (action === 'fd_kind') {
    if (!sources.KINDS[arg]) return go(await view(client));
    const on = !feeds.sourceOn(arg);
    feeds.setSource(arg, on);
    audit({ action: `Feed source ${on ? 'switched on' : 'switched off'}`, actor: by, details: sources.KINDS[arg].label });
    return go(await view(client, on ? `**${sources.KINDS[arg].label}** is being read again.` : `**${sources.KINDS[arg].label}** is switched off for every server. Nothing is lost, and the feeds carry on from where they were when you switch it back on.`));
  }
  if (action === 'fd_test') {
    await interaction.deferUpdate();
    lastTest = { at: Date.now(), results: await selfTest() };
    return go(await view(client));
  }
  if (action === 'fd_open') return go(await viewOne(client, Number(interaction.isStringSelectMenu() ? interaction.values[0] : arg)));
  const f = await feeds.one(Number(arg));
  if (!f) return go(await view(client));
  if (action === 'fd_pause') { await feeds.update(f.id, { enabled: 0 }); audit({ action: 'Feed paused by the bot owner', actor: by, details: `${f.label} (server ${f.guild_id})` }); return go(await viewOne(client, f.id, 'Paused.')); }
  if (action === 'fd_resume') { await feeds.resume(f.id); audit({ action: 'Feed resumed by the bot owner', actor: by, details: `${f.label} (server ${f.guild_id})` }); return go(await viewOne(client, f.id, 'Back on. It is read in the next round.')); }
  if (action === 'fd_rm') {
    return go({ embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Remove this feed?').setDescription(`**${f.label || f.target}** stops being followed in server ${f.guild_id}. They can add it again.`)],
      components: [row(btn(`owner:fd_rmyes:${f.id}`, 'Yes, remove it', ButtonStyle.Danger), btn(`owner:fd_open:${f.id}`, 'Cancel'))] });
  }
  if (action === 'fd_rmyes') { await feeds.remove(f.id); audit({ action: 'Feed removed by the bot owner', actor: by, details: `${f.label} (server ${f.guild_id})` }); return go({ ...(await view(client)), content: 'Removed.' }); }
  return false;
}

module.exports = { view, viewOne, handle, selfTest, SAMPLES, _setLastTest: (t) => { lastTest = t; } };
