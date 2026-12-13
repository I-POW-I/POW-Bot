/**
 * /setup > Community tools: one hub and a page for each tool.
 *   suggest   channel, voting, limits, look, review and decision channels   (engine: src/suggestions.js; sub-pages: rules, look, staff)
 *   replies   custom commands and keyword replies                  (src/customReplies.js)
 *   autopost  scheduled announcements                              (src/autoposts.js)
 *   statchan  stat channels                                        (src/statChannels.js)
 *   events    where event posts and reminders go, RSVP post default  (src/serverEvents.js)
 * Giveaways have no page: /giveaway does everything. customIds: setup:<page>[:<action>[:<arg>]]
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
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

const { chan, onOff, noteBad, noteGood, backButton, channelSelect, respond, screen, bar } = kit;
const PAGES = ['community', 'suggest', 'replies', 'autopost', 'statchan', 'events'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const input = (id, label, style, value, max, placeholder, required = true) => row(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max).setPlaceholder(placeholder).setValue(String(value || '').slice(0, max)));
const embedOf = (title, desc, section = null, state = null) => screen({ section: section || title, title, state, intro: desc.filter(v => v != null).join('\n') });

async function viewCommunity(guild, user, note) {
  const s = sg.settings(guild.id), r = cr.settings(guild.id), posts = await ap.all(guild.id), replies = await cr.all(guild.id), running = await gw.list(guild.id), stats = sc.list(guild.id), ev = se.settings(guild.id);
  const fresh = !(s.on && s.channelId) && !r.on && !posts.length && !stats.length && !ev.channelId;
  const embed = screen({
    section: 'Community tools', title: 'Community tools', state: null, note: fresh ? 'New here? Suggestions is the quickest to start: pick a channel and members can post ideas and vote. The rest can wait until you want them.' : note,
    intro: 'Pick a tool to set up.',
    fields: [
      ['Giveaways', `${running.length} running · run /giveaway (no setup needed)`],
      ['Suggestions', s.on && s.channelId ? `On in ${chan(s.channelId)}` : 'Off'],
      ['Custom replies', r.on ? `On · ${replies.length} saved` : 'Off'],
      ['Scheduled posts', `${posts.length} saved${posts.some(p => p.paused) ? ` (${posts.filter(p => p.paused).length} paused)` : ''}`],
      ['Stat channels', `${stats.length} of ${require('./limits').of(guild.id, 'statChannels')}`],
      ['Events', `Reminders ${ev.channelId ? `go to ${chan(ev.channelId)}` : 'have no channel yet'} · run /event`],
    ],
  });
  return { embeds: [embed], components: [row(new StringSelectMenuBuilder().setCustomId('setup:community:go').setPlaceholder('Set up a tool').addOptions(
    { label: 'Suggestions', value: 'suggest', emoji: '💡', description: 'A channel where members post ideas and vote' }, { label: 'Custom replies', value: 'replies', emoji: '💬', description: 'Your own commands and keyword replies' },
    { label: 'Scheduled posts', value: 'autopost', emoji: '📣', description: 'Announcements once, daily, weekly or monthly' }, { label: 'Stat channels', value: 'statchan', emoji: '📊', description: 'Channels that show member counts and more' },
    { label: 'Events', value: 'events', emoji: '📅', description: 'Where event reminders are posted' })), bar({ help: 'community', back: ['home', 'Back to setup'] })] };
}

const optChannelSelect = (id, placeholder, current) => {
  const m = new ChannelSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(0).setMaxValues(1);
  if (current) m.setDefaultChannels(current);
  return row(m);
};
const optRoleSelect = (id, placeholder, current) => kit.roleSelect(id, placeholder, current, true);
const roleOf = (id) => id ? `<@&${id}>` : '*not set*';
/** Which sub-page of Suggestions each action belongs to, so the page stays where the person was. */
const SUGGEST_SUB = { rl: 'rules', vrl: 'rules', lim: 'rules', limm: 'rules', aut: 'rules', autm: 'rules', anon: 'rules', btn: 'look', btnm: 'look', col: 'look', colm: 'look', cnt: 'look', hide: 'look', rvch: 'staff', rvon: 'staff', dch: 'staff', prl: 'staff' };

