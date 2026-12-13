/**
 * /owner > Support server: builds the POW-Bot support server in the server you open it in. Owner only, and nowhere else:
 * no server is ever offered this, and it is not one of the templates.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType: T, GuildVerificationLevel, MessageFlags } = require('discord.js');
const looks = require('./ui/looks');
const tpl = require('./templates');
const kit = require('./templates/supportKit');
const { POSTS, fill, RULES_SCREENING } = require('./templates/supportPosts');
const review = require('./ownerKitReview');
const ui = require('./ownerUi');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { isOwner } = require('./permissions');
const { audit } = require('./diagnostics');
const { log } = require('./logger');
const features = require('./features');

const BLUE = 0x5865F2, GREEN = 0x57F287, AMBER = 0xFAA61A;
const row = (...c) => new ActionRowBuilder().addComponents(...c.filter(Boolean));
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const clip = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
const LABEL = 'POW-Bot support server';
const back = (to = 'kit_home') => btn(`owner:${to}`, 'Back');

// the server's own names count too: 〉general-chat, general-chat and GENERAL CHAT are the same channel (see LIKE in the kit)
const textChannel = (guild, name) => tpl.pickNamed([...guild.channels.cache.values()].filter(c => [T.GuildText, T.GuildAnnouncement, T.GuildForum].includes(c.type)), name, kit.LIKE);
const voiceChannel = (guild, name) => tpl.pickNamed([...guild.channels.cache.values()].filter(c => c.type === T.GuildVoice), name, kit.LIKE);
const roleOf = (guild, name) => tpl.roleNamed(guild, name, kit.LIKE);
const state = (guildId) => getGuildConfig(guildId).supportKit || {};
const saveState = (guildId, patch) => setGuildConfig(guildId, { supportKit: { ...state(guildId), ...patch } });

ui.helpFor('kit', 'Builds the server you open /owner in into the POW-Bot support server, in five steps. Preview shows what step 1 would add. Steps 1 to 4 never delete anything; only step 0 can, and only what it lists after you have seen the list.\n\nOpen /owner inside the support server to use this. It is owner-only and is never offered to any other server.');
function viewHome(guild, note) {
  const s = state(guild.id), posted = Object.keys(s.posts || {}).filter(k => s.posts[k]?.messageId).length;
  const embed = ui.screen({ section: 'Support server', title: 'Support server', note,
    intro: `This builds **${guild.name}** into the POW-Bot support server. Steps 1 to 4 never delete anything and step 1 changes nothing until you press Apply. Only step 0 can delete, and only what it lists, after you have seen the list.`,
    fields: [
      ['0. Tidy up', 'Renames old roles and channels to the new names (keeping their messages) and deletes the ones that are no longer wanted. Shows the list first'],
      ['1. Roles and channels', 'Shows what matches, what you edited and what is missing. You choose per item: keep mine, use new or skip. Only add mode and the Member role are in here too'],
      ['2. Set up the bot', 'All 51 log events to their 16 channels, welcome posts, join-to-create, suggestions, tickets, rank roles, role headings'],
      ['3. Posts', `${posted} of ${POSTS.length} are posted. Reword any of them and the message changes in place`],
      ['4. Discord settings', 'Onboarding questions, rules channel, verification level'],
    ] });
  return { embeds: [embed], components: [
    row(btn('owner:kit_preview', 'Preview'), btn('owner:kit_tidy', '0. Tidy up', ButtonStyle.Danger), btn('owner:kit_build', '1. Roles and channels', ButtonStyle.Primary), btn('owner:kit_setup', '2. Set up the bot', ButtonStyle.Primary)),
    row(btn('owner:kit_posts', '3. Posts', ButtonStyle.Primary), btn('owner:kit_native', '4. Discord settings', ButtonStyle.Primary), ui.helpButton('kit'), btn('owner:to:grp_bot', 'Back')),
  ] };
}

function viewPreview(guild) {
  let body;
  try {
    const plan = tpl.prepare(guild, kit.layout(), kit.LIKE);
    body = [
      `Adds **${plan.add.roles}** role${plan.add.roles === 1 ? '' : 's'} and **${plan.add.channels}** channel${plan.add.channels === 1 ? '' : 's'}. **${plan.have.roles}** roles and **${plan.have.channels}** channels here already have these names. Step 1 shows what differs on each and lets you keep yours.`,
      ...plan.notes.map(n => `• ${n}`), ...plan.blockers.map(b => `⚠️ ${b}`), '',
      tpl.outline(kit.layout(), 2800),
    ];
  } catch (err) { body = [`⚠️ ${err.message}`]; }
  return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Preview').setDescription(body.join('\n').slice(0, 4000))], components: [row(back())] };
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Old names are matched with every symbol and space left out, so "┃rules" and "Rules" are the same. */
const TIDY = {
  renameRoles: { friends: 'OG' },
  deleteRoles: ['verified'],
  renameChannels: [   // [old name, new name, kind]: renamed in place, so the messages stay
    ['rules', kit.NAMES.rules, 'text'], ['faq', kit.NAMES.faq, 'text'], ['announcements', kit.NAMES.announcements, 'news'], ['statusupdates', kit.NAMES.status, 'news'],
    ['suggestions', kit.NAMES.suggestions, 'text'], ['commands', kit.NAMES.tryit, 'text'], ['roles', kit.NAMES.roles, 'text'], ['newpeople', kit.NAMES.welcome, 'text'], ['giveaways', kit.NAMES.giveaways, 'text'], ['general', kit.NAMES.chat, 'text'], ['changelog', kit.NAMES.changelog, 'news'],
  ],
  deleteChannels: ['verify', 'featurerequests'],                 // any kind
  deleteOldText: ['gethelp', 'bugreports', 'bugsreports'],                    // only the plain text ones: the new ones are forums
  deleteCategories: ['verify', 'verification'],                               // only when nothing is left in them
};

