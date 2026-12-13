/**
 * /setup page for the Security Check Point (see checkpoint.js).
 *
 * One screen: choose the channel (or let the bot create it), choose what happens to anyone who posts there,
 * choose where it is logged. A second screen holds the extra options.
 *
 * customIds: setup:checkpoint[:<action>[:<arg>]]
 */

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');

const kit = require('./setupKit');
const cp = require('./checkpoint');
const { getLogChannel } = require('./guildConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');
const { duration } = require('./duration');

const { BLUE, chan, role, noteBad, noteGood, backButton, channelSelect, respond, screen, bar } = kit;

kit.helpFor('checkpoint', 'A channel no real member has a reason to post in. Spam bots and hacked accounts post in every channel they can see, so one of those posts lands here and the member is dealt with automatically: removed, softbanned, banned or timed out, as you choose. Staff are never actioned.\n\nThe channel carries a warning message telling real people not to post. Test it checks the setup without actioning anyone. More options holds exempt roles, timeout length and how far back messages are deleted.\n\nOn/Off switches it; the channel stays.');

const PAGES = ['checkpoint'];
const owns = (page) => PAGES.includes(page);

const button = (id, label, style = ButtonStyle.Secondary, disabled = false) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

const logs = require('./logs');
const effectiveLog = (guild, s) => s.logChannelId || logs.channelOf(guild.id, 'botTrap');

function viewCheckpoint(guild, user, note) {
  const s = cp.settings(guild.id);
  const channelOk = !!(s.channelId && guild.channels.cache.has(s.channelId));
  const problems = s.enabled || channelOk ? cp.diagnose(guild) : [];
  const embed = screen({
    section: 'Security Check Point', title: 'Security Check Point', state: !channelOk ? 'setup' : s.enabled ? (problems.length ? 'setup' : 'on') : 'off',
    note: [note, !channelOk ? 'Quick start: press **Create the channel for me**. That is all you need to do. Everything below is optional.' : null, ...problems.map(p => noteBad(p))].filter(Boolean).join('\n') || null,
    intro: 'A trap channel for spam bots and hacked accounts. They post in every channel they can see, so one of those posts lands here, and the member is dealt with automatically. Staff are never actioned.',
    fields: [
      ['Caught so far', String(s.caught)],
      ['Channel', chan(s.channelId)],
      ['When someone posts there', `${cp.ACTIONS[s.action].label}${s.action === 'timeout' ? ` for ${duration(cp.TIMEOUTS[s.timeout])}` : ''}`],
      ['Logged in', effectiveLog(guild, s) ? `${chan(effectiveLog(guild, s))}${s.logChannelId ? '' : getLogChannel(guild.id, 'protect') ? ' *(your Bot protection log)*' : ' *(your Moderation actions log)*'}${logs.enabled(guild.id, 'botTrap') ? '' : ' · **switched off** in Logs'}` : '*nowhere yet*'],
    ],
  });

  const actionMenu = new StringSelectMenuBuilder().setCustomId('setup:checkpoint:action').setPlaceholder('What happens to someone who posts there?')
    .addOptions(Object.entries(cp.ACTIONS).map(([value, a]) => ({ label: value === 'softban' ? `${a.label} (recommended)` : a.label, value, description: value === 'softban' ? 'Ban, then unban straight away. Deletes their recent messages. They can rejoin.' : a.desc, default: s.action === value })));

  return {
    embeds: [embed],
    components: [
      channelSelect('setup:checkpoint:channel', 'Or use a channel you already have…', s.channelId),
      new ActionRowBuilder().addComponents(actionMenu),
      channelSelect('setup:checkpoint:log', 'Where should catches be logged?', s.logChannelId),
      new ActionRowBuilder().addComponents(
        button('setup:checkpoint:create', channelOk ? 'Create a new channel' : 'Create the channel for me', channelOk ? ButtonStyle.Secondary : ButtonStyle.Success),
        button('setup:checkpoint:test', 'Test it', ButtonStyle.Primary, !channelOk),
        button('setup:checkpoint:more', 'More options'), button('setup:checkpoint:look', 'Edit the warning message')),
      bar({ toggle: { id: 'setup:checkpoint:toggle', on: s.enabled }, extra: require('./channelStep').hasMade(guild, 'checkpoint') ? [button('setup:checkpoint:removemade', 'Remove the channel I made', ButtonStyle.Danger)] : [], help: 'checkpoint', back: ['home', 'Back to setup'] }),
    ],
  };
}

