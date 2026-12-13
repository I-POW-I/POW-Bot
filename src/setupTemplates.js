/**
 * /setup > Templates (a button on the setup home screen)
 *
 * Save this server's layout (choosing what goes in), edit a saved one, add one to this server through a plan, share your own
 * (a code, and optionally the library) once the bot owner has looked at it, browse and search the library, and read or make
 * Discord's own server templates. The pieces live in:
 *   setupTemplatesBuild.js   saving and editing (ticks, rename, move, add)
 *   setupTemplatesPlan.js    the plan, rename pairs, deletions, apply, undo
 *   setupTemplatesLib.js     the library and Discord server templates
 *   setupTemplatesKit.js     shared helpers, who may do what
 *
 * customIds: setup:templates[:<action>[:<arg>]]      ref = s_<starter>, t_<saved or shared template id>, x_<Discord template code>
 */

const { EmbedBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder } = require('discord.js');

const kit = require('./setupKit');
const tpl = require('./templates');
const lib = require('./templateLibrary');
const P = require('./templatePlan');
const { STARTERS, ORDER } = require('./templates/starters');
const expiry = require('./expiry');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const K = require('./setupTemplatesKit');
const build = require('./setupTemplatesBuild');
const plan = require('./setupTemplatesPlan');
const library = require('./setupTemplatesLib');

const { BLUE, AMBER, noteBad, noteGood, respond, screen, bar } = kit;
const { button, row, clip, plural, input, short } = K;

const PAGES = ['templates'];
const owns = (page) => PAGES.includes(page);

// Share codes can be guessed at, so each person gets a few tries (a Discord link lookup counts too)
const attempts = new Map();
expiry.track('templates.codeAttempts', attempts, { stale: expiry.olderThan(15 * 60_000) });
const TRIES = 6, TRY_WINDOW = 10 * 60_000;
function tooManyTries(userId) {
  const now = Date.now(), list = (attempts.get(userId) || []).filter(t => now - t < TRY_WINDOW);
  if (list.length >= TRIES) { attempts.set(userId, list); return true; }
  list.push(now); attempts.set(userId, list); return false;
}

const ago = (ms) => {
  const days = Math.floor((Date.now() - Number(ms)) / 86_400_000);
  if (!Number.isFinite(days) || days < 1) return 'today'; if (days === 1) return 'yesterday';
  if (days < 60) return `${days} days ago`; return `${Math.floor(days / 30)} months ago`;
};

kit.helpFor('templates', 'A template is a saved layout of roles, categories and channels, and who can see them. Nothing is added until you have seen the plan and pressed Apply.\n\n**Save this server** lets you tick what goes in (roles, channels by category, and some bot settings, never anything about people). **Edit what is in it** changes a saved template without touching the server.\n\n**Add to this server** shows a plan: each item is created, kept, renamed or replaced, and you can change any line. Renaming keeps a channel or role as it is, with its messages, members and bot settings, and gives it the template\'s name. Deleting is off unless you press Show deletions, and the bot asks twice. A copy of your layout is saved first, so Undo can put things back for a day.\n\n**Share** sends a template to the bot owner. Once approved it gets a share code, and can be listed in the library, where others search it, look inside, like it and add it through the same plan.\n\n**Discord server templates** are Discord\'s own discord.new links. I can read one, or make one from this server.\n\nWho can do what is set in **Who can do what**: looking needs Manage Server, saving too, and sharing, adding and deleting need Administrator unless you give them to a group.');

