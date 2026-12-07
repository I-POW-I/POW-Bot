/**
 * /setup > Community tools: one hub and a page for each tool.
 *   suggest   channel, on/off, threads, DM to the author          (engine: src/suggestions.js)
 *   replies   custom commands and keyword replies                  (src/customReplies.js)
 *   autopost  scheduled announcements                              (src/autoposts.js)
 *   statchan  stat channels                                        (src/statChannels.js)
 *   events    where event reminders go                             (src/serverEvents.js)
 * Giveaways have no page: /giveaway does everything. customIds: setup:<page>[:<action>[:<arg>]]
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const kit = require('./setupKit');
const sg = require('./suggestions');
const cr = require('./customReplies');
const ap = require('./autoposts');
const sc = require('./statChannels');
const se = require('./serverEvents');
const gw = require('./giveaways');
const timezone = require('./timezone');
const { setGuildConfig, getGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');

const { BLUE, chan, onOff, noteBad, noteGood, backButton, channelSelect, respond } = kit;
const PAGES = ['community', 'suggest', 'replies', 'autopost', 'statchan', 'events'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const input = (id, label, style, value, max, placeholder, required = true) => row(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max).setPlaceholder(placeholder).setValue(String(value || '').slice(0, max)));
const embedOf = (title, desc) => new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Community tools' }).setTitle(title).setDescription(desc.filter(v => v != null).join('\n'));
const back = row(backButton('community', 'Back to community tools'));

// ── Hub ───────────────────────────────────────────────────────────────────────

async function viewCommunity(guild, user, note) {
  const s = sg.settings(guild.id), r = cr.settings(guild.id), posts = await ap.all(guild.id), replies = await cr.all(guild.id), running = await gw.list(guild.id), stats = sc.list(guild.id), ev = se.settings(guild.id);
  const embed = embedOf('Community tools', [note, 'Pick a tool to set it up.', '',
    `🎁 **Giveaways:** ${running.length} running · run \`/giveaway\` (no setup needed)`,
    `💡 **Suggestions:** ${s.on && s.channelId ? `on in ${chan(s.channelId)}` : 'off'}`,
    `💬 **Custom replies:** ${r.on ? `on · ${replies.length} saved` : 'off'}`,
    `📣 **Scheduled posts:** ${posts.length} saved${posts.some(p => p.paused) ? ` (${posts.filter(p => p.paused).length} paused)` : ''}`,
    `📊 **Stat channels:** ${stats.length} of ${require('./limits').of(guild.id, 'statChannels')}`,
    `📅 **Events:** reminders ${ev.channelId ? `go to ${chan(ev.channelId)}` : 'have no channel yet'} · run \`/event\``]);
  return { embeds: [embed], components: [row(new StringSelectMenuBuilder().setCustomId('setup:community:go').setPlaceholder('Set up a tool').addOptions(
    { label: 'Suggestions', value: 'suggest', emoji: '💡', description: 'A channel where members post ideas and vote' }, { label: 'Custom replies', value: 'replies', emoji: '💬', description: 'Your own commands and keyword replies' },
    { label: 'Scheduled posts', value: 'autopost', emoji: '📣', description: 'Announcements once, daily, weekly or monthly' }, { label: 'Stat channels', value: 'statchan', emoji: '📊', description: 'Channels that show member counts and more' },
    { label: 'Events', value: 'events', emoji: '📅', description: 'Where event reminders are posted' })), row(backButton('home', 'Back to setup'))] };
}

// ── Suggestions ───────────────────────────────────────────────────────────────

function viewSuggest(guild, user, note) {
  const s = sg.settings(guild.id);
  return { embeds: [embedOf('Suggestions', [note, 'Members post ideas with `/suggest`. Everyone votes with two buttons, and staff decide with `/suggestion` (approved, denied, considered, implemented).', '',
    `**Channel:** ${chan(s.channelId)} · ${onOff(s.on)}`, `**Discussion thread on each one:** ${onOff(s.threads)}`, `**Tell the author when staff decide:** ${onOff(s.dm)}`])],
  components: [channelSelect('setup:suggest:chn', 'Which channel for suggestions?', s.channelId), row(button('setup:suggest:tg', s.on ? 'Suggestions on' : 'Suggestions off', s.on ? ButtonStyle.Success : ButtonStyle.Secondary, !s.channelId), button('setup:suggest:th', `Threads: ${onOff(s.threads)}`), button('setup:suggest:dm', `Tell author: ${onOff(s.dm)}`)), back] };
}

// ── Custom replies ────────────────────────────────────────────────────────────

async function viewReplies(guild, user, note, selected = null) {
  const s = cr.settings(guild.id), rows = await cr.all(guild.id), sel = rows.find(r => String(r.id) === String(selected)) || null;
  const comps = [];
  if (rows.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('setup:replies:sel').setPlaceholder('Pick one to change or remove').addOptions(rows.slice(0, 25).map(r => ({ label: `${cr.KINDS[r.kind]}: ${r.trigger}`.slice(0, 100), value: String(r.id), description: r.reply.slice(0, 90), default: sel?.id === r.id })))));
  if (sel) {
    comps.push(row(new RoleSelectMenuBuilder().setCustomId(`setup:replies:rl:${sel.id}`).setPlaceholder('Only these roles may use it (none = everyone)').setMinValues(0).setMaxValues(10)));
    comps.push(row(new ChannelSelectMenuBuilder().setCustomId(`setup:replies:ch:${sel.id}`).setPlaceholder('Only in these channels (none = everywhere)').setMinValues(0).setMaxValues(10).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)));
  }
  comps.push(row(button('setup:replies:tg', s.on ? 'Replies on' : 'Replies off', s.on ? ButtonStyle.Success : ButtonStyle.Secondary), button('setup:replies:add', 'Add one', ButtonStyle.Primary, rows.length >= cr.MAX), button('setup:replies:pfx', `Prefix: ${s.prefix}`), button(`setup:replies:del:${sel?.id || 0}`, 'Remove it', ButtonStyle.Danger, !sel), backButton('community', 'Back')));
  const lines = rows.slice(0, 15).map(r => `${r.kind === 'command' ? `\`${s.prefix}${r.trigger}\`` : `*${r.trigger}*`} · ${Number(r.uses)} uses${r.role_ids || r.channel_ids ? ' · limited' : ''}`);
  return { embeds: [embedOf('Custom replies', [note, `**Commands** are used with \`${s.prefix}name\` or \`/reply name\`. **Keywords** answer when someone writes the word or phrase. Placeholders: \`{user}\` \`{mention}\` \`{server}\` \`{channel}\` \`{members}\`.`, '', `**Replies:** ${onOff(s.on)} · ${rows.length} of ${cr.MAX}`, ...(lines.length ? ['', ...lines] : [])])], components: comps };
}
/** Ready-made replies to start from. The admin changes anything, or starts from a blank one. */
const REPLY_TEMPLATES = {
  rules:   { label: 'A rules command',  kind: 'command', trigger: 'rules', reply: 'Hi {user}! The rules are in the rules channel. Be kind and have fun in {server}.' },
  invite:  { label: 'An invite command', kind: 'command', trigger: 'invite', reply: 'Want to bring a friend to {server}? Ask a staff member for an invite link.' },
  hello:   { label: 'Greet a hello',    kind: 'keyword', trigger: 'hello everyone', reply: 'Hey {mention}, welcome to {server}!' },
  help:    { label: 'Answer "help"',    kind: 'keyword', trigger: 'need help', reply: 'Hi {mention}! Ask your question here and someone will help when they can. You can also mention a moderator.' },
};
const addReplyModal = (t = {}) => new ModalBuilder().setCustomId('setup:replies:addm').setTitle('Add a custom reply').addComponents(
  input('kind', 'Type: command or keyword', TextInputStyle.Short, t.kind || 'command', 7, 'command'), input('trigger', 'The word or phrase', TextInputStyle.Short, t.trigger || '', 50, 'rules'),
  input('reply', 'The reply', TextInputStyle.Paragraph, t.reply || '', 1800, 'Be kind, {user}. Rules are in #rules.'), input('title', 'Embed title (blank = plain text)', TextInputStyle.Short, '', 200, '', false), input('cooldown', 'Cooldown in seconds', TextInputStyle.Short, '5', 4, '5'));

