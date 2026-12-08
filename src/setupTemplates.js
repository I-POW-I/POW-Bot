/**
 * /setup > Templates (a button on the setup home screen)
 *
 * Save this server's layout as a template, add a starter or someone else's template to this server, and share your own
 * (with a code, and optionally in the library) once the bot owner has looked at it. Only Administrators use this page,
 * because adding a template makes many roles and channels at once.
 *
 * customIds: setup:templates[:<action>[:<ref or id>]]      ref = s_<starter> or t_<saved template id>
 */

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits,
} = require('discord.js');

const kit = require('./setupKit');
const tpl = require('./templates');
const { STARTERS, ORDER } = require('./templates/starters');
const expiry = require('./expiry');

const { BLUE, GREEN, AMBER, noteBad, noteGood, backButton, respond, screen, bar } = kit;

const PAGES = ['templates'];
const owns = (page) => PAGES.includes(page);

const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const row = (...parts) => new ActionRowBuilder().addComponents(...parts.filter(Boolean));
const clip = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const drafts = new Map();
const DRAFT_TTL = 30 * 60_000;
function draftOf(guildId, userId) {
  const now = Date.now();
  for (const [k, v] of drafts) if (v.expires < now) drafts.delete(k);
  const key = `${guildId}:${userId}`;
  let d = drafts.get(key);
  if (!d) { d = { withSettings: false, groups: {}, share: {} }; drafts.set(key, d); }
  d.expires = now + DRAFT_TTL;
  return d;
}

// Share codes can be guessed at, so each person gets a few tries
const attempts = new Map();
expiry.track('templates.codeAttempts', attempts, { stale: expiry.olderThan(15 * 60_000) });
const TRIES = 6, TRY_WINDOW = 10 * 60_000;
function tooManyTries(userId) {
  const now = Date.now(), list = (attempts.get(userId) || []).filter(t => now - t < TRY_WINDOW);
  if (list.length >= TRIES) { attempts.set(userId, list); return true; }
  list.push(now); attempts.set(userId, list); return false;
}

/** → { ref, kind: 'starter' | 'own' | 'shared', name, description, layout, settings, row, credit } or null */
async function find(guild, ref) {
  const [type, key] = String(ref || '').split('_');
  if (type === 's' && STARTERS[key]) {
    const s = STARTERS[key];
    return { ref, kind: 'starter', name: s.name, description: s.description, layout: tpl.sanitise(s.data), settings: null, row: null, credit: 'Made by POW-Bot' };
  }
  if (type === 't' && /^\d+$/.test(key)) {
    const r = await tpl.visibleTo(Number(key), guild.id);
    if (!r) return null;
    let opened; try { opened = tpl.open(r); } catch (err) { return { ref, error: err.message, name: r.name, row: r, kind: String(r.guild_id) === guild.id ? 'own' : 'shared' }; }
    const own = String(r.guild_id) === guild.id;
    return { ref, kind: own ? 'own' : 'shared', name: r.name, description: r.description, layout: opened.layout, settings: opened.settings, row: r, credit: own ? null : tpl.creditOf(r) };
  }
  return null;
}

const STATE = {
  none:     () => '🔒 Private to this server',
  pending:  (t) => `⏳ Waiting for the bot owner to look at it (${t.visibility === 'library' ? 'share code and library' : 'share code'})`,
  approved: (t) => `✅ Shared${t.visibility === 'library' ? ' and in the library' : ''} · code **${t.code}**`,
  rejected: (t) => `⚠️ Not approved${t.review_note ? `: ${t.review_note}` : ''}`,
};
const stateOf = (t) => (STATE[t.review] || STATE.none)(t);

function notAdmin(note) {
  return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Templates').setDescription([note, 'Templates add many roles and channels at once, so only members with the **Administrator** permission can use this page.'].filter(Boolean).join('\n\n'))], components: [row(backButton())] };
}