async function viewSuggest(guild, user, note, sub = null) {
  const s = sg.settings(guild.id), backToSuggest = backButton('suggest', 'Back to suggestions');
  if (sub === 'rules') return { embeds: [embedOf('Suggestions: rules and limits', [note, 'Who can post and vote, and how often.', '',
    `**Who may post:** ${s.roleId ? roleOf(s.roleId) : 'everyone'}`, `**Who may vote:** ${s.voteRoleId ? roleOf(s.voteRoleId) : 'everyone'}`,
    `**Wait between suggestions:** ${s.cooldown ? `${s.cooldown} minute${s.cooldown === 1 ? '' : 's'}` : 'none'}`, `**Most waiting at once, per member:** ${s.maxOpen || 'no limit'}`,
    `**Approve by itself at:** ${s.autoUp ? `${s.autoUp} votes for` : 'off'}`, `**Deny by itself at:** ${s.autoDown && s.votes === 'both' ? `${s.autoDown} votes against` : 'off'}${s.votes === 'up' && s.autoDown ? ' (needs down votes on)' : ''}`,
    `**Anonymous suggestions:** ${onOff(s.anon)} (staff can still see who wrote them)`])],
  components: [optRoleSelect('setup:suggest:rl', 'Only this role may post (leave empty for everyone)', s.roleId), optRoleSelect('setup:suggest:vrl', 'Only this role may vote (leave empty for everyone)', s.voteRoleId),
    row(button('setup:suggest:lim', 'Waiting time and limit…'), button('setup:suggest:aut', 'Auto approve / deny…'), button('setup:suggest:anon', `${s.anon ? 'Turn off' : 'Turn on'} anonymous`, s.anon ? ButtonStyle.Secondary : ButtonStyle.Success)), row(backToSuggest)] };
  if (sub === 'look') {
    const sample = { id: 12, guild_id: guild.id, title: 'Movie night channel', text: 'A place to plan movie nights and vote on what to watch.', status: 'open', author_id: user.id, anon: 0, created_at: Date.now() }, votes = { up: 5, down: 2 };
    const preview = sg.rows(sample, votes, s).map(r => { r.components.forEach(c => c.setDisabled(true)); return r; });
    return { embeds: [embedOf('Suggestions: look', [note, 'This is how a suggestion will look (the buttons below the preview do not work).']), await sg.embed(sample, votes, s)],
      components: [...preview, row(button('setup:suggest:btn', 'Button wording…'), button('setup:suggest:col', s.colour != null ? 'Colour…' : 'Colour (default)…'), button('setup:suggest:cnt', `${s.counts ? 'Turn off' : 'Turn on'} counts on buttons`), button('setup:suggest:hide', `${s.hide ? 'Turn off' : 'Turn on'} hide counts until decided`)), row(backToSuggest)] };
  }
  if (sub === 'staff') return { embeds: [embedOf('Suggestions: staff and channels', [note, 'With **Staff look first** on, every suggestion goes to a staff channel and is only posted once someone presses **Post it**. Staff can **Reject** it with a reason.', '',
    `**Staff look first:** ${s.review ? 'on' : s.reviewChannelId ? 'off' : 'off. Pick a review channel first.'}`, `**Review channel:** ${chan(s.reviewChannelId)}`, `**Decisions are also posted in:** ${chan(s.decisionChannelId)}`, `**Role pinged on a new suggestion:** ${roleOf(s.pingRoleId)}`])],
  components: [optChannelSelect('setup:suggest:rvch', 'Staff review channel (keep it private to staff)', s.reviewChannelId), optChannelSelect('setup:suggest:dch', 'Also post decisions in this channel', s.decisionChannelId), optRoleSelect('setup:suggest:prl', 'Role to ping on a new suggestion', s.pingRoleId),
    row(button('setup:suggest:rvon', s.review ? 'Turn off staff look first' : 'Turn on staff look first', s.review ? ButtonStyle.Secondary : ButtonStyle.Success, !s.reviewChannelId), backToSuggest)] };
  return { embeds: [screen({ section: 'Suggestions', title: 'Suggestions', state: !s.on ? 'off' : (s.channelId ? 'on' : 'setup'), note,
    intro: 'Members post ideas with /suggest new and everyone votes with the buttons. Staff decide with the Manage button on each post (or /suggestion).',
    fields: [['Channel', chan(s.channelId)], ['Votes', s.votes === 'both' ? 'Up and down' : 'Upvote only'], ['Discussion thread on each one', onOff(s.threads)], ['Tell the author when staff decide', onOff(s.dm)], ['Staff look first', onOff(s.review)], ['Decisions channel', chan(s.decisionChannelId)]] })],
  components: [channelSelect('setup:suggest:chn', 'Which channel for suggestions?', s.channelId),
    row(button('setup:suggest:th', `${s.threads ? 'Turn off' : 'Turn on'} threads`), button('setup:suggest:dm', `${s.dm ? 'Turn off' : 'Turn on'} tell author`), button('setup:suggest:vt', s.votes === 'both' ? 'Votes: up and down' : 'Votes: up only')),
    row(button('setup:suggest:pg:rules', 'Rules and limits…'), button('setup:suggest:pg:look', 'Look…'), button('setup:suggest:pg:staff', 'Staff and channels…')),
    bar({ toggle: { id: 'setup:suggest:tg', on: s.on }, help: 'suggest', back: ['home', 'Back to setup'] })] };
}

