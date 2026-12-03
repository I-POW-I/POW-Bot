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

// ── What a person has picked but not saved yet ────────────────────────────────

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

// ── Giveaways ─────────────────────────────────────────────────────────────────

const gw = {
  need: P.ManageGuild, needText: 'Manage Server',
  async view(i, d, note) {
    const gws = require('./giveaways'), list = await gws.list(i.guild.id);
    const lines = list.map(g => `**${g.id}** · ${clip(g.prize, 60)} · ${g.status === 'scheduled' ? `starts <t:${Math.floor(Number(g.start_at) / 1000)}:R>` : `ends <t:${Math.floor(Number(g.ends_at) / 1000)}:R>`}`);
    const next = [`Post in: ${d.channelId ? `<#${d.channelId}>` : 'this channel'}`, `Role needed: ${d.roleId ? `<@&${d.roleId}>` : 'anyone'}`,
      `Voice time needed: ${d.voiceMin ? `${d.voiceMin} minutes` : 'none'}`, `Account age needed: ${d.ageDays ? `${d.ageDays} days` : 'none'}`].join('\n');
    const chan = new ChannelSelectMenuBuilder().setCustomId('pnl:gw:ch').setPlaceholder('Post it in… (default: this channel)').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(0).setMaxValues(1);
    if (d.channelId) chan.setDefaultChannels(d.channelId);
    const role = new RoleSelectMenuBuilder().setCustomId('pnl:gw:role').setPlaceholder('Only people with this role can enter (optional)').setMinValues(0).setMaxValues(1);
    if (d.roleId) role.setDefaultRoles(d.roleId);
    return {
      embeds: [frame('Giveaways', AMBER, withNote(note, list.length ? lines.join('\n') : 'None running.'), [{ name: 'The next giveaway you start', value: next }])],
      components: [row(chan), row(role), row(button('pnl:gw:start', 'Start a giveaway', ButtonStyle.Success), button('pnl:gw:rules', 'Entry rules…'), button('pnl:gw:end', 'End one now'), button('pnl:gw:reroll', 'Reroll'))],
    };
  },
  async handle(i, action, arg, d) {
    const { guild } = i, gws = require('./giveaways'), mod = require('./moderation');
    if (action === 'ch') { d.channelId = i.values?.[0] || null; return show(i, await this.view(i, d)); }
    if (action === 'role') { d.roleId = i.values?.[0] || null; return show(i, await this.view(i, d)); }
    if (action === 'start') return i.showModal(modal('pnl:gw:startm', 'Start a giveaway', input('prize', 'What is being given away', { required: true, max: 200 }), input('length', 'How long (like 1h, 2d or 1w)', { required: true, max: 20 }),
      input('winners', 'How many winners (default 1)', { max: 3 }), input('starts', 'Start later (like 30m or 1d). Empty: now', { max: 20 })));
    if (action === 'rules') return i.showModal(modal('pnl:gw:rulesm', 'Entry rules', input('voice', 'Minutes in voice on this server needed (empty: none)', { max: 6, value: d.voiceMin ? String(d.voiceMin) : '' }), input('age', 'Account age in days needed (empty: none)', { max: 4, value: d.ageDays ? String(d.ageDays) : '' })));
    if (action === 'end') return i.showModal(modal('pnl:gw:endm', 'End a giveaway now', input('id', 'The giveaway number (shown in the list)', { required: true, max: 8 })));
    if (action === 'reroll') return i.showModal(modal('pnl:gw:rerollm', 'Pick another winner', input('id', 'The giveaway number', { required: true, max: 8 }), input('count', 'How many more winners (default 1)', { max: 2 })));
    const who = (ids) => ids.map(w => `<@${w}>`).join(' ');
    if (action === 'rulesm') {
      const v = textOf(i, 'voice'), a = textOf(i, 'age');
      if ((v && !wholeNumber(v)) || (a && !wholeNumber(a))) return show(i, await this.view(i, d, bad('Use whole numbers, or leave a box empty.')));
      d.voiceMin = v ? Number(v) : null; d.ageDays = a ? Number(a) : null;
      return show(i, await this.view(i, d, good('Entry rules saved for the next giveaway.')));
    }
    if (action === 'endm') {
      const n = wholeNumber(textOf(i, 'id')); await i.deferUpdate();
      const r = n ? await gws.end(guild, n) : null;
      return i.editReply(await this.view(i, d, !r ? bad(say(guild, 'giveaway.cmdNotFound')) : good(r.winners.length ? say(guild, 'giveaway.cmdEnded', { winners: who(r.winners) }) : say(guild, 'giveaway.cmdEndedNone'))));
    }
    if (action === 'rerollm') {
      const n = wholeNumber(textOf(i, 'id')), c = textOf(i, 'count') ? wholeNumber(textOf(i, 'count')) : 1; await i.deferUpdate();
      const r = n && c ? await gws.reroll(guild, n, Math.min(c, gws.MAX_WINNERS)) : null;
      return i.editReply(await this.view(i, d, !r ? bad(say(guild, 'giveaway.cmdRerollNotFound')) : good(r.winners.length ? say(guild, 'giveaway.cmdRerolled', { winners: who(r.winners) }) : say(guild, 'giveaway.cmdNobodyElse'))));
    }
    if (action === 'startm') {
      await i.deferUpdate();
      const prize = textOf(i, 'prize'), ms = mod.parseDuration(textOf(i, 'length')), startText = textOf(i, 'starts'), startMs = startText ? mod.parseDuration(startText) : 0;
      const wText = textOf(i, 'winners'), winners = wText ? wholeNumber(wText) : 1;
      const fail = async (t) => i.editReply(await this.view(i, d, bad(t)));
      if (!prize) return fail('Write what is being given away.');
      if (!ms || ms < gws.MIN_MS || ms > gws.MAX_MS) return fail(say(guild, 'giveaway.cmdBadLength'));
      if (startMs === null) return fail(say(guild, 'giveaway.cmdBadStart'));
      if (!winners) return fail('Winners has to be a whole number.');
      const channel = (d.channelId && guild.channels.cache.get(d.channelId)) || i.channel;
      if (!channel?.permissionsFor?.(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) return fail(say(guild, 'giveaway.cmdCannotPost', { channel: `${channel}` }));
      const startAt = startMs ? Date.now() + startMs : null;
      let g;
      try { g = await gws.create({ guildId: guild.id, channelId: channel.id, prize, winners, endsAt: (startAt || Date.now()) + ms, startAt, hostId: i.user.id, reqRole: d.roleId || null, reqVoiceMin: d.voiceMin || null, reqAgeDays: d.ageDays || null }); }
      catch (err) { return fail(err.said ? err.message.replace(/^⚠️\s*/, '') : err.message); }
      if (g.status === 'running') await gws.post(guild, g);
      return i.editReply(await this.view(i, d, good(g.status === 'running' ? say(guild, 'giveaway.cmdLive', { id: g.id, channel: `${channel}` }) : say(guild, 'giveaway.cmdScheduled', { id: g.id, time: `<t:${Math.floor(startAt / 1000)}:R>`, channel: `${channel}` }))));
    }
    return false;
  },
};

// ── Birthdays ─────────────────────────────────────────────────────────────────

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
      input('year', 'Year (optional, only shown if the server allows ages)', { max: 4 }), ...(withZone ? [input('zone', 'Time zone (optional), like Europe/London', { max: 40 })] : []));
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
      if (target.id !== i.user.id) { target.send({ content: say(guild, 'birthday.notice', { by: nameOf(i.member), date }) }).catch(() => {}); return reply(good(say(guild, 'birthday.addedFor', { user: nameOf(target), date }))); }
      return reply(good(say(guild, 'birthday.saved', { date })));
    }
    return false;
  },
};

