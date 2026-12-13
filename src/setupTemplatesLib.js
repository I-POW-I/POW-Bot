/**
 * /setup > Templates: the library (search, categories, sorting, look inside, likes, reports) and Discord's own server templates
 * (discord.new links: read one, or make one from this server).
 *
 * customIds (setup:templates:<action>[:<arg>]):
 *   lib:<page>  libsort  libcat  libopen  libsearch  libsearchmodal  libclear  like:<id>  report:<id>  reportmodal:<id>
 *   disc  discimport  discimportmodal  discfound:<code>  discsave:<code>  discmake  discsync  disclink  discremove  discremoveyes
 */

const { EmbedBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder } = require('discord.js');
const kit = require('./setupKit');
const tpl = require('./templates');
const lib = require('./templateLibrary');
const P = require('./templatePlan');
const K = require('./setupTemplatesKit');

const { BLUE, AMBER, noteBad, noteGood } = kit;
const { button, row, clip, plural, input, long, short } = K;

const ACTIONS = new Set(['lib', 'libsort', 'libcat', 'libopen', 'libsearch', 'libsearchmodal', 'libclear', 'like', 'report', 'reportmodal', 'disc', 'discimport', 'discimportmodal', 'discfound', 'discsave', 'discmake', 'discsync', 'disclink', 'discremove', 'discremoveyes']);

function ago(ms) {
  const days = Math.floor((Date.now() - Number(ms)) / 86_400_000);
  if (!Number.isFinite(days) || days < 1) return 'today'; if (days === 1) return 'yesterday';
  if (days < 60) return `${days} days ago`; const m = Math.floor(days / 30); return m < 24 ? `${m} months ago` : `${Math.floor(m / 12)} years ago`;
}

// ---------- browse ----------
async function viewLibrary(guild, user, d, note) {
  const f = d.lib, res = await lib.search({ query: f.query, category: f.category, sort: f.sort, page: f.page });
  f.page = res.page;
  const total = await lib.totalShared();
  const sortName = (lib.SORTS[f.sort] || lib.SORTS.used).label.toLowerCase();
  const filtered = !!(f.query || f.category);
  const head = f.query ? `${plural(res.total, 'result')} for “${clip(f.query, 60)}”` : `${res.total} template${res.total === 1 ? '' : 's'}${f.category ? ` in ${f.category}` : ''} · ${sortName} first`;
  const sub = f.query ? `${[f.category ? `${f.category} category` : null, `${sortName} first`].filter(Boolean).join(' · ')}` : null;
  const lines = [];
  for (const r of res.rows) lines.push(`**${clip(r.name, 60)}**${r.featured ? ' ⭐ Featured' : ''}\n-# ${await lib.lineFor(r)}`);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Library').setDescription([
    note, `**${head}**`, sub ? `-# ${sub}` : null, '',
    lines.length ? lines.join('\n') : (filtered ? 'Nothing matches. Try other words, or clear the filters.' : total ? 'Nothing here.' : 'Nothing has been shared with the library yet. Share one of yours to be the first.'),
    res.pages > 1 ? `\n-# Page ${res.page + 1} of ${res.pages}` : null,
    '\n-# Templates other servers shared, after the bot owner looked at each one. Open one to look inside before adding it.',
  ].filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000));
  const comps = [];
  if (res.rows.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:libopen').setPlaceholder('Look inside…')
    .addOptions(res.rows.map(r => ({ label: clip(r.name, 100), value: `t_${r.id}`, description: clip([r.category, tpl.creditOf(r) ? `from ${tpl.creditOf(r)}` : null, `used ${plural(r.uses, 'time')}`].filter(Boolean).join(' · '), 100) })))));
  comps.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:libcat').setPlaceholder('Category').addOptions([{ label: 'All categories', value: '_all', default: !f.category }, ...tpl.CATEGORIES.map(c => ({ label: c, value: c, default: f.category === c }))])));
  comps.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:libsort').setPlaceholder('Sort by').addOptions(lib.SORT_ORDER.map(k => ({ label: lib.SORTS[k].label, value: k, default: f.sort === k })))));
  comps.push(row(button('setup:templates:libsearch', 'Search…'), button('setup:templates:libclear', 'Clear filters', ButtonStyle.Secondary, !filtered && f.sort === 'used'),
    button(`setup:templates:lib:${res.page - 1}`, 'Previous', ButtonStyle.Secondary, res.page === 0), button(`setup:templates:lib:${res.page + 1}`, 'Next', ButtonStyle.Secondary, res.page >= res.pages - 1), K.back('templates')));
  return { embeds: [embed], components: comps };
}