async function viewReplies(guild, user, note, selected = null) {
  const s = cr.settings(guild.id), rows = await cr.all(guild.id), sel = rows.find(r => String(r.id) === String(selected)) || null;
  const comps = [];
  if (rows.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('setup:replies:sel').setPlaceholder('Pick one to change or remove').addOptions(rows.slice(0, 25).map(r => ({ label: `${cr.KINDS[r.kind]}: ${r.trigger}`.slice(0, 100), value: String(r.id), description: r.reply.slice(0, 90), default: sel?.id === r.id })))));
  if (sel) {
    const roleMenu = new RoleSelectMenuBuilder().setCustomId(`setup:replies:rl:${sel.id}`).setPlaceholder('Only these roles may use it (none = everyone)').setMinValues(0).setMaxValues(10);
    const chMenu = new ChannelSelectMenuBuilder().setCustomId(`setup:replies:ch:${sel.id}`).setPlaceholder('Only in these channels (none = everywhere)').setMinValues(0).setMaxValues(10).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);
    const roleIds = String(sel.role_ids || '').split(',').filter(id => guild.roles.cache.has(id)), chanIds = String(sel.channel_ids || '').split(',').filter(id => guild.channels.cache.has(id));
    if (roleIds.length) roleMenu.setDefaultRoles(...roleIds.slice(0, 10));
    if (chanIds.length) chMenu.setDefaultChannels(...chanIds.slice(0, 10));
    comps.push(row(roleMenu), row(chMenu));
  }
  comps.push(row(button('setup:replies:add', 'Add one', ButtonStyle.Primary, rows.length >= cr.MAX), button('setup:replies:pfx', `Prefix: ${s.prefix}`), button(`setup:replies:del:${sel?.id || 0}`, 'Remove it', ButtonStyle.Danger, !sel)));
  comps.push(bar({ toggle: { id: 'setup:replies:tg', on: s.on }, help: 'replies', back: ['community', 'Back to community'] }));
  const lines = rows.slice(0, 15).map(r => `${r.kind === 'command' ? `\`${s.prefix}${r.trigger}\`` : `*${r.trigger}*`} · ${Number(r.uses)} uses${r.role_ids || r.channel_ids ? ' · limited' : ''}`);
  return { embeds: [embedOf('Custom replies', [note, !rows.length ? '**Quick start:** press **Add one**. You can start from a ready-made reply (a rules command, an invite command, a greeting) and change anything. Nothing is answered until you turn replies on with the On button.' : null, `**Commands** are used with \`${s.prefix}name\` or \`/reply name\`. **Keywords** answer when someone writes the word or phrase. The words you can use in a reply are under Help.`, '', `**Replies:** ${onOff(s.on)} · ${rows.length} of ${cr.MAX}`, ...(lines.length ? ['', ...lines] : [])], 'Custom replies', s.on ? 'on' : 'off')], components: comps };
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