// ── Events ────────────────────────────────────────────────────────────────────

const ev = {
  need: P.ManageEvents, needText: 'Manage Events',
  async view(i, d, note) {
    const evs = require('./serverEvents'), list = [...(await i.guild.scheduledEvents.fetch().catch(() => new Map())).values()].slice(0, 25);
    const type = d.type || 'voice', repeat = d.repeat || 'none';
    const lines = list.map(e => `**${clip(e.name, 60)}** · <t:${Math.floor(e.scheduledStartTimestamp / 1000)}:R>`);
    const sum = [`Where: ${{ voice: 'a voice channel', stage: 'a stage channel', external: 'somewhere else' }[type]}${type !== 'external' ? (d.channelId ? ` (<#${d.channelId}>)` : ' (pick the channel below)') : ''}`, `Repeats: ${evs.REPEATS[repeat]}`,
      d.description ? `Description: ${clip(d.description, 80)}` : null, d.location ? `Place: ${clip(d.location, 60)}` : null, d.remind ? `Reminder: ${d.remind} minutes before` : null].filter(Boolean).join('\n');
    const typeSel = new StringSelectMenuBuilder().setCustomId('pnl:ev:type').setPlaceholder('Where it happens').addOptions([['voice', 'A voice channel'], ['stage', 'A stage channel'], ['external', 'Somewhere else']].map(([value, label]) => ({ label, value, default: value === type })));
    const chan = new ChannelSelectMenuBuilder().setCustomId('pnl:ev:ch').setPlaceholder('The voice or stage channel').setChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice).setMinValues(0).setMaxValues(1);
    if (d.channelId) chan.setDefaultChannels(d.channelId);
    const rep = new StringSelectMenuBuilder().setCustomId('pnl:ev:repeat').setPlaceholder('Repeat').addOptions(Object.entries(evs.REPEATS).map(([value, label]) => ({ label, value, default: value === repeat })));
    const rows = [row(typeSel), row(chan), row(rep), row(button('pnl:ev:plan', 'Plan an event', ButtonStyle.Success), button('pnl:ev:details', 'Details…'))];
    if (list.length) rows.push(row(new StringSelectMenuBuilder().setCustomId('pnl:ev:cancel').setPlaceholder('Cancel a planned event…').addOptions(list.map(e => ({ label: clip(e.name, 100), value: e.id })))));
    return { embeds: [frame('Events', 0x9B59B6, withNote(note, list.length ? lines.join('\n') : 'No events planned.'), [{ name: 'The next event you plan', value: sum }])], components: rows };
  },
  async handle(i, action, arg, d) {
    const { guild } = i, evs = require('./serverEvents'), mod = require('./moderation'), { duration } = require('./duration');
    const reply = async (t) => show(i, await this.view(i, d, t));
    if (action === 'type') { d.type = i.values[0]; return reply(); }
    if (action === 'ch') { d.channelId = i.values?.[0] || null; return reply(); }
    if (action === 'repeat') { d.repeat = i.values[0]; return reply(); }
    if (action === 'plan') return i.showModal(modal('pnl:ev:planm', 'Plan an event', input('name', 'What it is called', { required: true }), input('starts', 'Starts in (like 2h, 1d or 3d12h)', { required: true, max: 20 }), input('length', 'How long it lasts (default 1 hour)', { max: 20 })));
    if (action === 'details') return i.showModal(modal('pnl:ev:detailsm', 'Event details', input('description', 'What to expect (optional)', { long: true }), input('location', 'For "somewhere else": the place or link', { value: d.location || '' }), input('remind', 'Remind people this many minutes before (5 to 1440)', { max: 4, value: d.remind ? String(d.remind) : '' })));
    if (action === 'detailsm') {
      const r = textOf(i, 'remind'), n = r ? wholeNumber(r) : 0;
      if (r && (!n || n < 5 || n > 1440)) return reply(bad('The reminder has to be between 5 and 1440 minutes.'));
      d.description = textOf(i, 'description') || null; d.location = textOf(i, 'location') || null; d.remind = n || 0;
      return reply(good('Details saved for the next event.'));
    }
    if (action === 'cancel') {
      const e = await guild.scheduledEvents.fetch(i.values[0]).catch(() => null); if (!e) return reply(bad(say(guild, 'event.cmdNotFound')));
      await e.delete().catch(() => {}); evs.forget?.(guild.id, e.id);
      return reply(good(say(guild, 'event.cmdCancelled', { name: e.name })));
    }
    if (action === 'planm') {
      await i.deferUpdate();
      const type = d.type || 'voice', start = mod.parseDuration(textOf(i, 'starts')), lenText = textOf(i, 'length'), len = lenText ? mod.parseDuration(lenText) : null;
      const fail = async (t) => i.editReply(await this.view(i, d, bad(t)));
      if (!start) return fail(say(guild, 'event.cmdBadStart'));
      if (type !== 'external' && !d.channelId) return fail(say(guild, 'event.cmdNeedChannel'));
      if (!guild.members.me.permissions.has(P.ManageEvents)) return fail(say(guild, 'event.cmdNeedPerm'));
      try {
        const e = await evs.create(guild, { name: textOf(i, 'name'), startMs: Date.now() + start, type, channelId: type !== 'external' ? d.channelId : undefined, location: d.location, description: d.description, durationMs: len, repeat: d.repeat || 'none', remind: d.remind || 0 });
        return i.editReply(await this.view(i, d, good(say(guild, 'event.cmdPlanned', { name: e.name, time: duration(start), link: e.url, note: !evs.settings(guild.id).channelId && d.remind ? say(guild, 'event.cmdNeedRemindChannel') : '' }))));
      } catch (err) { return fail(err.message); }
    }
    return false;
  },
};

