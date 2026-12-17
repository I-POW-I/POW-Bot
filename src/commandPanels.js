/**
 * One panel per feature: /giveaway, /birthday, /event, /poll and /suggestion each open their own panel
 * (only the person who used the command sees it) instead of a list of subcommands.
 *
 * Buttons: pnl:<feature>:<action>[:<arg>]. A text box form (modal) is opened by a button and answered
 * under the same pnl: name. What a person has picked but not saved yet (a channel, a role...) is kept
 * in memory for 20 minutes. Every action checks the person's permission again when it is pressed.
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ChannelSelectMenuBuilder, RoleSelectMenuBuilder, UserSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, EmbedBuilder, ChannelType, PermissionFlagsBits: P, MessageFlags,
} = require('discord.js');
const messages = require('./messages');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const BLUE = 0x5865F2, AMBER = 0xF5B642, eph = [MessageFlags.Ephemeral];
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const clip = (t, n) => String(t).length > n ? String(t).slice(0, n - 1) + '…' : String(t);
const frame = (title, colour, description, fields = []) => new EmbedBuilder().setColor(colour).setTitle(title).setDescription(description || null).addFields(fields);
const input = (id, label, o = {}) => row(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(o.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
  .setRequired(o.required === true).setMaxLength(o.max || (o.long ? 1000 : 100)).setPlaceholder(o.placeholder || '').setValue(o.value || ''));
const modal = (id, title, ...rows) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(...rows);
const textOf = (i, id) => { try { return i.fields.getTextInputValue(id).trim(); } catch { return ''; } };
const wholeNumber = (t) => /^\d{1,6}$/.test(t) ? Number(t) : null;

const drafts = new Map();
function draftOf(feature, i) {
  const now = Date.now();
  if (drafts.size > 500) for (const [k, v] of drafts) if (v.expires < now) drafts.delete(k);
  const key = `${feature}:${i.guild.id}:${i.user.id}`;
  let d = drafts.get(key);
  if (!d || d.expires < now) { d = {}; drafts.set(key, d); }
  d.expires = now + 20 * 60_000;
  return d;
}

/** Answer a button, menu or form by redrawing the panel. */
async function show(i, view) {
  if (i.isModalSubmit()) { if (!i.deferred && !i.replied) await i.deferUpdate(); return i.editReply(view); }
  return i.update(view);
}
const say = (guild, key, vars = {}) => messages.plain(key, guild.id, vars);
const withNote = (note, text) => [note, text].filter(Boolean).join('\n\n') || null;
const good = (t) => `✅ ${t}`, bad = (t) => `⚠️ ${t}`;

