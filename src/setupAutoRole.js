/**
 * /setup > Auto roles: roles new members and new bots get by themselves, and when they get them.
 * (Engine: src/autoRoles.js. The roles and "when" are the same settings that used to sit under Welcome & leave > extras.)
 *
 * Pages: the main page (roles for people, when), bots (roles for new bots) and rules (wait first, account age, returning members, log channel).
 * customIds: setup:autorole[:<action>[:<page>]]   actions: roles · when · clear · pg · bots · dly · dlym · age · agem · agemode · rej · log
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const kit = require('./setupKit');
const welcome = require('./welcome');
const ar = require('./autoRoles');
const guard = require('./roleGuard');
const { setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');

const { BLUE, role, chan, noteBad, noteGood, backButton, respond, missingIn } = kit;
const PAGES = ['autorole'];
const owns = (page) => PAGES.includes(page);
const SUBS = ['bots', 'rules'];

const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const input = (id, label, value, placeholder) => row(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(5).setValue(value || '').setPlaceholder(placeholder || ''));
const roleList = (guild, ids) => ids.filter(id => guild.roles.cache.has(id)).map(id => { const why = guard.refusal(guild, guild.roles.cache.get(id)); return `${why ? '⚠️' : '✅'} ${role(id)}${why ? `: ${why}` : ''}`; });
const minutesText = (m) => (m % 60 === 0 && m >= 60 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minute${m === 1 ? '' : 's'}`);

function viewAutoRole(guild, user, note, sub = null) {
  const s = ar.settings(guild.id), humans = s.humans.filter(id => guild.roles.cache.has(id)), bots = s.bots.filter(id => guild.roles.cache.has(id));
  const when = s.when, verifying = s.verifying;
  const warnings = [
    verifying && when !== 'verified' ? '⚠️ **Verification is switched on, so these roles are not given.** Verification decides who gets which role. Pick **After they pass verification** to give them once someone passes it, or turn Verification off.' : null,
    !verifying && when === 'verified' ? '⚠️ **Verification is not set up, so nobody gets these roles.** Set it up under **Verification**, or pick another time.' : null,
    !verifying && humans.length && when === 'join' ? 'ℹ️ If you use Discord\'s rules screening, pick **After they accept the rules**: a role given the moment someone joins skips the screening.' : null,
    !verifying && humans.length && (when === 'onboarding' || when === 'both') ? 'ℹ️ This waits for Discord\'s onboarding, so onboarding must be switched on in Server Settings > Onboarding. If it is off nobody will get the roles.' : null,
  ];

  if (sub === 'bots') {
    const embed = new EmbedBuilder().setColor(BLUE).setTitle('Auto roles: bots').setDescription([note,
      'Roles a new **bot** gets the moment it joins, like a "Bots" role. People never get these, and bots never get the roles for people.',
      `**Roles for bots:** ${bots.length ? `\n${roleList(guild, bots).join('\n')}` : '*none*'}`].filter(Boolean).join('\n\n'));
    const menu = new RoleSelectMenuBuilder().setCustomId('setup:autorole:bots').setPlaceholder('Roles to give every new bot').setMinValues(0).setMaxValues(ar.MAX_ROLES);
    if (bots.length) menu.setDefaultRoles(...bots);
    return { embeds: [embed], components: [row(menu), row(backButton('autorole'))] };
  }

  if (sub === 'rules') {
    const log = guild.channels.cache.get(s.logChannelId) ? s.logChannelId : null;
    const embed = new EmbedBuilder().setColor(BLUE).setTitle('Auto roles: waiting and rules').setDescription([note,
      'These apply to people, not bots.',
      `**Wait before giving them:** ${s.delayMin ? minutesText(s.delayMin) : 'no wait'}\n*Counted from the moment they would get them. A short wait gives your other bots time to act first.*`,
      `**The account has to be at least:** ${s.minAgeDays ? `${s.minAgeDays} day${s.minAgeDays === 1 ? '' : 's'} old` : 'any age'}${s.minAgeDays ? `\n*If it is younger: ${s.ageMode === 'wait' ? 'they get the roles once the account is old enough' : 'they never get them'}.*` : ''}`,
      `**Members who come back:** ${s.rejoin === 'skip' ? 'do not get the roles again' : 'get the roles again'}\n*Uses the join and leave history, which is kept for 90 days.*`,
      `**Log channel:** ${chan(log)}\n*A line each time roles are given, skipped or have to wait.*`].join('\n\n'));
    const logMenu = new ChannelSelectMenuBuilder().setCustomId('setup:autorole:log').setPlaceholder('A channel for the log (optional)').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(0).setMaxValues(1);
    if (log) logMenu.setDefaultChannels(log);
    return { embeds: [embed], components: [row(logMenu),
      row(btn('setup:autorole:dly', 'Wait first…'), btn('setup:autorole:age', 'Account age…'), btn('setup:autorole:agemode', `Too new: ${s.ageMode === 'wait' ? 'wait' : 'skip'}`, ButtonStyle.Secondary, !s.minAgeDays), btn('setup:autorole:rej', `Coming back: ${s.rejoin === 'skip' ? 'skip' : 'again'}`), backButton('autorole'))] };
  }

  const lines = roleList(guild, humans);
  const extras = [s.delayMin ? `waits ${minutesText(s.delayMin)}` : null, s.minAgeDays ? `account at least ${s.minAgeDays} day${s.minAgeDays === 1 ? '' : 's'} old` : null, s.rejoin === 'skip' ? 'not for returning members' : null, s.logChannelId ? 'logged' : null].filter(Boolean);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Auto roles').setDescription([note,
    'Roles every new member gets by themselves. A member who already has a role is skipped.',
    `**Roles for people:** ${humans.length ? '' : '*none*'}${lines.length ? `\n${lines.join('\n')}` : ''}`,
    `**They get them:** ${welcome.WHEN[when].label}\n*${welcome.WHEN[when].desc}*`,
    `**Roles for bots:** ${bots.length ? bots.map(role).join(' ') : '*none*'}`,
    extras.length ? `**Also:** ${extras.join(' · ')}` : null,
    ...warnings,
    '*Roles to pick from later (games, pings, colours) belong in **Role menus**.*',
  ].filter(v => v !== null && v !== undefined && v !== '').join('\n\n'));

  const roleMenu = new RoleSelectMenuBuilder().setCustomId('setup:autorole:roles').setPlaceholder('Roles to give every new member').setMinValues(0).setMaxValues(ar.MAX_ROLES);
  if (humans.length) roleMenu.setDefaultRoles(...humans);
  const whenMenu = new StringSelectMenuBuilder().setCustomId('setup:autorole:when').setPlaceholder('When they get the roles')
    .addOptions(Object.entries(welcome.WHEN).map(([value, w]) => ({ label: w.label, value, description: w.desc.slice(0, 100), default: when === value })));
  const buttons = [btn('setup:autorole:pg:bots', 'Bot roles…'), btn('setup:autorole:pg:rules', 'Waiting and rules…'), btn('setup:autorole:clear', 'Remove all', ButtonStyle.Danger, !humans.length && !bots.length)];
  if (verifying) buttons.push(btn('setup:verify', 'Verification…'));
  buttons.push(backButton());
  return { embeds: [embed], components: [row(roleMenu), row(whenMenu), row(...buttons)] };
}

const VIEWS = { autorole: viewAutoRole };

async function handle(interaction, { guild, by, action, arg }) {
  const done = (what, details) => audit({ action: `Setup: auto roles, ${what}`, actor: by, guild, details });
  const show = (note, sub = null) => respond(interaction, viewAutoRole(guild, by, note, sub));
  const patch = (o) => setGuildConfig(guild.id, o);
  if (!action) return show();

  if (action === 'pg') { await interaction.deferUpdate(); return show(null, SUBS.includes(arg) ? arg : null); }

  if (action === 'roles' || action === 'bots') {
    await interaction.deferUpdate();
    const picked = [...interaction.roles.values()];
    const bad = picked.filter(r => guard.refusal(guild, r));
    const kept = picked.filter(r => !bad.includes(r));
    patch(action === 'roles' ? { welcomeRoleIds: kept.map(r => r.id) } : { autoBotRoleIds: kept.map(r => r.id) });
    done(action === 'roles' ? 'roles' : 'bot roles', kept.map(r => r.name).join(', ') || 'none');
    return show(bad.length ? noteBad(`${bad.map(r => guard.refusal(guild, r)).join(' ')} The others were saved.`) : noteGood(kept.length ? 'Saved.' : 'No roles are given now.'), action === 'bots' ? 'bots' : null);
  }
  if (action === 'when') {
    await interaction.deferUpdate();
    const v = interaction.values[0];
    if (!welcome.WHEN[v]) return show(noteBad('Pick one of the options.'));
    patch({ welcomeRoleWhen: v });
    done('timing', welcome.WHEN[v].label);
    return show(noteGood('Saved.'));
  }
  if (action === 'clear') {
    await interaction.deferUpdate();
    patch({ welcomeRoleIds: [], welcomeRoleWhen: null, autoBotRoleIds: [] });
    done('all roles removed');
    return show(noteGood('No roles are given to new members or bots now.'));
  }

  // the waiting and rules page
  if (action === 'dly') return interaction.showModal(new ModalBuilder().setCustomId('setup:autorole:dlym').setTitle('Wait before giving the roles').addComponents(input('mins', `Minutes to wait (0 to ${ar.MAX_DELAY})`, ar.settings(guild.id).delayMin ? String(ar.settings(guild.id).delayMin) : '', 'Empty or 0 for no wait')));
  if (action === 'age') return interaction.showModal(new ModalBuilder().setCustomId('setup:autorole:agem').setTitle('Account age').addComponents(input('days', `Days old the account must be (0 to ${ar.MAX_AGE})`, ar.settings(guild.id).minAgeDays ? String(ar.settings(guild.id).minAgeDays) : '', 'Empty or 0 for any age')));
  if (action === 'dlym' || action === 'agem') {
    await interaction.deferUpdate();
    const raw = interaction.fields.getTextInputValue(action === 'dlym' ? 'mins' : 'days').trim(), max = action === 'dlym' ? ar.MAX_DELAY : ar.MAX_AGE;
    if (raw && !/^\d{1,4}$/.test(raw)) return show(noteBad(`Use a whole number from 0 to ${max}.`), 'rules');
    const n = raw ? Number(raw) : 0;
    if (n > max) return show(noteBad(`Use a whole number from 0 to ${max}.`), 'rules');
    patch(action === 'dlym' ? { autoDelayMin: n || null } : { autoMinAgeDays: n || null });
    done(action === 'dlym' ? 'wait' : 'account age', String(n));
    return show(noteGood('Saved.'), 'rules');
  }
  if (action === 'agemode' || action === 'rej') {
    await interaction.deferUpdate();
    const s = ar.settings(guild.id);
    if (action === 'agemode') patch({ autoAgeMode: s.ageMode === 'wait' ? 'skip' : 'wait' }); else patch({ autoRejoin: s.rejoin === 'skip' ? 'again' : 'skip' });
    done(action === 'agemode' ? 'account too new' : 'returning members');
    return show(noteGood('Saved.'), 'rules');
  }
  if (action === 'log') {
    await interaction.deferUpdate();
    const ch = interaction.channels?.first?.();
    if (ch) { const missing = missingIn(ch, guild); if (missing.length) return show(noteBad(`I can't post in ${ch}: missing **${missing.join(', ')}**.`), 'rules'); }
    patch({ autoLogChannelId: ch?.id || null });
    done('log channel', ch ? `#${ch.name}` : 'none');
    return show(noteGood(ch ? 'Saved.' : 'No log channel.'), 'rules');
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
