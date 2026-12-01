/**
 * /owner > Game Hub: see, test and change every game the Game Updates Hub covers.
 *
 * The hub covers the games servers follow, plus any you add here yourself (checked whether or not a server follows them).
 * Per game you can post the latest update now as a test, pause it, let old updates through, repair its channel, or take it off your list.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const hub = require('./gameHub');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const BLUE = 0x5865F2, GREEN = 0x57F287, RED = 0xED4245, AMBER = 0xFAA61A;
const PER_PAGE = 8;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const ts = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;
const clip = (t, n) => String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t);

const SOURCE_LABEL = { steam: 'Steam', minecraft: 'Minecraft', riot: 'Riot', rss: 'Feed' };

/** Ready-made lists. Names are checked against the source when added, so a wrong one shows up straight away. */
const PACKS = {
  popular: { label: 'Popular Steam games', games: [
    ['730', 'Counter-Strike 2'], ['570', 'Dota 2'], ['440', 'Team Fortress 2'], ['252490', 'Rust'], ['578080', 'PUBG: Battlegrounds'], ['1172470', 'Apex Legends'],
    ['271590', 'Grand Theft Auto V'], ['359550', "Tom Clancy's Rainbow Six Siege"], ['2357570', 'Overwatch 2'], ['553850', 'HELLDIVERS 2'], ['1245620', 'ELDEN RING'],
    ['1091500', 'Cyberpunk 2077'], ['1086940', "Baldur's Gate 3"], ['230410', 'Warframe'], ['238960', 'Path of Exile'], ['1623730', 'Palworld'],
    ['2767030', 'Marvel Rivals'], ['1422450', 'Deadlock'], ['346110', 'ARK: Survival Evolved'], ['1085660', 'Destiny 2'], ['892970', 'Valheim'] ] },
  builtin: { label: 'Minecraft and Riot Games', games: [
    ['minecraft:java', 'Minecraft Java Edition: releases'], ['minecraft:java-snapshots', 'Minecraft Java Edition: snapshots'], ['minecraft:bedrock', 'Minecraft Bedrock Edition: releases'], ['minecraft:bedrock-preview', 'Minecraft Bedrock: Beta and Preview'],
    ['riot:lol', 'League of Legends'], ['riot:valorant', 'VALORANT'], ['riot:tft', 'Teamfight Tactics'] ] },
};

// ── Screens ───────────────────────────────────────────────────────────────────

function hubLine(client) {
  const st = hub.status(), guild = st.guildId && client.guilds.cache.get(st.guildId);
  if (!st.enabled) return { colour: BLUE, text: 'Not set up. Add `GAME_UPDATES_HUB_GUILD_ID` (the ID of your own server) to the bot variables, give the bot Manage Channels, Manage Roles and Manage Webhooks there (Administrator covers all three), then restart.' };
  if (!guild) return { colour: RED, text: 'The ID is set, but the bot is not in that server.' };
  return { colour: GREEN, text: `Connected to **${guild.name}**. One channel per game, created the first time a game is seen.` };
}