const STYLE_NAMES = { primary: 'Blue', secondary: 'Grey', success: 'Green', danger: 'Red' };
const hexOf = (t) => { const m = String(t || '').trim().match(/^#?([0-9a-f]{6})$/i); return m ? parseInt(m[1], 16) : null; };
const hexText = (n) => (n == null ? '' : `#${n.toString(16).padStart(6, '0')}`);
const clearDraft = (d) => { for (const k of Object.keys(d)) if (k !== 'expires') delete d[k]; };
/** A role menu that remembers what was picked. */
const roleMenu = (id, placeholder, picked, guild, max = 5) => {
  const m = new RoleSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setMinValues(0).setMaxValues(max);
  const have = (Array.isArray(picked) ? picked : picked ? [picked] : []).filter(r => guild.roles.cache.has(r));
  if (have.length) m.setDefaultRoles(have);
  return row(m);
};
const mentionList = (roles) => (roles || []).map(r => `<@&${r}>`).join(' ');

/** "Nitro x1" lines → [{ prize, winners }]. A single line takes its winners from `fallback`. */
function parsePrizes(textValue, fallback = 1) {
  const lines = String(textValue || '').split('\n').map(l => l.trim()).filter(Boolean).slice(0, 10);
  const out = lines.map(l => { const m = l.match(/^(.*?)\s*[x×]\s*(\d{1,2})$/i); return m && m[1] ? { prize: m[1].trim().slice(0, 200), winners: Math.max(1, Number(m[2])) } : { prize: l.slice(0, 200), winners: 1 }; });
  if (out.length === 1 && !/[x×]\s*\d{1,2}$/i.test(lines[0])) out[0].winners = fallback;
  return out;
}
const prizesText = (tiers) => tiers.map(t => t.winners > 1 ? `${t.prize} x${t.winners}` : t.prize).join('\n');

/** The options the panel has collected, in the form the giveaway stores. */
function optsFromDraft(d) {
  return {
    pingRoleIds: d.pingRoleIds, colour: d.colour, btnLabel: d.btnLabel, btnStyle: d.btnStyle, btnEmoji: d.btnEmoji, look: d.look, image: d.image, title: d.title, text: d.text, winText: d.winText,
    serverDays: d.serverDays, messages: d.messages, denyRoleIds: d.denyRoleIds, bypassRoleIds: d.bypassRoleIds, bonusRoleIds: d.bonusRoleIds, bonusBoosters: d.bonusBoosters, bonusExtra: d.bonusExtra,
    minEntrants: d.minEntrants, onShort: d.onShort, winRoleIds: d.winRoleIds, dm: d.dm, claimMin: d.claimMin,
  };
}
/** Fill the draft from a giveaway (to edit it) or from a saved template. */
function loadDraft(d, g) {
  const gws = require('./giveaways'), o = gws.optsOf(g), tiers = gws.tiersOf(g, o);
  clearDraft(d);
  Object.assign(d, { channelId: g.channel_id, roleId: g.req_role, voiceMin: g.req_voice_min, ageDays: g.req_age_days, prizesText: prizesText(tiers), repeatMs: g.repeat_ms ? Number(g.repeat_ms) : null }, o);
  delete d.tiers; delete d.durationMs; delete d.passed; delete d.rounds;
}

const gw = {
  need: P.ManageGuild, needText: 'Manage Server',
  summary(i, d) {
    const { duration } = require('./duration');
    const lines = [`Post in: ${d.channelId ? `<#${d.channelId}>` : 'this channel'}`, `Role needed: ${d.roleId ? `<@&${d.roleId}>` : 'anyone'}`,
      `Voice time needed: ${d.voiceMin ? `${d.voiceMin} minutes` : 'none'}`, `Account age needed: ${d.ageDays ? `${d.ageDays} days` : 'none'}`];
    if (d.serverDays) lines.push(`In this server for: ${d.serverDays} days`);
    if (d.messages) lines.push(`Messages sent: ${d.messages}`);
    if (d.denyRoleIds?.length) lines.push(`Not open to: ${mentionList(d.denyRoleIds)}`);
    if (d.bypassRoleIds?.length) lines.push(`Skip the rules: ${mentionList(d.bypassRoleIds)}`);
    if (d.bonusRoleIds?.length || d.bonusBoosters) lines.push(`Extra entries (${d.bonusExtra || 1}): ${[d.bonusBoosters ? 'server boosters' : null, d.bonusRoleIds?.length ? mentionList(d.bonusRoleIds) : null].filter(Boolean).join(' and ')}`);
    else lines.push('Extra entries: off');
    if (d.prizesText) lines.push(`Prizes: ${clip(d.prizesText.split('\n').join(' · '), 150)}`);
    if (d.pingRoleIds?.length) lines.push(`Pings when it starts: ${mentionList(d.pingRoleIds)}`);
    const look = [d.look === 'B' ? 'Look B' : null, d.colour != null ? `colour ${hexText(d.colour)}` : null, d.btnLabel ? `button "${d.btnLabel}"` : null, d.btnStyle ? `${STYLE_NAMES[d.btnStyle]} button` : null, d.image ? 'banner' : null, d.title || d.text || d.winText ? 'own wording' : null].filter(Boolean);
    if (look.length) lines.push(`Post: ${look.join(', ')}`);
    if (d.minEntrants) lines.push(`Needs ${d.minEntrants} entrants, otherwise ${d.onShort === 'extend' ? 'it is extended once' : 'it is cancelled'}`);
    if (d.winRoleIds?.length) lines.push(`Winners get: ${mentionList(d.winRoleIds)}`);
    if (d.dm) lines.push('Winners get a direct message');
    if (d.claimMin) lines.push(`Winners claim within ${duration(d.claimMin * 60_000)}`);
    if (d.repeatMs) lines.push(`Repeats every ${duration(d.repeatMs)}`);
    return lines.join('\n');
  },
  async view(i, d, note) {
    const gws = require('./giveaways'), list = await gws.list(i.guild.id), guild = i.guild;
    const page = d.page || 'main', editing = d.editId ? list.find(g => g.id === d.editId) : null;
    if (d.editId && !editing) { d.editId = null; }
    const lines = list.map(g => `**${g.id}** · ${clip(g.prize, 60)} · ${g.status === 'scheduled' ? `starts <t:${Math.floor(Number(g.start_at) / 1000)}:R>` : `ends <t:${Math.floor(Number(g.ends_at) / 1000)}:R>`}${g.repeat_ms ? ' · repeats' : ''}`);
    const back = button('pnl:gw:page:main', 'Back');
    const title = editing ? `Editing giveaway ${editing.id}` : 'The next giveaway you start';
    const field = [{ name: title, value: clip(gw.summary(i, d), 1000) }];
    if (page === 'rules') {
      return { embeds: [frame('Giveaways: who can enter', AMBER, withNote(note, 'Pick roles, or press Numbers for voice time, account age, time in the server and messages sent. A role that skips the rules still cannot enter if it is also in the "not open to" list. Message counts start from when the bot began counting.'), field)],
        components: [roleMenu('pnl:gw:role', 'Only people with this role can enter (optional)', d.roleId, guild, 1), roleMenu('pnl:gw:deny', 'Roles that can NOT enter (optional)', d.denyRoleIds, guild), roleMenu('pnl:gw:bypass', 'Roles that skip the rules (optional)', d.bypassRoleIds, guild), roleMenu('pnl:gw:bonus', 'Roles with extra entries (optional)', d.bonusRoleIds, guild),
          row(button('pnl:gw:rules', 'Numbers…'), button('pnl:gw:bonusb', d.bonusBoosters ? 'Turn off boosters get extra entries' : 'Turn on boosters get extra entries', d.bonusBoosters ? ButtonStyle.Secondary : ButtonStyle.Success), button('pnl:gw:bonusn', `Extra entries: ${d.bonusExtra || 1}`), back)] };
    }
    if (page === 'look') {
      const sample = { id: 0, guild_id: guild.id, status: 'running', prize: (d.prizesText || 'Your prize').split('\n')[0].replace(/\s*[x×]\s*\d+$/i, ''), winners: 1, ends_at: Date.now() + 86_400_000, host_id: i.user.id, req_role: d.roleId || null, req_voice_min: d.voiceMin || null, req_age_days: d.ageDays || null, opts: JSON.stringify(gws.cleanOpts({ ...optsFromDraft(d) })) };
      const preview = await gws.embed(sample, 0).catch(() => null);
      const lookSel = new StringSelectMenuBuilder().setCustomId('pnl:gw:look').setPlaceholder('Look of the post').addOptions([{ label: 'Look A: title and text', value: 'A', default: d.look !== 'B' }, { label: 'Look B: title and boxes', value: 'B', default: d.look === 'B' }]);
      const styleSel = new StringSelectMenuBuilder().setCustomId('pnl:gw:btnstyle').setPlaceholder('Button colour').addOptions(Object.entries(STYLE_NAMES).map(([value, label]) => ({ label, value, default: (d.btnStyle || 'primary') === value })));
      return { embeds: [frame('Giveaways: how the post looks', AMBER, withNote(note, 'Below is how the post will look. Own wording changes the post and the winner message. The post can use {prize} {time} {host} {count} {rules} {winners}, the winner message {winners} {prize} {claim}.'), field), ...(preview ? [preview] : [])],
        components: [row(lookSel), row(styleSel), roleMenu('pnl:gw:ping', 'Roles to ping when it starts (optional)', d.pingRoleIds, guild), row(button('pnl:gw:style', 'Colour, button text, banner…'), button('pnl:gw:wording', 'Own wording…'), back)] };
    }
    if (page === 'extras') {
      return { embeds: [frame('Giveaways: winners and extras', AMBER, withNote(note, 'A minimum number of entrants, a time for winners to claim (someone else is picked if they do not), roles for winners and a message to each winner.'), field)],
        components: [roleMenu('pnl:gw:winroles', 'Roles given to winners (optional)', d.winRoleIds, guild), row(button('pnl:gw:minimum', 'Minimum entrants…'), button('pnl:gw:claimtime', 'Time to claim…'), button('pnl:gw:dm', `${d.dm ? 'Turn off' : 'Turn on'} message winners`, d.dm ? ButtonStyle.Secondary : ButtonStyle.Success), back)] };
    }
    if (page === 'templates') {
      const tpls = await gws.templates(guild.id), opt = (t) => ({ label: clip(t.name, 100), value: String(t.id) });
      const comps = [];
      if (tpls.length) { comps.push(row(new StringSelectMenuBuilder().setCustomId('pnl:gw:tload').setPlaceholder('Load a template…').addOptions(tpls.slice(0, 25).map(opt)))); comps.push(row(new StringSelectMenuBuilder().setCustomId('pnl:gw:tdel').setPlaceholder('Delete a template…').addOptions(tpls.slice(0, 25).map(opt)))); }
      comps.push(row(button('pnl:gw:tsave', 'Save these settings…', ButtonStyle.Success), back));
      return { embeds: [frame('Giveaways: templates', AMBER, withNote(note, tpls.length ? `Saved: ${tpls.map(t => `**${clip(t.name, 40)}**`).join(', ')}.\nLoading one fills in the prizes, rules and look below. Then press Start.` : 'No templates yet. Set a giveaway up the way you like it, then press Save these settings.'), field)], components: comps };
    }
    const chan = new ChannelSelectMenuBuilder().setCustomId('pnl:gw:ch').setPlaceholder('Post it in… (default: this channel)').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(0).setMaxValues(1);
    if (d.channelId && !editing) chan.setDefaultChannels(d.channelId);
    const comps = [row(chan), row(button('pnl:gw:start', editing ? 'Save changes' : 'Start a giveaway', ButtonStyle.Success), button('pnl:gw:page:rules', 'Who can enter…'), button('pnl:gw:page:look', 'Look and wording…'), button('pnl:gw:page:extras', 'Winners and extras…'), button('pnl:gw:page:templates', 'Templates…')),
      row(button('pnl:gw:end', 'End one now'), button('pnl:gw:reroll', 'Reroll'), button('pnl:gw:delete', 'Delete one…', ButtonStyle.Danger), button('pnl:gw:who', 'Who entered'), ...(editing ? [button('pnl:gw:editstop', 'Stop editing')] : []))];
    if (list.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('pnl:gw:edit').setPlaceholder('Edit a running giveaway…').addOptions(list.slice(0, 25).map(g => ({ label: clip(`${g.id} · ${g.prize}`, 100), value: String(g.id) })))));
    return { embeds: [frame('Giveaways', AMBER, withNote(note, list.length ? lines.join('\n') : 'None running.'), field)], components: comps };
  },
  async handle(i, action, arg, d) {
    const { guild } = i, gws = require('./giveaways'), mod = require('./moderation'), { duration } = require('./duration');
    const again = async (note) => show(i, await this.view(i, d, note));
    const picked = () => [...(i.values || [])];
    // pages, menus and role pickers
    if (action === 'page') { d.page = ['rules', 'look', 'extras', 'templates'].includes(arg) ? arg : 'main'; return again(); }
    if (action === 'ch') { d.channelId = i.values?.[0] || null; return again(); }
    if (action === 'role') { d.roleId = i.values?.[0] || null; return again(); }
    if (action === 'deny') { d.denyRoleIds = picked(); return again(); }
    if (action === 'bypass') { d.bypassRoleIds = picked(); return again(); }
    if (action === 'bonusb') { d.bonusBoosters = !d.bonusBoosters; if (d.bonusBoosters && !d.bonusExtra) d.bonusExtra = 1; return again(); }
    if (action === 'bonus') { d.bonusRoleIds = picked(); if (d.bonusRoleIds.length && !d.bonusExtra) d.bonusExtra = 1; return again(); }
    if (action === 'ping') { d.pingRoleIds = picked(); return again(); }
    if (action === 'winroles') {
      const guard = require('./roleGuard'), roles = picked().map(r => guild.roles.cache.get(r)).filter(Boolean), bad = roles.map(r => [r, guard.refusal(guild, r)]).filter(([, why]) => why);
      d.winRoleIds = roles.filter(r => !bad.some(([b]) => b.id === r.id)).map(r => r.id);
      return again(bad.length ? bad[0][1] : undefined);
    }
    if (action === 'look') { d.look = i.values?.[0] === 'B' ? 'B' : 'A'; return again(); }
    if (action === 'btnstyle') { d.btnStyle = gws.STYLES[i.values?.[0]] ? i.values[0] : null; if (d.btnStyle === 'primary') d.btnStyle = null; return again(); }
    if (action === 'dm') { d.dm = !d.dm; return again(); }
    if (action === 'editstop') { clearDraft(d); return again(good('Stopped editing.')); }
    if (action === 'edit') {
      const g = await gws.get(Number(i.values?.[0]));
      if (!g || g.guild_id !== guild.id || !['running', 'scheduled'].includes(g.status)) return again(bad(say(guild, 'giveaway.cmdNotFound')));
      loadDraft(d, g); d.editId = g.id; d.page = 'main';
      return again(good(`Editing giveaway ${g.id}. Change anything on the pages, then press Save changes.`));
    }
    // forms
    if (action === 'start') {
      const editing = !!d.editId;
      return i.showModal(modal('pnl:gw:startm', editing ? 'Save changes' : 'Start a giveaway', input('prize', 'Prize (one per line, add x3 for 3 winners)', { required: true, long: true, max: 600, value: d.prizesText || '' }),
        input('length', editing ? 'Time left from now (like 1h, 2d). Empty: keep' : 'How long (like 1h, 2d or 1w)', { required: !editing, max: 20 }),
        input('winners', 'Winners, if you wrote one prize (default 1)', { max: 3 }),
        ...(editing ? [] : [input('starts', 'Start later (like 30m or 1d). Empty: now', { max: 20 })]),
        input('repeat', 'Repeat every… (like 1w). Empty: once', { max: 20, value: d.repeatMs ? duration(d.repeatMs).replace(/\s/g, '') : '' })));
    }
    if (action === 'rules') return i.showModal(modal('pnl:gw:rulesm', 'Entry rules', input('voice', 'Minutes in voice needed (empty: none)', { max: 6, value: d.voiceMin ? String(d.voiceMin) : '' }), input('age', 'Account age in days needed (empty: none)', { max: 4, value: d.ageDays ? String(d.ageDays) : '' }),
      input('server', 'Days in this server needed (empty: none)', { max: 4, value: d.serverDays ? String(d.serverDays) : '' }), input('messages', 'Messages sent here needed (empty: none)', { max: 6, value: d.messages ? String(d.messages) : '' })));
    if (action === 'bonusn') return i.showModal(modal('pnl:gw:bonusm', 'Extra entries', input('extra', `Extra entries (1 to ${gws.MAX_BONUS})`, { required: true, max: 2, value: String(d.bonusExtra || 1) })));
    if (action === 'style') return i.showModal(modal('pnl:gw:stylem', 'Colour, button and banner', input('colour', 'Embed colour (like #F5B642, empty: gold)', { max: 7, value: hexText(d.colour) }), input('label', 'Button text (empty: Enter)', { max: 40, value: d.btnLabel || '' }),
      input('emoji', 'Button emoji (empty: 🎁)', { max: 40, value: d.btnEmoji || '' }), input('image', 'Banner picture link (https://…, empty: none)', { max: 500, value: d.image || '' })));
    if (action === 'wording') return i.showModal(modal('pnl:gw:wordingm', 'Own wording', input('title', 'Post title (empty: the standard wording)', { max: 250, value: d.title || '' }), input('text', 'Post text (empty: the standard wording)', { long: true, max: 1500, value: d.text || '', placeholder: 'Press Enter to join!  Ends {time}. {rules}' }), input('wintext', 'Winner message (empty: the standard wording)', { long: true, max: 1500, value: d.winText || '', placeholder: 'Congratulations {winners}! You won {prize}.' })));
    if (action === 'minimum') return i.showModal(modal('pnl:gw:minimumm', 'Minimum entrants', input('min', 'Entrants needed (empty: no minimum)', { max: 6, value: d.minEntrants ? String(d.minEntrants) : '' }), input('short', 'If it falls short: cancel or extend', { max: 6, value: d.onShort || 'cancel', placeholder: 'cancel' })));
    if (action === 'claimtime') return i.showModal(modal('pnl:gw:claimm', 'Time to claim', input('minutes', 'Minutes to claim (empty: no claiming)', { max: 5, value: d.claimMin ? String(d.claimMin) : '' })));
    if (action === 'tsave') return i.showModal(modal('pnl:gw:tsavem', 'Save as a template', input('name', 'Template name', { required: true, max: 40 })));
    if (action === 'end') return i.showModal(modal('pnl:gw:endm', 'End a giveaway now', input('id', 'The giveaway number (shown in the list)', { required: true, max: 8 })));
    if (action === 'reroll') return i.showModal(modal('pnl:gw:rerollm', 'Pick another winner', input('id', 'The giveaway number', { required: true, max: 8 }), input('count', 'How many more winners (default 1)', { max: 2 })));
    if (action === 'delete') return i.showModal(modal('pnl:gw:deletem', 'Delete without picking winners', input('id', 'The giveaway number', { required: true, max: 8 })));
    if (action === 'who') return i.showModal(modal('pnl:gw:whom', 'Who entered', input('id', 'The giveaway number', { required: true, max: 8 })));
    // templates
    if (action === 'tload') {
      const t = await gws.loadTemplate(guild.id, i.values?.[0]);
      if (!t) return again(bad('That template is gone.'));
      const keep = d.channelId; clearDraft(d); Object.assign(d, t.data, { page: 'templates' }); if (!d.channelId) d.channelId = keep;
      return again(good(`Loaded **${clip(t.name, 40)}**.`));
    }
    if (action === 'tdel') { await gws.deleteTemplate(guild.id, i.values?.[0]); return again(good('Template deleted.')); }
    const who = (ids) => ids.map(w => `<@${w}>`).join(' ');
    const needNumber = (t) => !t || wholeNumber(t) !== null;
    if (action === 'rulesm') {
      const v = textOf(i, 'voice'), a = textOf(i, 'age'), s = textOf(i, 'server'), m = textOf(i, 'messages');
      if (![v, a, s, m].every(needNumber)) return again(bad('Use whole numbers, or leave a box empty.'));
      d.voiceMin = v ? Number(v) : null; d.ageDays = a ? Number(a) : null; d.serverDays = s ? Number(s) : null; d.messages = m ? Number(m) : null;
      return again(good('Entry rules saved for the next giveaway.'));
    }
    if (action === 'bonusm') { const n = wholeNumber(textOf(i, 'extra')); if (!n || n > gws.MAX_BONUS) return again(bad(`Use a number from 1 to ${gws.MAX_BONUS}.`)); d.bonusExtra = n; return again(good('Saved.')); }
    if (action === 'stylem') {
      const c = textOf(i, 'colour'), img = textOf(i, 'image');
      if (c && hexOf(c) === null) return again(bad('The colour has to look like #F5B642.'));
      if (img && !/^https:\/\/\S+$/.test(img)) return again(bad('The banner has to be a link starting with https://'));
      d.colour = c ? hexOf(c) : null; d.btnLabel = textOf(i, 'label') || null; d.btnEmoji = textOf(i, 'emoji') || null; d.image = img || null;
      return again(good('Saved.'));
    }
    if (action === 'wordingm') { d.title = textOf(i, 'title') || null; d.text = textOf(i, 'text') || null; d.winText = textOf(i, 'wintext') || null; return again(good('Saved.')); }
    if (action === 'minimumm') {
      const m = textOf(i, 'min'); if (!needNumber(m)) return again(bad('Use a whole number, or leave it empty.'));
      d.minEntrants = m ? Number(m) : null; d.onShort = /^ext/i.test(textOf(i, 'short')) ? 'extend' : 'cancel';
      return again(good(d.minEntrants ? `Needs ${d.minEntrants} entrants. If it falls short it is ${d.onShort === 'extend' ? 'extended once' : 'cancelled'}.` : 'No minimum.'));
    }
    if (action === 'claimm') { const m = textOf(i, 'minutes'); if (!needNumber(m) || Number(m) > 10080) return again(bad('Use a number of minutes up to 10080 (one week), or leave it empty.')); d.claimMin = m ? Number(m) : null; return again(good(d.claimMin ? 'Winners will have to press Claim in time.' : 'Winners do not have to claim.')); }
    if (action === 'tsavem') {
      const data = { ...d }; for (const k of ['expires', 'editId', 'page', 'channelId']) delete data[k];
      try { await gws.saveTemplate(guild.id, textOf(i, 'name'), data, i.user.id); } catch (err) { return again(bad(err.said ? err.message : 'Could not save that.')); }
      return again(good('Template saved.'));
    }
    if (action === 'endm') {
      const n = wholeNumber(textOf(i, 'id')); await i.deferUpdate();
      const r = n ? await gws.end(guild, n, { force: true }) : null;
      return i.editReply(await this.view(i, d, !r ? bad(say(guild, 'giveaway.cmdNotFound')) : good(r.winners.length ? say(guild, 'giveaway.cmdEnded', { winners: who(r.winners) }) : say(guild, 'giveaway.cmdEndedNone'))));
    }
    if (action === 'rerollm') {
      const n = wholeNumber(textOf(i, 'id')), c = textOf(i, 'count') ? wholeNumber(textOf(i, 'count')) : 1; await i.deferUpdate();
      const r = n && c ? await gws.reroll(guild, n, Math.min(c, gws.MAX_WINNERS)) : null;
      return i.editReply(await this.view(i, d, !r ? bad(say(guild, 'giveaway.cmdRerollNotFound')) : good(r.winners.length ? say(guild, 'giveaway.cmdRerolled', { winners: who(r.winners) }) : say(guild, 'giveaway.cmdNobodyElse'))));
    }
    if (action === 'deletem') {
      const n = wholeNumber(textOf(i, 'id')); await i.deferUpdate();
      const r = n ? await gws.remove(guild, n) : null;
      if (r && d.editId === r.id) clearDraft(d);
      return i.editReply(await this.view(i, d, r ? good(`Giveaway ${r.id} was deleted. No winners were picked.`) : bad('I could not find a giveaway with that number.')));
    }
    if (action === 'whom') {
      const n = wholeNumber(textOf(i, 'id')); await i.deferUpdate();
      const r = n ? await gws.participants(guild, n) : null;
      if (!r) return i.editReply(await this.view(i, d, bad('I could not find a giveaway with that number.')));
      const names = r.list.map(p => `<@${p.id}>${p.tickets > 1 ? ` ×${p.tickets}` : ''}${p.here ? '' : ' (left)'}`);
      let shown = '', used = 0; for (const n2 of names) { if (shown.length + n2.length > 1500) break; shown += (shown ? ' ' : '') + n2; used++; }
      return i.editReply(await this.view(i, d, `**Giveaway ${r.giveaway.id}: ${plural(r.list.length, 'entry')}**\n${shown || 'Nobody has entered yet.'}${used < names.length ? `\n…and ${names.length - used} more` : ''}`));
    }
    if (action === 'startm') {
      await i.deferUpdate();
      const editing = d.editId ? await gws.get(d.editId) : null;
      const prizeText = textOf(i, 'prize'), lengthText = textOf(i, 'length'), startText = editing ? '' : textOf(i, 'starts'), repeatText = textOf(i, 'repeat');
      const ms = lengthText ? mod.parseDuration(lengthText) : (editing ? 0 : null), startMs = startText ? mod.parseDuration(startText) : 0, repeatMs = repeatText ? mod.parseDuration(repeatText) : 0;
      const wText = textOf(i, 'winners'), winners = wText ? wholeNumber(wText) : 1;
      const fail = async (t) => i.editReply(await this.view(i, d, bad(t)));
      if (!prizeText) return fail('Write what is being given away.');
      if (ms === null || (ms && (ms < gws.MIN_MS || ms > gws.MAX_MS))) return fail(say(guild, 'giveaway.cmdBadLength'));
      if (startMs === null) return fail(say(guild, 'giveaway.cmdBadStart'));
      if (repeatMs === null || (repeatMs && (repeatMs < gws.REPEAT_MIN_MS || repeatMs > gws.REPEAT_MAX_MS))) return fail('Repeat every something between 1 hour and 1 year, like `1w`. Leave it empty to run it once.');
      if (!winners) return fail('Winners has to be a whole number.');
      const tiers = parsePrizes(prizeText, winners);
      const opts = { ...optsFromDraft(d), ...(tiers.length > 1 || tiers[0].winners > 1 && editing ? { tiers } : {}) };
      if (editing) {
        const patch = { prize: tiers[0].prize, winners: tiers[0].winners, reqRole: d.roleId || null, reqVoiceMin: d.voiceMin || null, reqAgeDays: d.ageDays || null, repeatMs: repeatMs || null, opts: { ...opts, tiers } };
        if (ms) patch.endsAt = Date.now() + ms;
        const g = await gws.edit(guild, editing.id, patch);
        if (!g) return fail('That giveaway has already started or ended, so it cannot be edited now.');
        clearDraft(d);
        return i.editReply(await this.view(i, d, good(`Giveaway ${g.id} was updated.`)));
      }
      const channel = (d.channelId && guild.channels.cache.get(d.channelId)) || i.channel;
      if (!channel?.permissionsFor?.(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) return fail(say(guild, 'giveaway.cmdCannotPost', { channel: `${channel}` }));
      const startAt = startMs ? Date.now() + startMs : null;
      let g;
      try { g = await gws.create({ guildId: guild.id, channelId: channel.id, prize: tiers[0].prize, winners: tiers[0].winners, endsAt: (startAt || Date.now()) + ms, startAt, hostId: i.user.id, reqRole: d.roleId || null, reqVoiceMin: d.voiceMin || null, reqAgeDays: d.ageDays || null, opts, repeatMs: repeatMs || null }); }
      catch (err) { return fail(err.said ? err.message.replace(/^⚠️\s*/, '') : err.message); }
      d.repeatMs = repeatMs || null; d.prizesText = prizeText;
      if (g.status === 'running') await gws.post(guild, g);
      return i.editReply(await this.view(i, d, good(g.status === 'running' ? say(guild, 'giveaway.cmdLive', { id: g.id, channel: `${channel}` }) : say(guild, 'giveaway.cmdScheduled', { id: g.id, time: `<t:${Math.floor(startAt / 1000)}:R>`, channel: `${channel}` }))));
    }
    return false;
  },
};

const monthOf = (t) => {
  const b = require('./birthdays'), n = wholeNumber(t);
  if (n) return n >= 1 && n <= 12 ? n : null;
  const k = String(t).toLowerCase().slice(0, 3); const idx = b.MONTHS.findIndex(m => m.toLowerCase().startsWith(k));
  return k.length === 3 && idx >= 0 ? idx + 1 : null;
};
const bd = {
  need: null,
  async view(i, d, note) {
    const b = require('./birthdays'), mine = await b.get(i.guild.id, i.user.id), soon = await b.upcoming(i.guild.id, 8);
    const you = mine ? `${b.dateText(mine.month, mine.day)}${mine.locked ? ' · locked' : ''}${mine.tz ? ` · ${mine.tz}` : ''}` : 'not saved yet';
    const next = soon.length ? soon.map(r => `**${b.dateText(r.month, r.day)}**: <@${r.user_id}>${r.in === 0 ? ' · today' : r.in === 1 ? ' · tomorrow' : ''}`).join('\n') : 'No birthdays are saved here yet.';
    const them = d.targetId ? `<@${d.targetId}>` : 'nobody picked';
    const picker = new UserSelectMenuBuilder().setCustomId('pnl:bd:who').setPlaceholder('A friend or member… (add, show or remove theirs)').setMinValues(0).setMaxValues(1);
    if (d.targetId) picker.setDefaultUsers(d.targetId);
    return {
      embeds: [frame('Birthdays', 0xEB459E, withNote(note, null), [{ name: 'Yours', value: you, inline: true }, { name: 'Someone else', value: them, inline: true }, { name: 'Coming up', value: next }])],
      allowedMentions: { parse: [] },
      components: [
        row(button('pnl:bd:set', 'Set my birthday', ButtonStyle.Success), button('pnl:bd:zone', 'Time zone', ButtonStyle.Secondary, !mine), button('pnl:bd:lock', mine?.locked ? 'Unlock mine' : 'Lock mine', ButtonStyle.Secondary, !mine), button('pnl:bd:remove', 'Remove mine', ButtonStyle.Danger, !mine)),
        row(picker),
        row(button('pnl:bd:addt', 'Add or change theirs', ButtonStyle.Primary, !d.targetId), button('pnl:bd:showt', 'Show theirs', ButtonStyle.Secondary, !d.targetId), button('pnl:bd:removet', 'Remove theirs', ButtonStyle.Danger, !d.targetId)),
      ],
    };
  },
  dateForm(id, title, d, withZone = true) {
    return modal(id, title, input('day', 'Day of the month (1 to 31)', { required: true, max: 2 }), input('month', 'Month (a number, or a name like March)', { required: true, max: 12 }),
      input('year', 'Year (optional, if the server shows ages)', { max: 4 }), ...(withZone ? [input('zone', 'Time zone (optional), like Europe/London', { max: 40 })] : []));
  },
  async handle(i, action, arg, d) {
    const b = require('./birthdays'), { guild } = i, reply = async (t) => show(i, await this.view(i, d, t));
    const s = b.settings(guild.id), nameOf = (u) => u.displayName || u.username;
    const read = () => {
      const day = wholeNumber(textOf(i, 'day')), month = monthOf(textOf(i, 'month')), yText = textOf(i, 'year'), year = yText ? wholeNumber(yText) : null, zone = textOf(i, 'zone') || null;
      if (!day || !month || !b.validDate(month, day)) return { error: 'That day and month do not match. Check them.' };
      if (yText && (!year || !b.validYear(year))) return { error: 'That year does not look right.' };
      if (zone && !b.validZone(zone)) return { error: `\`${zone}\` is not a time zone I know. Use a name like \`Europe/London\` or \`America/New_York\`.` };
      return { day, month, year, zone };
    };
    if (action === 'who') { d.targetId = i.values?.[0] || null; return reply(); }
    if (action === 'set') return i.showModal(this.dateForm('pnl:bd:setm', 'Set my birthday', d));
    if (action === 'addt') return d.targetId ? i.showModal(this.dateForm('pnl:bd:addtm', 'Their birthday', d)) : reply(bad('Pick the member first.'));
    if (action === 'zone') return i.showModal(modal('pnl:bd:zonem', 'Time zone', input('zone', 'Like Europe/London or America/New_York', { required: true, max: 40 })));
    if (action === 'lock') {
      const row0 = await b.get(guild.id, i.user.id); if (!row0) return reply(bad('Save your birthday first.'));
      await b.setLocked(guild.id, i.user.id, !row0.locked);
      return reply(good(row0.locked ? 'Unlocked: friends and staff can change it again.' : 'Locked: only you can change it now.'));
    }
    if (action === 'remove') { if (!(await b.get(guild.id, i.user.id))) return reply(bad('You have no birthday saved here.')); await b.remove(guild.id, i.user.id); return reply(good(say(guild, 'birthday.removed', { user: nameOf(i.user) }))); }
    if (action === 'showt' || action === 'removet') {
      const target = await guild.members.fetch(d.targetId).then(m => m.user).catch(() => null), r0 = target ? await b.get(guild.id, target.id) : null;
      if (!target) return reply(bad('I could not find that member.'));
      if (!r0) return reply(bad('They have no birthday saved here.'));
      if (action === 'showt') return reply(`**${nameOf(target)}**: ${b.dateText(r0.month, r0.day)}${s.showAge && r0.year ? ` (turning ${new Date().getFullYear() - r0.year} this year)` : ''}${r0.locked ? ' · locked' : ''}`);
      if (target.id !== i.user.id && !b.isStaff(i.member)) return reply(bad('Only they, or staff, can remove their birthday.'));
      await b.remove(guild.id, target.id); return reply(good(say(guild, 'birthday.removed', { user: nameOf(target) })));
    }
    if (action === 'zonem') {
      const zone = textOf(i, 'zone'); if (!b.validZone(zone)) return reply(bad(`\`${zone}\` is not a time zone I know. Use a name like \`Europe/London\`.`));
      if (!(await b.get(guild.id, i.user.id))) return reply(bad('Save your birthday first.'));
      await b.setZone(guild.id, i.user.id, zone); return reply(good(`Your birthday is celebrated on your day in **${zone}**.`));
    }
    if (action === 'setm' || action === 'addtm') {
      const target = action === 'setm' ? i.user : await guild.members.fetch(d.targetId).then(m => m.user).catch(() => null);
      if (!target) return reply(bad('I could not find that member.'));
      if (target.bot) return reply(bad('Bots do not have birthdays.'));
      const v = read(); if (v.error) return reply(bad(v.error));
      const allowed = await b.mayChange({ guild, by: i.member, target });
      if (!allowed.ok) return reply(bad(allowed.why === 'locked' ? say(guild, 'birthday.locked', { user: nameOf(target) }) : b.WHY[allowed.why]));
      await b.upsert({ guildId: guild.id, userId: target.id, month: v.month, day: v.day, year: v.year, tz: v.zone, setBy: i.user.id });
      const date = b.dateText(v.month, v.day);
      if (target.id !== i.user.id) { target.send({ content: say(guild, 'birthday.notice', { by: nameOf(i.member), date }), components: require('./serverButton').sentFrom(guild) }).catch(() => {}); return reply(good(say(guild, 'birthday.addedFor', { user: nameOf(target), date }))); }
      return reply(good(say(guild, 'birthday.saved', { date })));
    }
    return false;
  },
};

const EV_PAGES = ['post', 'list', 'templates'];
const ev = {
  need: P.ManageEvents, needText: 'Manage Events',
  /** What the next event will be, as lines of text. */
  summary(d, guild, evs) {
    const type = d.type || 'voice', st = evs.settings(guild.id), post = d.post ?? st.rsvp, lines = [];
    lines.push(`Where: ${{ voice: 'a voice channel', stage: 'a stage channel', external: 'somewhere else' }[type]}${type !== 'external' ? (d.channelId ? ` (<#${d.channelId}>)` : ' (pick the channel below)') : ''}`, `Repeats: ${evs.REPEATS[d.repeat || 'none']}`);
    if (d.description) lines.push(`Description: ${clip(d.description, 80)}`);
    if (d.location) lines.push(`Place: ${clip(d.location, 60)}`);
    if (d.remind) lines.push(`Reminder: ${d.remind} minutes before${d.remindDm ? ', also by direct message' : ''}`);
    if (!post) { lines.push('RSVP post: off'); return lines.join('\n'); }
    lines.push(`RSVP post: on, in ${d.postChannelId || st.channelId ? `<#${d.postChannelId || st.channelId}>` : 'this channel'}`);
    if (d.cap > 0) lines.push(`Limit: ${d.cap} people${d.wait ? ', with a waiting list' : ''}`);
    if (d.closeMin > 0) lines.push(`Replies close ${d.closeMin} minutes before the start`);
    if (d.pingRoleIds?.length) lines.push(`Pings: ${mentionList(d.pingRoleIds)}`);
    if (d.attendeeRoleId) lines.push(`Role while going: <@&${d.attendeeRoleId}>`);
    if (d.restrictRoleId) lines.push(`Only for: <@&${d.restrictRoleId}>`);
    if (d.thread) lines.push('A thread is started under the post');
    return lines.join('\n');
  },
  async view(i, d, note) {
    const evs = require('./serverEvents'), guild = i.guild, page = EV_PAGES.includes(d.page) ? d.page : 'main';
    const field = [{ name: 'The next event you plan', value: clip(this.summary(d, guild, evs), 1000) }], back = button('pnl:ev:page:main', 'Back');
    const toggle = (id, label, on) => button(id, `${on ? 'Turn off' : 'Turn on'} ${String(label).replace(/^./, c => c.toLowerCase())}`, on ? ButtonStyle.Secondary : ButtonStyle.Success);
    if (page === 'post') {
      const post = d.post ?? evs.settings(guild.id).rsvp;
      const chan = new ChannelSelectMenuBuilder().setCustomId('pnl:ev:postch').setPlaceholder('Post the RSVP message in… (default: the events channel, or here)').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(0).setMaxValues(1);
      if (d.postChannelId) chan.setDefaultChannels(d.postChannelId);
      return { embeds: [frame('Events: the RSVP post', 0x9B59B6, withNote(note, 'A message with Going, Maybe and Can\'t go buttons. Times show in each person\'s own time zone. People who are going can get a role, and it is taken away again when the event is over. Replies are deleted when the event ends.'), field)],
        components: [roleMenu('pnl:ev:ping', 'Roles to ping when it is posted (optional)', d.pingRoleIds, guild, evs.MAX_PING_ROLES), roleMenu('pnl:ev:attendee', 'Role for people who are going (optional)', d.attendeeRoleId, guild, 1), roleMenu('pnl:ev:restrict', 'Only people with this role can reply (optional)', d.restrictRoleId, guild, 1), row(chan),
          row(toggle('pnl:ev:post', 'RSVP post', post), button('pnl:ev:limits', 'Limit and closing time…'), toggle('pnl:ev:thread', 'Thread', !!d.thread), toggle('pnl:ev:dm', 'Direct message reminder', !!d.remindDm), back)] };
    }
    if (page === 'list') {
      const planned = Object.entries(evs.plans(guild.id)), all = [...(await guild.scheduledEvents.fetch().catch(() => new Map())).values()].slice(0, 25);
      const counts = {}; for (const [id, p] of planned) if (p.post) { const rows = await require('./database').selectAll('SELECT choice FROM event_rsvps WHERE event_id = ?', [id]); counts[id] = rows.filter(r => r.choice === 'going').length; }
      const lines = all.map(e => `**${clip(e.name, 60)}** · <t:${Math.floor(e.scheduledStartTimestamp / 1000)}:R>${counts[e.id] != null ? ` · ${counts[e.id]} going` : ''}`);
      const comps = [];
      const picked = d.pick && evs.plans(guild.id)[d.pick] ? d.pick : null;
      const withPost = planned.filter(([, p]) => p.post).slice(0, 25);
      if (withPost.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('pnl:ev:pick').setPlaceholder('Manage an event with an RSVP post…').addOptions(withPost.map(([id, p]) => ({ label: clip(p.name, 100), value: id, default: id === picked })))));
      if (picked) comps.push(...evs.manageRows(picked, evs.plans(guild.id)[picked]));
      if (all.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('pnl:ev:cancel').setPlaceholder('Cancel an event…').addOptions(all.map(e => ({ label: clip(e.name, 100), value: e.id })))));
      comps.push(row(back));
      return { embeds: [frame('Events: planned events', 0x9B59B6, withNote(note, all.length ? lines.join('\n') : 'No events planned.'))], components: comps };
    }
    if (page === 'templates') {
      const tpls = Object.keys(evs.templates(guild.id)), opt = (n) => ({ label: clip(n, 100), value: n }), comps = [];
      if (tpls.length) { comps.push(row(new StringSelectMenuBuilder().setCustomId('pnl:ev:tload').setPlaceholder('Load a template…').addOptions(tpls.slice(0, 25).map(opt)))); comps.push(row(new StringSelectMenuBuilder().setCustomId('pnl:ev:tdel').setPlaceholder('Delete a template…').addOptions(tpls.slice(0, 25).map(opt)))); }
      comps.push(row(button('pnl:ev:tsave', 'Save these settings…', ButtonStyle.Success), back));
      return { embeds: [frame('Events: templates', 0x9B59B6, withNote(note, tpls.length ? `Saved: ${tpls.map(t => `**${clip(t, 40)}**`).join(', ')}.\nLoading one fills in the place, repeat, details and RSVP settings below. Then press Plan an event.` : 'No templates yet. Set an event up the way you like it, then press Save these settings. The name and the time are not saved.'), field)], components: comps };
    }
    const type = d.type || 'voice', repeat = d.repeat || 'none';
    const typeSel = new StringSelectMenuBuilder().setCustomId('pnl:ev:type').setPlaceholder('Where it happens').addOptions([['voice', 'A voice channel'], ['stage', 'A stage channel'], ['external', 'Somewhere else']].map(([value, label]) => ({ label, value, default: value === type })));
    const chan = new ChannelSelectMenuBuilder().setCustomId('pnl:ev:ch').setPlaceholder('The voice or stage channel').setChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice).setMinValues(0).setMaxValues(1);
    if (d.channelId) chan.setDefaultChannels(d.channelId);
    const rep = new StringSelectMenuBuilder().setCustomId('pnl:ev:repeat').setPlaceholder('Repeat').addOptions(Object.entries(evs.REPEATS).map(([value, label]) => ({ label, value, default: value === repeat })));
    const rows = [row(typeSel), row(chan), row(rep), row(button('pnl:ev:plan', 'Plan an event', ButtonStyle.Success), button('pnl:ev:details', 'Details…'), button('pnl:ev:page:post', 'RSVP post…'), button('pnl:ev:page:list', 'Planned events…'), button('pnl:ev:page:templates', 'Templates…'))];
    return { embeds: [frame('Events', 0x9B59B6, withNote(note, 'Plan an event: pick where it happens and how it repeats, press Details if you want a description or a reminder, then Plan an event. Each event gets an RSVP post unless you switch that off under RSVP post.'), field)], components: rows };
  },
  async handle(i, action, arg, d) {
    const { guild } = i, evs = require('./serverEvents'), mod = require('./moderation'), { duration } = require('./duration');
    const reply = async (t) => show(i, await this.view(i, d, t));
    const picked = () => [...(i.values || [])];
    if (action === 'page') { d.page = EV_PAGES.includes(arg) ? arg : 'main'; return reply(); }
    if (action === 'type') { d.type = i.values[0]; return reply(); }
    if (action === 'ch') { d.channelId = i.values?.[0] || null; return reply(); }
    if (action === 'repeat') { d.repeat = i.values[0]; return reply(); }
    if (action === 'postch') { d.postChannelId = i.values?.[0] || null; return reply(); }
    if (action === 'ping') { d.pingRoleIds = picked().slice(0, evs.MAX_PING_ROLES); return reply(); }
    if (action === 'attendee') { d.attendeeRoleId = i.values?.[0] || null; return reply(); }
    if (action === 'restrict') { d.restrictRoleId = i.values?.[0] || null; return reply(); }
    if (action === 'post') { d.post = !(d.post ?? evs.settings(guild.id).rsvp); return reply(); }
    if (action === 'thread') { d.thread = !d.thread; return reply(); }
    if (action === 'dm') { d.remindDm = !d.remindDm; return reply(); }
    if (action === 'pick') { d.pick = i.values[0]; return reply(); }
    if (action === 'plan') return i.showModal(modal('pnl:ev:planm', 'Plan an event', input('name', 'What it is called', { required: true }), input('starts', 'Starts in (like 2h, 1d or 3d12h)', { required: true, max: 20 }), input('length', 'How long it lasts (default 1 hour)', { max: 20 })));
    if (action === 'details') return i.showModal(modal('pnl:ev:detailsm', 'Event details', input('description', 'What to expect (optional)', { long: true }), input('location', 'For "somewhere else": the place or link', { value: d.location || '' }), input('remind', 'Remind people N minutes before (5 to 1440)', { max: 4, value: d.remind ? String(d.remind) : '' })));
    if (action === 'detailsm') {
      const r = textOf(i, 'remind'), n = r ? wholeNumber(r) : 0;
      if (r && (!n || n < 5 || n > 1440)) return reply(bad('The reminder has to be between 5 and 1440 minutes.'));
      d.description = textOf(i, 'description') || null; d.location = textOf(i, 'location') || null; d.remind = n || 0;
      return reply(good('Details saved for the next event.'));
    }
    if (action === 'limits') return i.showModal(modal('pnl:ev:limitsm', 'Limit and closing time', input('cap', 'Most people going (empty = no limit)', { max: 3, value: d.cap > 0 ? String(d.cap) : '' }), input('wait', 'Waiting list when it is full? (yes or no)', { max: 3, value: d.wait ? 'yes' : 'no' }), input('close', 'Close replies N min before (0 = at start)', { max: 5, value: d.closeMin ? String(d.closeMin) : '' })));
    if (action === 'limitsm') {
      const c = textOf(i, 'cap'), w = textOf(i, 'wait').toLowerCase(), x = textOf(i, 'close');
      const cap = c ? wholeNumber(c) : 0, close = x ? wholeNumber(x) : 0;
      if ((c && (cap === null || cap < 1 || cap > evs.MAX_CAP)) || (x && (close === null || close > evs.MAX_CLOSE))) return reply(bad(`The limit has to be between 1 and ${evs.MAX_CAP}, and the closing time between 0 and ${evs.MAX_CLOSE} minutes.`));
      d.cap = cap || 0; d.wait = ['yes', 'y', 'on', 'true'].includes(w); d.closeMin = close || 0;
      return reply(good('Saved for the next event.'));
    }
    if (action === 'tsave') return i.showModal(modal('pnl:ev:tsavem', 'Save a template', input('name', 'The template name', { required: true, max: 40 })));
    if (action === 'tsavem') {
      try { const name = evs.saveTemplate(guild.id, textOf(i, 'name'), d); return reply(good(`Saved the template **${clip(name, 40)}**.`)); } catch (err) { return reply(bad(err.message)); }
    }
    if (action === 'tload') {
      const t = evs.templates(guild.id)[i.values[0]]; if (!t) return reply(bad('That template is gone.'));
      for (const k of evs.TEMPLATE_KEYS) delete d[k];
      Object.assign(d, JSON.parse(JSON.stringify(t)));
      return reply(good(`Loaded **${clip(i.values[0], 40)}**.`));
    }
    if (action === 'tdel') { evs.deleteTemplate(guild.id, i.values[0]); return reply(good('Template deleted.')); }
    if (action === 'cancel') {
      const e = await guild.scheduledEvents.fetch(i.values[0]).catch(() => null); if (!e) return reply(bad(say(guild, 'event.cmdNotFound')));
      await e.delete().catch(() => {});
      const plan = evs.plans(guild.id)[e.id]; if (plan) await evs.wrapUp(guild, e.id, plan, 'cancelled');
      return reply(good(say(guild, 'event.cmdCancelled', { name: e.name })));
    }
    if (action === 'planm') {
      await i.deferUpdate();
      const type = d.type || 'voice', start = mod.parseDuration(textOf(i, 'starts')), lenText = textOf(i, 'length'), len = lenText ? mod.parseDuration(lenText) : null;
      const fail = async (t) => i.editReply(await this.view(i, d, bad(t)));
      if (!start) return fail(say(guild, 'event.cmdBadStart'));
      if (type !== 'external' && !d.channelId) return fail(say(guild, 'event.cmdNeedChannel'));
      if (!guild.members.me.permissions.has(P.ManageEvents)) return fail(say(guild, 'event.cmdNeedPerm'));
      const post = d.post ?? evs.settings(guild.id).rsvp;
      try {
        const { event: e, note: postNote } = await evs.create(guild, { name: textOf(i, 'name'), startMs: Date.now() + start, type, channelId: type !== 'external' ? d.channelId : undefined, location: d.location, description: d.description, durationMs: len, repeat: d.repeat || 'none', remind: d.remind || 0,
          post, postChannelId: d.postChannelId || evs.settings(guild.id).channelId || i.channelId, cap: d.cap, wait: d.wait, closeMin: d.closeMin, pingRoleIds: d.pingRoleIds, attendeeRoleId: d.attendeeRoleId, restrictRoleId: d.restrictRoleId, thread: d.thread, remindDm: d.remindDm });
        require('./botLog').note(guild, 'useGiveaway', { user: i.user, member: i.member, title: 'Event planned', message: { content: [`**${e.name}**`, d.description].filter(Boolean).join('\n') }, fields: [{ name: 'Starts', value: `<t:${Math.floor((Date.now() + start) / 1000)}:f>` }, ...(d.location ? [{ name: 'Where', value: d.location }] : [])] });
        const warn = [postNote, d.remind && !post && !evs.settings(guild.id).channelId && !d.remindDm ? say(guild, 'event.cmdNeedRemindChannel') : ''].filter(Boolean).join('\n');
        return i.editReply(await this.view(i, d, good(say(guild, 'event.cmdPlanned', { name: e.name, time: duration(start), link: e.url, note: warn }))));
      } catch (err) { return fail(err.message); }
    }
    return false;
  },
};

const LENGTHS = [['1 hour', 1], ['4 hours', 4], ['8 hours', 8], ['24 hours', 24], ['3 days', 72], ['1 week', 168]];
const poll = {
  need: P.ManageMessages, needText: 'Manage Messages',
  async view(i, d, note) {
    const hours = d.hours || 24;
    return {
      embeds: [frame('Polls', BLUE, withNote(note, 'Press **New poll**, write the question and the choices (one per line, 2 to 6). Members vote with one click, Discord counts the votes and the poll closes by itself.'),
        [{ name: 'The next poll', value: `Open for: ${LENGTHS.find(l => l[1] === hours)[0]}\nPeople can pick: ${d.multiple ? 'more than one choice' : 'one choice'}\nPosted in: this channel` }])],
      components: [
        row(new StringSelectMenuBuilder().setCustomId('pnl:poll:len').setPlaceholder('How long it stays open').addOptions(LENGTHS.map(([label, value]) => ({ label, value: String(value), default: value === hours })))),
        row(button('pnl:poll:new', 'New poll', ButtonStyle.Success), button('pnl:poll:multi', `More than one choice: ${d.multiple ? 'yes' : 'no'}`)),
      ],
    };
  },
  async handle(i, action, arg, d) {
    const { guild } = i, reply = async (t) => show(i, await this.view(i, d, t));
    if (action === 'len') { d.hours = Number(i.values[0]); return reply(); }
    if (action === 'multi') { d.multiple = !d.multiple; return reply(); }
    if (action === 'new') return i.showModal(modal('pnl:poll:newm', 'New poll', input('question', 'The question', { required: true, max: 300 }), input('options', 'The choices, one per line (2 to 6)', { required: true, long: true, max: 400 })));
    if (action === 'newm') {
      await i.deferUpdate();
      const answers = textOf(i, 'options').split('\n').map(t => t.trim()).filter(Boolean).map(t => ({ text: t.slice(0, 55) }));
      const fail = async (t) => i.editReply(await this.view(i, d, bad(t)));
      if (answers.length < 2 || answers.length > 6) return fail('Write between 2 and 6 choices, one per line.');
      if (new Set(answers.map(a => a.text.toLowerCase())).size !== answers.length) return fail(say(guild, 'cmd.pollSame', { server: guild.name }));
      if (!i.channel?.permissionsFor?.(guild.members.me)?.has([P.SendMessages, P.ViewChannel])) return fail(say(guild, 'cmd.pollCannotPost', { server: guild.name }));
      try { await i.channel.send({ poll: { question: { text: textOf(i, 'question') }, answers, duration: d.hours || 24, allowMultiselect: !!d.multiple } }); }
      catch (err) { return fail(say(guild, 'cmd.pollFailed', { server: guild.name, error: err.message })); }
      require('./botLog').note(guild, 'useGiveaway', { user: i.user, member: i.member, channelId: i.channelId, title: 'Poll posted', message: { content: [`**${textOf(i, 'question')}**`, ...answers.map(a => `• ${a.text}`)].join('\n') }, fields: [{ name: 'Channel', value: `<#${i.channelId}>` }] });
      return i.editReply(await this.view(i, d, good('Poll posted in this channel.')));
    }
    return false;
  },
};

const sug = {
  need: P.ManageGuild, needText: 'Manage Server',
  async view(i, d, note) {
    const sg = require('./suggestions'), waiting = sg.settings(i.guild.id).review ? await sg.waitingCount(i.guild.id) : 0;
    return {
      embeds: [frame('Suggestions', BLUE, withNote(note, 'Press the decision you want to make, then write the suggestion number and, if you like, a reason. The reason is shown on the suggestion and sent to its author. You can also decide with the **Manage** button under each suggestion.'),
        [{ name: 'Decisions', value: sg.DECISIONS.map(k => `**${sg.STATUS[k].label}**`).join(' · ') }, ...(waiting ? [{ name: 'Waiting for review', value: `${waiting} in the review channel` }] : [])])],
      components: [row(...sg.DECISIONS.map(key => button(`pnl:sg:pick:${key}`, sg.STATUS[key].label, key === 'approved' || key === 'implemented' ? ButtonStyle.Success : key === 'denied' ? ButtonStyle.Danger : ButtonStyle.Secondary))),
        row(button('pnl:sg:pick:open', 'Reopen one', ButtonStyle.Primary))],
    };
  },
  async handle(i, action, arg) {
    const sg = require('./suggestions'), allowed = [...sg.DECISIONS, 'open'];
    if (action === 'pick') return allowed.includes(arg) ? i.showModal(modal(`pnl:sg:decide:${arg}`, `${arg === 'open' ? 'Reopen a suggestion' : `Mark a suggestion: ${sg.STATUS[arg].label}`}`, input('number', 'The suggestion number', { required: true, max: 8 }),
      ...(arg === 'duplicate' ? [input('dup', 'The number of the suggestion it repeats', { required: true, max: 8 })] : []), ...(arg === 'open' ? [] : [input('reason', 'Why (optional)', { long: true, max: 500 })]))) : false;
    if (action === 'decide' && allowed.includes(arg)) {
      const n = wholeNumber(textOf(i, 'number')), dup = arg === 'duplicate' ? wholeNumber(textOf(i, 'dup')) : null; await i.deferUpdate();
      const r = n ? await sg.decide(i.guild, n, arg, arg === 'open' ? null : textOf(i, 'reason') || null, i.user, { dupOf: dup }) : { ok: false, text: 'Write the suggestion number as a whole number.' };
      return i.editReply(await this.view(i, {}, r.ok ? good(r.text) : bad(r.text)));
    }
    return false;
  },
};

const FEATURES = { gw, bd, ev, poll, sg: sug, demo: require('./demoPanel'), stats: require('./statsPanel') };
const ACCESS = { gw: 'giveaway', ev: 'event', poll: 'poll', sg: 'suggestion' };   // the "Who can do what" name of each panel (src/access.js)
const allowed = (interaction, key) => !ACCESS[key] || require('./featureAccess').canInteraction(interaction, ACCESS[key]);
const denied = (interaction, key) => require('./featureAccess').why(interaction.guild.id, ACCESS[key]);
const COMMANDS = { giveaway: 'gw', birthday: 'bd', event: 'ev', poll: 'poll', suggestion: 'sg', demo: 'demo', stats: 'stats' };

/** /giveaway, /birthday, /event, /poll, /suggestion, /demo and /stats all just open their panel. */
async function open(interaction, feature) {
  const key = COMMANDS[feature], F = FEATURES[key], d = draftOf(key, interaction);
  if (!allowed(interaction, key)) return interaction.reply({ content: denied(interaction, key), flags: eph });
  return interaction.reply({ ...await F.view(interaction, d), flags: eph });
}

async function handle(interaction) {
  const id = String(interaction.customId || '');
  if (!id.startsWith('pnl:') || !interaction.guild) return false;
  const [, key, action, arg] = id.split(':'), F = FEATURES[key];
  if (!F) return false;
  if (!allowed(interaction, key)) { await interaction.reply({ content: denied(interaction, key), flags: eph }).catch(() => {}); return true; }
  if (await require('./pickGuard').refuse(interaction)) return true;
  const d = draftOf(key, interaction);
  const done = await F.handle(interaction, action, arg, d);
  if (done === false && !interaction.replied && !interaction.deferred) await interaction.reply({ content: 'That button is no longer available. Use the command again.', flags: eph }).catch(() => {});
  return true;
}

module.exports = { open, handle, FEATURES, COMMANDS };