// ---------- look inside a shared template ----------
async function viewLook(guild, user, d, ref, note) {
  const t = await K.find(guild, ref, user);
  if (!t) return null;
  if (t.error) return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle(t.name).setDescription(t.error)], components: [row(K.back('templates:lib:0'))] };
  const r = t.row, groups = tpl.describeSettings(guild, t.settings), power = tpl.powerfulRoles(t.layout);
  const likedIt = await lib.liked(r.id, guild.id), mine = String(r.guild_id) === guild.id;
  const lines = [
    note,
    `${t.description ? `${t.description}\n` : ''}${[t.credit ? `From ${t.credit}` : null, `used ${plural(r.uses, 'time')}`, `updated ${ago(r.updated_at)}`, `version ${r.version || 1}`].filter(Boolean).join(' · ')}`,
    `**Adds** ${tpl.countLine(tpl.counts(t.layout))}`,
    groups.length ? `**Bot settings** ${groups.map(g => g.label).join(', ')}` : null,
    power.length ? `⚠ Roles with strong permissions: ${power.join(', ')}. You choose who gets them.` : null,
    '', tpl.outline(t.layout, 2200),
  ];
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(clip(t.name, 100)).setDescription(lines.filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000));
  return { embeds: [embed], components: [row(
    button(`setup:templates:plan:${ref}`, 'Add to this server', ButtonStyle.Primary),
    button(`setup:templates:like:${r.id}`, `♥ ${r.likes || 0}`, likedIt ? ButtonStyle.Success : ButtonStyle.Secondary, mine),
    button(`setup:templates:report:${r.id}`, 'Report…', ButtonStyle.Secondary, mine),
    K.back('templates:lib:' + d.lib.page),
  )] };
}