function tidyPlan(guild) {
  const kitNames = new Set(kit.layout().channels.map(c => c.name)), kitRoles = new Set(kit.ROLES.map(r => r.name));
  const roles = [...guild.roles.cache.values()].filter(r => !r.managed && r.id !== guild.id);
  const chans = [...guild.channels.cache.values()].filter(c => !c.isThread?.());
  const out = { renameRoles: [], deleteRoles: [], renameChannels: [], deleteChannels: [], deleteCategories: [], skipped: [] };
  for (const r of roles) {
    const to = TIDY.renameRoles[norm(r.name)];
    if (to && !kitRoles.has(r.name)) { if (roles.some(x => x.name === to)) out.skipped.push(`The role **${r.name}** was not renamed: **${to}** already exists.`); else out.renameRoles.push({ role: r, to }); }
    else if (TIDY.deleteRoles.includes(norm(r.name)) && !kitRoles.has(r.name)) out.deleteRoles.push(r);
  }
  for (const [old, to, kind] of TIDY.renameChannels) {
    const c = chans.find(x => norm(x.name) === old && x.name !== to && [T.GuildText, T.GuildAnnouncement].includes(x.type));
    if (!c) continue;
    if (chans.some(x => x.name === to)) { out.skipped.push(`<#${c.id}> was not renamed: **${to}** already exists.`); continue; }
    out.renameChannels.push({ channel: c, to, kind });
  }
  for (const c of chans) {
    if (kitNames.has(c.name)) continue;
    const n = norm(c.name);
    if (c.type !== T.GuildCategory && (TIDY.deleteChannels.includes(n) || (c.type === T.GuildText && TIDY.deleteOldText.includes(n)))) out.deleteChannels.push(c);
  }
  const gone = new Set(out.deleteChannels.map(c => c.id));
  for (const c of chans) {
    if (c.type === T.GuildCategory && !kitNames.has(c.name) && TIDY.deleteCategories.includes(norm(c.name)) && chans.filter(x => x.parentId === c.id && !gone.has(x.id)).length === 0) out.deleteCategories.push(c);
  }
  return out;
}

function viewTidy(guild, note) {
  const p = tidyPlan(guild), n = p.renameRoles.length + p.deleteRoles.length + p.renameChannels.length + p.deleteChannels.length + p.deleteCategories.length;
  const list = (a, f) => a.length ? a.map(f).join('\n') : '*none*';
  const text = [note,
    'Nothing happens until you press the button. A snapshot of the roles and channels is taken first.', '',
    `**Renamed** (members and messages stay)\n${list([...p.renameRoles.map(x => `Role **${x.role.name}** → **${x.to}**`), ...p.renameChannels.map(x => `<#${x.channel.id}> → **${x.to}**`)], v => `• ${v}`)}`, '',
    `**Deleted** (a deleted channel loses its messages for good; members lose a deleted role)\n${list([...p.deleteRoles.map(r => `Role **${r.name}**`), ...p.deleteChannels.map(c => `Channel **${c.name}**`), ...p.deleteCategories.map(c => `Empty category **${c.name}**`)], v => `• ${v}`)}`,
    ...p.skipped.map(v => `• ${v}`)].filter(v => v != null).join('\n');
  return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Tidy up').setDescription(text.slice(0, 4000))],
    components: [row(btn('owner:kit_tidy_go', n ? `Do it (${n})` : 'Nothing to do', ButtonStyle.Danger, !n), back())] };
}

async function tidy(guild, by) {
  const p = tidyPlan(guild), reason = `${LABEL} kit: tidy up`;
  await require('./snapshots').take(guild, 'Before support server clean-up').catch(err => log('WARN', 'Support kit: no snapshot', { tag: 'KIT', err }));
  const done = [], failed = [];
  const attempt = async (what, fn) => { try { await fn(); done.push(what); } catch (err) { failed.push(`${what} (${clip(err.message || 'refused', 60)})`); } };
  for (const x of p.renameRoles) await attempt(`renamed role ${x.role.name}`, () => x.role.setName(x.to, reason));
  for (const x of p.renameChannels) {
    await attempt(`renamed ${x.channel.name}`, async () => {
      if (x.kind === 'news' && x.channel.type === T.GuildText) await x.channel.setType(T.GuildAnnouncement, reason).catch(() => {});
      await x.channel.setName(x.to, reason);
    });
  }
  for (const c of p.deleteChannels) await attempt(`deleted ${c.name}`, () => c.delete(reason));
  for (const c of p.deleteCategories) await attempt(`deleted category ${c.name}`, () => c.delete(reason));
  for (const r of p.deleteRoles) await attempt(`deleted role ${r.name}`, () => r.delete(reason));
  audit({ action: 'Support server tidied', actor: by, guild, details: `${done.length} done, ${failed.length} failed` });
  return viewTidy(guild, `Done: ${done.length} change${done.length === 1 ? '' : 's'}.${failed.length ? ` Not done: ${failed.join('; ')}.` : ''} A snapshot was taken first.`);
}

const ref = (name) => ({ $c: `${T.GuildText}:${name}` });