// ---------- home ----------
async function viewHome(guild, user, d, note) {
  const mine = await tpl.list(guild.id), cap = require('./limits').of(guild.id, 'templates'), shared = await lib.totalShared();
  const inLib = mine.filter(t => t.visibility === 'library' && t.review === 'approved').length;
  const embed = screen({
    section: 'Templates', title: 'Templates', state: null, note,
    intro: 'Add a layout to this server, save yours, share it or find someone else\'s. Adding one shows a plan first, and nothing happens until you press Apply.',
    fields: [
      ['Ready-made', `${ORDER.length} layouts: ${ORDER.map(k => STARTERS[k].name).join(', ')}`],
      ['Your templates', `${mine.length} of ${cap} saved${inLib ? ` · ${inLib} shared in the library` : ''}${mine.length ? `\n${mine.slice(0, 8).map(t => `${K.pill(t)} ${clip(t.name, 40)}${t.has_settings ? ' · with settings' : ''}`).join('\n')}` : '\nNone yet. Save this server keeps a copy of how it is set up now.'}`],
      ['Library', shared ? `${shared} shared by other servers` : 'Nothing shared yet'],
      ['Discord server template', 'Import a discord.new link, or make one from this server'],
      ['Share code', 'Add a template someone gave you a code for'],
    ],
  });
  embed.data.fields.forEach(f => { f.inline = false; });
  const options = [
    ...ORDER.map(k => ({ label: STARTERS[k].name, value: `s_${k}`, description: clip(`Ready-made · ${tpl.countLine(tpl.counts(STARTERS[k].data))}`, 100) })),
    ...mine.slice(0, 25 - ORDER.length).map(t => ({ label: clip(t.name, 100), value: `t_${t.id}`, description: clip(`Yours · ${K.stateOf(t).replace(/\*\*/g, '').replace(/^\S+\s/, '')}`, 100) })),
  ].slice(0, 25);
  return { embeds: [embed], components: [
    row(new StringSelectMenuBuilder().setCustomId('setup:templates:open').setPlaceholder('Look at a template…').addOptions(options)),
    row(button('setup:templates:starters', 'Browse ready-made'), button('setup:templates:mine', 'Your templates', ButtonStyle.Secondary, !mine.length), button('setup:templates:lib:0', 'Library'), button('setup:templates:disc', 'Discord template'), button('setup:templates:code', 'Use a code…')),
    bar({ extra: [button('setup:templates:bnew', 'Save this server…', ButtonStyle.Primary, mine.length >= cap), button('setup:templates:who', 'Who can use this page'), ...(tpl.canUndoSettings(guild.id) ? [button('setup:templates:undo', 'Undo last settings import')] : [])].slice(0, 3), help: 'templates', back: ['home', 'Back'] }),
  ] };
}

async function viewStarters(guild) {
  const lines = ORDER.map(k => `**${STARTERS[k].name}** · ${STARTERS[k].category}\n-# ${clip(STARTERS[k].description, 140)} · ${tpl.countLine(tpl.counts(STARTERS[k].data))}`);
  return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Ready-made layouts').setDescription(`Made by POW-Bot. Look inside one before you add it.\n\n${lines.join('\n')}`.slice(0, 4000))],
    components: [row(new StringSelectMenuBuilder().setCustomId('setup:templates:open').setPlaceholder('Look at one…').addOptions(ORDER.map(k => ({ label: STARTERS[k].name, value: `s_${k}`, description: clip(STARTERS[k].description, 100) })))), row(K.back('templates'))] };
}
async function viewMine(guild) {
  const mine = await tpl.list(guild.id), cap = require('./limits').of(guild.id, 'templates');
  const lines = mine.map(t => `${K.pill(t)} **${clip(t.name, 50)}** · ${t.category || 'Other'} · version ${t.version || 1} · saved ${ago(t.created_at)}${t.has_settings ? ' · with settings' : ''}`);
  return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Your templates').setDescription(`${mine.length} of ${cap} saved.\n\n${lines.join('\n') || 'None yet.'}`.slice(0, 4000))],
    components: [...(mine.length ? [row(new StringSelectMenuBuilder().setCustomId('setup:templates:open').setPlaceholder('Open one…').addOptions(mine.slice(0, 25).map(t => ({ label: clip(t.name, 100), value: `t_${t.id}`, description: clip(K.stateOf(t).replace(/\*\*/g, '').replace(/^\S+\s/, ''), 100) }))))] : []), row(button('setup:templates:bnew', 'Save this server…', ButtonStyle.Primary, mine.length >= cap), K.back('templates'))] };
}