kit.helpFor('templates', 'A template is a saved layout of roles, categories and channels. Adding one only creates what is missing, matched by name, and never deletes or changes what you already have.\n\nPick a ready-made one or one saved from this server, save this server, use a share code, or browse the library. With bot settings on, some bot settings are saved with the layout too (never anything about people).');
async function viewHome(guild, user, note) {
  const d = draftOf(guild.id, user.id);
  const mine = await tpl.list(guild.id), cap = require('./limits').of(guild.id, 'templates');
  const starters = ORDER.map(k => `**${STARTERS[k].name}**: ${STARTERS[k].description}`);
  const own = mine.map(t => `${t.review === 'approved' ? '✅' : t.review === 'pending' ? '⏳' : t.review === 'rejected' ? '⚠️' : '🔒'} **${t.name}**${t.has_settings ? ' · with settings' : ''}`);

  const embed = screen({
    section: 'Templates', title: 'Templates', state: null, note,
    intro: 'A template is a saved layout: roles, categories, channels and who can see them. Adding one only creates what is missing, matched by name. It never deletes or changes anything you already have.',
    fields: [
      ['Ready-made', starters.join('\n')],
      [`Saved from this server (${mine.length} of ${cap})`, own.length ? own.join('\n') : 'None yet. Save this server keeps a copy of how it is set up now.'],
      ['Saving with bot settings', d.withSettings ? 'On. Welcome, protection, logs, look and wording, Join to create and the digest settings are saved too (never anything about people).' : 'Off. Turn it on to save some of your bot settings with the layout.'],
    ],
  });
  embed.data.fields.forEach(f => { f.inline = false; });

  const options = [
    ...ORDER.map(k => ({ label: STARTERS[k].name, value: `s_${k}`, description: tpl.countLine(tpl.counts(STARTERS[k].data)).slice(0, 100) })),
    ...mine.map(t => ({ label: clip(t.name, 100), value: `t_${t.id}`, description: clip(`Saved from this server · ${stateOf(t).replace(/\*\*/g, '').replace(/^\S+\s/, '')}`, 100) })),
  ];
  return {
    embeds: [embed],
    components: [
      row(new StringSelectMenuBuilder().setCustomId('setup:templates:open').setPlaceholder('Look at a template…').addOptions(options.slice(0, 25))),
      row(
        button('setup:templates:save', 'Save this server…', ButtonStyle.Primary, mine.length >= cap),
        button('setup:templates:settings', `With bot settings: ${d.withSettings ? 'on' : 'off'}`, d.withSettings ? ButtonStyle.Success : ButtonStyle.Secondary),
        button('setup:templates:code', 'Use a share code…'),
        button('setup:templates:lib:0', 'Library'),
      ),
      bar({ extra: tpl.canUndoSettings(guild.id) ? [button('setup:templates:undo', 'Undo last settings import')] : [], help: 'templates', back: ['home', 'Back'] }),
    ],
  };
}

async function viewOne(guild, user, ref, note) {
  const t = await find(guild, ref);
  if (!t) return { ...(await viewHome(guild, user)), content: 'That template is no longer available.' };
  if (t.error) {
    return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle(t.name).setDescription(`${t.error}${t.kind === 'own' ? ' You can delete it and save the server again.' : ''}`)],
      components: [row(t.kind === 'own' ? button(`setup:templates:del:${t.row.id}`, 'Delete', ButtonStyle.Danger) : null, backButton('templates'))] };
  }
  const d = draftOf(guild.id, user.id);
  const plan = tpl.prepare(guild, t.layout);
  const groups = tpl.describeSettings(guild, t.settings);
  const chosen = (d.groups[ref] || []).filter(id => groups.some(g => g.id === id));
  const power = tpl.powerfulRoles(t.layout);

  const lines = [
    note,
    t.description,
    t.kind === 'starter' ? null : t.kind === 'shared' ? `Shared${t.credit ? ` by **${t.credit}**` : ''} · added ${plural(t.row.uses, 'time')}` : stateOf(t.row),
    `-# ${tpl.countLine(tpl.counts(t.layout))}`,
    '',
    tpl.outline(t.layout, 2200),
    '',
    '**If you add it here**',
    plan.add.roles || plan.add.channels ? `Adds ${plural(plan.add.roles, 'role')} and ${plural(plan.add.channels, 'channel')}.` : 'Nothing to add.',
    plan.have.roles || plan.have.channels ? `Already here and left alone: ${plural(plan.have.roles, 'role')}, ${plural(plan.have.channels, 'channel')} (matched by name).` : null,
    power.length ? `Roles with powerful permissions: ${power.join(', ')}. Choose who gets them.` : null,
    ...plan.notes.map(n => `• ${n}`),
    ...plan.blockers.map(b => `⚠️ ${b}`),
    groups.length ? `\n**Bot settings in it:** ${groups.map(g => g.label).join(', ')}. Tick the ones you want below. They replace your current settings for that group, and you can undo that.` : null,
  ];
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(t.name).setDescription(lines.filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000));

  const components = [];
  if (groups.length) {
    components.push(row(new StringSelectMenuBuilder().setCustomId(`setup:templates:groups:${ref}`).setPlaceholder('Also add bot settings…').setMinValues(0).setMaxValues(groups.length)
      .addOptions(groups.map(g => ({ label: g.label, value: g.id, description: clip(g.configured ? `${g.desc}. You have this set up: it will be replaced` : g.desc, 100), default: chosen.includes(g.id) })))));
  }
  const nothing = !plan.add.roles && !plan.add.channels && !chosen.length;
  components.push(row(
    button(`setup:templates:add:${ref}`, 'Add to this server', ButtonStyle.Primary, plan.blockers.length > 0 || nothing),
    t.kind === 'own' ? button(`setup:templates:share:${t.row.id}`, 'Share…') : null,
    t.kind === 'own' ? button(`setup:templates:upd:${t.row.id}`, 'Update from this server') : null,
    t.kind === 'own' ? button(`setup:templates:ren:${t.row.id}`, 'Rename…') : null,
  ));
  components.push(row(t.kind === 'own' ? button(`setup:templates:del:${t.row.id}`, 'Delete', ButtonStyle.Danger) : null, backButton(t.kind === 'shared' ? 'templates:lib:0' : 'templates', 'Back')));
  return { embeds: [embed], components };
}