// ── Scheduled posts ───────────────────────────────────────────────────────────

const when = (ms) => `<t:${Math.floor(ms / 1000)}:f>`;
async function viewAutopost(guild, user, note, selected = null) {
  const rows = await ap.all(guild.id), sel = rows.find(r => String(r.id) === String(selected)) || null, c = getGuildConfig(guild.id), zone = timezone.zoneOf(guild.id);
  const comps = [channelSelect('setup:autopost:chn', 'Channel for new posts', c.autopostChannelId || null)];
  if (rows.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('setup:autopost:sel').setPlaceholder('Pick one to preview, post or remove').addOptions(rows.slice(0, 25).map(r => ({ label: `${r.name}${r.paused ? ' (paused)' : ''}`.slice(0, 100), value: String(r.id), description: `${ap.KINDS[r.kind]}, next ${r.next_at ? new Date(Number(r.next_at)).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'never'}`.slice(0, 100), default: sel?.id === r.id })))));
  const id = sel?.id || 0;
  comps.push(row(button('setup:autopost:add', 'New post', ButtonStyle.Primary, !c.autopostChannelId || rows.length >= require('./limits').of(guild.id, 'scheduledPosts')), button(`setup:autopost:pv:${id}`, 'Preview', ButtonStyle.Secondary, !sel), button(`setup:autopost:now:${id}`, 'Post now', ButtonStyle.Success, !sel), button(`setup:autopost:pz:${id}`, sel?.paused ? 'Resume' : 'Pause', ButtonStyle.Secondary, !sel), button(`setup:autopost:del:${id}`, 'Remove', ButtonStyle.Danger, !sel)));
  comps.push(back);
  return { embeds: [embedOf('Scheduled posts', [note, 'Posts that go out by themselves. Times are in the server\'s time zone (' + zone + ', change it in /setup > Display).', `Placeholders: \`{server}\` \`{members}\`. Up to ${require('./limits').of(guild.id, 'scheduledPosts')} posts.`, '', `**New posts go to:** ${chan(c.autopostChannelId)}`, ...rows.slice(0, 10).map(r => `**${r.name}** · ${ap.KINDS[r.kind]}${r.paused ? ' · paused' : r.next_at ? ` · next ${when(Number(r.next_at))}` : ''} · ${chan(r.channel_id)}`)])], components: comps };
}
/** Ready-made posts to start from. The admin changes anything, or starts from a blank one. */
const POST_TEMPLATES = {
  rules:     { label: 'Rules reminder',  name: 'Rules reminder', content: '📜 A quick reminder: please read the rules and be kind to each other. Thank you!', when: 'weekly mon 18:00' },
  event:     { label: 'Weekly event',    name: 'Weekly event', content: '🎉 Our weekly event is coming up. Check the events tab for the time. Hope to see you there!', when: 'weekly fri 17:00' },
  hello:     { label: 'Say hello',       name: 'Say hello', content: '👋 New here? Say hello in chat. We are glad you joined {server}!', when: 'weekly sun 12:00' },
  milestone: { label: 'Member count',    name: 'Member count', content: '🎈 {server} now has {members} members. Thank you all for being here!', when: 'monthly 1 09:00' },
};
const addPostModal = (t = {}) => new ModalBuilder().setCustomId('setup:autopost:addm').setTitle('New scheduled post').addComponents(
  input('name', 'A name for you to find it by', TextInputStyle.Short, t.name || '', 60, 'Weekly rules reminder'), input('content', 'Message (blank if you only want an embed)', TextInputStyle.Paragraph, t.content || '', 2000, 'Hello everyone!', false),
  input('etitle', 'Embed title (optional)', TextInputStyle.Short, '', 256, '', false), input('etext', 'Embed text (optional)', TextInputStyle.Paragraph, '', 3000, '', false),
  input('when', 'When', TextInputStyle.Short, t.when || 'weekly mon 18:00', 40, 'daily 09:00 · weekly mon 18:00 · monthly 15 09:00 · once 2026-12-25 09:00'));

