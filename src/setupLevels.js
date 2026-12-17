/**
 * /setup > Levels (engine: src/levels.js).
 *
 *   main      on or off, what earns xp, where level-ups go, how many level roles, the rank card, who is ranked
 *   earn      xp per message and the wait between, xp per minute in voice, channels and roles that earn nothing
 *   announce  where level-up messages go and what they say
 *   rewards   level roles: as many as you like, one level each; keep the earlier ones or not; give them to everyone now
 *   card      the look of /rank
 *   members   look at one member, set their level, reset them, or reset everyone
 *
 * customIds: setup:levels[:<action>[:<arg>]]
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, UserSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType, AttachmentBuilder,
} = require('discord.js');
const kit = require('./setupKit');
const levels = require('./levels');
const guard = require('./roleGuard');
const { audit } = require('./diagnostics');
const { duration } = require('./duration');

const { chan, noteBad, noteGood, backButton, respond, screen, bar, missingIn } = kit;
const SECTION = 'Levels';

kit.helpFor('levels', 'Members earn **xp** by chatting (one award per wait, so spamming does not help) and by time in voice. Every level takes a little more xp than the one before. **/rank** shows a member\'s card and **/leaderboard** can rank by level.\n\n**Level roles** are given at the level you choose, as many as you like. With "keep earlier roles" on, members keep every role they earned; off, only the highest one stays. Roles with powerful permissions are never given.\n\nNothing the members wrote is stored: only xp, the number of messages and time in voice. Members can delete their numbers with **/privacy**.');

const PAGES = ['levels'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(String(label).slice(0, 80)).setStyle(style).setDisabled(disabled);
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const num = (n) => Number(n).toLocaleString('en-GB');
const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const input = (id, label, value, { max = 10, long = false, required = true, placeholder = '' } = {}) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(required).setMaxLength(max);
  if (value !== '' && value != null) t.setValue(String(value));
  if (placeholder) t.setPlaceholder(placeholder);
  return row(t);
};
const modal = (id, title, ...inputs) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(...inputs);
const back = (to = 'levels') => backButton(to, 'Back');

const CHANNEL_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildVoice, ChannelType.GuildStageVoice, ChannelType.GuildCategory];
const STYLE_LABELS = { graphite: 'Graphite', midnight: 'Midnight', aurora: 'Aurora', sunset: 'Sunset' };

// ── screens ──────────────────────────────────────────────────────────────────────────────────────────

async function viewMain(guild, user, note) {
  const s = levels.settings(guild.id), ranked = await levels.count(guild.id);
  const problems = levels.rewardProblems(guild, s);
  const embed = screen({
    section: SECTION, title: 'Levels', state: s.on ? 'on' : 'off', note: [note, ...problems.slice(0, 3).map(p => `⚠️ ${p}`)].filter(Boolean).join('\n') || null,
    intro: 'Members earn xp by chatting and by time in voice, and level up. **/rank** shows their card. Level roles are given at the levels you choose.',
    fields: [
      ['Earning', `${s.xpMin === s.xpMax ? s.xpMin : `${s.xpMin} to ${s.xpMax}`} xp per message, at most once every ${duration(s.cooldown * 1000, { seconds: true })}\n${s.voiceXp ? `${s.voiceXp} xp per minute in voice` : 'No xp for time in voice'}`],
      ['Level-ups', s.announce === 'channel' ? `Posted in ${chan(s.channelId)}` : levels.ANNOUNCE[s.announce].label],
      ['Level roles', s.rewards.length ? plural(s.rewards.length, 'role') : 'None yet'],
      ['Rank card', `${STYLE_LABELS[s.cardStyle]}${s.cardAccent ? `, accent ${s.cardAccent}` : ''}`],
      ['Ranked members', ranked ? num(ranked) : 'Nobody yet'],
    ],
  });
  return { embeds: [embed], components: [
    row(button('setup:levels:earn', 'Earning…', ButtonStyle.Primary), button('setup:levels:ann', 'Level-ups…', ButtonStyle.Primary), button('setup:levels:rew', 'Level roles…', ButtonStyle.Primary), button('setup:levels:card', 'Rank card…', ButtonStyle.Primary), button('setup:levels:mem', 'Members…', ButtonStyle.Secondary)),
    bar({ toggle: { id: 'setup:levels:tg', on: s.on }, help: 'levels', back: ['home', 'Back to setup'] }),
  ] };
}