// ── Polls ─────────────────────────────────────────────────────────────────────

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
      return i.editReply(await this.view(i, d, good('Poll posted in this channel.')));
    }
    return false;
  },
};

// ── Suggestions (staff decisions) ─────────────────────────────────────────────

const sug = {
  need: P.ManageGuild, needText: 'Manage Server',
  async view(i, d, note) {
    const sg = require('./suggestions');
    return {
      embeds: [frame('Suggestions', BLUE, withNote(note, 'Press the decision you want to make, then write the suggestion number and, if you like, a reason. The reason is shown on the suggestion and sent to its author.'),
        [{ name: 'Decisions', value: Object.entries(sg.STATUS).map(([, s]) => `**${s.label}**`).join(' · ') }])],
      components: [row(...Object.entries(sg.STATUS).map(([key, s]) => button(`pnl:sg:pick:${key}`, s.label, key === 'approved' || key === 'implemented' ? ButtonStyle.Success : key === 'denied' ? ButtonStyle.Danger : ButtonStyle.Secondary)))],
    };
  },
  async handle(i, action, arg) {
    const sg = require('./suggestions');
    if (action === 'pick') return sg.STATUS[arg] ? i.showModal(modal(`pnl:sg:decide:${arg}`, `Mark a suggestion: ${sg.STATUS[arg].label}`, input('number', 'The suggestion number', { required: true, max: 8 }), input('reason', 'Why (optional)', { long: true, max: 500 }))) : false;
    if (action === 'decide' && sg.STATUS[arg]) {
      const n = wholeNumber(textOf(i, 'number')); await i.deferUpdate();
      const r = n ? await sg.decide(i.guild, n, arg, textOf(i, 'reason') || null, i.user) : { ok: false, text: 'Write the suggestion number as a whole number.' };
      return i.editReply(await this.view(i, {}, r.ok ? good(r.text) : bad(r.text)));
    }
    return false;
  },
};