const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** "weekly mon 18:00" → fields for autoposts.create, or { error }. */
function parseWhen(text, guildId) {
  const t = String(text).trim().toLowerCase().split(/\s+/), kind = t[0], time = t[t.length - 1], m = /^(\d{1,2}):(\d{2})$/.exec(time || '');
  if (!ap.KINDS[kind] || !m || +m[1] > 23 || +m[2] > 59) return { error: 'Write it like `daily 09:00`, `weekly mon 18:00`, `monthly 15 09:00` or `once 2026-12-25 09:00`.' };
  const out = { kind, timeMin: +m[1] * 60 + +m[2] };
  if (kind === 'weekly') { const d = DAY_NAMES.indexOf((t[1] || '').slice(0, 3)); if (d < 0) return { error: 'For weekly, give the day: `weekly mon 18:00`.' }; out.weekday = d; }
  if (kind === 'monthly') { const d = Number(t[1]); if (!Number.isInteger(d) || d < 1 || d > 28) return { error: 'For monthly, give a day from 1 to 28: `monthly 15 09:00`.' }; out.monthday = d; }
  if (kind === 'once') {
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t[1] || ''); if (!dm) return { error: 'For once, give a date: `once 2026-12-25 09:00`.' };
    const zone = timezone.zoneOf(guildId), guess = Date.UTC(+dm[1], +dm[2] - 1, +dm[3], 0, out.timeMin); out.onceAt = guess - timezone.offsetMs(zone, guess - timezone.offsetMs(zone, guess));
  }
  return out;
}