const when = (ms) => `<t:${Math.floor(ms / 1000)}:f>`;
async function viewAutopost(guild, user, note, selected = null) {
  const rows = await ap.all(guild.id), sel = rows.find(r => String(r.id) === String(selected)) || null, c = getGuildConfig(guild.id), zone = timezone.zoneOf(guild.id);
  const comps = [channelSelect('setup:autopost:chn', 'Channel for new posts', c.autopostChannelId || null)];
  if (rows.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('setup:autopost:sel').setPlaceholder('Pick one to preview, post or remove').addOptions(rows.slice(0, 25).map(r => ({ label: `${r.name}${r.paused ? ' (paused)' : ''}`.slice(0, 100), value: String(r.id), description: `${ap.KINDS[r.kind]}, next ${r.next_at ? new Date(Number(r.next_at)).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'never'}`.slice(0, 100), default: sel?.id === r.id })))));
  const id = sel?.id || 0;
  comps.push(row(button('setup:autopost:add', 'New post', ButtonStyle.Primary, !c.autopostChannelId || rows.length >= require('./limits').of(guild.id, 'scheduledPosts')), button(`setup:autopost:pv:${id}`, 'Preview', ButtonStyle.Secondary, !sel), button(`setup:autopost:now:${id}`, 'Post now', ButtonStyle.Success, !sel), button(`setup:autopost:pz:${id}`, sel?.paused ? 'Resume' : 'Pause', ButtonStyle.Secondary, !sel), button(`setup:autopost:del:${id}`, 'Remove', ButtonStyle.Danger, !sel)));
  comps.push(bar({ help: 'autopost', extra: [button('setup:display', 'Time zone')], back: ['community', 'Back to community'] }));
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

const renameNote = (res) => res === 'gone' ? noteBad('That channel was deleted in Discord, so I took it off the list. Add a new stat channel to start again.') : res === 'waiting' ? noteGood('Saved. Discord only lets a channel be renamed twice every 10 minutes, so the new name appears by itself within a few minutes.') : res === 'failed' ? noteBad('Saved, but I could not rename the channel. Check that I have **Manage Channels** on it. I will keep trying.') : noteGood('Saved.');
function viewStatchan(guild, user, note, selected = null) {
  const rows = sc.list(guild.id), sel = rows.find(r => r.id === selected) || null;
  const comps = [row(new StringSelectMenuBuilder().setCustomId('setup:statchan:add').setPlaceholder(rows.length >= require('./limits').of(guild.id, 'statChannels') ? 'The limit is reached' : 'Add a stat channel').setDisabled(rows.length >= sc.MAX).addOptions(Object.entries(sc.STATS).map(([value, s]) => ({ label: s.label, value, description: `Makes a locked voice channel: "${s.template}"${value === 'online' ? ' (needs the Presence intent)' : ''}` }))))];
  if (rows.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('setup:statchan:sel').setPlaceholder('Pick one to reword or remove').addOptions(rows.map(r => ({ label: `${sc.STATS[r.stat].label}: ${guild.channels.cache.get(r.id)?.name || 'missing'}`.slice(0, 100), value: r.id, default: r.id === selected })))));
  if (sel) comps.push(row(new StringSelectMenuBuilder().setCustomId(`setup:statchan:sty:${sel.id}`).setPlaceholder('Pick a ready-made look…').addOptions(Object.entries(sc.STYLES).map(([value, st]) => ({ label: st.label, value, description: st.make(sc.STATS[sel.stat]).replace('{count}', '1,204'), default: !sel.template && (sel.style || 'plain') === value })))));
  comps.push(row(button(`setup:statchan:txt:${sel?.id || 0}`, 'Write my own wording', ButtonStyle.Secondary, !sel), ...(sel?.template ? [button(`setup:statchan:rst:${sel.id}`, 'Back to the look', ButtonStyle.Secondary)] : []), button(`setup:statchan:del:${sel?.id || 0}`, 'Remove it', ButtonStyle.Danger, !sel)));
  comps.push(bar({ help: 'statchan', back: ['community', 'Back to community'] }));
  return { embeds: [embedOf('Stat channels', [note, 'Voice channels whose name shows a number. Nobody can join them. The name updates about every 10 minutes (a Discord limit).', 'Wording uses `{count}` for the number, like `Members: {count}`.', '', ...(rows.length ? rows.map(r => { const now = sc.nameFor(r, guild), cur = guild.channels.cache.get(r.id)?.name; return `${sc.STATS[r.stat].label}: <#${r.id}> → ${now}${cur && cur !== now ? ' _(not renamed yet)_' : ''}`; }) : ['None yet.'])])], components: comps };
}