// ---------- Discord's own server templates ----------
async function viewDiscord(guild, user, d, note) {
  let mine = null, problem = null;
  try { mine = await P.discordTemplateOf(guild); } catch { problem = 'I could not ask Discord about this server\'s template just now.'; }
  const hasPerm = !!guild.members.me?.permissions?.has?.('ManageGuild');
  const lines = [
    note,
    'Discord has a feature with a similar name: a link (discord.new) that starts a brand-new server with a layout. I can read those links and make one from your server. In the bot they are always called **Discord server templates**, so they never get mixed up with Templates.',
    '',
    mine ? `**Link** ${P.templateLink(mine.code)}${mine.createdAt ? ` · made ${ago(mine.createdTimestamp)}` : ''}` : '**This server** has no Discord server template.',
    mine ? `**Status** ${mine.unSynced ? 'Out of date. Press Sync now to bring it up to date.' : 'Up to date'}` : null,
    !hasPerm ? '⚠ I need the **Manage Server** permission to make or sync one.' : null,
    problem ? `⚠ ${problem}` : null,
    '\n-# Discord\'s own format holds the layout only: no bot settings, and no forum, announcement or stage channels. A bot template can carry settings, which Discord\'s cannot. Importing turns a Discord template into one of yours that you can look at, edit and add like any other.',
  ];
  return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Discord server templates').setDescription(lines.filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000))], components: [
    row(button('setup:templates:discimport', 'Import a link…', ButtonStyle.Primary), mine ? button('setup:templates:discsync', 'Sync now', ButtonStyle.Secondary, !hasPerm) : button('setup:templates:discmake', 'Make one from this server', ButtonStyle.Secondary, !hasPerm),
      mine ? button('setup:templates:disclink', 'Copy the link') : null, mine ? button('setup:templates:discremove', 'Remove the link', ButtonStyle.Danger) : null, K.back('templates')),
  ] };
}
function viewFound(guild, user, d, code, note) {
  const f = d.discord[code]; if (!f) return viewDiscord(guild, user, d, noteBad('That was closed after a while. Look it up again.'));
  const c = tpl.counts(f.layout);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(clip(f.name, 100)).setDescription([
    note,
    `From Discord's own template${f.uses != null ? ` · used ${f.uses.toLocaleString('en-US')} times on Discord` : ''}`,
    f.description ? clip(f.description, 200) : null,
    `**Found** ${plural(c.roles, 'role')} · ${plural(c.categories, 'category', 'categories')} · ${plural(c.text, 'text channel')} · ${plural(c.voice, 'voice channel')}`,
    '-# Discord\'s templates leave out forum, announcement and stage channels, and everything about bots.',
  ].filter(Boolean).join('\n'));
  return { embeds: [embed], components: [row(button(`setup:templates:open:x_${code}`, 'Look inside'), button(`setup:templates:plan:x_${code}`, 'Add to this server', ButtonStyle.Primary), button(`setup:templates:discsave:${code}`, 'Save as my template'), K.back('templates:disc'))] };
}

// ---------- actions ----------
const modal = (id, title, ...rows) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(...rows);

