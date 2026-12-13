/**
 * /setup > Auto roles: roles new members and new bots get by themselves, and when they get them.
 * (Engine: src/autoRoles.js. The roles and "when" are the same settings that used to sit under Welcome & leave > extras.)
 *
 * Pages: the main page (roles for people, when), bots (roles for new bots) and rules (wait first, account age, returning members, log channel).
 * customIds: setup:autorole[:<action>[:<page>]]   actions: roles · when · clear · pg · bots · dly · dlym · age · agem · agemode · rej · log
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const kit = require('./setupKit');
const welcome = require('./welcome');
const ar = require('./autoRoles');
const guard = require('./roleGuard');
const { setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');

const { role, chan, noteBad, noteGood, respond, missingIn, screen, bar } = kit;

kit.helpFor('autorole', 'Roles every new member gets by themselves, and when they get them. People and bots have their own lists.\n\n**When** decides the moment: straight away, after they accept the rules screening, after they pass verification, or after Discord onboarding. If Verification is on it decides who gets which role.\n\n**Waiting and rules** adds a wait, a minimum account age, what to do with members who come back, and a log channel.\n\nOn/Off pauses all auto roles without losing your list. Reset to default clears the lists and the timing.\n\nRoles to pick from later (games, pings, colours) belong in Role menus.');
const PAGES = ['autorole'];
const owns = (page) => PAGES.includes(page);
const SUBS = ['bots', 'rules'];

const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const input = (id, label, value, placeholder) => row(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(5).setValue(value || '').setPlaceholder(placeholder || ''));
const roleList = (guild, ids) => ids.filter(id => guild.roles.cache.has(id)).map(id => { const why = guard.refusal(guild, guild.roles.cache.get(id)); return `${why ? '⚠️' : '✅'} ${role(id)}${why ? `: ${why}` : ''}`; });
const minutesText = (m) => (m % 60 === 0 && m >= 60 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minute${m === 1 ? '' : 's'}`);

async function viewAutoRole(guild, user, note, sub = null) {
  const onb = sub ? null : await require('./discordOnboarding').summaryLine(guild);
  const s = ar.settings(guild.id), humans = s.humans.filter(id => guild.roles.cache.has(id)), bots = s.bots.filter(id => guild.roles.cache.has(id));
  const when = s.when, verifying = s.verifying;
  const warnings = [
    verifying && when !== 'verified' ? '⚠️ **Verification is switched on, so these roles are not given.** Verification decides who gets which role. Pick **After they pass verification** to give them once someone passes it, or turn Verification off.' : null,
    !verifying && when === 'verified' ? '⚠️ **Verification is not set up, so nobody gets these roles.** Set it up under **Verification**, or pick another time.' : null,
    !verifying && humans.length && when === 'join' ? 'ℹ️ If you use Discord\'s rules screening, pick **After they accept the rules**: a role given the moment someone joins skips the screening.' : null,
    !verifying && humans.length && (when === 'onboarding' || when === 'both') && onb && onb.ok && !onb.enabled ? 'ℹ️ This waits for Discord\'s onboarding, and onboarding is **off**, so nobody gets the roles. Turn it on in /setup > Discord Onboarding.' : null,
    !verifying && humans.length && (when === 'onboarding' || when === 'both') && !(onb && onb.ok) ? 'ℹ️ This waits for Discord\'s onboarding, so onboarding must be switched on in Server Settings > Onboarding. If it is off nobody will get the roles.' : null,
  ];

  if (sub === 'bots') {
    const embed = screen({ section: 'Auto roles', title: 'Roles for bots', state: bots.length ? 'on' : 'off', note,
      intro: 'Roles a new bot gets the moment it joins, like a "Bots" role. People never get these, and bots never get the roles for people.',
      fields: [['Roles for bots', bots.length ? roleList(guild, bots).join('\n') : 'None']] });
    const menu = new RoleSelectMenuBuilder().setCustomId('setup:autorole:bots').setPlaceholder('Roles to give every new bot').setMinValues(0).setMaxValues(ar.MAX_ROLES);
    if (bots.length) menu.setDefaultRoles(...bots);
    return { embeds: [embed], components: [row(menu), bar({ back: ['autorole', 'Back'] })] };
  }

  if (sub === 'rules') {
    const log = guild.channels.cache.get(s.logChannelId) ? s.logChannelId : null;
    const embed = screen({ section: 'Auto roles', title: 'Waiting and rules', state: null, note, intro: 'These apply to people, not bots.',
      fields: [
        ['Wait before giving them', `${s.delayMin ? minutesText(s.delayMin) : 'No wait'}\nA short wait gives your other bots time to act first.`],
        ['Account has to be', s.minAgeDays ? `At least ${s.minAgeDays} day${s.minAgeDays === 1 ? '' : 's'} old\nIf younger: ${s.ageMode === 'wait' ? 'they get the roles once the account is old enough' : 'they never get them'}` : 'Any age'],
        ['Members who come back', `${s.rejoin === 'skip' ? 'Do not get the roles again' : 'Get the roles again'}\nUses the join and leave history, kept for 90 days.`],
        ['Log channel', `${chan(log)}\nA line each time roles are given, skipped or have to wait.`],
      ] });
    const logMenu = new ChannelSelectMenuBuilder().setCustomId('setup:autorole:log').setPlaceholder('A channel for the log (optional)').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(0).setMaxValues(1);
    if (log) logMenu.setDefaultChannels(log);
    return { embeds: [embed], components: [row(logMenu),
      row(btn('setup:autorole:dly', 'Wait first…'), btn('setup:autorole:age', 'Account age…'), btn('setup:autorole:agemode', `Too new: ${s.ageMode === 'wait' ? 'wait' : 'skip'}`, ButtonStyle.Secondary, !s.minAgeDays), btn('setup:autorole:rej', `Coming back: ${s.rejoin === 'skip' ? 'skip' : 'again'}`)), bar({ back: ['autorole', 'Back'] })] };
  }

  const lines = roleList(guild, humans);
  const extras = [s.delayMin ? `waits ${minutesText(s.delayMin)}` : null, s.minAgeDays ? `account at least ${s.minAgeDays} day${s.minAgeDays === 1 ? '' : 's'} old` : null, s.rejoin === 'skip' ? 'not for returning members' : null, s.logChannelId ? 'logged' : null].filter(Boolean);
  const embed = screen({
    section: 'Auto roles', title: 'Auto roles', state: !s.on ? 'off' : (humans.length || bots.length ? 'on' : 'setup'),
    note: [note, ...warnings].filter(Boolean).join('\n\n') || null,
    intro: 'Gives every new member the roles you pick, by itself. A member who already has a role is skipped.',
    fields: [
      ['Roles for people', lines.length ? lines.join('\n') : 'None'],
      ['They get them', `${welcome.WHEN[when].label}\n${welcome.WHEN[when].desc}`],
      ['Discord\'s onboarding', onb ? onb.line : 'Not read'],
      ['Roles for bots', bots.length ? bots.map(role).join(' ') : 'None'],
      ['Also', extras.length ? extras.join(' · ') : 'Nothing else'],
    ],
  });

  const roleMenu = new RoleSelectMenuBuilder().setCustomId('setup:autorole:roles').setPlaceholder('Roles to give every new member').setMinValues(0).setMaxValues(ar.MAX_ROLES);
  if (humans.length) roleMenu.setDefaultRoles(...humans);
  const whenMenu = new StringSelectMenuBuilder().setCustomId('setup:autorole:when').setPlaceholder('When they get the roles')
    .addOptions(Object.entries(welcome.WHEN).map(([value, w]) => ({ label: w.label, value, description: w.desc.slice(0, 100), default: when === value })));
  const buttons = [btn('setup:autorole:pg:bots', 'Bot roles…', ButtonStyle.Primary), btn('setup:autorole:pg:rules', 'Waiting and rules…', ButtonStyle.Primary), btn('setup:autorole:clear', 'Clear the lists', ButtonStyle.Danger, !humans.length && !bots.length)];
  if (verifying) buttons.push(btn('setup:verify', 'Verification…'));
  return { embeds: [embed], components: [row(roleMenu), row(whenMenu), row(...buttons), bar({ toggle: { id: 'setup:autorole:tg', on: s.on }, reset: 'setup:autorole:rs', help: 'autorole' })] };
}

const VIEWS = { autorole: viewAutoRole };

async function handle(interaction, { guild, by, action, arg }) {
  const done = (what, details) => audit({ action: `Setup: auto roles, ${what}`, actor: by, guild, details });
  const show = async (note, sub = null) => respond(interaction, await viewAutoRole(guild, by, note, sub));
  const patch = (o) => setGuildConfig(guild.id, o);
  if (!action) return show();

  if (action === 'tg') { await interaction.deferUpdate(); const now = ar.settings(guild.id).on; patch({ autoRolesOff: now ? true : null }); done(now ? 'paused' : 'resumed'); return show(noteGood(now ? 'Auto roles are paused. Your list is kept.' : 'Auto roles are on.')); }
  if (action === 'rs') {
    await interaction.deferUpdate();
    patch({ welcomeRoleIds: [], welcomeRoleWhen: null, autoBotRoleIds: [], autoDelayMin: null, autoMinAgeDays: null, autoAgeMode: null, autoRejoin: null, autoLogChannelId: null, autoRolesOff: null });
    done('reset to defaults');
    return show(noteGood('Back to the defaults. Nobody gets roles until you pick some.'));
  }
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