function settingsBlock() {
  const logRoutes = {}, logChannels = {};
  for (const l of kit.LOGS) for (const k of l.kinds) logRoutes[k] = ref(kit.logName(l));
  for (const [type, home] of Object.entries(kit.LOG_TYPE_HOME)) logChannels[type] = ref(`${'〉'}${home}`);
  return { v: 1, groups: { logs: { logRoutes, logChannels }, welcome: { welcomeEnabled: true, welcomeChannelId: ref(kit.NAMES.welcome) } } };
}

/** Features nobody will set up in the support server. /demo still previews them. */
const NOT_HERE = ['leaderboard', 'birthdays', 'streamerAlerts', 'gameAlerts'];

function viewSetupConfirm() {
  return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Set up the bot here').setDescription([
    'This sets, for this server only:',
    '• every log event to its own channel (the 16 under LOGS), and each log type\'s fallback',
    '• welcome posts to 〉new-people',
    '• join-to-create using 〉Create Channel',
    '• suggestions in 〉suggestions',
    '• tickets: Private help, Bug report and Partnership and the panel in 〉tickets, closed tickets deleted after 10 seconds with the transcript saved first. Channels the ticket system already uses are kept. The test ticket panel is turned into the real one',
    '• the **Bot Perms** role as a bot manager role (every feature allowed)',
    '• voice rank roles (5, 25 and 100 hours) as Newcomer, Regular and Veteran',
    '• role headings: members get the ────── lines for the roles they hold, and lose them again',
    '• the notification role picker in 〉roles',
    `• switches off here, and only here, what nobody will set up in this server: ${NOT_HERE.map(k => features.label(k)).join(', ')}. /demo still shows them. /owner > Servers > this server turns any of them back on`,
    '',
    'Log, welcome, join-to-create, suggestion and rank settings you had before are replaced. The log and welcome ones can be put back with Undo in /setup > Templates.',
  ].join('\n'))], components: [row(btn('owner:kit_setup_go', 'Do it', ButtonStyle.Success), back())] };
}

/**
 * Tickets for the support server: three private kinds and a panel in 〉tickets. Channels the ticket system already uses (where new tickets go, the
 * log and the transcripts) are kept, and the kit's are used only where none is set. A kind or panel made by this kit is never overwritten, so edits stay;
 * a test one (not made by the kit) with the same name becomes the kit's, keeping its key so tickets already open stay linked.
 */
async function seedTickets(guild) {
  const T_ = require('./tickets'), st = T_.settings(guild.id);
  const panelCh = textChannel(guild, kit.NAMES.tickets), logCh = textChannel(guild, kit.NAMES.ticketLogs), trCh = textChannel(guild, kit.NAMES.ticketTranscripts);
  const openCat = tpl.pickNamed([...guild.channels.cache.values()].filter(c => c.type === T.GuildCategory), kit.NAMES.ticketCategory, kit.LIKE);
  const miss = [];
  if (!panelCh) miss.push(kit.NAMES.tickets);
  if (!logCh) miss.push(kit.NAMES.ticketLogs);
  if (!trCh) miss.push(kit.NAMES.ticketTranscripts);
  if (!openCat) miss.push(kit.NAMES.ticketCategory);
  const roleIds = (names) => names.map(n => roleOf(guild, n)?.id).filter(Boolean);
  const have = (id) => id && guild.channels.cache.has(id);

  // the first time only: on, private channels, and the channel deleted shortly after closing (the transcript is saved first). After that these are the owner's to change
  const patch = st.kit ? {} : { on: true, mode: 'channels', closeStyle: 'delete', kit: true };
  if (!st.staffRoleIds.length) patch.staffRoleIds = roleIds(kit.TICKET_STAFF);
  if (!have(st.openCategoryId) && openCat) patch.openCategoryId = openCat.id;
  if (!have(st.logChannelId) && logCh) patch.logChannelId = logCh.id;
  if (!have(st.transcriptChannelId) && trCh) patch.transcriptChannelId = trCh.id;

  let categories = st.categories;
  for (const k of kit.TICKET_KINDS) {
    const made = (key) => ({ key, label: k.label, emoji: k.emoji, desc: k.desc, hours: '', forms: k.forms, open: true, staffRoleIds: roleIds(k.staff), welcome: { ...k.welcome }, kit: true });
    const at = categories.findIndex(c => c.label === k.label);
    if (at === -1) categories = [...categories, made(T_.newKey(categories, k.label))];
    else if (!categories[at].kit) categories = categories.map((c, i) => (i === at ? { ...c, ...made(c.key) } : c));
  }
  patch.categories = categories;

  const buttons = kit.TICKET_KINDS.map(k => ({ category: categories.find(c => c.label === k.label).key, colour: k.colour }));
  const look = { format: 'container', layout: 'clean', title: kit.TICKET_PANEL.title, text: kit.TICKET_PANEL.text, buttons, kit: true };
  let panel = st.panels.find(p => p.id === 'panel') || st.panels[0];
  if (!panel) {
    panel = { id: 'panel', channelId: panelCh?.id || null, messageId: null, ...look };
    patch.panels = [...st.panels, panel];
  } else if (!panel.kit || (!have(panel.channelId) && panelCh)) {
    const next = { ...panel, ...(panel.kit ? {} : look), channelId: have(panel.channelId) ? panel.channelId : panelCh?.id || null };
    patch.panels = st.panels.map(p => (p === panel ? next : p)); panel = next;
  }
  T_.save(guild.id, patch);

  let posted = 'The panel was not posted.';
  if (panelCh) {
    const r = await T_.postPanel(guild, panel.id).catch(err => ({ ok: false, text: err.message }));
    posted = r.ok ? 'The ticket panel is posted in 〉tickets.' : `The ticket panel was not posted: ${r.text}`;
  }
  return { text: `Tickets set up (${kit.TICKET_KINDS.map(k => k.label).join(', ')}). ${posted}`, miss };
}