// ── Routing ───────────────────────────────────────────────────────────────────

const FEATURES = { gw, bd, ev, poll, sg: sug };
const COMMANDS = { giveaway: 'gw', birthday: 'bd', event: 'ev', poll: 'poll', suggestion: 'sg' };

/** /giveaway, /birthday, /event, /poll and /suggestion all just open their panel. */
async function open(interaction, feature) {
  const key = COMMANDS[feature], F = FEATURES[key], d = draftOf(key, interaction);
  if (F.need && !interaction.memberPermissions?.has(F.need)) return interaction.reply({ content: `You need the **${F.needText}** permission for this.`, flags: eph });
  return interaction.reply({ ...await F.view(interaction, d), flags: eph });
}

async function handle(interaction) {
  const id = String(interaction.customId || '');
  if (!id.startsWith('pnl:') || !interaction.guild) return false;
  const [, key, action, arg] = id.split(':'), F = FEATURES[key];
  if (!F) return false;
  if (F.need && !interaction.memberPermissions?.has(F.need)) { await interaction.reply({ content: `You need the **${F.needText}** permission for this.`, flags: eph }).catch(() => {}); return true; }
  const d = draftOf(key, interaction);
  const done = await F.handle(interaction, action, arg, d);
  if (done === false && !interaction.replied && !interaction.deferred) await interaction.reply({ content: 'That button is no longer available. Use the command again.', flags: eph }).catch(() => {});
  return true;
}

module.exports = { open, handle, FEATURES, COMMANDS };