function viewEvents(guild, user, note) {
  const ev = se.settings(guild.id), n = Object.keys(se.plans(guild.id)).length;
  return { embeds: [embedOf('Events', [note, 'Plan events with `/event` (voice, stage or somewhere else). Each event can get an RSVP post with **Going**, **Maybe** and **Can\'t go** buttons, a people limit with a waiting list, role pings and a role for those who are going. The bot reminds people before the start and makes the next one when it repeats.', '', `**RSVP posts and reminders go to:** ${chan(ev.channelId)} (if none is chosen, the channel where \`/event\` is used)`, `**RSVP post on new events:** ${onOff(ev.rsvp)} (can be changed for each event in \`/event\`)`, `**Planned with the bot:** ${n} of ${se.MAX}`])],
    components: [channelSelect('setup:events:chn', 'Channel for event posts and reminders', ev.channelId), row(...(ev.channelId ? [button('setup:events:clr', 'No events channel', ButtonStyle.Secondary)] : []), button('setup:events:rsvp', `${ev.rsvp ? 'Turn off' : 'Turn on'} rSVP post on new events`, ev.rsvp ? ButtonStyle.Secondary : ButtonStyle.Success)), bar({ help: 'events', back: ['community', 'Back to community'] })] };
}

kit.helpFor('community', 'Pick a tool from the menu. Giveaways need no setup: use /giveaway.\n\nEach tool has its own page with its own On/Off, a Help button and a Back button.');
kit.helpFor('suggest', 'Members post ideas with /suggest new and vote with the buttons. Pick a channel first; the On/Off button then switches suggestions.\n\nRules and limits, Look and Staff and channels hold the extra options. Staff decide with the Manage button on each post or with /suggestion.');
kit.helpFor('replies', 'Commands are used with the prefix or /reply. Keywords answer when someone writes the word or phrase.\n\nWords you can use in a reply: {user} (their name), {mention} (pings them), {server}, {channel}, {members} (how many people are in the server).\n\nNothing is answered until the On button is on. Pick a reply from the menu to limit it to roles or channels, or to remove it.');
kit.helpFor('autopost', 'Posts that go out by themselves, once or daily, weekly and monthly. Pick the channel first, then press New post. Times use the server time zone (change it in Display).\n\nPick one from the menu to preview it, post it now, pause it or remove it.');
kit.helpFor('statchan', 'Locked voice channels whose name shows a number, like Members: 1,204. The name updates about every 10 minutes (a Discord limit).\n\nPick one from the menu to change its look, write your own wording with {count}, or remove it.');
kit.helpFor('events', 'Plan events with /event. This page picks where RSVP posts and reminders go, and whether new events get an RSVP post by default. Each event can still change that in /event.');
const VIEWS = { community: viewCommunity, suggest: viewSuggest, replies: viewReplies, autopost: viewAutopost, statchan: viewStatchan, events: viewEvents };

