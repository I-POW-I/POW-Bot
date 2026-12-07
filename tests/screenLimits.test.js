// A smoke test over every screen: a busy server (40 channels, 60 roles, every list full) opens each /setup page, each command panel and each /owner
// section, and every message is checked against Discord's limits (embed sizes, 25 menu options, 5 rows, 100-character ids). The two menu
// crashes found in this release (Features and Access went past 25 options) would have been caught by this.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const R = (f) => path.resolve(__dirname, '..', f);
const fake = (f, exports) => { const id = require.resolve(R(f)); require.cache[id] = { id, filename: id, loaded: true, exports }; };
const store = {};
const realGC = require(R('src/guildConfig.js'));
fake('src/guildConfig.js', { ...realGC, getGuildConfig: (id) => store[id] || (store[id] = {}), setGuildConfig: (id, p) => { store[id] = { ...(store[id] || {}), ...p }; }, getLogChannel: () => null, listGuildIds: () => Object.keys(store), deleteGuildConfig: (id) => { delete store[id]; } });
fake('src/settingsStore.js', { read: () => null, write: () => true, flush: async () => {}, isPostgres: () => false });
const { install } = require(R('tests/helpers/testDb.js'));
const { mkGuild, mkInteraction } = require(R('tests/helpers/fakeGuild.js'));
const { PermissionFlagsBits: P, ChannelType, Collection } = require('discord.js');