// ── Stat channels ─────────────────────────────────────────────────────────────

const renameNote = (res) => res === 'gone' ? noteBad('That channel was deleted in Discord, so I took it off the list. Add a new stat channel to start again.') : res === 'waiting' ? noteGood('Saved. Discord only lets a channel be renamed twice every 10 minutes, so the new name appears by itself within a few minutes.') : res === 'failed' ? noteBad('Saved, but I could not rename the channel. Check that I have **Manage Channels** on it. I will keep trying.') : noteGood('Saved.');
function viewStatchan(guild, user, note, selected = null) {
  const rows = sc.list(guild.id), sel = rows.find(r => r.id === selected) || null;
  const comps = [row(new StringSelectMenuBuilder().setCustomId('setup:statchan:add').setPlaceholder(rows.length >= require('./limits').of(guild.id, 'statChannels') ? 'The limit is reached' : 'Add a stat channel').setDisabled(rows.length >= sc.MAX).addOptions(Object.entries(sc.STATS).map(([value, s]) => ({ label: s.label, value, description: `Makes a locked voice channel: "${s.template}"${value === 'online' ? ' (needs the Presence intent)' : ''}` }))))];
  if (rows.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('setup:statchan:sel').setPlaceholder('Pick one to reword or remove').addOptions(rows.map(r => ({ label: `${sc.STATS[r.stat].label}: ${guild.channels.cache.get(r.id)?.name || 'missing'}`.slice(0, 100), value: r.id, default: r.id === selected })))));
  if (sel) comps.push(row(new StringSelectMenuBuilder().setCustomId(`setup:statchan:sty:${sel.id}`).setPlaceholder('Pick a ready-made look…').addOptions(Object.entries(sc.STYLES).map(([value, st]) => ({ label: st.label, value, description: st.make(sc.STATS[sel.stat]).replace('{count}', '1,204'), default: !sel.template && (sel.style || 'plain') === value })))));
  comps.push(row(button(`setup:statchan:txt:${sel?.id || 0}`, 'Write my own wording', ButtonStyle.Secondary, !sel), button(`setup:statchan:rst:${sel?.id || 0}`, 'Back to the look', ButtonStyle.Secondary, !sel?.template), button(`setup:statchan:del:${sel?.id || 0}`, 'Remove it', ButtonStyle.Danger, !sel), backButton('community', 'Back')));
  return { embeds: [embedOf('Stat channels', [note, 'Voice channels whose name shows a number. Nobody can join them. The name updates about every 10 minutes (a Discord limit).', 'Wording uses `{count}` for the number, like `Members: {count}`.', '', ...(rows.length ? rows.map(r => { const now = sc.nameFor(r, guild), cur = guild.channels.cache.get(r.id)?.name; return `${sc.STATS[r.stat].label}: <#${r.id}> → ${now}${cur && cur !== now ? ' _(not renamed yet)_' : ''}`; }) : ['None yet.'])])], components: comps };
}