// ---------- one template ----------
async function viewOne(guild, user, d, ref, note, interaction) {
  const t = await K.find(guild, ref, user);
  if (!t) return { ...(await viewHome(guild, user, d)), content: 'That template is no longer available.' };
  if (t.error) {
    return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle(t.name).setDescription(`${t.error}${t.kind === 'own' ? ' You can delete it and save the server again.' : ''}`)],
      components: [row(t.kind === 'own' ? button(`setup:templates:del:${t.row.id}`, 'Delete', ButtonStyle.Danger) : null, K.back('templates'))] };
  }
  if (t.kind === 'shared' && t.row.visibility === 'library') { const v = await library.viewLook(guild, user, d, ref, note); if (v) return v; }
  const groups = tpl.describeSettings(guild, t.settings);
  const chosen = (d.groups[ref] || []).filter(id => groups.some(g => g.id === id));
  const power = tpl.powerfulRoles(t.layout), own = t.kind === 'own', r = t.row;
  const discordNow = own ? await P.discordTemplateOf(guild).catch(() => null) : null;
  const lines = [
    note,
    t.description,
    own ? `Version ${r.version || 1} · saved ${ago(r.created_at)} · ${t.settings ? 'layout and bot settings' : 'layout only'}${r.category ? ` · ${r.category}` : ''}`
      : t.kind === 'starter' ? `Ready-made by POW-Bot · ${t.category || 'Other'}` : t.kind === 'discord' ? `From Discord's own template${t.uses != null ? ` · used ${t.uses.toLocaleString('en-US')} times on Discord` : ''}` : `Shared${t.credit ? ` by **${t.credit}**` : ''} · added ${plural(r.uses, 'time')}`,
    `**Contains** ${tpl.countLine(tpl.counts(t.layout))}${groups.length ? ` · ${groups.map(g => g.label).join(', ')}` : ''}`,
    own ? `**Sharing** ${K.stateOf(r)}${r.review === 'approved' ? ` · used ${plural(r.uses, 'time')}${r.likes ? ` · ♥ ${r.likes}` : ''}` : ''}` : null,
    own ? `**Discord server template** ${discordNow ? `${P.templateLink(discordNow.code)}${discordNow.unSynced ? ' · out of date' : ''}` : 'Not made yet'}` : null,
    power.length ? `⚠ Roles with strong permissions: ${power.join(', ')}. Choose who gets them.` : null,
    '', tpl.outline(t.layout, 1900),
    groups.length ? `\n**Bot settings in it:** ${groups.map(g => g.label).join(', ')}. Tick the ones you want below. They replace your current settings for that group, and you can undo that.` : null,
  ];
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(clip(t.name, 100)).setDescription(lines.filter(v => v !== null && v !== undefined).join('\n').replace(/\n{3,}/g, '\n\n').slice(0, 4000));
  const components = [];
  if (groups.length) components.push(row(new StringSelectMenuBuilder().setCustomId(`setup:templates:groups:${ref}`).setPlaceholder('Also add bot settings…').setMinValues(0).setMaxValues(groups.length)
    .addOptions(groups.map(g => ({ label: g.label, value: g.id, description: clip(g.configured ? `${g.desc}. You have this set up: it will be replaced` : g.desc, 100), default: chosen.includes(g.id) })))));
  if (own) {
    components.push(row(button(`setup:templates:plan:${ref}`, 'Add to this server', ButtonStyle.Primary), button(`setup:templates:bedit:${r.id}`, 'Edit what is in it'), button(`setup:templates:upd:${r.id}`, 'Update from this server'), button(`setup:templates:dup:${r.id}`, 'Duplicate')));
    components.push(row(button(`setup:templates:ren:${r.id}`, 'Rename…'), button(`setup:templates:share:${r.id}`, 'Share…'), button('setup:templates:disc', 'Discord template…'), button(`setup:templates:del:${r.id}`, 'Delete', ButtonStyle.Danger), K.back('templates:mine')));
  } else {
    components.push(row(button(`setup:templates:plan:${ref}`, 'Add to this server', ButtonStyle.Primary), button(`setup:templates:copy:${ref}`, 'Save as my template'), K.back(t.kind === 'discord' ? `templates:discfound:${String(ref).slice(2)}` : t.kind === 'starter' ? 'templates:starters' : 'templates:lib:0')));
  }
  return { embeds: [embed], components };
}