test('every /setup page, command panel and /owner screen fits Discord\'s limits on a busy server', async () => {
  fake('src/logger.js', { log: () => {}, warnOnce: () => {} });
  await install();
  const channels = [];
  for (let i = 0; i < 40; i++) channels.push({ id: `1000000000000000${String(i).padStart(2, '0')}`, name: `chan-${i}`, type: ChannelType.GuildText });
  const roles = [];
  for (let i = 0; i < 60; i++) roles.push({ id: `2000000000000000${String(i).padStart(2, '0')}`, name: `role-${i}`, perms: 0 });
  const g = mkGuild({ id: '900000000000000001', name: 'Smoke', channels, roles, bot: P.Administrator });
  g.memberCount = 120; g.client = { user: { id: 'bot', tag: 'bot#1' }, guilds: { cache: new Collection() }, users: { fetch: async () => null }, commands: new Collection() };
  g.members.me.roles = { highest: { position: 5, comparePositionTo: () => 1 }, cache: new Collection() };
  g.members.cache = new Collection(); g.members.fetch = async () => new Collection(); g.voiceStates = { cache: new Collection() }; g.presences = { cache: new Collection() };
  g.premiumSubscriptionCount = 3; g.afkChannelId = null; g.iconURL = () => null; g.bannerURL = () => null; g.fetchOwner = async () => ({ id: 'owner', user: { id: 'owner' } }); g.ownerId = 'owner'; g.scheduledEvents = { fetch: async () => new Collection() };
  g.channels.fetch = async (id) => g.channels.cache.get(id) || null; g.available = true; g.publicUpdatesChannel = null; g.preferredLocale = 'en-GB';
  g.invites = { fetch: async () => new Collection() }; g.autoModerationRules = { fetch: async () => new Collection() };
  for (const c of g.channels.cache.values()) { c.guild = g; c.viewable = true; c.isTextBased = () => true; c.isVoiceBased = () => false; c.isThread = () => false; c.manageable = true; c.guild = g; c.permissionsFor = () => ({ has: () => true, missing: () => [] }); c.toString = () => `<#${c.id}>`; }
  for (const r of g.roles.cache.values()) { r.editable = true; r.toString = () => `<@&${r.id}>`; r.members = new Collection(); r.comparePositionTo = () => -1; }
  // fill the config with lots of data
  store[g.id] = { welcomeChannelId: channels[0].id, announceChannelId: channels[1].id };

  // fill tables with many long rows so lists hit their limits
  const be = require(R('src/database.js')).active();
  const tables = ['custom_replies','autoposts','streamer_subscriptions','game_subscriptions','feed_subscriptions','giveaway_templates','role_menus','suggestions','mod_cases','giveaways','server_templates'];
  for (const t of tables) {
    let cols; try { cols = await be.all(`PRAGMA table_info(${t})`, []); } catch { continue; }
    if (!cols.length) continue;
    for (let n = 0; n < 60; n++) {
      const names = [], vals = [];
      for (const c of cols) {
        if (c.pk && /INT/i.test(c.type)) continue;
        names.push(c.name);
        const long = 'x'.repeat(90);
        if (/guild_id$/.test(c.name)) vals.push(g.id);
        else if (/channel_id|discord_channel_id/.test(c.name)) vals.push(channels[n % 40].id);
        else if (/role_id/.test(c.name)) vals.push(roles[n % 60].id);
        else if (/INT|REAL|NUM/i.test(c.type)) vals.push(c.name === 'enabled' ? 1 : Date.now() - n * 1000);
        else if (c.name === 'kind') vals.push(['reddit','rss','youtube','shorts'][n % 4]);
        else if (c.name === 'trigger') vals.push(`trigger-${n}`);
        else if (c.name === 'platform') vals.push(['twitch','kick','youtube'][n % 3]);
        else if (c.name === 'app_id') vals.push(String(1000 + n));
        else if (c.name === 'status') vals.push('open');
        else if (c.name === 'visibility') vals.push('private');
        else if (c.name === 'data' || c.name === 'settings' || c.name === 'pages') vals.push('{}');
        else vals.push(`${c.name}-${n}-${long}`);
      }
      try { await be.run(`INSERT INTO ${t} (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`, vals); } catch (e) { if (n === 0) console.log('seed note', t, String(e.message).slice(0, 80)); break; }
    }
  }
  store[g.id].leaderboard = { rewards: true, tiers: Array.from({ length: 8 }, (_, i) => ({ hours: (i + 1) * 10, name: `Tier ${i} ${'y'.repeat(30)}`, roleId: roles[i].id })), post: {} };
  store[g.id].statChannels = Array.from({ length: 6 }, (_, i) => ({ id: channels[i].id, stat: 'members', at: 0 }));
  store[g.id].automod = { enabled: true, filters: { words: { on: true, list: Array.from({ length: 60 }, (_, i) => `badword-${i}-${'z'.repeat(15)}`) }, scam: { on: true, list: Array.from({ length: 60 }, (_, i) => `site${i}.example.com`), allow: Array.from({ length: 60 }, (_, i) => `ok${i}.example.com`) } } };
  store[g.id].logRoutes = {}; store[g.id].eventPlans = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`e${i}`, { name: 'Event ' + 'q'.repeat(80), repeat: 'weekly', startMs: Date.now() + 1e8 }]));
  const kits = ['setupAlerts','setupLeaderboard','setupCheckpoint','setupModeration','setupWelcome','setupProtect','setupLogs','setupDisplay','setupWrapped','setupRoles','setupTempVoice','setupFeeds','setupTemplates','setupBirthdays','setupSafety','setupCommunity','setupWording','setupOnboarding','setupVerifyLook','setupFixes','setupCommands','setupProtection'];
  const problems = [], ok = [];
  const checkView = (name, v) => {
    const issues = [];
    for (const e of v.embeds || []) { const j = e.toJSON ? e.toJSON() : e; if ((j.title || '').length > 256) issues.push('title>256'); if ((j.description || '').length > 4096) issues.push('desc>4096'); if ((j.fields || []).length > 25) issues.push('fields>25'); for (const f of j.fields || []) { if (f.name.length > 256 || String(f.value).length > 1024 || !f.value) issues.push(`field "${f.name.slice(0,20)}" ${String(f.value).length}`); } if ((j.footer?.text || '').length > 2048) issues.push('footer'); }
    const rows = v.components || [];
    if (rows.length > 5) issues.push(`rows ${rows.length}`);
    for (const r of rows) { const j = r.toJSON ? r.toJSON() : r; for (const c of j.components || []) { if ((c.custom_id || '').length > 100) issues.push('customId>100'); if (c.options && c.options.length > 25) issues.push(`options ${c.options.length}`); if (c.options) for (const o of c.options) { if (String(o.label).length > 100 || (o.description || '').length > 100 || !String(o.label).length) issues.push(`option label/desc ${o.label}`); } if (c.label !== undefined && String(c.label).length > 80) issues.push('btn label>80'); } if ((j.components || []).length > 5) issues.push('row>5'); }
    if (issues.length) problems.push(`${name}: ${[...new Set(issues)].join(', ')}`); else ok.push(name);
  };
  for (const k of kits) {
    let kit; try { kit = require(R(`src/${k}.js`)); } catch (e) { problems.push(`${k}: cannot load ${e.message}`); continue; }
    for (const [name, fn] of Object.entries(kit.VIEWS || {})) {
      try { const v = await fn(g, { id: 'U1', tag: 'admin#1', username: 'admin' }); checkView(`${k}.${name}`, v); }
      catch (e) { problems.push(`${k}.${name}: THREW ${String(e.message).slice(0, 120)}`); }
    }
  }

  const setup = require(R('src/setup.js'));
  const press = async (customId, values = null) => { const i = mkInteraction({ guild: g, customId, values }); i.memberPermissions = { has: () => true }; try { await setup.handleInteraction(i, g.client); } catch (e) { problems.push(`${customId}: THREW ${String(e.message).slice(0, 140)}`); return; } if (i.last) checkView(customId + (values ? ':' + values[0] : ''), i.last); else if (!i.modal) problems.push(`${customId}: no answer`); };
  for (const k of Object.keys(require(R('src/automod.js')).FILTERS)) await press('setup:automod:pick', [k]);
  for (const id of ['setup:home', 'setup:check', 'setup:panel', 'setup:verify', 'setup:control', 'setup:announce', 'setup:automod:gen', 'setup:automod:strk', 'setup:raid:gate']) await press(id);
  for (const pg of setup.PAGES) await press('setup:home:go', [pg.value]);

  const panels = require(R('src/commandPanels.js'));
  for (const [k, F] of Object.entries(panels.FEATURES)) {
    if (typeof F.view !== 'function') continue;
    const i = mkInteraction({ guild: g, customId: `pnl:${k}:x` }); i.member = { id: 'U1', displayName: 'admin', permissions: { has: () => true } };
    try { const v = await F.view(i, {}, null); if (v) checkView(`panel.${k}`, v); } catch (e) { problems.push(`panel.${k}: THREW ${String(e.message).slice(0, 140)}`); }
  }

  process.env.OWNER_IDS = 'owner';
  const gc = require(R('src/globalConfig.js'));
  for (let i = 0; i < 40; i++) { gc.update(s2 => { s2.blacklist = s2.blacklist || { users: {}, guilds: {} }; s2.blacklist.users[`3000000000000000${String(i).padStart(2, '0')}`] = { reason: 'r'.repeat(100), at: Date.now() }; s2.blacklist.guilds[`4000000000000000${String(i).padStart(2, '0')}`] = { reason: 'q'.repeat(100), at: Date.now() }; }); }
  for (let i = 0; i < 60; i++) gc.pushAudit({ action: 'Setup: ' + 'a'.repeat(60), actor: 'someone#' + i, actorId: String(i), guild: 'Smoke ' + i, details: 'd'.repeat(200) });
  const guilds = new Collection();
  for (let i = 0; i < 40; i++) { const gg = Object.assign(Object.create(g), { id: `5000000000000000${String(i).padStart(2, '0')}`, name: `Server number ${i} ${'n'.repeat(40)}`, memberCount: 100 + i }); guilds.set(gg.id, gg); }
  const oc = { guilds: { cache: guilds }, user: { id: 'bot', tag: 'bot#1', displayAvatarURL: () => null }, commands: new Collection([['a', { data: { toJSON: () => ({ name: 'a' }) } }]]), ws: { ping: 40 }, uptime: 1000, users: { fetch: async () => null }, channels: { cache: new Collection() } };
  const hub = require(R('src/ownerHub.js'));
  const ownerPress = async (customId, values = null) => { const i = mkInteraction({ guild: null, customId, values, user: { id: 'owner', tag: 'owner#1' } }); i.client = oc; i.guild = null; i.isButton = () => !values; i.isChannelSelectMenu = () => false; i.isUserSelectMenu = () => false; i.isRoleSelectMenu = () => false; i.isModalSubmit = () => false; i.deferReply = async () => { i.deferred = true; }; i.followUp = async (v) => { i.last = v; };
    try { await hub.handleComponent(i, oc); } catch (e) { problems.push(`${customId}: THREW ${String(e.message).slice(0, 140)}`); return; }
    if (i.last) checkView('owner ' + customId + (values ? ':' + values[0] : ''), i.last); else if (!i.modal && !i.deferred) problems.push(`${customId}: no answer`); };
  for (const sec of hub.SECTIONS) await ownerPress('owner:go', [sec.key]);
  for (const grp of hub.GROUPS) await ownerPress('owner:go', ['grp_' + grp.key]);
  for (const id of ['owner:blk_rmview', 'owner:to:approval', 'owner:op_cmds']) { if (id !== 'owner:op_cmds') await ownerPress(id); }
  await ownerPress('owner:x_cmds');
  assert.ok(ok.length > 90, `only ${ok.length} screens were checked`);
  assert.deepStrictEqual(problems, []);
});