async function setup(guild, by) {
  const out = [], miss = [];
  const need = (what, v) => { if (!v) miss.push(what); return v; };
  const res = tpl.applySettings(guild, settingsBlock(), ['logs', 'welcome'], { name: LABEL, by, like: kit.LIKE });
  out.push(res.applied.length ? `Logs and welcome set${res.missed ? ` (${res.missed} channel${res.missed === 1 ? '' : 's'} not found: run step 1 first)` : ''}.` : 'Logs and welcome could not be set.');

  const cfg = getGuildConfig(guild.id), patch = {};
  const hub = need('〉Create Channel', voiceChannel(guild, kit.NAMES.hub));
  if (hub) patch.tempVoice = { ...(cfg.tempVoice || {}), hubId: hub.id };
  const sug = need('〉suggestions', textChannel(guild, kit.NAMES.suggestions));
  if (sug) { patch.suggestOn = true; patch.suggestChannelId = sug.id; }
  const perms = need('Bot Perms', roleOf(guild, 'Bot Perms'));
  if (perms) require('./featureAccess').adoptManagerRole(guild.id, perms.id);

  const tiers = kit.VOICE_RANKS.map(r => ({ hours: r.hours, name: r.name, roleId: roleOf(guild, r.name)?.id || null }));
  if (tiers.every(t => t.roleId)) patch.leaderboard = { ...(cfg.leaderboard || {}), rewards: true, autoRoles: true, tiers };
  else miss.push('the voice rank roles');

  const headers = kit.HEADERS.map(h => ({ headerId: roleOf(guild, h.header)?.id, roleIds: h.roles.map(n => roleOf(guild, n)?.id).filter(Boolean) })).filter(h => h.headerId && h.roleIds.length);
  if (headers.length) patch.roleHeaders = headers; else miss.push('the heading roles');

  setGuildConfig(guild.id, patch);
  const tk = await seedTickets(guild).catch(err => ({ text: `Tickets could not be set up: ${clip(err.message || 'unknown error', 120)}`, miss: [] }));
  out.push(tk.text); miss.push(...(tk.miss || []));
  out.push(`Join-to-create${hub ? '' : ' (skipped)'}, suggestions${sug ? '' : ' (skipped)'}, bot managers role${perms ? '' : ' (skipped)'}, rank roles${patch.leaderboard ? '' : ' (skipped)'} and role headings${patch.roleHeaders ? '' : ' (skipped)'} saved.`);

  if (patch.roleHeaders) {
    const n = await require('./roleHeaders').syncAll(guild).catch(() => 0);
    out.push(`Headings handed out to ${n} member${n === 1 ? '' : 's'}.`);
  }
  for (const key of NOT_HERE) features.setLock(guild.id, key, true);
  out.push(`Switched off here: ${NOT_HERE.map(k => features.label(k)).join(', ')}.`);
  out.push(await ensurePingMenu(guild));
  if (miss.length) out.push(`Not found yet: ${[...new Set(miss)].join(', ')}. Run step 1, then this again.`);
  audit({ action: 'Support server bot settings applied', actor: by, guild, details: out.join(' ').slice(0, 300) });
  return viewHome(guild, out.join('\n'));
}

/** The picker for the notification roles, in 〉roles. Uses the role menus the bot already has. */
async function ensurePingMenu(guild) {
  const rm = require('./roleMenus');
  const channel = textChannel(guild, kit.NAMES.roles);
  const roles = ['Announcements', 'Status Updates', 'Beta News', 'Giveaway Notifications'].map(n => roleOf(guild, n)).filter(Boolean);
  if (!channel || roles.length < 4) return 'The notification picker was skipped: the 〉roles channel or a notification role is missing.';
  const list = rm.menus(guild.id);
  const have = list.find(m => m.kit === 'pings');
  if (have?.messageId) { const msg = await channel.messages.fetch(have.messageId).catch(() => null); if (msg) return 'The notification picker is already posted.'; }
  const bad = rm.problems(guild, roles.map(r => r.id));
  if (bad.length) return `The notification picker was skipped: ${bad.join('; ')}.`;
  const icons = { Announcements: '📣', 'Status Updates': '🚦', 'Beta News': '🧪', 'Giveaway Notifications': '🎁' };
  const l = mainLook(guild.id);
  const menu = have || { id: rm.newId(), kit: 'pings', look: { style: l.style, banner: l.banner }, colour: l.colour, title: 'Pick your pings', description: 'Choose what you want to hear about. Press a button to get a ping, press it again to drop it.', type: 'buttons', mode: 'multi',
    roleIds: roles.map(r => r.id), items: Object.fromEntries(roles.map(r => [r.id, { emoji: icons[r.name] }])), channelId: channel.id };
  try {
    const messageId = await rm.post(guild, menu, channel);
    rm.saveMenus(guild.id, [...list.filter(m => m.id !== menu.id), { ...menu, channelId: channel.id, messageId }]);
    return 'The notification picker is posted in 〉roles.';
  } catch (err) { log('WARN', 'Support kit: picker not posted', { tag: 'KIT', err }); return 'The notification picker could not be posted.'; }
}