function viewMore(guild, user, note) {
  const s = cp.settings(guild.id);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Security Check Point · more options').setDescription([note,
    `**Never actioned:** server owner, anyone with a staff permission (Manage Server, Manage Messages, Kick, Ban, Timeout) and any roles you pick below${s.exemptRoleIds.length ? `: ${s.exemptRoleIds.map(role).join(', ')}` : ' (none yet)'}.`,
    `**Message to the member:** ${s.dm ? 'on, they get a short DM explaining why and how to rejoin' : 'off'}`,
    '',
    `**Timeout length** applies when the action is Timeout. **Delete messages from the last** applies to Softban and Ban.`,
  ].filter(Boolean).join('\n'));

  const exempt = new RoleSelectMenuBuilder().setCustomId('setup:checkpoint:exempt').setPlaceholder('Roles that are never actioned (optional)').setMinValues(0).setMaxValues(10);
  if (s.exemptRoleIds.length) exempt.setDefaultRoles(...s.exemptRoleIds.filter(id => guild.roles.cache.has(id)));
  const pick = (id, placeholder, map, current, label) => new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder)
    .addOptions(Object.entries(map).map(([value, ms]) => ({ label: label(ms), value, default: current === value })));

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(exempt),
      new ActionRowBuilder().addComponents(pick('setup:checkpoint:timeout', 'Timeout length', cp.TIMEOUTS, s.timeout, ms => `Timeout for ${duration(ms)}`)),
      new ActionRowBuilder().addComponents(pick('setup:checkpoint:window', 'Delete messages from the last…', cp.DELETE_WINDOWS, s.deleteWindow, ms => `Delete messages from the last ${duration(ms)}`)),
      new ActionRowBuilder().addComponents(
        button('setup:checkpoint:dm', s.dm ? 'Turn off message to member' : 'Turn on message to member', s.dm ? ButtonStyle.Secondary : ButtonStyle.Success),
        backButton('checkpoint', 'Back')),
    ],
  };
}


const WARNING = 'checkpoint.warning';
const RED = 0xED4245;
const hex = (n) => `#${Number(n).toString(16).padStart(6, '0').toUpperCase()}`;

function viewLook(guild, note) {
  const messages = require('./messages'), s = cp.settings(guild.id);
  const locked = !messages.setting(WARNING).serversMayChange, own = messages.serverText(guild.id, WARNING);
  const vars = { server: guild.name, action: cp.actionText(s) };
  const now = messages.render(WARNING, guild.id, vars);
  const info = new EmbedBuilder().setColor(BLUE).setTitle('Security Check Point · the warning message')
    .setDescription([note,
      'This is the message pinned in the trap channel. Pick a ready-made one, or write your own: the title, the text and the colour. It is updated in the channel as soon as you save.',
      '',
      locked ? '🔒 The bot owner has locked this message.' : own ? `Using **your own** message${Number.isInteger(own.colour) ? ` in **${hex(own.colour)}**` : ''}.` : 'Using the **standard** message in **red**.',
      `**Placeholders:** \`{server}\` \`{action}\` (what happens to someone who posts there, for example "softbanned")`,
      '', '**Preview**'].filter(v => v != null && v !== false).join('\n'));
  const preview = new EmbedBuilder().setColor(now.colour ?? RED).setTitle(now.title).setDescription(now.description);
  const presets = messages.get(WARNING).presets;
  const menu = new StringSelectMenuBuilder().setCustomId('setup:checkpoint:lookpreset').setPlaceholder('Use a ready-made message…').setDisabled(locked)
    .addOptions(presets.map(p => ({ label: p.label, value: p.id, description: String(p.title).slice(0, 100) })));
  return {
    embeds: [info, preview],
    components: [
      new ActionRowBuilder().addComponents(menu),
      new ActionRowBuilder().addComponents(
        button('setup:checkpoint:lookedit', 'Write my own…', ButtonStyle.Primary, locked),
        button('setup:checkpoint:lookreset', 'Reset to the standard message', ButtonStyle.Secondary, locked || !own),
        backButton('checkpoint', 'Back')),
    ],
  };
}

function lookModal(guild) {
  const messages = require('./messages');
  const cur = messages.serverText(guild.id, WARNING) || messages.ownerText(WARNING);
  const input = (id, label, style, max, value, required = true) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max).setValue(String(value ?? '').slice(0, max)));
  const own = messages.serverText(guild.id, WARNING);
  return new ModalBuilder().setCustomId('setup:checkpoint:looksave').setTitle('The warning message').addComponents(
    input('title', 'Title', TextInputStyle.Short, messages.TITLE_MAX, cur.title),
    input('body', 'Text ({server} and {action} work here)', TextInputStyle.Paragraph, 2000, cur.body),
    input('colour', 'Colour, like #ED4245 (empty = red)', TextInputStyle.Short, 7, Number.isInteger(own?.colour) ? hex(own.colour) : '', false));
}