function viewEarn(guild, user, note) {
  const s = levels.settings(guild.id);
  const embed = screen({ section: SECTION, title: 'Levels · earning xp', state: null, note,
    intro: 'A member gets a random amount between the two numbers, then has to wait before earning from another message. Time in voice counts when they leave the call. The AFK channel never counts.',
    fields: [['Per message', `${s.xpMin} to ${s.xpMax} xp\nthen a wait of ${duration(s.cooldown * 1000, { seconds: true })}`], ['In voice', s.voiceXp ? `${s.voiceXp} xp per minute\n(at most 8 hours per visit)` : 'Off'],
      ['Earn nothing in', s.ignoreChannels.length ? s.ignoreChannels.map(id => `<#${id}>`).join(' ') : 'No channel is left out'], ['Roles that earn nothing', s.ignoreRoles.length ? s.ignoreRoles.map(id => `<@&${id}>`).join(' ') : 'None']] });
  const chMenu = new ChannelSelectMenuBuilder().setCustomId('setup:levels:ignch').setPlaceholder('Channels where nobody earns xp (optional)').setChannelTypes(...CHANNEL_TYPES).setMinValues(0).setMaxValues(levels.LIMITS.ignore);
  const ch = s.ignoreChannels.filter(id => guild.channels.cache.has(id)); if (ch.length) chMenu.setDefaultChannels(...ch);
  const rlMenu = new RoleSelectMenuBuilder().setCustomId('setup:levels:ignrole').setPlaceholder('Roles that earn no xp (optional)').setMinValues(0).setMaxValues(levels.LIMITS.ignore);
  const rl = s.ignoreRoles.filter(id => guild.roles.cache.has(id)); if (rl.length) rlMenu.setDefaultRoles(...rl);
  return { embeds: [embed], components: [row(chMenu), row(rlMenu), row(button('setup:levels:earnmsg', 'Message xp…', ButtonStyle.Primary), button('setup:levels:earnvoice', 'Voice xp…', ButtonStyle.Primary)), row(back())] };
}

function viewAnnounce(guild, user, note) {
  const s = levels.settings(guild.id);
  const embed = screen({ section: SECTION, title: 'Levels · level-ups', state: null, note,
    intro: 'What happens when a member reaches a new level.\n\n**Message:** ' + clip(s.text, 300) + '\n\nIn the message, **{user}** is their name, **{mention}** pings them, **{level}** is the new level and **{server}** is the server.',
    fields: [['Where', s.announce === 'channel' ? `In ${chan(s.channelId)}` : levels.ANNOUNCE[s.announce].label]] });
  const menu = new StringSelectMenuBuilder().setCustomId('setup:levels:annmode').setPlaceholder('Where level-ups go')
    .addOptions(Object.entries(levels.ANNOUNCE).map(([value, a]) => ({ label: a.label, value, description: a.desc.slice(0, 100), default: s.announce === value })));
  const chMenu = new ChannelSelectMenuBuilder().setCustomId('setup:levels:annch').setPlaceholder('Channel for level-ups (when set to one channel)').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(1).setMaxValues(1);
  if (s.channelId && guild.channels.cache.has(s.channelId)) chMenu.setDefaultChannels(s.channelId);
  return { embeds: [embed], components: [row(menu), row(chMenu), row(button('setup:levels:anntext', 'Edit the message…', ButtonStyle.Primary), button('setup:levels:annprev', 'Preview')), row(back())] };
}