/** Give the notification picker the main format and change the posted message. Returns a line for the result, or null if there is no picker. */
async function syncPingMenu(guild) {
  const rm = require('./roleMenus');
  const have = rm.menus(guild.id).find(m => m.kit === 'pings');
  if (!have?.messageId) return null;
  const l = mainLook(guild.id), menu = { ...have, look: { style: l.style, banner: l.banner }, colour: l.colour };
  const r = await rm.refresh(guild, menu);
  if (r.ok) rm.saveMenus(guild.id, rm.menus(guild.id).map(m => (m.id === menu.id ? { ...menu, messageId: r.messageId } : m)));
  return r.ok ? 'Notification picker: updated' : `Notification picker: ${r.error}`;
}

const postState = (guildId, key) => (state(guildId).posts || {})[key] || {};
const savePost = (guildId, key, patch) => { const s = state(guildId); saveState(guildId, { posts: { ...(s.posts || {}), [key]: { ...postState(guildId, key), ...patch } } }); };
const textOf = (guildId, post) => postState(guildId, post.key).custom ?? post.text;

// One format for every post (message, embed, embed with fields or container, with or without the banner image, and a colour),
// and any post can have its own instead. Unset means "use the main format".

const mainLook = (guildId) => looks.resolve(state(guildId).look);
const lookOf = (guildId, key) => { const p = postState(guildId, key); return looks.resolve(state(guildId).look, { style: p.style, banner: p.banner, colour: p.colour }); };
const lookText = (l) => `${looks.STYLES[l.style]}${l.style === 'fields' || l.style === 'container' ? (l.banner ? ' · banner image' : ' · no banner image') : ''} · ${looks.colourName(l.colour)}`;
const specOf = (guild, post) => looks.parse(fill(guild, textOf(guild.id, post), {}), { footer: LABEL });
const mentionsOf = (post, text) => (post.key === 'announce.first' ? { parse: [], roles: [...text.matchAll(/<@&(\d+)>/g)].map(m => m[1]) } : { parse: [] });
const isDone = (r) => r === 'posted' || r === 'updated' || r === 'posted again';

function viewPosts(guild, note) {
  const main = mainLook(guild.id);
  const lines = POSTS.map(p => { const s = postState(guild.id, p.key); return `${s.messageId ? '✅' : '▫️'} **${p.label}**${s.custom ? ' (reworded)' : ''}${s.style || s.banner != null || s.colour != null ? ` · own format: ${looks.STYLES[lookOf(guild.id, p.key).style]}` : ''}`; });
  const menu = new StringSelectMenuBuilder().setCustomId('owner:kit_post_open').setPlaceholder('Open a post…')
    .addOptions(POSTS.map(p => ({ label: p.label, value: p.key, description: postState(guild.id, p.key).messageId ? 'Posted' : 'Not posted yet' })));
  return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Posts').setDescription([note, 'Each post is made by the bot in its channel. Reword one and press Update, and the posted message changes in place.',
    `**Format of the posts:** ${lookText(main)}`, '', ...lines].filter(x => x != null).join('\n'))],
    components: [row(menu), row(btn('owner:kit_post_all', 'Post what is missing', ButtonStyle.Success), btn('owner:kit_post_upd', 'Update all posted'), btn('owner:kit_look', 'Post format…', ButtonStyle.Primary), back())] };
}

function styleMenu(id, current, withDefault) {
  const opts = Object.entries(looks.STYLES).map(([value, label]) => ({ label, value, description: looks.STYLE_HELP[value].slice(0, 100), default: looks.norm(current) === value }));
  if (withDefault) opts.unshift({ label: 'Use the main format', value: 'default', description: 'Follows the format chosen for all posts', default: !current });
  return new StringSelectMenuBuilder().setCustomId(id).setPlaceholder('How it looks').addOptions(opts);
}

function viewLook(guild, note) {
  const l = mainLook(guild.id);
  const lines = [note, `**Style:** ${looks.STYLES[l.style]}: ${looks.STYLE_HELP[l.style]}`, `**Banner image:** ${l.banner ? 'on' : 'off'}${l.style === 'message' || l.style === 'embed' ? ' (only used by Embed with fields and Container)' : ''}`, `**Colour:** ${looks.colourName(l.colour)}`,
    '', 'This is the format every post uses unless it has its own. Posts that are already up change when you press **Update all posted**. Moving to or from a container makes the bot post that message again (and remove the old one), because Discord cannot turn one into the other.'];
  return { embeds: [new EmbedBuilder().setColor(l.colour).setTitle('Format of the posts').setDescription(lines.filter(x => x != null).join('\n'))], components: [
    row(styleMenu('owner:kit_look_style', l.style, false)),
    row(btn('owner:kit_look_banner', `Banner image: ${l.banner ? 'on' : 'off'}`), btn('owner:kit_look_colour', 'Colour…'), btn('owner:kit_look_preview', 'Preview the welcome post', ButtonStyle.Primary), btn('owner:kit_look_clear', 'Every post uses this')),
    row(btn('owner:kit_post_upd', 'Update all posted', ButtonStyle.Success), back('kit_posts'))] };
}