// ── Events ────────────────────────────────────────────────────────────────────

function viewEvents(guild, user, note) {
  const ev = se.settings(guild.id), n = Object.keys(se.plans(guild.id)).length;
  return { embeds: [embedOf('Events', [note, 'Plan events with `/event` (voice, stage or somewhere else). People press **Interested** on the event to RSVP. The bot can remind them before the start and make the next one when it repeats.', '', `**Reminders go to:** ${chan(ev.channelId)}`, `**Planned with the bot:** ${n} of ${se.MAX}`])],
    components: [channelSelect('setup:events:chn', 'Channel for event reminders', ev.channelId), row(button('setup:events:clr', 'No reminders channel', ButtonStyle.Secondary, !ev.channelId)), back] };
}

const VIEWS = { community: viewCommunity, suggest: viewSuggest, replies: viewReplies, autopost: viewAutopost, statchan: viewStatchan, events: viewEvents };

// ── Actions ───────────────────────────────────────────────────────────────────

async function handle(interaction, { guild, by, page, action, arg }) {
  const done = (what) => audit({ action: `Setup: ${page}, ${what}`, actor: by, guild });
  const view = async (note, selected = null) => respond(interaction, await VIEWS[page](guild, by, note, selected));
  const text = (id) => interaction.fields.getTextInputValue(id).trim();
  const patch = (o) => setGuildConfig(guild.id, o);
  if (page === 'community') { if (action === 'go') { await interaction.deferUpdate(); return respond(interaction, await VIEWS[interaction.values[0]](guild, by)); } return view(); }
  if (!action) return view();

  if (page === 'suggest') {
    await interaction.deferUpdate(); const s = sg.settings(guild.id);
    if (action === 'chn') { const ch = interaction.channels.first(), missing = kit.missingIn(ch, guild, kit.POST_PERMS); if (missing.length) return view(noteBad(`I can't post in ${ch}: missing **${missing.join(', ')}**.`)); patch({ suggestChannelId: ch.id, suggestOn: true }); }
    else if (action === 'tg') patch({ suggestOn: !s.on }); else if (action === 'th') patch({ suggestThreads: !s.threads }); else if (action === 'dm') patch({ suggestDm: !s.dm }); else return false;
    done(action); return view(noteGood('Saved.'));
  }

  if (page === 'replies') {
    if (action === 'add') return respond(interaction, { embeds: [embedOf('Add a custom reply', ['Start from a ready-made reply and change anything, or write your own from scratch.'])], components: [row(new StringSelectMenuBuilder().setCustomId('setup:replies:tpl').setPlaceholder('Start from a ready-made reply…').addOptions(Object.entries(REPLY_TEMPLATES).map(([value, t]) => ({ label: t.label, value, description: `${t.kind}: ${t.trigger}`.slice(0, 100) })))), row(button('setup:replies:own', 'Write my own', ButtonStyle.Primary), backButton('replies', 'Back'))] }), true;
    if (action === 'tpl') return interaction.showModal(addReplyModal(REPLY_TEMPLATES[interaction.values[0]])), true;
    if (action === 'own') return interaction.showModal(addReplyModal()), true;
    if (action === 'pfx') return interaction.showModal(new ModalBuilder().setCustomId('setup:replies:pfxm').setTitle('Command prefix').addComponents(input('prefix', 'Prefix (1 to 3 characters)', TextInputStyle.Short, cr.settings(guild.id).prefix, 3, '!'))), true;
    if (action === 'addm') {
      try { const r = await cr.add({ guildId: guild.id, kind: text('kind').toLowerCase(), trigger: text('trigger'), reply: text('reply'), embedTitle: text('title') || null, cooldown: Number(text('cooldown')) || 0, by: by.id }); done('added'); return view(noteGood(`Added **${r.trigger}**.`), r.id); }
      catch (err) { return view(noteBad(err.message)); }
    }
    if (action === 'pfxm') { const p = text('prefix'); if (!p || /\s/.test(p)) return view(noteBad('The prefix cannot be empty or have spaces.')); patch({ replyPrefix: p }); done('prefix'); return view(noteGood('Saved.')); }
    await interaction.deferUpdate();
    if (action === 'sel') return view(null, interaction.values[0]);
    if (action === 'tg') { patch({ repliesOn: !cr.settings(guild.id).on }); done('toggle'); return view(); }
    if (action === 'del') { await cr.remove(guild.id, Number(arg)); done('removed'); return view(noteGood('Removed.')); }
    if (action === 'rl' || action === 'ch') {
      const r = await cr.get(Number(arg)); if (!r || r.guild_id !== guild.id) return view(noteBad('That one is gone.'));
      const roles = action === 'rl' ? [...interaction.values] : String(r.role_ids || '').split(',').filter(Boolean), channels = action === 'ch' ? [...interaction.values] : String(r.channel_ids || '').split(',').filter(Boolean);
      await cr.limit(guild.id, r.id, { roles, channels }); done('limits'); return view(noteGood('Saved.'), r.id);
    }
    return false;
  }

  if (page === 'autopost') {
    if (action === 'add') return respond(interaction, { embeds: [embedOf('New scheduled post', ['Start from a ready-made post and change anything, or write your own from scratch.'])], components: [row(new StringSelectMenuBuilder().setCustomId('setup:autopost:tpl').setPlaceholder('Start from a ready-made post…').addOptions(Object.entries(POST_TEMPLATES).map(([value, t]) => ({ label: t.label, value, description: t.content.slice(0, 100) })))), row(button('setup:autopost:own', 'Write my own', ButtonStyle.Primary), backButton('autopost', 'Back'))] }), true;
    if (action === 'tpl') return interaction.showModal(addPostModal(POST_TEMPLATES[interaction.values[0]])), true;
    if (action === 'own') return interaction.showModal(addPostModal()), true;
    if (action === 'addm') {
      const w = parseWhen(text('when'), guild.id); if (w.error) return view(noteBad(w.error));
      try { const p = await ap.create({ guildId: guild.id, channelId: getGuildConfig(guild.id).autopostChannelId, name: text('name'), content: text('content'), embedTitle: text('etitle'), embedText: text('etext'), by: by.id, ...w }); done('added'); return view(noteGood(`Saved. Next: ${when(Number(p.next_at))}.`), p.id); }
      catch (err) { return view(noteBad(err.message)); }
    }
    if (['pv', 'now'].includes(action)) {
      const p = await ap.get(Number(arg)); if (!p || p.guild_id !== guild.id) { await interaction.deferUpdate(); return view(noteBad('That one is gone.')); }
      if (action === 'pv') { await interaction.reply({ ...ap.payload(p, guild), allowedMentions: { parse: [] }, flags: kit.ephemeral }); return true; }
      await interaction.deferUpdate(); try { const ch = await ap.send(guild, p); done('posted now'); return view(noteGood(`Posted in ${ch}.`), p.id); } catch (err) { return view(noteBad(`Could not post: ${err.message}.`), p.id); }
    }
    await interaction.deferUpdate();
    if (action === 'chn') { const ch = interaction.channels.first(), missing = kit.missingIn(ch, guild, kit.POST_PERMS); if (missing.length) return view(noteBad(`I can't post in ${ch}: missing **${missing.join(', ')}**.`)); patch({ autopostChannelId: ch.id }); return view(noteGood(`New posts go to ${ch}.`)); }
    if (action === 'sel') return view(null, interaction.values[0]);
    if (action === 'pz') { const p = await ap.get(Number(arg)); if (p && p.guild_id === guild.id) { await ap.setPaused(guild.id, p.id, !p.paused); done('pause'); } return view(null, arg); }
    if (action === 'del') { await ap.remove(guild.id, Number(arg)); done('removed'); return view(noteGood('Removed.')); }
    return false;
  }

  if (page === 'statchan') {
    if (action === 'txt') { const r = sc.list(guild.id).find(x => x.id === arg); if (!r) return view(noteBad('That one is gone.')); return interaction.showModal(new ModalBuilder().setCustomId(`setup:statchan:txtm:${arg}`).setTitle('Stat channel wording').addComponents(input('template', 'Wording, with {count} for the number', TextInputStyle.Short, sc.templateOf(r), 90, 'Members: {count}'))), true; }
    if (action === 'sty' || action === 'rst') { await interaction.deferUpdate(); const style = action === 'sty' ? interaction.values[0] : null; if (action === 'sty' && !sc.STYLES[style]) return view(null, arg); const rows = sc.list(guild.id).map(r => r.id === arg ? { ...r, template: null, ...(style ? { style } : {}), at: 0 } : r); setGuildConfig(guild.id, { statChannels: rows }); const res = await sc.refresh(guild, rows.find(r => r.id === arg), true); done(action === 'sty' ? 'look' : 'look reset'); return view(renameNote(res), arg); }
    if (action === 'txtm') { const t = text('template'); if (!/\{count\}/i.test(t)) return view(noteBad('The wording needs `{count}` where the number goes.'), arg); const rows = sc.list(guild.id).map(r => r.id === arg ? { ...r, template: t, at: 0 } : r); setGuildConfig(guild.id, { statChannels: rows }); const g = rows.find(r => r.id === arg), res = await sc.refresh(guild, g, true); done('wording'); return view(renameNote(res), arg); }
    await interaction.deferUpdate();
    if (action === 'add') { try { const ch = await sc.add(guild, interaction.values[0]); done('added'); return view(noteGood(`Made ${ch}.`), ch.id); } catch (err) { return view(noteBad(err.message)); } }
    if (action === 'sel') return view(null, interaction.values[0]);
    if (action === 'del') { sc.remove(guild.id, arg); done('removed'); return view(noteGood('Removed from the list. The channel itself is still there, delete it if you like.')); }
    return false;
  }

  if (page === 'events') {
    await interaction.deferUpdate();
    if (action === 'chn') { const ch = interaction.channels.first(), missing = kit.missingIn(ch, guild, kit.POST_PERMS); if (missing.length) return view(noteBad(`I can't post in ${ch}: missing **${missing.join(', ')}**.`)); patch({ eventsChannelId: ch.id }); }
    else if (action === 'clr') patch({ eventsChannelId: null }); else return false;
    done(action); return view(noteGood('Saved.'));
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS, parseWhen };