const REWARD_PAGE = 20;
function viewRewards(guild, user, note, page = 0) {
  const s = levels.settings(guild.id), pages = Math.max(1, Math.ceil(s.rewards.length / REWARD_PAGE));
  page = Math.min(Math.max(0, page), pages - 1);
  const shown = s.rewards.slice(page * REWARD_PAGE, page * REWARD_PAGE + REWARD_PAGE);
  const problems = levels.rewardProblems(guild, s);
  const embed = screen({ section: SECTION, title: 'Levels · level roles', state: null, note: [note, ...problems.slice(0, 3).map(p => `⚠️ ${p}`)].filter(Boolean).join('\n') || null,
    intro: [`A member gets each role when they reach its level. ${s.stack ? 'They **keep** the earlier ones.' : 'Only the **highest** one stays: reaching a new one takes the lower ones away.'}`,
      shown.length ? shown.map(r => `**Level ${r.level}** · ${guild.roles.cache.has(r.roleId) ? `<@&${r.roleId}>` : '*deleted role*'}`).join('\n') : 'No level roles yet. Pick a role below, then say which level gives it.',
      pages > 1 ? `-# Page ${page + 1} of ${pages} · ${plural(s.rewards.length, 'level role')}` : null].filter(Boolean).join('\n\n') });
  const add = new RoleSelectMenuBuilder().setCustomId('setup:levels:rewadd').setPlaceholder('Add a level role: pick the role').setMinValues(1).setMaxValues(1);
  const rows = [row(add)];
  if (shown.length) rows.push(row(new StringSelectMenuBuilder().setCustomId('setup:levels:rewdel').setPlaceholder('Remove a level role…').addOptions(shown.map(r => ({ label: clip(`Level ${r.level}: ${guild.roles.cache.get(r.roleId)?.name || 'deleted role'}`, 100), value: `${r.level}.${r.roleId}` })))));
  rows.push(row(button(`setup:levels:rew:${page - 1}`, '◀', ButtonStyle.Secondary, page === 0), button(`setup:levels:rew:${page + 1}`, '▶', ButtonStyle.Secondary, page >= pages - 1),
    button('setup:levels:rewstack', `${s.stack ? 'Turn off' : 'Turn on'} keep earlier roles`, s.stack ? ButtonStyle.Secondary : ButtonStyle.Success), button('setup:levels:rewsync', 'Give roles now', ButtonStyle.Primary, !s.rewards.length)));
  rows.push(row(back()));
  return { embeds: [embed], components: rows };
}

function viewCard(guild, user, note) {
  const s = levels.settings(guild.id);
  const embed = screen({ section: SECTION, title: 'Levels · rank card', state: null, note, intro: 'The picture **/rank** shows. Pick a background and an accent colour, then press Preview to see it with your own numbers.',
    fields: [['Background', STYLE_LABELS[s.cardStyle]], ['Accent', s.cardAccent || 'Blurple (default)']] });
  const menu = new StringSelectMenuBuilder().setCustomId('setup:levels:cardstyle').setPlaceholder('Background')
    .addOptions(Object.entries(STYLE_LABELS).map(([value, label]) => ({ label, value, default: s.cardStyle === value })));
  return { embeds: [embed], components: [row(menu), row(button('setup:levels:cardaccent', 'Accent colour…', ButtonStyle.Primary), button('setup:levels:cardprev', 'Preview'), button('setup:levels:cardreset', 'Default look', ButtonStyle.Secondary, s.cardStyle === 'graphite' && !s.cardAccent)), row(back())] };
}

async function viewMembers(guild, user, note) {
  const ranked = await levels.count(guild.id), topRows = await levels.top(guild.id, 5);
  const embed = screen({ section: SECTION, title: 'Levels · members', state: null, note,
    intro: ['Look at one member to set their level or reset them. This is also the place to start everyone over.', topRows.length ? `**Top ${topRows.length}**\n${topRows.map((r, i) => `**${i + 1}.** <@${r.id}> · level ${levels.levelOf(r.xp).level} · ${num(r.xp)} xp`).join('\n')}` : 'Nobody has earned xp yet.'].join('\n\n'),
    fields: [['Ranked members', num(ranked)]] });
  return { embeds: [embed], components: [row(new UserSelectMenuBuilder().setCustomId('setup:levels:mempick').setPlaceholder('Pick a member…').setMinValues(1).setMaxValues(1)),
    row(button('setup:levels:resetall', 'Reset everyone…', ButtonStyle.Danger, !ranked), back())] };
}

async function viewMember(guild, user, id, note) {
  const me = await levels.get(guild.id, id), lv = levels.levelOf(me.xp), rank = await levels.rankOf(guild.id, id);
  const embed = screen({ section: SECTION, title: 'Levels · a member', state: null, note,
    intro: `<@${id}>\n**Level ${lv.level}** · ${num(me.xp)} xp${rank ? ` · rank #${rank}` : ''}\n${plural(me.msgs, 'message')} counted · ${me.voiceMs ? duration(me.voiceMs) : 'no time'} in voice`,
    fields: [['To the next level', `${num(lv.into)} of ${num(lv.need)} xp`]] });
  return { embeds: [embed], components: [row(button(`setup:levels:memlevel:${id}`, 'Set their level…', ButtonStyle.Primary), button(`setup:levels:memreset:${id}`, 'Reset them', ButtonStyle.Danger, !me.xp && !me.msgs && !me.voiceMs), backButton('levels:mem', 'Back'))] };
}