async function handle(interaction, ctx) {
  const { guild, by, client, action, arg, d, go } = ctx;
  if (!ACTIONS.has(action)) return false;
  const showLib = async (note) => go.show(await viewLibrary(guild, by, d, note));
  const deny = async (what) => { await go.show(K.notAllowed(what)); return true; };

  if (!K.can(interaction, 'look')) return deny('look');
  const f = d.lib;

  switch (action) {
    case 'lib': f.page = Number(arg) || 0; await showLib(); return true;
    case 'libsort': f.sort = lib.SORTS[interaction.values[0]] ? interaction.values[0] : 'used'; f.page = 0; await showLib(); return true;
    case 'libcat': f.category = interaction.values[0] === '_all' ? null : tpl.cleanCategory(interaction.values[0]); f.page = 0; await showLib(); return true;
    case 'libopen': { const v = await viewLook(guild, by, d, interaction.values[0], null); if (!v) { await showLib(noteBad('That template is not in the library any more.')); return true; } await go.show(v); return true; }
    case 'libclear': d.lib = { query: '', category: null, sort: 'used', page: 0 }; await showLib(); return true;
    case 'libsearch': await interaction.showModal(modal('setup:templates:libsearchmodal', 'Search the library', input('q', 'Words in the name or description', short, { value: f.query, max: 80, required: false, placeholder: 'e.g. study group' }))); return true;
    case 'libsearchmodal': f.query = clip(interaction.fields.getTextInputValue('q').trim(), 80); f.page = 0; await showLib(); return true;

    case 'like': {
      const res = await lib.toggleLike(Number(arg), guild.id);
      const v = await viewLook(guild, by, d, `t_${arg}`, res.ok ? noteGood(res.liked ? 'Liked. Your server counts once.' : 'Like taken back.') : noteBad(res.error));
      await (v ? go.show(v) : showLib(noteBad('That template is not in the library any more.'))); return true;
    }
    case 'report': {
      const t = await tpl.row(Number(arg)); if (!t || !tpl.live(t)) { await showLib(noteBad('That template is not in the library any more.')); return true; }
      await interaction.showModal(modal(`setup:templates:reportmodal:${t.id}`, `Report “${clip(t.name, 30)}”`, input('why', 'Why', long, { max: 300, placeholder: 'Names of channels are not suitable for a public library' }))); return true;
    }
    case 'reportmodal': {
      const res = await lib.report(Number(arg), guild.id, interaction.fields.getTextInputValue('why'), { by, guild });
      const v = await viewLook(guild, by, d, `t_${arg}`, res.ok ? noteGood('Thank you. The reason goes to the bot owner with the listing.') : noteBad(res.error));
      await (v ? go.show(v) : showLib(noteBad(res.error || 'That template is not in the library any more.'))); return true;
    }

    // ----- Discord's own server templates -----
    case 'disc': await go.show(await viewDiscord(guild, by, d)); return true;
    case 'discimport': await interaction.showModal(modal('setup:templates:discimportmodal', 'Import a Discord server template', input('link', 'Link or code', short, { max: 120, placeholder: 'discord.new/Xk3p9Aw2' }))); return true;
    case 'discimportmodal': {
      await interaction.deferUpdate();
      if (go.tooManyTries(by.id)) { await go.show(await viewDiscord(guild, by, d, noteBad('Too many tries. Wait a few minutes and try again.'))); return true; }
      const res = await P.readDiscordTemplate(client, interaction.fields.getTextInputValue('link'));
      if (!res.ok) { await go.show(await viewDiscord(guild, by, d, noteBad(res.error))); return true; }
      d.discord[res.code] = { name: res.name, description: res.description, uses: res.uses, layout: res.layout, settings: null, row: null, credit: 'Discord server template', category: 'Other' };
      await go.show(viewFound(guild, by, d, res.code)); return true;
    }
    case 'discfound': await go.show(viewFound(guild, by, d, arg)); return true;
    case 'discsave': {
      if (!K.can(interaction, 'save')) return deny('save');
      const f2 = d.discord[arg]; if (!f2) { await go.show(await viewDiscord(guild, by, d, noteBad('That was closed after a while. Look it up again.'))); return true; }
      const res = await tpl.save(guild, { name: f2.name, description: f2.description || '', layout: f2.layout, category: 'Other', by });
      if (!res.ok) { await go.show(viewFound(guild, by, d, arg, noteBad(res.error))); return true; }
      await go.one(`t_${res.template.id}`, noteGood('Saved as one of your templates. It is private to this server.')); return true;
    }
    case 'discmake': case 'discsync': {
      if (!K.can(interaction, 'share')) return deny('share');
      await interaction.deferUpdate();
      const res = await P.makeDiscordTemplate(guild, { name: guild.name, description: '', by });
      await go.show(await viewDiscord(guild, by, d, res.ok ? noteGood(res.created ? `Made. The link is ${res.link}` : 'Synced. The link now matches the server.') : noteBad(res.error))); return true;
    }
    case 'disclink': {
      const t = await P.discordTemplateOf(guild).catch(() => null);
      await interaction.reply({ content: t ? P.templateLink(t.code) : 'This server has no Discord server template.', flags: kit.ephemeral }); return true;
    }
    case 'discremove': {
      if (!K.can(interaction, 'share')) return deny('share');
      await go.show(K.confirmView('Remove the link?', 'The discord.new link stops working. Servers already made from it stay as they are. You can make a new one later.', 'setup:templates:discremoveyes', 'Remove the link', 'setup:templates:disc', ButtonStyle.Danger)); return true;
    }
    case 'discremoveyes': {
      if (!K.can(interaction, 'share')) return deny('share');
      await interaction.deferUpdate();
      const res = await P.removeDiscordTemplate(guild, { by });
      await go.show(await viewDiscord(guild, by, d, res.ok ? noteGood('The link is removed.') : noteBad(res.error))); return true;
    }
  }
  return false;
}

module.exports = { ACTIONS, handle, viewLibrary, viewLook, viewDiscord, viewFound };