/** Save what the modal sent. Returns { ok, error? }. */
function saveLook(guild, fields) {
  const messages = require('./messages'), cards = require('./cards');
  const title = fields.getTextInputValue('title').trim(), body = fields.getTextInputValue('body').trim();
  if (!title || !body) return { ok: false, error: 'The title and the text cannot be empty.' };
  const raw = fields.getTextInputValue('colour').trim();
  const parsed = raw ? cards.parseColour(raw) : null;
  if (raw && !parsed) return { ok: false, error: `**${raw.slice(0, 20)}** is not a colour. Use six letters or numbers like \`#ED4245\`, or leave it empty for red.` };
  const res = messages.setServerText(guild.id, WARNING, title, body, parsed ? parseInt(parsed.slice(1), 16) : null);
  if (!res.ok) return res;
  return { ok: true, unknown: messages.unknownVars(WARNING, title, body) };
}

const VIEWS = { checkpoint: (guild, user, note) => viewCheckpoint(guild, user, note) };

/** Keep the warning in the channel in step with the chosen action. */
async function refreshWarning(guild, s) {
  const channel = s.channelId && guild.channels.cache.get(s.channelId);
  if (!channel?.isTextBased()) return s;
  try { return { ...s, messageId: await cp.postWarning(guild, channel, s) }; }
  catch (err) { log('WARN', 'Security Check Point: could not update the warning message', { guild: guild.name, err }); return s; }
}