function confirmView(title, text, yesId, yesLabel, noId, style = ButtonStyle.Primary) {
  return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle(title).setDescription(text)], components: [row(button(yesId, yesLabel, style), button(noId, 'Cancel'))] };
}

async function viewShare(guild, user, id, note) {
  const r = await tpl.row(id, guild.id);
  if (!r) return { ...(await viewHome(guild, user)), content: 'That template no longer exists.' };
  const d = draftOf(guild.id, user.id), s = d.share[id] ||= { visibility: r.visibility, credit: r.credit || 'server', creditText: r.credit_text || null };
  const credit = s.credit === 'server' ? `your server's name (**${guild.name}**)` : s.credit === 'custom' ? `a name you choose${s.creditText ? `: **${s.creditText}**` : ' (not set yet)'}` : 'no name';
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Share: ${r.name}`).setDescription([
    note,
    `Now: ${stateOf(r)}`,
    '',
    'Sharing gives other servers a code to add this template, and can list it in the library. **The bot owner looks at every shared template first**, and the code only works once it is approved. Changing a shared template sends it back for another look.',
    'Anyone who adds it sees the names of your roles and channels' + (r.has_settings ? ', and the bot settings you saved with it' : '') + '. Nothing about your members is ever included.',
    '',
    `How: **${s.visibility === 'private' ? 'keep it private' : s.visibility === 'code' ? 'share with a code' : 'share with a code and list it in the library'}**`,
    `Shown as: ${credit}`,
  ].filter(v => v !== null && v !== undefined).join('\n'));
  return {
    embeds: [embed],
    components: [
      row(new StringSelectMenuBuilder().setCustomId(`setup:templates:vis:${id}`).setPlaceholder('How to share it…').addOptions([
        { label: 'Keep it private', value: 'private', description: 'Only this server can use it', default: s.visibility === 'private' },
        { label: 'Share with a code', value: 'code', description: 'Anyone with the code can add it', default: s.visibility === 'code' },
        { label: 'Share with a code and the library', value: 'library', description: 'Also listed for anyone to browse', default: s.visibility === 'library' },
      ])),
      row(new StringSelectMenuBuilder().setCustomId(`setup:templates:credit:${id}`).setPlaceholder('Who it is from…').addOptions([
        { label: 'Show my server\'s name', value: 'server', default: s.credit === 'server' },
        { label: 'Use a name I choose', value: 'custom', default: s.credit === 'custom' },
        { label: 'No name', value: 'none', description: 'It shows as shared without saying by whom', default: s.credit === 'none' },
      ])),
      row(
        button(`setup:templates:send:${id}`, s.visibility === 'private' ? (r.visibility === 'private' ? 'Keep private' : 'Stop sharing') : r.review === 'none' ? 'Send for review' : 'Send again for review', ButtonStyle.Primary, s.visibility === 'private' && r.visibility === 'private'),
        s.credit === 'custom' ? button(`setup:templates:name:${id}`, 'Set the name…') : null,
        backButton(`templates:open:t_${id}`, 'Back'),
      ),
    ],
  };
}

async function viewLibrary(guild, page) {
  const lib = await tpl.library(page);
  const lines = lib.rows.map(t => `**${t.name}**${tpl.creditOf(t) ? ` · by ${tpl.creditOf(t)}` : ''} · added ${plural(t.uses, 'time')}${t.description ? `\n-# ${clip(t.description, 120)}` : ''}`);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Template library').setDescription([
    'Templates other servers shared. The bot owner looked at each one before it was listed. Most used first.',
    '',
    lines.length ? lines.join('\n') : 'Nothing has been shared with the library yet.',
    lib.pages > 1 ? `\n-# Page ${lib.page + 1} of ${lib.pages}` : null,
  ].filter(v => v !== null).join('\n').slice(0, 4000));
  const comps = [];
  if (lib.rows.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:open').setPlaceholder('Look at a template…')
    .addOptions(lib.rows.map(t => ({ label: clip(t.name, 100), value: `t_${t.id}`, description: clip(`${tpl.creditOf(t) ? `by ${tpl.creditOf(t)} · ` : ''}added ${plural(t.uses, 'time')}`, 100) })))));
  comps.push(row(lib.pages > 1 ? button(`setup:templates:lib:${lib.page - 1}`, 'Previous', ButtonStyle.Secondary, lib.page === 0) : null, lib.pages > 1 ? button(`setup:templates:lib:${lib.page + 1}`, 'Next', ButtonStyle.Secondary, lib.page >= lib.pages - 1) : null, backButton('templates')));
  return { embeds: [embed], components: comps };
}