function viewPost(guild, key, note) {
  const p = POSTS.find(x => x.key === key); if (!p) return viewPosts(guild, 'That post does not exist.');
  const s = postState(guild.id, key), text = textOf(guild.id, p), shown = fill(guild, text, {});
  const ch = textChannel(guild, kit.NAMES[p.channel]), l = lookOf(guild.id, key), own = s.style || s.banner != null || s.colour != null;
  return { embeds: [new EmbedBuilder().setColor(s.messageId ? GREEN : AMBER).setTitle(p.label).setDescription([
    note, `Goes in ${ch ? `<#${ch.id}>` : `**${kit.NAMES[p.channel]}** (not made yet: run step 1)`} · ${s.messageId ? 'posted' : 'not posted yet'}${s.custom ? ' · reworded' : ''}`,
    `Format: ${lookText(l)}${own ? ' (its own)' : ' (the main format)'}`, '', clip(shown, 2800),
  ].filter(Boolean).join('\n'))], components: [
    row(styleMenu(`owner:kit_post_style:${key}`, s.style, true)),
    row(btn(`owner:kit_post_edit:${key}`, 'Reword…'), btn(`owner:kit_post_send:${key}`, s.messageId ? 'Update posted message' : 'Post it', ButtonStyle.Success),
      btn(`owner:kit_post_again:${key}`, 'Post again', ButtonStyle.Secondary, !s.messageId), btn(`owner:kit_post_reset:${key}`, 'Back to the original', ButtonStyle.Secondary, !s.custom), back('kit_posts')),
    row(btn(`owner:kit_post_banner:${key}`, `Banner image: ${s.banner == null ? 'main format' : s.banner ? 'on' : 'off'}`), btn(`owner:kit_post_colour:${key}`, 'Colour…'), btn(`owner:kit_post_preview:${key}`, 'Preview', ButtonStyle.Primary),
      btn(`owner:kit_post_ownlook:${key}`, 'Use the main format', ButtonStyle.Secondary, !own)),
  ] };
}

/** Make or change one post. Returns 'posted' | 'updated' | 'posted again' | a reason it could not be done. */
async function sendPost(guild, post, { again = false } = {}) {
  const ch = textChannel(guild, kit.NAMES[post.channel]);
  if (!ch || !ch.isTextBased()) return `the channel ${kit.NAMES[post.channel]} is not there yet`;
  const out = looks.render(specOf(guild, post), lookOf(guild.id, post.key), guild);
  const allowedMentions = mentionsOf(post, textOf(guild.id, post));
  const s = postState(guild.id, post.key);
  try {
    const old = s.messageId ? await ch.messages.fetch(s.messageId).catch(() => null) : null;
    if (old && !again && looks.isContainer(old) === out.container) { await old.edit({ ...out.edit, allowedMentions }); return 'updated'; }
    const sent = await ch.send({ ...out.send, allowedMentions });
    if (old) await old.delete().catch(() => {});   // after the new one is up, so a refused message never leaves the channel empty
    if (post.pin) await sent.pin().catch(() => {});
    savePost(guild.id, post.key, { channelId: ch.id, messageId: sent.id });
    return old ? 'posted again' : 'posted';
  } catch (err) { log('WARN', 'Support kit: post failed', { tag: 'KIT', post: post.key, err }); return 'Discord refused it (is the bot allowed to post there, and to attach pictures?)'; }
}

const colourModal = (id, title, current) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(row(
  new TextInputBuilder().setCustomId('colour').setLabel('Colour: 6 letters/digits, or a name').setStyle(TextInputStyle.Short).setMaxLength(12).setRequired(false)
    .setPlaceholder('5865F2, or blue purple green gold orange red pink teal grey').setValue(current != null ? looks.hex(current) : '')));

const editModal = (guild, key) => {
  const p = POSTS.find(x => x.key === key);
  return new ModalBuilder().setCustomId(`owner:kit_post_save:${key}`).setTitle(clip(p.label, 45)).addComponents(row(
    new TextInputBuilder().setCustomId('text').setLabel('Text ({ch:rules} = channel, {role:Name})').setStyle(TextInputStyle.Paragraph).setMaxLength(2000).setRequired(true).setValue(clip(textOf(guild.id, p), 2000))));
};

function onboardingSpec(guild) {
  const ch = (...names) => names.map(n => textChannel(guild, n)).filter(Boolean);
  const role = (n) => roleOf(guild, n);
  const roles = (...n) => n.map(role).filter(Boolean);
  const N = kit.NAMES;
  return {
    defaultChannels: ch(N.start, N.rules, N.faq, N.commands, N.announcements, N.status, N.roles, N.chat, N.welcome, N.tryit, N.suggestions, N.help),
    prompts: [
      { title: 'What brings you here?', singleSelect: true, required: false, inOnboarding: true, options: [
        { title: 'I need help with the bot', description: 'Start a post and someone will pick it up', emoji: '🛟', channels: ch(N.help, N.tryit) },
        { title: 'I found a bug', description: 'Tell us what went wrong', emoji: '🐛', channels: ch(N.bugs) },
        { title: 'I have an idea', description: 'Suggest something and let people vote', emoji: '💡', channels: ch(N.suggestions) },
        { title: 'Just looking around', description: 'Say hi and have a look about', emoji: '👀', channels: ch(N.chat) },
      ] },
      { title: 'What do you want to hear about?', singleSelect: false, required: false, inOnboarding: true, options: [
        { title: 'Announcements', description: 'New releases and big changes', emoji: '📣', roles: roles('Announcements') },
        { title: 'Status updates', description: 'When the bot is down or being fixed', emoji: '🚦', roles: roles('Status Updates') },
        { title: 'Beta news', description: 'Early looks at what is coming', emoji: '🧪', roles: roles('Beta News') },
        { title: 'Giveaways', description: 'A ping when one starts', emoji: '🎁', roles: roles('Giveaway Notifications') },
      ] },
    ],
  };
}