async function viewList(client, page = 0, note) {
  const games = await hub.overview(), pages = Math.max(1, Math.ceil(games.length / PER_PAGE));
  page = Math.min(Math.max(0, page), pages - 1);
  const slice = games.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE), line = hubLine(client);
  const lines = slice.map(g => {
    const bits = [SOURCE_LABEL[g.source] || g.source, g.channelId ? `<#${g.channelId}>` : 'no channel yet', g.servers ? `${g.servers} server${g.servers === 1 ? '' : 's'}` : null, g.own ? 'on your list' : null, g.paused ? '**paused**' : null].filter(Boolean);
    return `**${clip(g.name, 60)}**\n${bits.join(' · ')}\n${g.last ? `Last post: ${clip(g.last.title, 70)} ${ts(g.last.at)}` : 'Nothing posted yet'}`;
  });
  const count = games.length ? `**${games.length} game${games.length === 1 ? '' : 's'}** (${games.filter(g => g.paused).length} paused)` : 'No games yet. Add one, or load a ready-made list.';
  const embed = new EmbedBuilder().setColor(line.colour).setTitle('Game Hub')
    .setDescription([note, line.text, '', count, '', ...lines].filter(x => x !== undefined && x !== null).join('\n').slice(0, 3900));
  const components = [];
  if (slice.length) components.push(row(new StringSelectMenuBuilder().setCustomId('owner:gh_pick').setPlaceholder('Open a game…').addOptions(slice.map(g => ({ label: clip(g.name, 100), value: g.ref, description: clip([SOURCE_LABEL[g.source], g.paused ? 'paused' : null, g.last ? `last: ${g.last.title}` : null].filter(Boolean).join(' · '), 100) })))));
  components.push(row(btn(`owner:gh_pg:${page - 1}`, 'Previous', ButtonStyle.Secondary, page === 0), btn(`owner:gh_pg:${page + 1}`, 'Next', ButtonStyle.Secondary, page >= pages - 1), btn('owner:gh_add', 'Add a game', ButtonStyle.Primary), btn('owner:gh_check', 'Check now'), btn('owner:to:grp_control', 'Back')));
  return { embeds: [embed], components };
}

async function viewGame(client, ref, note) {
  const g = await hub.byRef(ref);
  if (!g) return viewList(client, 0, 'That game is no longer on the list.');
  const guild = hub.status().guildId && client.guilds.cache.get(hub.status().guildId);
  const channel = g.channelId && guild?.channels.cache.get(g.channelId);
  const embed = new EmbedBuilder().setColor(g.paused ? AMBER : BLUE).setTitle(clip(g.name, 200)).setDescription([note,
    `**Source:** ${SOURCE_LABEL[g.source] || g.source}`,
    `**Hub channel:** ${channel ? `<#${channel.id}>` : g.channelId ? 'the channel was deleted. Use **Fix channel**' : 'not made yet (it is made the first time an update is posted, or press **Fix channel**)'}`,
    `**Followed by:** ${g.servers ? `${g.servers} server${g.servers === 1 ? '' : 's'}` : 'no servers'}${g.own ? ' · on your list' : ''}`,
    `**State:** ${g.paused ? 'paused, so nothing is posted' : 'on'}`,
    `**Old updates:** ${g.includeOld ? 'posted too' : 'skipped (only a new update, less than a week old, is posted)'}`,
    `**Following:** ${g.follows.length ? g.follows.map(f => `\`${f.sourceId}\``).join(', ') : 'no other Discord server\'s channel. Press **Follow a channel** to add one.'}`,
    `**Last post:** ${g.last ? `${clip(g.last.title, 100)} ${ts(g.last.at)}${g.last.url ? ` · [open](${g.last.url})` : ''}` : 'nothing yet'}`].filter(Boolean).join('\n'));
  return { embeds: [embed], components: [
    row(btn(`owner:gh_now:${ref}`, 'Post latest now', ButtonStyle.Primary), btn(`owner:gh_pause:${ref}`, g.paused ? 'Resume' : 'Pause'), btn(`owner:gh_fix:${ref}`, 'Fix channel'), btn(`owner:gh_old:${ref}`, `Old updates: ${g.includeOld ? 'on' : 'off'}`)),
    row(btn(`owner:gh_fol:${ref}`, 'Follow a channel…', ButtonStyle.Primary), btn(`owner:gh_unfv:${ref}`, 'Stop following…', ButtonStyle.Secondary, !g.follows.length), btn('owner:gh_help', 'How following works'), btn(`owner:gh_rm:${ref}`, 'Remove from my list', ButtonStyle.Danger, !g.own), btn('owner:gh_pg:0', 'Back to the list')),
  ] };
}

function viewAdd(note) {
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Add games to the hub').setDescription([note,
    'Games you add here are checked all the time, whether or not a server follows them.', '',
    '**Search Steam** finds a game by name.', '**Add a feed** takes any RSS or Atom address.', '**Ready-made lists** add many at once.'].filter(Boolean).join('\n'));
  const builtins = [];
  for (const [appId, name] of PACKS.builtin.games) builtins.push({ label: name, value: appId });
  return { embeds: [embed], components: [
    row(btn('owner:gh_search', 'Search Steam…', ButtonStyle.Primary), btn('owner:gh_rss', 'Add a feed…'), btn('owner:gh_pack:popular', 'Popular Steam games…'), btn('owner:gh_pack:builtin', 'Minecraft and Riot…')),
    row(new StringSelectMenuBuilder().setCustomId('owner:gh_builtin').setPlaceholder('Or pick a built-in game…').addOptions(builtins)),
    row(btn('owner:gh_pg:0', 'Back to the list')),
  ] };
}

function viewFound(found, q) {
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Steam: "${clip(q, 60)}"`).setDescription('Pick the game to add.');
  return { embeds: [embed], components: [row(new StringSelectMenuBuilder().setCustomId('owner:gh_found').setPlaceholder('Pick a game…').addOptions(found.map(f => ({ label: clip(f.name, 100), value: String(f.appid), description: `Steam ${f.appid}` })))), row(btn('owner:gh_add', 'Back'))] };
}