function viewResetAll(guild) {
  const embed = screen({ section: SECTION, title: 'Start everyone over?', state: null, colour: kit.RED,
    intro: 'This sets **every member\'s xp, messages and voice time to zero** in this server. Level roles already given stay on the members until you remove them. It cannot be undone.' });
  return { embeds: [embed], components: [row(button('setup:levels:resetallyes', 'Yes, reset everyone', ButtonStyle.Danger), backButton('levels:mem', 'No, keep them'))] };
}

const VIEWS = { levels: viewMain };

// ── pressing things ──────────────────────────────────────────────────────────────────────────────────

function samplePng(guild, user, s) {
  const lv = levels.levelOf(3_400);
  return require('./rankCard').draw({ name: guild.members.cache.get(user.id)?.displayName || user.username, avatarUrl: user.displayAvatarURL({ extension: 'png', size: 256 }), level: lv.level, into: lv.into, need: lv.need, xp: lv.total, rank: 4, msgs: 812, voiceMs: 41 * 3_600_000, accent: s.cardAccent, style: s.cardStyle });
}

async function handle(interaction, { guild, by, action, arg }) {
  const done = (what, details, content) => audit({ action: `Setup: levels, ${what}`, actor: by, guild, details, content });
  const show = async (view) => respond(interaction, await view);
  const main = (note) => show(viewMain(guild, by, note)), earn = (note) => show(viewEarn(guild, by, note)), ann = (note) => show(viewAnnounce(guild, by, note));
  const rew = (note, page = 0) => show(viewRewards(guild, by, note, page)), card = (note) => show(viewCard(guild, by, note)), mem = (note) => show(viewMembers(guild, by, note));
  const s = levels.settings(guild.id);
  const save = (patch) => levels.save(guild.id, patch);
  const int = (v) => { const t = String(v ?? '').trim(); return /^\d{1,6}$/.test(t) ? Number(t) : null; };

  if (!action) { await interaction.deferUpdate(); return main(); }
  if (action === 'tg') { await interaction.deferUpdate(); save({ on: !s.on }); done(s.on ? 'switched off' : 'switched on'); return main(noteGood(s.on ? 'Levels are off. Everyone keeps what they earned.' : 'Levels are on. Members earn xp from now on.')); }
  if (action === 'earn') { await interaction.deferUpdate(); return earn(); }
  if (action === 'ann') { await interaction.deferUpdate(); return ann(); }
  if (action === 'rew') { await interaction.deferUpdate(); return rew(null, Number(arg) || 0); }
  if (action === 'card') { await interaction.deferUpdate(); return card(); }
  if (action === 'mem') { await interaction.deferUpdate(); return mem(); }

  // earning
  if (action === 'earnmsg') return await interaction.showModal(modal('setup:levels:earnmsgsave', 'xp for messages', input('min', 'Least xp per message (1 to 100)', s.xpMin, { max: 3 }), input('max', 'Most xp per message (1 to 100)', s.xpMax, { max: 3 }), input('wait', 'Seconds to wait between awards (5 to 3600)', s.cooldown, { max: 4 }))), true;
  if (action === 'earnmsgsave') {
    await interaction.deferUpdate();
    const lo = int(interaction.fields.getTextInputValue('min')), hi = int(interaction.fields.getTextInputValue('max')), wait = int(interaction.fields.getTextInputValue('wait'));
    const ok = (v, [a, b]) => v !== null && v >= a && v <= b;
    if (!ok(lo, levels.LIMITS.xp) || !ok(hi, levels.LIMITS.xp) || !ok(wait, levels.LIMITS.cooldown)) return earn(noteBad('Use whole numbers: xp from 1 to 100, and a wait from 5 to 3600 seconds.'));
    if (hi < lo) return earn(noteBad('The most cannot be lower than the least.'));
    save({ xpMin: lo, xpMax: hi, cooldown: wait }); done('message xp', `${lo}-${hi}, every ${wait}s`); return earn(noteGood('Saved.'));
  }
  if (action === 'earnvoice') return await interaction.showModal(modal('setup:levels:earnvoicesave', 'xp for voice', input('v', 'xp per voice minute (0 = off, max 60)', s.voiceXp, { max: 2 }))), true;
  if (action === 'earnvoicesave') {
    await interaction.deferUpdate();
    const v = int(interaction.fields.getTextInputValue('v'));
    if (v === null || v > levels.LIMITS.voiceXp[1]) return earn(noteBad('Use a whole number from 0 to 60.'));
    save({ voiceXp: v }); done('voice xp', `${v} a minute`); return earn(noteGood(v ? `${v} xp per minute in voice.` : 'Time in voice earns no xp now.'));
  }
  if (action === 'ignch') { await interaction.deferUpdate(); save({ ignoreChannels: [...interaction.channels.keys()] }); done('channels left out', `${interaction.channels.size}`); return earn(noteGood('Saved.')); }
  if (action === 'ignrole') { await interaction.deferUpdate(); save({ ignoreRoles: [...interaction.roles.keys()] }); done('roles left out', `${interaction.roles.size}`); return earn(noteGood('Saved.')); }

  // level-ups
  if (action === 'annmode') {
    await interaction.deferUpdate();
    const mode = interaction.values[0]; if (!levels.ANNOUNCE[mode]) return ann();
    save({ announce: mode }); done('level-up place', mode);
    return ann(mode === 'channel' && !s.channelId ? noteBad('Now pick the channel below.') : noteGood('Saved.'));
  }
  if (action === 'annch') {
    await interaction.deferUpdate();
    const c = interaction.channels.first(), missing = missingIn(c, guild, ['ViewChannel', 'SendMessages']);
    if (missing.length) return ann(noteBad(`I can't post in ${c}: missing **${missing.join(', ')}**.`));
    save({ channelId: c.id, announce: 'channel' }); done('level-up channel', `#${c.name}`); return ann(noteGood(`Level-ups go to ${c}.`));
  }
  if (action === 'anntext') return await interaction.showModal(modal('setup:levels:anntextsave', 'The level-up message', input('t', '{user} {mention} {level} {server}', s.text, { max: levels.LIMITS.text, long: true }))), true;
  if (action === 'anntextsave') {
    await interaction.deferUpdate();
    const t = interaction.fields.getTextInputValue('t').trim();
    if (!t) return ann(noteBad('The message cannot be empty. To stop level-up messages, set Where to Nowhere.'));
    save({ text: t }); done('level-up message', null, t); return ann(noteGood('Saved.'));
  }
  if (action === 'annprev') {
    const text = s.text.replace(/\{(user|mention|level|server)\}/g, (_, k) => ({ user: interaction.member?.displayName || by.username, mention: `<@${by.id}>`, level: '7', server: guild.name }[k]));
    return await interaction.reply({ content: `Preview:\n${text}`, flags: kit.ephemeral, allowedMentions: { parse: [] } }), true;
  }

  // level roles
  if (action === 'rewadd') {
    const r = interaction.roles.first(), why = guard.refusal(guild, r);
    if (why) { await interaction.deferUpdate(); return rew(noteBad(why)); }
    if (s.rewards.length >= levels.LIMITS.rewards) { await interaction.deferUpdate(); return rew(noteBad(`A server can have ${levels.LIMITS.rewards} level roles.`)); }
    return await interaction.showModal(modal(`setup:levels:rewaddsave:${r.id}`, clip(`Level for ${r.name}`, 45), input('level', 'The level that gives this role (1 to 500)', '', { max: 3, placeholder: 'For example 10' }))), true;
  }
  if (action === 'rewaddsave') {
    await interaction.deferUpdate();
    const lv = int(interaction.fields.getTextInputValue('level')), r = guild.roles.cache.get(arg), why = r && guard.refusal(guild, r);
    if (!r) return rew(noteBad('That role is gone.'));
    if (why) return rew(noteBad(why));
    if (lv === null || lv < 1 || lv > levels.LIMITS.maxLevel) return rew(noteBad('Use a whole number from 1 to 500.'));
    const rewards = [...s.rewards.filter(x => !(x.level === lv && x.roleId === r.id)), { level: lv, roleId: r.id }];
    save({ rewards }); done('level role added', `@${r.name} at level ${lv}`);
    return rew(noteGood(`${r} is given at level ${lv}.${s.on ? '' : ' Levels are off at the moment, so nobody earns xp yet.'}`));
  }
  if (action === 'rewdel') {
    await interaction.deferUpdate();
    const [lv, id] = interaction.values[0].split('.');
    save({ rewards: s.rewards.filter(x => !(String(x.level) === lv && x.roleId === id)) }); done('level role removed', `level ${lv}`);
    return rew(noteGood('Removed. Members who already have the role keep it.'));
  }
  if (action === 'rewstack') { await interaction.deferUpdate(); save({ stack: !s.stack }); done('keep earlier roles', s.stack ? 'off' : 'on'); return rew(noteGood(s.stack ? 'Only the highest level role stays now.' : 'Members keep every level role they earned.')); }
  if (action === 'rewsync') {
    await interaction.deferUpdate();
    const n = await levels.syncAll(guild); done('level roles given now', `${n} members`);
    return rew(noteGood(n ? `Gave or fixed level roles for ${plural(n, 'member')}.` : 'Everyone already has the level roles they earned.'));
  }

  // rank card
  if (action === 'cardstyle') { await interaction.deferUpdate(); save({ cardStyle: interaction.values[0] }); done('card background', interaction.values[0]); return card(noteGood('Saved.')); }
  if (action === 'cardaccent') return await interaction.showModal(modal('setup:levels:cardaccentsave', 'Accent colour', input('hex', 'Colour like #5865F2 (empty = default)', s.cardAccent || '', { max: 7, required: false }))), true;
  if (action === 'cardaccentsave') {
    await interaction.deferUpdate();
    const raw = interaction.fields.getTextInputValue('hex').trim(), hex = raw ? (raw.startsWith('#') ? raw : `#${raw}`) : null;
    if (hex && !/^#[0-9a-f]{6}$/i.test(hex)) return card(noteBad('Use six letters or numbers, like #5865F2.'));
    save({ cardAccent: hex ? hex.toUpperCase() : null }); done('card accent', hex || 'default'); return card(noteGood('Saved.'));
  }
  if (action === 'cardreset') { await interaction.deferUpdate(); save({ cardStyle: 'graphite', cardAccent: null }); done('card look reset'); return card(noteGood('Back to the default look.')); }
  if (action === 'cardprev') {
    await interaction.deferReply({ flags: kit.ephemeral });
    try { return await interaction.editReply({ content: 'A sample with made-up numbers:', files: [new AttachmentBuilder(await samplePng(guild, by, s), { name: 'rank-preview.png' })] }), true; }
    catch (err) { return interaction.editReply({ content: `I could not draw the card: ${err.message}` }), true; }
  }

  // members
  if (action === 'mempick') { await interaction.deferUpdate(); const u = interaction.users?.first(); if (!u) return mem(); return u.bot ? mem(noteBad('Bots do not have levels.')) : show(viewMember(guild, by, u.id)); }
  if (action === 'memlevel') return await interaction.showModal(modal(`setup:levels:memlevelsave:${arg}`, 'Set their level', input('level', 'Level (0 to 500)', levels.levelOf((await levels.get(guild.id, arg)).xp).level, { max: 3 }))), true;
  if (action === 'memlevelsave') {
    await interaction.deferUpdate();
    const lv = int(interaction.fields.getTextInputValue('level'));
    if (lv === null || lv > levels.LIMITS.maxLevel) return show(viewMember(guild, by, arg, noteBad('Use a whole number from 0 to 500.')));
    await levels.setXp(guild.id, arg, levels.xpAt(lv)); done('level set', `<@${arg}> to ${lv}`);
    const member = guild.members.cache.get(arg) || await guild.members.fetch(arg).catch(() => null);
    if (member) await levels.syncMember(guild, member, lv, s).catch(() => {});
    return show(viewMember(guild, by, arg, noteGood(`Set to level ${lv}.`)));
  }
  if (action === 'memreset') { await interaction.deferUpdate(); await levels.resetMember(guild.id, arg); done('member reset', `<@${arg}>`); return mem(noteGood('Their xp, messages and voice time are zero now.')); }
  if (action === 'resetall') { await interaction.deferUpdate(); return respond(interaction, viewResetAll(guild)); }
  if (action === 'resetallyes') { await interaction.deferUpdate(); await levels.resetAll(guild.id); done('everyone reset'); return mem(noteGood('Everyone starts again from zero.')); }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