async function viewNative(guild, note) {
  let current = 'could not be read';
  try { const o = await guild.fetchOnboarding(); current = o.prompts.size ? [...o.prompts.values()].map(p => `“${clip(p.title, 50)}” (${p.options.size} options)`).join(', ') : 'no questions'; } catch { /* shown as could not be read */ }
  const spec = onboardingSpec(guild);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Discord settings and onboarding').setDescription([
    note,
    `**Onboarding now:** ${current}`,
    `**Onboarding after:** ${spec.prompts.map(p => `“${p.title}” (${p.options.length} options)`).join(', ')}, with ${spec.defaultChannels.length} default channels. The questions you have now are replaced.`,
    '',
    '**The server settings** this tries to set: the rules channel (〉rules), the updates channel (〉staff-news), verification level Medium, and 〉AFK as the AFK channel after 5 minutes.',
    '',
    '**Two things I cannot do for you:**',
    '• Turn on **Rules Screening**. Discord gives bots no access to it, and where it sits in the menus has moved between versions (look under Safety Setup and under Onboarding, in Advanced Mode). The six rules to paste into it:',
    `\`\`\`\n${RULES_SCREENING}\n\`\`\``,
    '• The **welcome screen** shown in the server guide, if you want one.',
  ].filter(Boolean).join('\n'));
  return { embeds: [embed], components: [row(btn('owner:kit_onb', 'Set the onboarding', ButtonStyle.Primary), btn('owner:kit_srv', 'Set the server settings', ButtonStyle.Primary), back())] };
}

async function setOnboarding(guild, by) {
  const spec = onboardingSpec(guild);
  if (!spec.defaultChannels.length || spec.prompts.some(p => p.options.some(o => !(o.channels?.length || o.roles?.length)))) return 'Some channels or roles are not there yet. Run step 1 first.';
  try {
    const now = await guild.fetchOnboarding().catch(() => null);
    await guild.editOnboarding({ prompts: spec.prompts, defaultChannels: spec.defaultChannels, enabled: true, mode: now?.mode, reason: `${LABEL} kit` });
    audit({ action: 'Support server onboarding set', actor: by, guild });
    return 'Onboarding set: two questions, default channels and roles on the answers.';
  } catch (err) {
    log('WARN', 'Support kit: onboarding refused', { tag: 'KIT', err });
    return `Discord refused the onboarding (${clip(err.message || 'no reason given', 200)}). It needs Community turned on, at least 7 default channels and 5 of them open for everyone to write in.`;
  }
}

async function setNative(guild, by) {
  const done = [], failed = [];
  const attempt = async (label, patch) => { try { await guild.edit({ ...patch, reason: `${LABEL} kit` }); done.push(label); } catch (err) { failed.push(`${label} (${clip(err.message || 'refused', 80)})`); } };
  const rules = textChannel(guild, kit.NAMES.rules), news = textChannel(guild, '〉staff-news'), afk = voiceChannel(guild, kit.NAMES.afk);
  if (rules) await attempt('rules channel', { rulesChannel: rules });
  if (news) await attempt('updates channel', { publicUpdatesChannel: news });
  await attempt('verification level', { verificationLevel: GuildVerificationLevel.Medium });
  if (afk) await attempt('AFK channel', { afkChannel: afk, afkTimeout: 300 });
  audit({ action: 'Support server settings set', actor: by, guild, details: done.join(', ') });
  return `${done.length ? `Set: ${done.join(', ')}.` : 'Nothing could be set.'}${failed.length ? ` Not set: ${failed.join('; ')}.` : ''}`;
}