// ---------- sharing ----------
async function viewShare(guild, user, d, id, note) {
  const r = await tpl.row(id, guild.id);
  if (!r) return { ...(await viewHome(guild, user, d)), content: 'That template no longer exists.' };
  const s = d.share[id] ||= { visibility: r.visibility, credit: r.credit || 'server', creditText: r.credit_text || null, category: r.category || 'Other' };
  const credit = s.credit === 'server' ? `${guild.name} (the server name)` : s.credit === 'custom' ? `${s.creditText ? s.creditText : 'a name you choose (not set yet)'}` : 'no name';
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Share “${clip(r.name, 80)}”`).setDescription([
    note,
    `**Now** ${K.stateOf(r)}`,
    r.review === 'pending' ? 'The bot owner has not looked yet.' : null,
    '',
    '**Nothing is shared until the bot owner has looked at it.** The code only works once it is approved. Changing a shared template sends it back for another look.',
    `A shared template is public. Anyone with the code${s.visibility === 'library' ? ', or anyone browsing the library,' : ''} can see its role and channel names${r.has_settings ? ' and which bot settings it carries' : ''}. Never members, messages or anything about people.`,
    '',
    `**How to share it** ${s.visibility === 'private' ? 'Keep it private' : s.visibility === 'code' ? 'With a code' : 'In the library and with a code'}`,
    `**Category** ${s.category}`,
    `**Who it is from** ${credit}`,
  ].filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000));
  return { embeds: [embed], components: [
    row(new StringSelectMenuBuilder().setCustomId(`setup:templates:vis:${id}`).setPlaceholder('How to share it…').addOptions([
      { label: 'Keep it private', value: 'private', description: 'Only this server can use it', default: s.visibility === 'private' },
      { label: 'Share with a code', value: 'code', description: 'Anyone with the code can add it', default: s.visibility === 'code' },
      { label: 'Share with a code and the library', value: 'library', description: 'Also listed for anyone to browse and search', default: s.visibility === 'library' },
    ])),
    row(new StringSelectMenuBuilder().setCustomId(`setup:templates:cat:${id}`).setPlaceholder('Category…').addOptions(tpl.CATEGORIES.map(c => ({ label: c, value: c, default: s.category === c })))),
    row(new StringSelectMenuBuilder().setCustomId(`setup:templates:credit:${id}`).setPlaceholder('Who it is from…').addOptions([
      { label: 'Show my server\'s name', value: 'server', default: s.credit === 'server' },
      { label: 'Use a name I choose', value: 'custom', default: s.credit === 'custom' },
      { label: 'No name', value: 'none', description: 'It shows as shared without saying by whom', default: s.credit === 'none' },
    ])),
    row(
      button(`setup:templates:send:${id}`, s.visibility === 'private' ? 'Stop sharing' : r.review === 'none' ? 'Send for review' : 'Send again for review', ButtonStyle.Primary, s.visibility === 'private' && r.visibility === 'private'),
      s.credit === 'custom' ? button(`setup:templates:name:${id}`, 'Set the name…') : null,
      K.back(`templates:open:t_${id}`, 'Cancel'),
    ),
  ] };
}

// ---------- who can use this page ----------
function viewWho(guild, user, d, note, interaction) {
  const access = require('./featureAccess'), ab = access.ABILITIES();
  const ownerOnly = K.ownerOnlyDelete(guild.id);
  const lines = [['setup:templates', 'Look, browse and preview'], ['setup:templates.save', 'Save, edit, rename and duplicate'], ['setup:templates.share', 'Share a template or take it down'], ['setup:templates.apply', 'Apply: create, rename, keep'], ['setup:templates.delete', 'Delete things through a template']]
    .map(([k, text]) => `**${text}** · ${ab[k]?.needText || '—'}${k === 'setup:templates.delete' ? `, after the second ask${ownerOnly ? ' · server owner only' : ''}` : ''}`);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Who can use this page').setDescription([
    note,
    'Each row is the lowest Discord permission that can do it. A bot manager group on “Same as an admin” can do all of them.',
    '', ...lines, '',
    `**Server owner only for deleting** ${ownerOnly ? 'On' : 'Off'}`,
    '-# Only the owner and Administrators can hand out Apply, Share or Delete. Each row is its own entry under Who can do what > Setup: Templates, so a trusted moderator can have “Look and save” without “Apply”. The bot owner can raise the saved-template limit per server, up to 15.',
  ].filter(v => v !== null && v !== undefined).join('\n'));
  const mayFlip = interaction ? (interaction.memberPermissions?.has?.('Administrator') || interaction.user.id === guild.ownerId) : true;
  return { embeds: [embed], components: [row(button('setup:templates:ownerdel', `${ownerOnly ? 'Turn off' : 'Turn on'} server owner only for deleting`, ownerOnly ? ButtonStyle.Secondary : ButtonStyle.Success, !mayFlip), button('setup:control', 'Who can do what'), K.back('templates'))] };
}

// ---------- doing things ----------
async function handle(interaction, { guild, by, client, action, arg }) {
  const d = K.draftOf(guild.id, by.id);
  const go = {
    show: (view) => respond(interaction, view),
    home: async (note) => respond(interaction, await viewHome(guild, by, d, note)),
    one: async (ref, note) => respond(interaction, await viewOne(guild, by, d, ref, note, interaction)),
    tooManyTries,
  };
  const ctx = { guild, by, client, action, arg, d, go };
  const mine = (id) => tpl.row(Number(id), guild.id);
  const gone = async () => respond(interaction, { ...(await viewHome(guild, by, d)), content: 'That template no longer exists.' });
  const deny = async (what) => { await respond(interaction, K.notAllowed(what)); return true; };

  if (!action) { if (!K.can(interaction, 'look')) return deny('look'); await go.home(); return true; }

  // the pieces
  if (build.ACTIONS.has(action)) return await build.handle(interaction, ctx);
  if (plan.ACTIONS.has(action)) return await plan.handle(interaction, ctx);
  if (library.ACTIONS.has(action)) return await library.handle(interaction, ctx);

  // looking
  if (['open', 'groups', 'starters', 'mine', 'code', 'codemodal', 'who'].includes(action)) {
    if (!K.can(interaction, 'look')) return deny('look');
    if (action === 'open') { await go.one(interaction.isStringSelectMenu?.() ? interaction.values[0] : arg); return true; }
    if (action === 'groups') { d.groups[arg] = interaction.values; await go.one(arg); return true; }
    if (action === 'starters') { await go.show(await viewStarters(guild)); return true; }
    if (action === 'mine') { await go.show(await viewMine(guild)); return true; }
    if (action === 'who') { await go.show(viewWho(guild, by, d, null, interaction)); return true; }
    if (action === 'code') { await interaction.showModal(new ModalBuilder().setCustomId('setup:templates:codemodal').setTitle('Use a share code').addComponents(input('code', 'Share code', short, { max: 20, placeholder: 'ABCD-EFGH' }))); return true; }
    await interaction.deferUpdate();
    if (tooManyTries(by.id)) { await go.home(noteBad('Too many tries. Wait a few minutes and try again.')); return true; }
    const t = await tpl.byCode(interaction.fields.getTextInputValue('code'));
    if (!t) { await go.home(noteBad('No shared template has that code. Check it with whoever gave it to you.')); return true; }
    await go.one(`t_${t.id}`); return true;
  }
  if (action === 'ownerdel') {
    if (!(interaction.memberPermissions?.has?.('Administrator') || by.id === guild.ownerId)) return deny('delete');
    setGuildConfig(guild.id, { templateDeleteOwnerOnly: !K.ownerOnlyDelete(guild.id) });
    require('./diagnostics').audit({ action: `Setup: deleting through a template is now ${K.ownerOnlyDelete(guild.id) ? 'for the server owner only' : 'for Administrators too'}`, actor: by, guild });
    await go.show(viewWho(guild, by, d, noteGood('Saved.'), interaction)); return true;
  }
  if (action === 'undo') {
    if (!K.can(interaction, 'apply')) return deny('apply');
    const res = tpl.undoSettings(guild, { by });
    await go.home(res.ok ? noteGood(`Your settings are back as they were before **${res.name}**.`) : noteBad(res.error)); return true;
  }

  // saving and keeping up your own
  if (['copy', 'ren', 'renmodal', 'upd', 'updyes', 'dup', 'del', 'delyes'].includes(action)) {
    if (!K.can(interaction, 'save')) return deny('save');
    if (action === 'copy') {
      const t = await K.find(guild, arg, by); if (!t || t.error) { await go.home(noteBad('That template is no longer available.')); return true; }
      const res = await tpl.save(guild, { name: t.name, description: t.description || '', withSettings: false, layout: t.layout, category: t.category || 'Other', by });
      if (!res.ok && /already saved here/.test(res.error)) { const again = await tpl.save(guild, { name: `${clip(t.name, tpl.NAME_MAX - 7)} copy`, description: t.description || '', layout: t.layout, category: t.category || 'Other', by }); if (again.ok) { await go.one(`t_${again.template.id}`, noteGood('Saved as one of your templates. It is private to this server.')); return true; } }
      if (!res.ok) { await go.one(arg, noteBad(res.error)); return true; }
      await go.one(`t_${res.template.id}`, noteGood('Saved as one of your templates. It is private to this server.')); return true;
    }
    if (action === 'ren') { const r = await mine(arg); if (!r) { await gone(); return true; } await interaction.showModal(K.nameModal(ModalBuilder, `setup:templates:renmodal:${r.id}`, 'Rename the template', r.name, r.description || '')); return true; }
    if (action === 'renmodal') {
      const res = await tpl.rename(guild, Number(arg), { name: interaction.fields.getTextInputValue('name'), description: interaction.fields.getTextInputValue('desc'), by });
      await go.one(`t_${arg}`, res.ok ? noteGood(res.template.review === 'pending' ? 'Renamed. It will be looked at again before it is shared.' : 'Renamed.') : noteBad(res.error)); return true;
    }
    if (action === 'upd') {
      const r = await mine(arg); if (!r) { await gone(); return true; }
      await go.show(K.confirmView('Replace this template?', `**${r.name}** will be replaced with this server as it is now${r.settings ? ', keeping its bot settings as they were saved' : ''}. This raises its version.${r.visibility !== 'private' ? '\nBecause it is shared, it goes back to the bot owner for another look.' : ''}\n\nTo change only some things, use **Edit what is in it** instead.`, `setup:templates:updyes:${r.id}`, 'Replace it', `setup:templates:open:t_${r.id}`)); return true;
    }
    if (action === 'updyes') {
      await interaction.deferUpdate();
      const r = await mine(arg); if (!r) { await gone(); return true; }
      const res = await tpl.recapture(guild, Number(arg), { withSettings: false, by });
      if (res.ok && r.settings) { try { await require('./database').run('UPDATE server_templates SET settings = ? WHERE id = ?', [r.settings, r.id]); } catch { /* the layout is updated either way */ } }
      await go.one(`t_${arg}`, res.ok ? noteGood(`Updated: ${tpl.countLine(tpl.counts(res.layout))}. It is now version ${res.template.version}.`) : noteBad(res.error)); return true;
    }
    if (action === 'dup') {
      const res = await tpl.duplicate(guild, Number(arg), { by });
      if (!res.ok) { await go.one(`t_${arg}`, noteBad(res.error)); return true; }
      await go.one(`t_${res.template.id}`, noteGood('Copied. This is the copy, and it is private.')); return true;
    }
    if (action === 'del') {
      const r = await mine(arg); if (!r) { await gone(); return true; }
      if (r.visibility !== 'private' && !K.can(interaction, 'share')) return deny('share');
      await go.show(K.confirmView('Delete this template?', `**${r.name}** will be deleted${r.visibility !== 'private' ? ', and its share code stops working' : ''}. Servers that already added it keep what they made.`, `setup:templates:delyes:${r.id}`, 'Delete it', `setup:templates:open:t_${r.id}`, ButtonStyle.Danger)); return true;
    }
    if (action === 'delyes') {
      const r = await mine(arg);
      if (r && r.visibility !== 'private' && !K.can(interaction, 'share')) return deny('share');
      const ok = await tpl.remove(Number(arg), { guildId: guild.id, by });
      await go.home(ok ? noteGood('Deleted.') : noteBad('That template no longer exists.')); return true;
    }
  }

  // sharing
  if (['share', 'vis', 'credit', 'cat', 'name', 'namemodal', 'send'].includes(action)) {
    if (!K.can(interaction, 'share')) return deny('share');
    const r = await mine(arg); if (!r) { await gone(); return true; }
    const s = d.share[r.id] ||= { visibility: r.visibility, credit: r.credit || 'server', creditText: r.credit_text || null, category: r.category || 'Other' };
    const show = async (note) => respond(interaction, await viewShare(guild, by, d, r.id, note));
    if (action === 'share') { await show(); return true; }
    if (action === 'vis') { s.visibility = interaction.values[0]; await show(); return true; }
    if (action === 'credit') { s.credit = interaction.values[0]; await show(); return true; }
    if (action === 'cat') { s.category = tpl.cleanCategory(interaction.values[0]) || 'Other'; await show(); return true; }
    if (action === 'name') { await interaction.showModal(new ModalBuilder().setCustomId(`setup:templates:namemodal:${r.id}`).setTitle('Name to show').addComponents(input('text', 'Shown as the template\'s author', short, { max: 60, value: s.creditText || r.credit_text || '' }))); return true; }
    if (action === 'namemodal') { s.creditText = interaction.fields.getTextInputValue('text').trim().slice(0, 60) || null; await show(); return true; }
    const res = await tpl.share(guild, r.id, { visibility: s.visibility, credit: s.credit, creditText: s.creditText, category: s.category, by });
    if (!res.ok) { await show(noteBad(res.error)); return true; }
    delete d.share[r.id];
    await respond(interaction, await viewShare(guild, by, d, r.id, noteGood(s.visibility === 'private' ? 'It is private again, and the code no longer works.' : 'Sent. The bot owner will look at it. The code appears here once it is approved.'))); return true;
  }
  return false;
}

const VIEWS = { templates: async (guild, user, note) => await viewHome(guild, user, K.draftOf(guild.id, user.id), note) };

module.exports = { PAGES, owns, handle, VIEWS, _drafts: K.drafts, _attempts: attempts, _views: { viewHome, viewOne, viewShare, viewWho, viewStarters, viewMine } };