async function handle(interaction, { guild, by, action }) {
  const show = (note) => respond(interaction, viewCheckpoint(guild, by, note));
  const more = (note) => respond(interaction, viewMore(guild, by, note));
  let s = cp.settings(guild.id);
  const changed = (what, details) => audit({ action: `Setup: Security Check Point ${what}`, actor: by, guild, details });

  if (!action) return show();
  if (action === 'more') return more();

  if (action === 'create') {
    // the shared step: they see the channel, can rename it or put it in a category, then it is made (src/channelStep.js)
    return require('./channelStep').open(interaction, {
      feature: 'checkpoint', title: 'The Security Check Point channel',
      intro: 'This is the trap channel. Everyone can see it and post in it, which is the point: spam bots post in every channel they can see, and whoever posts here is dealt with. It goes at the top of the list unless you put it in a category.',
      items: [{ key: 'trap', name: 'do-not-post', kind: 'text', topic: cp.TRAP_TOPIC, locked: true }],
      overwrites: (g) => cp.trapOverwrites(g), position: 0,
      cancelled: async () => viewCheckpoint(guild, by),
      onDone: async (i, created) => {
        const channel = guild.channels.cache.get(created[0]?.id);
        if (!channel) return viewCheckpoint(guild, by, noteBad('The channel was made, but I can no longer see it.'));
        let next = { ...cp.settings(guild.id), channelId: channel.id, messageId: null, enabled: true };
        next = await refreshWarning(guild, next);
        cp.save(guild.id, next);
        changed('channel created', `#${channel.name}`);
        return viewCheckpoint(guild, by, noteGood(`Created ${channel} and turned the Security Check Point **on**. ${effectiveLog(guild, next) ? '' : 'Choose a log channel below so you can see who it catches.'}`));
      },
    });
  }
  if (action === 'removemade') return respond(interaction, require('./channelStep').removeView(guild, 'checkpoint'));

  if (action === 'channel') {
    await interaction.deferUpdate();
    const channel = interaction.channels.first();
    const missing = kit.missingIn(channel, guild, ['ViewChannel', 'SendMessages', 'ManageMessages']);
    if (missing.length) return show(noteBad(`I can't use ${channel}: missing **${missing.join(', ')}** there.`));
    s = { ...s, channelId: channel.id, messageId: null };
    s = await refreshWarning(guild, s);
    cp.save(guild.id, s);
    changed('channel set', `#${channel.name}`);
    return show(noteGood(`Using ${channel}. I posted the warning message in it.${s.enabled ? '' : ' Press **Turn on** when you are ready.'}`));
  }

  if (action === 'log') {
    await interaction.deferUpdate();
    const channel = interaction.channels.first();
    const missing = kit.missingIn(channel, guild, ['ViewChannel', 'SendMessages', 'EmbedLinks']);
    if (missing.length) return show(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    cp.save(guild.id, { ...s, logChannelId: channel.id });
    changed('log channel set', `#${channel.name}`);
    return show(noteGood(`Catches will be logged in ${channel}.`));
  }

  if (action === 'action') {
    await interaction.deferUpdate();
    s = { ...s, action: interaction.values[0] };
    s = await refreshWarning(guild, s);
    cp.save(guild.id, s);
    changed('action changed', s.action);
    const need = cp.ACTIONS[s.action].needs;
    const lacking = !guild.members.me.permissions.has(need);
    return show(lacking ? noteBad(`Saved, but ${cp.ACTIONS[s.action].label} needs the **${need.replace(/([A-Z])/g, ' $1').trim()}** permission, which I don't have.`) : noteGood(`Anyone who posts there will now be **${cp.actionText(s)}**.`));
  }

  if (action === 'toggle') {
    await interaction.deferUpdate();
    if (!s.channelId) return show(noteBad('Choose or create the channel first.'));
    s = { ...s, enabled: !s.enabled };
    if (s.enabled) s = await refreshWarning(guild, s);
    cp.save(guild.id, s);
    changed(s.enabled ? 'turned on' : 'turned off');
    return show(noteGood(s.enabled ? 'The Security Check Point is **on**.' : 'The Security Check Point is **off**. The channel is still there.'));
  }

  if (action === 'test') {
    await interaction.deferUpdate();
    const problems = cp.diagnose(guild);
    let sent = false;
    try { sent = await cp.sendTest(guild, by); } catch (err) { log('WARN', 'Security Check Point test failed', { err }); }
    if (problems.length) return show(noteBad(`${sent ? 'Sent a sample log entry, but' : 'Not ready:'}\n${problems.map(p => `• ${p}`).join('\n')}`));
    return show(noteGood(sent ? 'Everything is in place. I sent a sample entry to the log channel. Nobody was actioned.' : 'Everything works, but there is no log channel yet, so nothing was sent. Choose one below.'));
  }

  // The warning message
  if (action === 'look') return respond(interaction, viewLook(guild));
  if (['lookpreset', 'lookedit', 'looksave', 'lookreset'].includes(action)) {
    const messages = require('./messages');
    if (!messages.setting(WARNING).serversMayChange) return respond(interaction, viewLook(guild, noteBad('The bot owner has locked this message.')));
    if (action === 'lookedit') return interaction.showModal(lookModal(guild));
    if (action === 'looksave') {
      const res = saveLook(guild, interaction.fields);
      if (!res.ok) return respond(interaction, viewLook(guild, noteBad(res.error)));
      await interaction.deferUpdate();   // updating the pinned post can take a moment
      changed('warning message changed');
      s = await refreshWarning(guild, s); cp.save(guild.id, s);
      return respond(interaction, viewLook(guild, noteGood(`Saved.${res.unknown.length ? ` ${res.unknown.map(v => `\`{${v}}\``).join(', ')} is not available here and will show as blank.` : ''}`)));
    }
    await interaction.deferUpdate();
    if (action === 'lookpreset') {
      const p = messages.get(WARNING).presets.find(x => x.id === interaction.values[0]);
      if (!p) return respond(interaction, viewLook(guild, noteBad('That message does not exist.')));
      const keepColour = messages.serverText(guild.id, WARNING)?.colour;
      messages.setServerText(guild.id, WARNING, p.title, p.body, Number.isInteger(keepColour) ? keepColour : null);
      changed('warning message changed', p.label);
    } else {
      messages.setServerText(guild.id, WARNING, null, null);
      changed('warning message reset');
    }
    s = await refreshWarning(guild, s); cp.save(guild.id, s);
    return respond(interaction, viewLook(guild, noteGood(action === 'lookreset' ? 'Back to the standard message.' : 'Saved.')));
  }

  // More options
  if (action === 'exempt') {
    await interaction.deferUpdate();
    cp.save(guild.id, { ...s, exemptRoleIds: [...interaction.roles.keys()] });
    changed('exempt roles', [...interaction.roles.values()].map(r => r.name).join(', ') || 'none');
    return more(noteGood('Saved.'));
  }
  if (action === 'timeout' || action === 'window') {
    await interaction.deferUpdate();
    s = { ...s, [action === 'timeout' ? 'timeout' : 'deleteWindow']: interaction.values[0] };
    s = await refreshWarning(guild, s);
    cp.save(guild.id, s);
    changed(action === 'timeout' ? 'timeout length' : 'delete window', interaction.values[0]);
    return more(noteGood('Saved.'));
  }
  if (action === 'dm') {
    await interaction.deferUpdate();
    cp.save(guild.id, { ...s, dm: !s.dm });
    changed('message to member', !s.dm ? 'on' : 'off');
    return more(noteGood(!s.dm ? 'Members will get a short message explaining what happened.' : 'Members will not be messaged.'));
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