async function handle(interaction, { guild, by, page, action, arg }) {
  const done = (what) => audit({ action: `Setup: ${page}, ${what}`, actor: by, guild });
  const view = async (note, selected = null) => respond(interaction, await VIEWS[page](guild, by, note, selected));
  const text = (id) => interaction.fields.getTextInputValue(id).trim();
  const patch = (o) => setGuildConfig(guild.id, o);
  if (page === 'community') { if (action === 'go') { await interaction.deferUpdate(); return respond(interaction, await VIEWS[interaction.values[0]](guild, by)); } return view(); }
  if (!action) return view();

  if (page === 'suggest') {
    const s = sg.settings(guild.id), sub = SUGGEST_SUB[action] || (action === 'pg' ? arg : null), stay = (note) => view(note, sub);
    const num = (v) => { const t = String(v).trim(); return /^\d{1,4}$/.test(t) ? Number(t) : t === '' ? 0 : NaN; };
    if (action === 'pg') { await interaction.deferUpdate(); return view(null, ['rules', 'look', 'staff'].includes(arg) ? arg : null); }
    // forms
    if (action === 'lim') return interaction.showModal(new ModalBuilder().setCustomId('setup:suggest:limm').setTitle('Waiting time and limit').addComponents(
      input('cool', 'Minutes between suggestions (0 = none)', TextInputStyle.Short, s.cooldown, 4, '0', false), input('max', 'Most waiting per member (0 = no limit)', TextInputStyle.Short, s.maxOpen, 2, '0', false))), true;
    if (action === 'aut') return interaction.showModal(new ModalBuilder().setCustomId('setup:suggest:autm').setTitle('Approve or deny by itself').addComponents(
      input('up', 'Approve at this many votes for (0 = off)', TextInputStyle.Short, s.autoUp, 4, '0', false), input('down', 'Deny at this many votes against (0 = off)', TextInputStyle.Short, s.autoDown, 4, '0', false))), true;
    if (action === 'btn') return interaction.showModal(new ModalBuilder().setCustomId('setup:suggest:btnm').setTitle('Vote button wording').addComponents(
      input('ue', 'Up button emoji', TextInputStyle.Short, s.upEmoji, 60, sg.DEFAULTS.up, false), input('ut', 'Up button text (empty = just the emoji)', TextInputStyle.Short, s.upText, 20, sg.DEFAULTS.upText, false),
      input('de', 'Down button emoji', TextInputStyle.Short, s.downEmoji, 60, sg.DEFAULTS.down, false), input('dt', 'Down button text (empty = just the emoji)', TextInputStyle.Short, s.downText, 20, sg.DEFAULTS.downText, false))), true;
    if (action === 'col') return interaction.showModal(new ModalBuilder().setCustomId('setup:suggest:colm').setTitle('Colour of open suggestions').addComponents(
      input('hex', 'Hex colour, like #5865F2 (empty = default)', TextInputStyle.Short, getGuildConfig(guild.id).suggestColour || '', 7, '#5865F2', false))), true;
    // form answers
    if (action === 'limm') { const c = num(text('cool')), m = num(text('max')); if (Number.isNaN(c) || Number.isNaN(m) || c > 1440 || m > 50) { await interaction.deferUpdate(); return stay(noteBad('Use whole numbers: up to 1440 minutes, and at most 50 waiting.')); } patch({ suggestCooldownMin: c, suggestMaxOpen: m }); await interaction.deferUpdate(); done(action); return stay(noteGood('Saved.')); }
    if (action === 'autm') { const u = num(text('up')), d = num(text('down')); if (Number.isNaN(u) || Number.isNaN(d)) { await interaction.deferUpdate(); return stay(noteBad('Use whole numbers, or 0 to turn it off.')); } patch({ suggestAutoUp: u, suggestAutoDown: d }); await interaction.deferUpdate(); done(action); return stay(noteGood('Saved.')); }
    if (action === 'btnm') {
      const check = (v) => { const t = v.trim(); return t === '' ? null : require('./roleMenus').cleanEmoji(t) || false; }, ue = check(text('ue')), de = check(text('de'));
      await interaction.deferUpdate();
      if (ue === false || de === false) return stay(noteBad('That is not an emoji I can use. Use a normal emoji, or a custom one from this server written like `<:name:123456789012345678>`.'));
      patch({ suggestUpEmoji: ue, suggestDownEmoji: de, suggestUpText: text('ut'), suggestDownText: text('dt') }); done(action); return stay(noteGood('Saved.'));
    }
    if (action === 'colm') {
      const t = text('hex'); await interaction.deferUpdate();
      if (t && sg.hexOf(t) == null) return stay(noteBad('Write the colour as 6 hex digits, like `#5865F2`.'));
      patch({ suggestColour: t ? `#${t.replace('#', '').toUpperCase()}` : null }); done(action); return stay(noteGood('Saved.'));
    }
    await interaction.deferUpdate();
    if (action === 'chn') { const ch = interaction.channels.first(), missing = kit.missingIn(ch, guild, kit.POST_PERMS); if (missing.length) return view(noteBad(`I can't post in ${ch}: missing **${missing.join(', ')}**.`)); patch({ suggestChannelId: ch.id, suggestOn: true }); }
    else if (action === 'tg') { if (!s.on && !s.channelId) return view(noteBad('Pick a channel first, then turn suggestions on.')); patch({ suggestOn: !s.on }); } else if (action === 'th') patch({ suggestThreads: !s.threads }); else if (action === 'dm') patch({ suggestDm: !s.dm });
    else if (action === 'vt') patch({ suggestVotes: s.votes === 'both' ? 'up' : 'both' });
    else if (action === 'anon') patch({ suggestAnon: !s.anon }); else if (action === 'cnt') patch({ suggestCounts: !s.counts }); else if (action === 'hide') patch({ suggestHide: !s.hide });
    else if (action === 'rl') patch({ suggestRoleId: interaction.roles.first()?.id || null }); else if (action === 'vrl') patch({ suggestVoteRoleId: interaction.roles.first()?.id || null }); else if (action === 'prl') patch({ suggestPingRoleId: interaction.roles.first()?.id || null });
    else if (action === 'rvch' || action === 'dch') {
      const ch = interaction.channels.first();
      if (ch) { const missing = kit.missingIn(ch, guild, kit.POST_PERMS); if (missing.length) return stay(noteBad(`I can't post in ${ch}: missing **${missing.join(', ')}**.`)); }
      if (action === 'rvch') patch({ suggestReviewChannelId: ch?.id || null, ...(ch ? {} : { suggestReviewOn: false }) }); else patch({ suggestDecisionChannelId: ch?.id || null });
    }
    else if (action === 'rvon') { if (!s.reviewChannelId) return stay(noteBad('Pick the staff review channel first.')); patch({ suggestReviewOn: !s.review }); }
    else return false;
    done(action); return stay(noteGood('Saved.'));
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
    if (action === 'add') {
      const stat = interaction.values[0], cap = require('./limits').of(guild.id, 'statChannels'), P = require('discord.js').PermissionFlagsBits;
      if (!sc.STATS[stat]) { await interaction.deferUpdate(); return view(noteBad('Pick a stat.')); }
      if (sc.list(guild.id).length >= cap) { await interaction.deferUpdate(); return view(noteBad(`A server can have ${cap} stat channels.`)); }
      // the shared step: they see the channel, can rename it or choose the category, then it is made (src/channelStep.js)
      return require('./channelStep').open(interaction, {
        feature: 'statchan', title: 'The stat channel',
        intro: 'Everyone can see this voice channel but nobody can join it. Its name shows the number and changes by itself.',
        items: [{ key: 'stat', name: 'stats', kind: 'voice', locked: true }],
        overwrites: (g) => [{ id: g.id, deny: [P.Connect], allow: [P.ViewChannel] }, { id: g.members.me.id, allow: [P.ViewChannel, P.Connect, P.ManageChannels] }],
        cancelled: async () => VIEWS.statchan(guild, by),
        onDone: async (i, created) => {
          const ch = guild.channels.cache.get(created[0]?.id);
          if (!ch) return VIEWS.statchan(guild, by, noteBad('The channel was made, but I can no longer see it.'));
          try { await sc.add(guild, stat, ch); done('added'); return VIEWS.statchan(guild, by, noteGood(`Made ${ch}.`), ch.id); } catch (err) { return VIEWS.statchan(guild, by, noteBad(err.message)); }
        },
      });
    }
    await interaction.deferUpdate();
    if (action === 'sel') return view(null, interaction.values[0]);
    if (action === 'del') { sc.remove(guild.id, arg); done('removed'); return view(noteGood('Removed from the list. The channel itself is still there, delete it if you like.')); }
    return false;
  }

  if (page === 'events') {
    await interaction.deferUpdate();
    if (action === 'chn') { const ch = interaction.channels.first(), missing = kit.missingIn(ch, guild, kit.POST_PERMS); if (missing.length) return view(noteBad(`I can't post in ${ch}: missing **${missing.join(', ')}**.`)); patch({ eventsChannelId: ch.id }); }
    else if (action === 'clr') patch({ eventsChannelId: null });
    else if (action === 'rsvp') patch({ eventsRsvp: !se.settings(guild.id).rsvp }); else return false;
    done(action); return view(noteGood('Saved.'));
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS, parseWhen };