function viewPack(key) {
  const p = PACKS[key];
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(p.label).setDescription([`These ${p.games.length} games will be added to your list (any you already have are skipped):`, '', p.games.map(g => `• ${g[1]}`).join('\n'), '', 'Nothing old is posted. Each game gets its own channel the first time it has a new update.'].join('\n').slice(0, 3900));
  return { embeds: [embed], components: [row(btn(`owner:gh_packgo:${key}`, `Add all ${p.games.length}`, ButtonStyle.Primary), btn('owner:gh_add', 'Back'))] };
}

const searchModal = () => new ModalBuilder().setCustomId('owner:gh_searchmodal').setTitle('Search Steam').addComponents(row(new TextInputBuilder().setCustomId('q').setLabel('Game name').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(80)));
const rssModal = () => new ModalBuilder().setCustomId('owner:gh_rssmodal').setTitle('Add a feed').addComponents(
  row(new TextInputBuilder().setCustomId('name').setLabel('Name shown in the hub').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(80)),
  row(new TextInputBuilder().setCustomId('url').setLabel('Feed address (https://…)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(300)));

// ── Handling ──────────────────────────────────────────────────────────────────

function viewFollowHelp() {
  return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Following another Discord server\'s updates').setDescription([
    'Some games post hotfixes in their own Discord server that never reach Steam\'s news. If that server has an **Announcement channel** (megaphone icon) that anyone may follow, the hub can follow it into the game\'s channel here, and Discord then delivers every new post by itself.', '',
    '**Setting it up**',
    '1. In Discord, go to User Settings, Advanced, and switch on **Developer Mode**.',
    '2. Join the game\'s server and find its updates or announcements channel. A megaphone icon means it can be followed.',
    '3. Right-click that channel and choose **Copy Channel ID**.',
    '4. Here, open the game, press **Follow a channel…** and paste the ID.',
    '5. Press **Post latest now** to see the game\'s channel; new posts from the other server will appear there on their own.', '',
    '**Needs:** the bot must have **Manage Webhooks** in your hub server (Administrator covers it).',
    '**If Discord says no:** the other server has not made that channel followable, or it is not an Announcement channel. Nothing is broken; that game just can\'t be followed. Only you can do this, from /owner.',
    '**Stopping:** open the game and press **Stop following…**. The posts already delivered stay.'].join('\n'))],
  components: [row(btn('owner:gh_pg:0', 'Back to the list'))] };
}

const followModal = (ref) => new ModalBuilder().setCustomId(`owner:gh_folmodal:${ref}`).setTitle('Follow a channel').addComponents(
  row(new TextInputBuilder().setCustomId('id').setLabel('Channel ID of the announcement channel').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(25).setPlaceholder('Right-click the channel, Copy Channel ID')));