const input = (id, label, style, { value = '', max = 100, required = true, placeholder = '' } = {}) => {
  const i = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max);
  if (value) i.setValue(String(value).slice(0, max));
  if (placeholder) i.setPlaceholder(placeholder);
  return row(i);
};
const nameModal = (id, title, name = '', description = '') => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(
  input('name', 'Name', TextInputStyle.Short, { value: name, max: tpl.NAME_MAX, placeholder: 'e.g. My gaming server' }),
  input('desc', 'What it is for (optional)', TextInputStyle.Paragraph, { value: description, max: tpl.DESC_MAX, required: false }));

function resultLines(res, settings) {
  const lines = [];
  lines.push(`Added ${plural(res.made.roles, 'role')} and ${plural(res.made.channels, 'channel')}.`);
  if (res.have.roles || res.have.channels) lines.push(`Left alone because they were already here: ${plural(res.have.roles, 'role')}, ${plural(res.have.channels, 'channel')}.`);
  if (res.made.failed) lines.push(`⚠️ Discord refused ${plural(res.made.failed, 'thing')}. This is usually a limit, or my role sitting too low in the role list. Move my role higher and add the template again: what is already there is skipped.`);
  for (const n of res.notes) lines.push(`• ${n}`);
  if (settings) {
    lines.push(settings.applied.length ? `Bot settings applied: ${settings.applied.join(', ')}.` : 'No bot settings were applied.');
    if (settings.missed) lines.push(`${plural(settings.missed, 'channel or role')} named in the settings ${settings.missed === 1 ? 'is' : 'are'} not in this server, so ${settings.missed === 1 ? 'it was' : 'they were'} left empty. Set ${settings.missed === 1 ? 'it' : 'them'} on the matching /setup page.`);
  }
  return lines;
}