async function handle(interaction, client) {
  const parts = interaction.customId.split(':'), action = parts[1], key = parts[2], by = interaction.user;
  if (!isOwner(by.id)) { await interaction.reply({ content: 'Only the bot owner can do this.', flags: MessageFlags.Ephemeral }); return true; }
  const guild = interaction.guild;
  if (!guild) { await interaction.reply({ content: 'Open /owner inside the support server to use this.', flags: MessageFlags.Ephemeral }); return true; }
  const support = require('./supportServer');
  if (support.mark(guild.id) || support.isSupport(guild.id)) support.registerGuildOnly(interaction.client).catch(() => {});   // /demo lives only in this server
  const go = async (view) => { if (interaction.deferred || interaction.replied) await interaction.editReply(view); else await interaction.update(view); return true; };
  const wait = () => interaction.deferUpdate();

  if (interaction.isModalSubmit()) {
    if (action === 'kit_post_save') {
      const text = interaction.fields.getTextInputValue('text').trim();
      savePost(guild.id, key, { custom: text });
      audit({ action: 'Support server post reworded', actor: by, guild, details: key });
      return go(viewPost(guild, key, 'Saved. Press Update posted message to change it in the channel.'));
    }
    if (action === 'kit_look_colourm' || action === 'kit_post_colourm') {
      const c = looks.parseColour(interaction.fields.getTextInputValue('colour'));
      const back2 = (note) => (action === 'kit_look_colourm' ? viewLook(guild, note) : viewPost(guild, key, note));
      if (c === undefined) return go(back2('⚠️ That is not a colour. Use six letters or digits like 5865F2, or a name like blue.'));
      if (action === 'kit_look_colourm') saveState(guild.id, { look: { ...(state(guild.id).look || {}), colour: c ?? undefined } });
      else savePost(guild.id, key, { colour: c ?? undefined });
      return go(back2(c == null ? 'Back to the usual blue.' : 'Colour saved. Press Update to change the posted message.'));
    }
    return false;
  }
  if (action === 'kit_build' || action.startsWith('kit_rv_')) return review.handle(interaction, action, parts[2], parts[3]);

  if (interaction.isStringSelectMenu()) {
    const v = interaction.values[0];
    if (action === 'kit_post_open') return go(viewPost(guild, v));
    if (action === 'kit_look_style') { if (!looks.STYLES[v]) return false; saveState(guild.id, { look: { ...(state(guild.id).look || {}), style: v } }); return go(viewLook(guild, `Style: ${looks.STYLES[v]}. Press Update all posted to change what is already up.`)); }
    if (action === 'kit_post_style') {
      if (!POSTS.some(x => x.key === key)) return go(viewPosts(guild, 'That post does not exist.'));
      if (v !== 'default' && !looks.STYLES[v]) return false;
      savePost(guild.id, key, { style: v === 'default' ? undefined : v });
      return go(viewPost(guild, key, 'Format changed. Press Update posted message to change it in the channel, or Preview to see it first.'));
    }
    return false;
  }

  switch (action) {
    case 'kit_home': return go(viewHome(guild));
    case 'kit_preview': return go(viewPreview(guild));
    case 'kit_tidy': return go(viewTidy(guild));
    case 'kit_tidy_go': await wait(); return go(await tidy(guild, by));
    case 'kit_setup': return go(viewSetupConfirm());
    case 'kit_setup_go': await wait(); return go(await setup(guild, by));
    case 'kit_posts': return go(viewPosts(guild));
    case 'kit_look': return go(viewLook(guild));
    case 'kit_look_banner': saveState(guild.id, { look: { ...(state(guild.id).look || {}), banner: !mainLook(guild.id).banner } }); return go(viewLook(guild));
    case 'kit_look_colour': await interaction.showModal(colourModal('owner:kit_look_colourm', 'Colour of the posts', mainLook(guild.id).colour)); return true;
    case 'kit_look_clear': {
      const posts = Object.fromEntries(Object.entries(state(guild.id).posts || {}).map(([k, v]) => [k, { ...v, style: undefined, banner: undefined, colour: undefined }]));
      saveState(guild.id, { posts }); return go(viewLook(guild, 'Every post now uses this format. Press Update all posted to change what is already up.'));
    }
    case 'kit_look_preview': case 'kit_post_preview': {
      const p = POSTS.find(x => x.key === (action === 'kit_post_preview' ? key : 'start.welcome')); if (!p) return go(viewPosts(guild, 'That post does not exist.'));
      await wait();
      const out = looks.render(specOf(guild, p), action === 'kit_post_preview' ? lookOf(guild.id, p.key) : mainLook(guild.id), guild);
      await interaction.followUp({ ...out.send, allowedMentions: { parse: [] }, flags: MessageFlags.Ephemeral | (out.container ? MessageFlags.IsComponentsV2 : 0) }).catch(err => log('WARN', 'Support kit: preview failed', { tag: 'KIT', err }));
      return true;
    }
    case 'kit_post_banner': { const cur = postState(guild.id, key).banner; savePost(guild.id, key, { banner: cur == null ? true : cur ? false : undefined }); return go(viewPost(guild, key)); }
    case 'kit_post_colour': if (!POSTS.some(x => x.key === key)) return go(viewPosts(guild, 'That post does not exist.')); await interaction.showModal(colourModal(`owner:kit_post_colourm:${key}`, 'Colour of this post', lookOf(guild.id, key).colour)); return true;
    case 'kit_post_ownlook': savePost(guild.id, key, { style: undefined, banner: undefined, colour: undefined }); return go(viewPost(guild, key, 'This post follows the main format again.'));
    case 'kit_post_edit': { const p = POSTS.find(x => x.key === key); if (!p) return go(viewPosts(guild, 'That post does not exist.')); await interaction.showModal(editModal(guild, key)); return true; }
    case 'kit_post_send': case 'kit_post_again': {
      const p = POSTS.find(x => x.key === key); if (!p) return go(viewPosts(guild, 'That post does not exist.'));
      await wait(); const r = await sendPost(guild, p, { again: action === 'kit_post_again' });
      return go(viewPost(guild, key, isDone(r) ? `Done: ${r}.` : `⚠️ Not done: ${r}.`));
    }
    case 'kit_post_reset': savePost(guild.id, key, { custom: undefined }); return go(viewPost(guild, key, 'Back to the original text. Press Update posted message to change it in the channel.'));
    case 'kit_post_all': case 'kit_post_upd': {
      await wait(); const out = [];
      for (const p of POSTS) {
        const has = !!postState(guild.id, p.key).messageId;
        if (action === 'kit_post_all' ? has : !has) continue;
        out.push(`${p.label}: ${await sendPost(guild, p)}`);
      }
      if (action === 'kit_post_upd') { const line = await syncPingMenu(guild); if (line) out.push(line); }
      audit({ action: action === 'kit_post_all' ? 'Support server posts made' : 'Support server posts updated', actor: by, guild, details: `${out.length}` });
      return go(viewPosts(guild, out.length ? out.join('\n') : 'Nothing to do.'));
    }
    case 'kit_native': await wait(); return go(await viewNative(guild));
    case 'kit_onb': await wait(); return go(await viewNative(guild, await setOnboarding(guild, by)));
    case 'kit_srv': await wait(); return go(await viewNative(guild, await setNative(guild, by)));
  }
  return false;
}

module.exports = { viewHome, handle, _spec: onboardingSpec, _settingsBlock: settingsBlock, _tidyPlan: tidyPlan, _seedTickets: seedTickets };