async function handle(interaction, client) {
  const id = interaction.customId, parts = id.split(':'), action = parts[1], arg = parts[2], by = interaction.user;
  const go = async (view) => { if (interaction.deferred || interaction.replied) await interaction.editReply(view); else await interaction.update(view); return true; };
  const modal = async (m) => { await interaction.showModal(m); return true; };

  if (interaction.isModalSubmit()) {
    await interaction.deferUpdate();
    if (action === 'gh_searchmodal') {
      const q = interaction.fields.getTextInputValue('q').trim();
      const found = await require('./platforms/steam').searchGames(q);
      return go(found.length ? viewFound(found, q) : viewAdd(`Steam has no game matching "${q}".`));
    }
    if (action === 'gh_folmodal') {
      const g = await hub.byRef(arg); if (!g) return go(await viewList(client, 0, 'That game is no longer on the list.'));
      const res = await hub.follow(client, g, interaction.fields.getTextInputValue('id'));
      if (res.ok) audit({ action: 'Game Hub: channel followed', actor: by, details: g.name });
      return go(await viewGame(client, arg, res.ok ? `Now following that channel. New posts will appear in <#${res.channel.id}>.` : `Could not follow it. ${res.error}`));
    }
    if (action === 'gh_rssmodal') {
      const name = interaction.fields.getTextInputValue('name').trim(), url = interaction.fields.getTextInputValue('url').trim();
      if (!/^https?:\/\/\S+$/i.test(url)) return go(viewAdd('The feed address has to start with https://'));
      try { await require('./updates/sources').fetchLatestFor('rss', url, name); }
      catch (err) { return go(viewAdd(`I could not read that feed: ${err.message}`)); }
      const res = hub.addGame(`rss:${url}`, name);
      if (res.ok) audit({ action: 'Game Hub: game added', actor: by, details: `${name} (feed)` });
      return go(res.ok ? await viewGame(client, hub.refOf(`rss:${url}`), `Added **${name}**.`) : viewAdd(res.error));
    }
    return false;
  }

  if (interaction.isStringSelectMenu()) {
    const v = interaction.values[0];
    if (action === 'gh_pick') return go(await viewGame(client, v));
    if (action === 'gh_unf') {
      const g = await hub.byRef(arg); if (!g) return go(await viewList(client, 0, 'That game is no longer on the list.'));
      const res = await hub.unfollow(client, g, v);
      if (res.ok) audit({ action: 'Game Hub: channel unfollowed', actor: by, details: g.name });
      return go(await viewGame(client, arg, res.ok ? 'Stopped following it.' : res.error));
    }
    if (action === 'gh_found') {
      await interaction.deferUpdate();
      const details = await require('./platforms/steam').getAppDetails(v), name = details?.name || `Steam ${v}`;
      const res = hub.addGame(v, name);
      if (res.ok) audit({ action: 'Game Hub: game added', actor: by, details: `${name} (Steam ${v})` });
      return go(res.ok ? await viewGame(client, hub.refOf(v), `Added **${name}**. It is checked from now on, and nothing old is posted.`) : viewAdd(res.error));
    }
    if (action === 'gh_builtin') {
      const name = PACKS.builtin.games.find(g => g[0] === v)?.[1] || v, res = hub.addGame(v, name);
      if (res.ok) audit({ action: 'Game Hub: game added', actor: by, details: name });
      return go(res.ok ? await viewGame(client, hub.refOf(v), `Added **${name}**.`) : viewAdd(res.error));
    }
    return false;
  }

  switch (action) {
    case 'gh_pg': return go(await viewList(client, Number(arg) || 0));
    case 'gh_help': return go(viewFollowHelp());
    case 'gh_fol': return modal(followModal(arg));
    case 'gh_unfv': {
      const g = await hub.byRef(arg); if (!g) return go(await viewList(client, 0, 'That game is no longer on the list.'));
      const menu = new StringSelectMenuBuilder().setCustomId(`owner:gh_unf:${arg}`).setPlaceholder('Which channel to stop following…').addOptions(g.follows.slice(0, 25).map(f => ({ label: `Channel ${f.sourceId}`, value: f.sourceId, description: `Followed ${new Date(f.at).toLocaleDateString('en-GB')}` })));
      return go({ embeds: [new EmbedBuilder().setColor(BLUE).setTitle(`Stop following for ${clip(g.name, 150)}`).setDescription('Pick the channel to stop following.')], components: [row(menu), row(btn(`owner:gh_pick2:${arg}`, 'Back'))] });
    }
    case 'gh_pick2': return go(await viewGame(client, arg));
    case 'gh_add': return go(viewAdd());
    case 'gh_search': return modal(searchModal());
    case 'gh_rss': return modal(rssModal());
    case 'gh_pack': return go(viewPack(arg));
    case 'gh_packgo': {
      const p = PACKS[arg]; if (!p) return go(viewAdd('That list does not exist.'));
      await interaction.deferUpdate();
      const steam = require('./platforms/steam'); let added = 0; const names = [];
      for (const [appId, fallback] of p.games) {
        let name = fallback;
        if (/^\d+$/.test(appId)) { const d = await steam.getAppDetails(appId).catch(() => null); if (d?.name) name = d.name; }
        if (hub.addGame(appId, name).ok) { added++; names.push(name); }
      }
      audit({ action: 'Game Hub: list added', actor: by, details: `${p.label}: ${added} new` });
      log('INFO', `Game Hub: added the "${p.label}" list`, { tag: 'GAMES', added });
      return go(await viewList(client, 0, `Added ${added} game${added === 1 ? '' : 's'} from **${p.label}**${added < p.games.length ? ` (${p.games.length - added} were already on your list)` : ''}.`));
    }
    case 'gh_check': {
      await interaction.deferUpdate();
      require('./gamePoller').pollUpdates(client).catch(() => {});
      return go(await viewList(client, 0, 'Checking every game now. New updates are posted as they are found, and this screen shows them when you refresh.'));
    }
  }

  // Everything below is about one game (arg = its reference)
  const g = await hub.byRef(arg);
  if (!g) return go(await viewList(client, 0, 'That game is no longer on the list.'));
  switch (action) {
    case 'gh_now': {
      await interaction.deferUpdate();
      const res = await hub.postLatestNow(client, g);
      audit({ action: 'Game Hub: posted the latest update', actor: by, details: `${g.name}${res.ok ? '' : ` (failed: ${res.error})`}` });
      return go(await viewGame(client, arg, res.ok ? `Posted **${res.title}** to the hub.` : `Could not post: ${res.error}`));
    }
    case 'gh_pause': hub.setPaused(g.appId, !g.paused); audit({ action: g.paused ? 'Game Hub: game resumed' : 'Game Hub: game paused', actor: by, details: g.name }); return go(await viewGame(client, arg, g.paused ? 'Resumed.' : 'Paused. Nothing will be posted for this game.'));
    case 'gh_old': hub.setIncludeOld(g.appId, !g.includeOld); audit({ action: 'Game Hub: old updates changed', actor: by, details: `${g.name}: ${g.includeOld ? 'skipped' : 'posted'}` }); return go(await viewGame(client, arg, g.includeOld ? 'Old updates are skipped again.' : 'Old updates will be posted too.'));
    case 'gh_fix': {
      await interaction.deferUpdate();
      const res = await hub.fixChannel(client, g);
      return go(await viewGame(client, arg, res.ok ? `The channel is ready: <#${res.channel.id}>` : `Could not fix it: ${res.error}`));
    }
    case 'gh_rm': {
      if (!g.own) return go(await viewGame(client, arg, 'Servers follow this game, so it stays. Pause it instead.'));
      return go({ embeds: [new EmbedBuilder().setColor(AMBER).setTitle(`Remove ${clip(g.name, 80)}?`).setDescription('It comes off your list. Its channel in the hub is left alone, and servers that follow the game keep getting their updates.')],
        components: [row(btn(`owner:gh_rmgo:${arg}`, 'Remove', ButtonStyle.Danger), btn(`owner:gh_pick_back:${arg}`, 'Cancel'))] });
    }
    case 'gh_rmgo': hub.removeGame(g.appId); audit({ action: 'Game Hub: game removed', actor: by, details: g.name }); return go(await viewList(client, 0, `Removed **${g.name}** from your list.`));
    case 'gh_pick_back': return go(await viewGame(client, arg));
  }
  return false;
}

module.exports = { viewList, viewGame, handle, PACKS };