async function addTemplate(interaction, { guild, by, ref }) {
  const t = await find(guild, ref);
  if (!t || t.error) return respond(interaction, { ...(await viewHome(guild, by)), content: 'That template is no longer available.' });
  await interaction.deferUpdate();
  const d = draftOf(guild.id, by.id), chosen = (d.groups[ref] || []);
  await respond(interaction, { embeds: [new EmbedBuilder().setColor(BLUE).setTitle(`Adding ${t.name}…`).setDescription('This can take a few minutes for a big template, because Discord only lets me make so many channels at a time. You can leave this open.')], components: [] });
  const res = await tpl.apply(guild, t.layout, { by, label: t.name });
  if (!res.ok) return respond(interaction, { embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Not added').setDescription(res.error)], components: [row(button(`setup:templates:open:${ref}`, 'Back to the template'), backButton('templates', 'Templates'))] });
  let settings = null;
  if (chosen.length && t.settings) settings = tpl.applySettings(guild, t.settings, chosen, { name: t.name, by });
  if (t.kind === 'shared' && t.row) await tpl.bump(t.row.id);
  d.groups[ref] = [];
  const done = {
    embeds: [new EmbedBuilder().setColor(GREEN).setTitle(`${t.name} added`).setDescription(resultLines(res, settings).join('\n').slice(0, 4000))],
    components: [row(settings?.applied.length ? button('setup:templates:undo', 'Undo the settings') : null, backButton('templates', 'Templates'))],
  };
  // a very large template can take longer than the 15 minutes Discord keeps this message open for: say so in the channel instead
  try { return await respond(interaction, done); }
  catch { return interaction.channel?.send({ content: `<@${by.id}>`, embeds: done.embeds, allowedMentions: { users: [by.id] } }).catch(() => {}); }
}

async function handle(interaction, { guild, by, action, arg }) {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return respond(interaction, notAdmin());
  const d = draftOf(guild.id, by.id);
  const home = async (note) => respond(interaction, await viewHome(guild, by, note));
  const one = async (ref, note) => respond(interaction, await viewOne(guild, by, ref, note));
  const share = async (id, note) => respond(interaction, await viewShare(guild, by, id, note));
  const mine = (id) => tpl.row(Number(id), guild.id);
  const gone = async () => respond(interaction, { ...(await viewHome(guild, by)), content: 'That template no longer exists.' });

  if (!action) return await home();

  // Looking
  if (action === 'open') return await one(interaction.isStringSelectMenu?.() ? interaction.values[0] : arg);
  if (action === 'groups') { d.groups[arg] = interaction.values; return await one(arg); }
  if (action === 'lib') return respond(interaction, await viewLibrary(guild, Number(arg) || 0));
  if (action === 'settings') { d.withSettings = !d.withSettings; return await home(); }

  // Saving this server
  if (action === 'save') return interaction.showModal(nameModal('setup:templates:savemodal', 'Save this server as a template'));
  if (action === 'savemodal') {
    await interaction.deferUpdate();
    const res = await tpl.save(guild, { name: interaction.fields.getTextInputValue('name'), description: interaction.fields.getTextInputValue('desc'), withSettings: d.withSettings, by });
    if (!res.ok) return await home(noteBad(res.error));
    const c = tpl.counts(res.layout);
    return await one(`t_${res.template.id}`, noteGood(`Saved: ${tpl.countLine(c)}${res.settings ? ', with bot settings' : ''}. It is private to this server.`));
  }
  if (action === 'ren') {
    const r = await mine(arg); if (!r) return await gone();
    return interaction.showModal(nameModal(`setup:templates:renmodal:${r.id}`, 'Rename the template', r.name, r.description || ''));
  }
  if (action === 'renmodal') {
    await interaction.deferUpdate();
    const res = await tpl.rename(guild, Number(arg), { name: interaction.fields.getTextInputValue('name'), description: interaction.fields.getTextInputValue('desc'), by });
    return res.ok ? await one(`t_${arg}`, noteGood(res.template.review === 'pending' ? 'Renamed. It will be looked at again before it is shared.' : 'Renamed.')) : await one(`t_${arg}`, noteBad(res.error));
  }
  if (action === 'upd') {
    const r = await mine(arg); if (!r) return await gone();
    return respond(interaction, confirmView('Replace this template?', `**${r.name}** will be replaced with this server as it is now${r.settings ? (d.withSettings ? ', with bot settings' : ', and the bot settings it had are dropped') : d.withSettings ? ', and bot settings will be added' : ''}.${r.visibility !== 'private' ? '\nBecause it is shared, it goes back to the bot owner for another look.' : ''}`, `setup:templates:updyes:${r.id}`, 'Replace it', `setup:templates:open:t_${r.id}`));
  }
  if (action === 'updyes') {
    await interaction.deferUpdate();
    const res = await tpl.recapture(guild, Number(arg), { withSettings: d.withSettings, by });
    return res.ok ? await one(`t_${arg}`, noteGood(`Updated: ${tpl.countLine(tpl.counts(res.layout))}.`)) : await home(noteBad(res.error));
  }
  if (action === 'del') {
    const r = await mine(arg); if (!r) return await gone();
    return respond(interaction, confirmView('Delete this template?', `**${r.name}** will be deleted${r.visibility !== 'private' ? ', and its share code stops working' : ''}. Servers that already added it keep what they made.`, `setup:templates:delyes:${r.id}`, 'Delete it', `setup:templates:open:t_${r.id}`, ButtonStyle.Danger));
  }
  if (action === 'delyes') {
    const ok = await tpl.remove(Number(arg), { guildId: guild.id, by });
    return await home(ok ? noteGood('Deleted.') : noteBad('That template no longer exists.'));
  }

  // Adding
  if (action === 'add') {
    const t = await find(guild, arg);
    if (!t || t.error) return respond(interaction, { ...(await viewHome(guild, by)), content: 'That template is no longer available.' });
    const plan = tpl.prepare(guild, t.layout), groups = tpl.describeSettings(guild, t.settings).filter(g => (d.groups[arg] || []).includes(g.id));
    return respond(interaction, confirmView(`Add ${t.name}?`, [
      `This will add ${plural(plan.add.roles, 'role')} and ${plural(plan.add.channels, 'channel')}.`,
      'Nothing is deleted and nothing that is already here is changed. I cannot take the roles and channels back out for you afterwards, but you can delete them yourself.',
      groups.length ? `\nBot settings: **${groups.map(g => g.label).join(', ')}**. ${groups.some(g => g.configured) ? 'Where you already have these set up, they are replaced. ' : ''}You can undo this part.` : null,
    ].filter(Boolean).join('\n'), `setup:templates:addyes:${arg}`, 'Yes, add it', `setup:templates:open:${arg}`));
  }
  if (action === 'addyes') return await addTemplate(interaction, { guild, by, ref: arg });
  if (action === 'undo') {
    const res = tpl.undoSettings(guild, { by });
    return await home(res.ok ? noteGood(`Your settings are back as they were before **${res.name}**.`) : noteBad(res.error));
  }

  // A share code
  if (action === 'code') return interaction.showModal(new ModalBuilder().setCustomId('setup:templates:codemodal').setTitle('Use a share code').addComponents(
    input('code', 'Share code', TextInputStyle.Short, { max: 20, placeholder: 'ABCD-EFGH' })));
  if (action === 'codemodal') {
    await interaction.deferUpdate();
    if (tooManyTries(by.id)) return await home(noteBad('Too many tries. Wait a few minutes and try again.'));
    const t = await tpl.byCode(interaction.fields.getTextInputValue('code'));
    if (!t) return await home(noteBad('No shared template has that code. Check it with whoever gave it to you.'));
    return await one(`t_${t.id}`);
  }

  // Sharing
  if (action === 'share') { const r = await mine(arg); return r ? await share(r.id) : await gone(); }
  if (action === 'vis' || action === 'credit') {
    const r = await mine(arg); if (!r) return await gone();
    const s = d.share[r.id] ||= { visibility: r.visibility, credit: r.credit || 'server', creditText: r.credit_text || null };
    if (action === 'vis') s.visibility = interaction.values[0]; else s.credit = interaction.values[0];
    return await share(r.id);
  }
  if (action === 'name') {
    const r = await mine(arg); if (!r) return await gone();
    return interaction.showModal(new ModalBuilder().setCustomId(`setup:templates:namemodal:${r.id}`).setTitle('Name to show').addComponents(
      input('text', 'Shown as the template\'s author', TextInputStyle.Short, { max: 60, value: d.share[r.id]?.creditText || r.credit_text || '' })));
  }
  if (action === 'namemodal') {
    await interaction.deferUpdate();
    const r = await mine(arg); if (!r) return await gone();
    const s = d.share[r.id] ||= { visibility: r.visibility, credit: 'custom', creditText: null };
    s.creditText = interaction.fields.getTextInputValue('text').trim().slice(0, 60) || null;
    return await share(r.id);
  }
  if (action === 'send') {
    const r = await mine(arg); if (!r) return await gone();
    const s = d.share[r.id] || { visibility: r.visibility, credit: r.credit, creditText: r.credit_text };
    const res = await tpl.share(guild, r.id, { visibility: s.visibility, credit: s.credit, creditText: s.creditText, by });
    if (!res.ok) return await share(r.id, noteBad(res.error));
    delete d.share[r.id];
    return await share(r.id, noteGood(s.visibility === 'private' ? 'It is private again, and the code no longer works.' : 'Sent. The bot owner will look at it. The code appears here once it is approved.'));
  }
  return false;
}

const VIEWS = { templates: async (guild, user, note) => await viewHome(guild, user, note) };

module.exports = { PAGES, owns, handle, VIEWS, _drafts: drafts, _attempts: attempts, _views: { viewHome, viewOne, viewShare, viewLibrary } };
