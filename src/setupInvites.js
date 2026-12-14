/**
 * /setup > Invites (engine: src/inviteTracker.js).
 *
 *   main     on/off, the log channel, the way into the other pages
 *   rules    what does not count: new accounts, people who leave at once, people who come back, people who left
 *   rewards  roles given at a number of invites
 *   links    personal links for members
 *   log      where joins and leaves are posted
 *
 * customIds: setup:invites[:<action>[:<arg>]]
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType, MessageFlags, PermissionFlagsBits } = require('discord.js');
const kit = require('./setupKit');
const tracker = require('./inviteTracker');
const { setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const { chan, noteBad, noteGood, respond, screen, bar, missingIn, POST_PERMS } = kit;
const PAGES = ['invites'];
const owns = (page) => PAGES.includes(page);
const SECTION = 'Invite tracking';
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const toggle = (id, label, on) => button(id, `${on ? 'Turn off' : 'Turn on'} ${String(label).replace(/^./, c => c.toLowerCase())}`, on ? ButtonStyle.Secondary : ButtonStyle.Success);
const clip = (t, n) => { const s = String(t ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const eph = (payload) => ({ ...payload, flags: (payload.flags || 0) | MessageFlags.Ephemeral });
const yes = (v) => (v ? 'Yes' : 'No');
const days = (n) => (n ? `${n} day${n === 1 ? '' : 's'}` : 'off');
const mins = (n) => (n ? `${n} minute${n === 1 ? '' : 's'}` : 'off');

function menu(id, placeholder, options) { return row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(clip(placeholder, 150)).addOptions(options.slice(0, 25))); }
const chanPick = (id, placeholder, current, types = [ChannelType.GuildText, ChannelType.GuildAnnouncement]) => {
  const m = new ChannelSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setChannelTypes(...types).setMinValues(0).setMaxValues(1);
  if (current) m.setDefaultChannels(current);
  return row(m);
};

const stateOf = (st, guild) => (!st.on ? 'off' : (guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild) ? 'on' : 'setup'));

function viewMain(guild, user, note) {
  const st = tracker.settings(guild.id), canRead = guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild), warm = tracker.cache.has(guild.id);
  const embed = screen({
    section: SECTION, title: 'Invite tracking', state: stateOf(st, guild),
    note: [note, !canRead ? noteBad('I need the **Manage Server** permission to see which link someone used. Use the update-permissions link from /setup > Permission check.') : null, st.on && canRead && !warm ? 'I read your invite links the first time someone joins.' : null].filter(Boolean).join('\n') || null,
    intro: 'Works out which invite link each new member used, so you know who brought them. Members see their numbers with /invites.',
    fields: [
      ['Does not count', [st.minAgeDays ? `accounts under ${days(st.minAgeDays)} old` : null, st.quickLeaveMin ? `leaving within ${mins(st.quickLeaveMin)}` : null, st.rejoin ? 'coming back the same way' : null, st.rejoinAny ? 'coming back through any link' : null].filter(Boolean).join(', ') || 'Nothing is left out'],
      ['Farming alert', st.burst.on ? `More than ${st.burst.joins} joins from one inviter in ${mins(st.burst.minutes)}${st.logChannelId ? '' : ' (needs a log channel)'}` : 'Off'],
      ['People who left', st.leaversCount ? 'Still count' : 'Do not count'], ['Rewards', st.rewards.on ? `${st.rewards.tiers.length} role${st.rewards.tiers.length === 1 ? '' : 's'}` : 'Off'],
      ['Personal links', st.links.on ? 'On' : 'Off'], ['Log', st.logChannelId ? `${chan(st.logChannelId)} (${[st.logJoins ? 'joins' : null, st.logLeaves ? 'leaves' : null].filter(Boolean).join(', ') || 'nothing chosen'})` : 'Off'],
    ],
  });
  return { embeds: [embed], components: [
    row(button('setup:invites:rules', 'What counts', ButtonStyle.Primary), button('setup:invites:rewards', 'Rewards', ButtonStyle.Primary), button('setup:invites:farm', 'Farming alert'), button('setup:invites:links', 'Personal links'), button('setup:invites:log', 'Log')),
    bar({ toggle: { id: 'setup:invites:tg', on: st.on }, preview: 'setup:invites:pv', reset: 'setup:invites:rs', extra: [button('setup:invites:rm', 'Remove feature', ButtonStyle.Danger)] }),
  ] };
}

function viewRules(guild, note) {
  const st = tracker.settings(guild.id);
  const embed = screen({ section: SECTION, title: 'What counts', state: null, note, intro: 'A join that breaks a rule is shown as "not counted" and never adds to anyone\'s total.',
    fields: [['New accounts', st.minAgeDays ? `Under ${days(st.minAgeDays)} old: not counted` : 'Every account counts'], ['Leaving at once', st.quickLeaveMin ? `Gone within ${mins(st.quickLeaveMin)}: not counted` : 'Always counted'],
      ['Coming back', st.rejoin ? 'Joining again with the same person\'s link counts once' : 'Counts every time'], ['Coming back through another link', st.rejoinAny ? 'Someone who joined through an invite before does not count again, whoever invited them' : 'Counts for the new inviter'], ['People who left', st.leaversCount ? 'Still count towards the total' : 'Do not count towards the total']] });
  return { embeds: [embed], components: [
    menu('setup:invites:age', 'Accounts younger than this do not count', tracker.AGE_CHOICES.map(v => ({ label: v ? `Under ${days(v)} old` : 'Every account counts', value: String(v), default: st.minAgeDays === v }))),
    menu('setup:invites:quick', 'People who leave within this long do not count', tracker.QUICK_CHOICES.map(v => ({ label: v ? `Within ${mins(v)}` : 'Always count them', value: String(v), default: st.quickLeaveMin === v }))),
    row(toggle('setup:invites:rj', 'Coming back counts once', st.rejoin), toggle('setup:invites:rja', 'Coming back through any link counts once', st.rejoinAny), toggle('setup:invites:lv', 'People who left still count', st.leaversCount)),
    bar({ back: ['invites', 'Back'] }),
  ] };
}

function viewFarm(guild, note) {
  const st = tracker.settings(guild.id);
  const embed = screen({ section: SECTION, title: 'Farming alert', state: st.burst.on ? 'on' : 'off',
    note: [note, st.burst.on && !st.logChannelId ? noteBad('There is no invite log channel yet, so nobody would see the alert. Choose one under **Log**.') : null].filter(Boolean).join('\n') || null,
    intro: 'Tells staff in the invite log when one inviter brings in a lot of members in a short time. It can be a link that took off, or accounts made to boost invites. The alert changes nothing: the joins still count.',
    fields: [['Alert when', `More than ${st.burst.joins} joins from one inviter in ${mins(st.burst.minutes)}`], ['Where', st.logChannelId ? chan(st.logChannelId) : 'No invite log channel yet']] });
  return { embeds: [embed], components: [
    menu('setup:invites:fjoins', 'More than how many joins?', tracker.FARM_JOINS.map(v => ({ label: `More than ${v} joins`, value: String(v), default: st.burst.joins === v }))),
    menu('setup:invites:fmin', 'In how long?', tracker.FARM_MINUTES.map(v => ({ label: `Within ${mins(v)}`, value: String(v), default: st.burst.minutes === v }))),
    bar({ toggle: { id: 'setup:invites:fon', on: st.burst.on }, preview: 'setup:invites:pv', back: ['invites', 'Back'] }),
  ] };
}

function viewRewards(guild, sel, note) {
  const st = tracker.settings(guild.id), tiers = st.rewards.tiers, cur = tiers.find(t => t.roleId === sel) || tiers[0] || null;
  const embed = screen({ section: SECTION, title: 'Invite rewards', state: st.rewards.on ? 'on' : 'off',
    note: [note, !guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles) ? noteBad('I need **Manage Roles** to give these.') : null].filter(Boolean).join('\n') || null,
    intro: 'Members get a role when their total reaches a number. The role must be below mine.',
    fields: [['Rewards', tiers.length ? tiers.map(t => `**${t.count}** invites → <@&${t.roleId}>`).join('\n') : '*none yet*'], ['Take the role back', st.rewards.remove ? 'Yes, when the total drops below the number' : 'No, they keep it']] });
  const comps = [];
  if (tiers.length) comps.push(menu('setup:invites:tpick', 'Which reward?', tiers.map(t => ({ label: `${t.count} invites`, value: t.roleId, description: clip(guild.roles.cache.get(t.roleId)?.name || 'Deleted role', 100), default: cur && t.roleId === cur.roleId }))));
  comps.push(row(toggle('setup:invites:ron', 'Rewards', st.rewards.on), toggle('setup:invites:rrm', 'Take back', st.rewards.remove), ...(st.rewards.tiers.length < tracker.MAX_TIERS ? [button('setup:invites:tadd', 'Add a reward', ButtonStyle.Primary)] : []), ...(cur ? [button(`setup:invites:tdel:${cur.roleId}`, 'Remove this one', ButtonStyle.Danger)] : [])));
  comps.push(bar({ back: ['invites', 'Back'] }));
  return { embeds: [embed], components: comps };
}

function viewAddReward(guild, count, note) {
  const embed = screen({ section: SECTION, title: 'Add a reward', state: null, note, intro: `Pick the role members get at **${count}** invites.` });
  return { embeds: [embed], components: [row(new RoleSelectMenuBuilder().setCustomId(`setup:invites:tnew:${count}`).setPlaceholder('Which role?').setMinValues(1).setMaxValues(1)), bar({ back: ['invites:rewards', 'Back'] })] };
}

function viewLinks(guild, note) {
  const st = tracker.settings(guild.id), can = guild.members.me?.permissions.has(PermissionFlagsBits.CreateInstantInvite);
  const embed = screen({ section: SECTION, title: 'Personal links', state: st.links.on ? 'on' : 'off',
    note: [note, !can ? noteBad('I need **Create Invite** to make links.') : null].filter(Boolean).join('\n') || null,
    intro: 'With /invites link a member gets their own permanent link. Everyone who joins with it is counted for them.',
    fields: [['Personal links', st.links.on ? 'On' : 'Off'], ['Links point to', st.links.channelId && guild.channels.cache.has(st.links.channelId) ? chan(st.links.channelId) : 'The rules or welcome channel (automatic)']] });
  return { embeds: [embed], components: [chanPick('setup:invites:lch', 'Which channel do links point to? (optional)', st.links.channelId, [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice]), row(toggle('setup:invites:lon', 'Personal links', st.links.on)), bar({ back: ['invites', 'Back'] })] };
}

function viewLog(guild, note) {
  const st = tracker.settings(guild.id);
  const embed = screen({ section: SECTION, title: 'Invite log', state: st.logChannelId ? 'on' : 'off', note, intro: 'Staff see who joined with which link, and who left. Keep this channel private.',
    fields: [['Channel', chan(st.logChannelId)], ['Joins', yes(st.logJoins)], ['Leaves', yes(st.logLeaves)]] });
  return { embeds: [embed], components: [chanPick('setup:invites:lgc', 'Where should it be posted?', st.logChannelId), row(toggle('setup:invites:lgj', 'Joins', st.logJoins), toggle('setup:invites:lgl', 'Leaves', st.logLeaves)),
    bar({ preview: 'setup:invites:pv', back: ['invites', 'Back'], extra: [button('setup:invites:mklog', 'Make a log channel for me', ButtonStyle.Primary, !!st.logChannelId)] })] };
}

function viewConfirm(title, yesId, text) {
  return { embeds: [screen({ section: SECTION, title, state: null, intro: text, colour: kit.RED })], components: [row(button(yesId, 'Yes, do it', ButtonStyle.Danger), button('setup:invites', 'No, keep it'))] };
}

const VIEWS = { invites: (guild, user, note) => viewMain(guild, user, note) };

function preview(guild, by) {
  const fake = { id: by.id, toString: () => `<@${by.id}>` };
  return [tracker.joinEmbed(fake, { kind: 'invite', code: 'abc123', inviterId: by.id }, null, 12), tracker.joinEmbed(fake, { kind: 'invite', code: 'abc123', inviterId: by.id }, 'the account is under 3 days old', 12), tracker.joinEmbed(fake, { kind: 'vanity' }, null, 0), tracker.farmEmbed(by.id, ['1', '2', '3', '4', '5', '6'].map((n, i) => ({ user_id: String(BigInt(by.id) + BigInt(i)), left_at: i === 5 ? 1 : null, fake: i === 4 ? 1 : 0 })), tracker.settings(guild.id))];
}

async function handle(interaction, { guild, by, action, arg }) {
  const done = (what, details) => audit({ action: `Setup: invites, ${what}`, actor: by, guild, details });
  const st = () => tracker.settings(guild.id);
  const patch = (obj) => tracker.save(guild.id, obj);
  const upd = () => interaction.deferUpdate();
  const main = (note) => respond(interaction, viewMain(guild, by, note));
  const show = (view) => respond(interaction, view);

  if (!action) return main();
  if (action === 'tg') {
    await upd(); const now = st().on; patch({ on: !now }); done(`tracking ${!now ? 'on' : 'off'}`);
    if (!now) tracker.warm(guild).catch(() => {});
    return main(noteGood(!now ? 'Invite tracking is on. Joins are placed from now on; earlier members stay "unknown".' : 'Invite tracking is off. Your settings and counts are kept.'));
  }
  if (action === 'rules') return show(viewRules(guild));
  if (action === 'farm') return show(viewFarm(guild));
  if (action === 'rewards') return show(viewRewards(guild, null));
  if (action === 'links') return show(viewLinks(guild));
  if (action === 'log') return show(viewLog(guild));
  if (action === 'rs') { await upd(); patch({ minAgeDays: tracker.DEFAULTS.minAgeDays, quickLeaveMin: tracker.DEFAULTS.quickLeaveMin, rejoin: true, rejoinAny: false, burst: { on: false, joins: tracker.DEFAULTS.burst.joins, minutes: tracker.DEFAULTS.burst.minutes }, leaversCount: false, logJoins: true, logLeaves: false, links: { on: true, channelId: null }, rewards: { on: false, remove: true } }); done('settings reset'); return main(noteGood('Back to the defaults. Your log channel and rewards were kept; the rewards are switched off.')); }
  if (action === 'rm') return show(viewConfirm('Remove invite tracking?', 'setup:invites:rmy', 'This clears the invite settings, including your rewards and log channel. The counts already collected are kept, and tracking can be turned on again later. To just pause it, use the On/Off button instead.'));
  if (action === 'rmy') { await upd(); setGuildConfig(guild.id, { invites: null }); done('feature removed'); return main(noteGood('Invite tracking was removed from this server\'s setup.')); }
  if (action === 'pv') return interaction.reply(eph({ content: '**Preview of the log lines.** Counted, not counted, a custom link, and the farming alert.', embeds: preview(guild, by) }));

  // what counts
  if (action === 'age' || action === 'quick') { await upd(); const n = Number(interaction.values[0]); patch({ [action === 'age' ? 'minAgeDays' : 'quickLeaveMin']: n }); done(`rule ${action}`, String(n)); return show(viewRules(guild, noteGood('Saved. It applies to joins from now on.'))); }
  if (action === 'rja') { await upd(); patch({ rejoinAny: !st().rejoinAny }); done('rule rejoinAny'); return show(viewRules(guild, noteGood(st().rejoinAny ? 'Saved. It applies to members who join from now on.' : 'Saved.'))); }
  if (action === 'fon') { await upd(); patch({ burst: { on: !st().burst.on } }); done('farming alert toggled'); return show(viewFarm(guild)); }
  if (action === 'fjoins' || action === 'fmin') {
    await upd(); const n = Number(interaction.values[0]), choices = action === 'fjoins' ? tracker.FARM_JOINS : tracker.FARM_MINUTES;
    if (!choices.includes(n)) return show(viewFarm(guild));
    patch({ burst: { [action === 'fjoins' ? 'joins' : 'minutes']: n } }); done(`farming alert ${action}`, String(n)); return show(viewFarm(guild, noteGood('Saved.')));
  }
  if (action === 'rj' || action === 'lv') { await upd(); const key = action === 'rj' ? 'rejoin' : 'leaversCount'; patch({ [key]: !st()[key] }); done(`rule ${key}`); return show(viewRules(guild, noteGood(action === 'lv' ? 'Saved. Totals change straight away.' : 'Saved.'))); }

  // rewards
  if (action === 'ron') { await upd(); patch({ rewards: { on: !st().rewards.on } }); done('rewards toggled'); return show(viewRewards(guild, null)); }
  if (action === 'rrm') { await upd(); patch({ rewards: { remove: !st().rewards.remove } }); return show(viewRewards(guild, null)); }
  if (action === 'tpick') { await upd(); return show(viewRewards(guild, interaction.values[0])); }
  if (action === 'tadd') return interaction.showModal(new ModalBuilder().setCustomId('setup:invites:taddm').setTitle('Add a reward').addComponents(row(new TextInputBuilder().setCustomId('count').setLabel('How many invites?').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(5).setPlaceholder('10'))));
  if (action === 'taddm') {
    const n = Number(interaction.fields.getTextInputValue('count').trim());
    if (!Number.isInteger(n) || n < 1 || n > 100000) return show(viewRewards(guild, null, noteBad('Use a whole number from 1 to 100000.')));
    if (st().rewards.tiers.some(t => t.count === n)) return show(viewRewards(guild, null, noteBad(`There is already a reward at ${n} invites.`)));
    return show(viewAddReward(guild, n));
  }
  if (action === 'tnew') {
    await upd(); const n = Number(arg), role = interaction.roles.first();
    if (!role || !Number.isInteger(n)) return show(viewRewards(guild, null));
    const refused = require('./roleGuard').refusal(guild, role); if (refused) return show(viewRewards(guild, null, noteBad(refused)));
    const tiers = st().rewards.tiers;
    if (tiers.length >= tracker.MAX_TIERS) return show(viewRewards(guild, null, noteBad(`A server can have ${tracker.MAX_TIERS} rewards.`)));
    if (tiers.some(t => t.roleId === role.id)) return show(viewRewards(guild, null, noteBad(`${role} is already a reward. Remove that one first.`)));
    patch({ rewards: { tiers: [...tiers, { count: n, roleId: role.id }] } }); done('reward added', `${n} → ${role.name}`);
    return show(viewRewards(guild, role.id, noteGood(`Members get ${role} at **${n}** invites. Turn Rewards on if it is off.`)));
  }
  if (action === 'tdel') { await upd(); patch({ rewards: { tiers: st().rewards.tiers.filter(t => t.roleId !== arg) } }); done('reward removed'); return show(viewRewards(guild, null, noteGood('Removed. Roles already given stay with the members.'))); }

  // links
  if (action === 'lon') { await upd(); patch({ links: { on: !st().links.on } }); done('personal links toggled'); return show(viewLinks(guild)); }
  if (action === 'lch') {
    await upd(); const channel = interaction.channels.first();
    if (!channel) { patch({ links: { channelId: null } }); return show(viewLinks(guild, noteGood('Links point to the rules or welcome channel.'))); }
    if (!channel.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.CreateInstantInvite)) return show(viewLinks(guild, noteBad(`I can't make links to ${channel}. I need **Create Invite** there.`)));
    patch({ links: { channelId: channel.id } }); done('link channel', `#${channel.name}`); return show(viewLinks(guild, noteGood(`New links point to ${channel}. Links already made stay as they are.`)));
  }

  // log
  if (action === 'lgc') {
    await upd(); const channel = interaction.channels.first();
    if (!channel) { patch({ logChannelId: null }); return show(viewLog(guild, noteGood('The log is off.'))); }
    const missing = missingIn(channel, guild, POST_PERMS); if (missing.length) return show(viewLog(guild, noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`)));
    patch({ logChannelId: channel.id }); done('log channel', `#${channel.name}`); return show(viewLog(guild, noteGood(`Posting in ${channel}. Make sure only staff can see it.`)));
  }
  if (action === 'lgj' || action === 'lgl') { await upd(); const key = action === 'lgj' ? 'logJoins' : 'logLeaves'; patch({ [key]: !st()[key] }); done(`log ${key}`); return show(viewLog(guild)); }
  if (action === 'mklog') {
    return require('./channelStep').open(interaction, {
      feature: 'invites', title: 'The invite log channel', intro: 'Only staff can see this channel. It shows who joined with which link.',
      items: [{ key: 'invite-log', name: 'invite-log', kind: 'text', topic: 'Who joined with which invite link', locked: true }],
      overwrites: (g) => [{ id: g.id, deny: ['ViewChannel'] }, { id: g.members.me.id, allow: ['ViewChannel', 'SendMessages', 'EmbedLinks'] }],
      cancelled: async () => viewLog(guild),
      onDone: async (i, created) => { const c = guild.channels.cache.get(created[0]?.id); if (!c) return viewLog(guild, noteBad('The channel was made, but I can no longer see it.')); patch({ logChannelId: c.id }); done('log channel made', `#${c.name}`); return viewLog(guild, noteGood(`Made ${c}. Only staff can see it. Give your staff roles access to it.`)); },
    });
  }
  log('WARN', 'Unknown invites setup action', { action });
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
