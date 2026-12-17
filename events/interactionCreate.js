const { Events, MessageFlags, EmbedBuilder } = require('discord.js');
const { log }                     = require('../src/logger');
const diagnostics                = require('../src/diagnostics');
const globalConfig               = require('../src/globalConfig');
const { isBotAdmin }             = require('../src/permissions');

// Modules that own their own buttons / menus / modals. Each returns true when it handled the interaction.
const DELEGATES = [
  () => require('../src/ownerMonitor').handleComponent,   // alert-DM buttons + restart confirmation
  () => require('../commands/owner').handleComponent,     // /owner panels, announcements, bans
  () => require('../src/setup').handleInteraction,        // /setup screens
  () => require('../src/commandPanels').handle,          // /giveaway, /birthday, /event, /poll and /suggestion panels
  () => require('../src/communityButtons').handleInteraction, // giveaway entry and suggestion votes
  () => require('../src/tempVoiceRoom').handle,          // the card in a Join to create room
  () => require('../src/verification').handleInteraction, // verify button, human check, "Why?"
  () => require('../src/discordOnboarding').handleInteraction, // old Get started buttons still posted in some servers (ob:)
  () => require('../src/checkpoint').handleComponent,     // the count button on the Check Point warning
  () => require('../src/applications').handle,           // application panel buttons, forms, review buttons and the direct message steps (ap:)
  () => require('../src/messageBuilder').handle,         // role and reply buttons on messages from the builder (mb:)
  () => require('../src/inviteTracker').handle,          // the Yes / No on /invites reset (inv:)
  () => require('../src/tickets').handle,                // ticket panel buttons, forms and the buttons inside a ticket (tk:)
  () => require('../src/channelStep').handle,             // the "create these channels?" step and removing what the bot made
  () => require('../commands/help').handleComponent,      // /help category menu
  () => require('../commands/privacy').handleComponent,   // /privacy delete buttons
];

/** One option of a command as it is written in the console: "channel:#general", "member:@name". */
function resolveArg(o, guild) {
  if (o.type === 1 || o.type === 2) return '[' + o.name + ']';
  if (o.type === 7) { const ch = guild?.channels.cache.get(String(o.value)); return o.name + ':#' + (ch?.name || o.value); }
  if (o.type === 8) { const r = guild?.roles.cache.get(String(o.value)); return o.name + ':@' + (r?.name || o.value); }
  if (o.type === 6) { const m = guild?.members.cache.get(String(o.value)); return o.name + ':@' + (m?.user?.username || o.value); }
  return o.value !== undefined ? o.name + ':' + o.value : o.name;
}

const BUTTON_LABELS = {
  bot_join: 'Join', bot_leave: 'Leave', bot_move: 'Move',
  bot_myinfo: 'My card', bot_lookup: 'User lookup',
  bot_busy: 'Busy times', bot_recap: 'Weekly recap', bot_swrapped: 'Server Wrapped', bot_mywrapped: 'My Server Time Wrapped',
  bot_leaderboard: 'Leaderboard', bot_info: 'Leaderboard',
};

/** A button, menu or form id as staff read it: long numbers (channel and user ids) are cut to "…". */
const idLabel = (id) => String(id || '').replace(/:\d{15,}/g, ':…').slice(0, 200);

/** The Commands log entry for a button, dropdown menu or pop-up form (never the /owner screens, never what was typed or picked). Does not wait: the screen must not be held up. */
function useLogFor(client, interaction) {
  try {
    const id = String(interaction.customId || '');
    if (!interaction.guild || !id || id.startsWith('owner:')) return;
    if (interaction.isButton()) writeUseLog(client, interaction, 'cmdButton', 0x9C59D1, `Button: ${BUTTON_LABELS[id] || idLabel(id)}`);
    else if (interaction.isAnySelectMenu?.()) writeUseLog(client, interaction, 'cmdSelect', 0x3498DB, `Menu: ${idLabel(id)}`, [{ name: 'Choices made', value: String(interaction.values?.length ?? 0), inline: true }]);
    else if (interaction.isModalSubmit?.()) writeUseLog(client, interaction, 'cmdForm', 0x1ABC9C, `Form: ${idLabel(id)}`);
  } catch { /* the command log is never allowed to hold anything up */ }
}

/** Write one line to the server's command or button log, if the server has that log switched on. A log that cannot be written never fails the command. */
async function writeUseLog(client, interaction, type, colour, title, extra = []) {
  if (!interaction.guild) return;
  try {
    const channelId = require('../src/logs').dest(interaction.guild, type, { userId: interaction.user.id, member: interaction.member, user: interaction.user, channelId: interaction.channelId });
    if (!channelId) return;
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased()) return;
    await channel.send({ embeds: [new EmbedBuilder().setColor(colour)
      .setAuthor({ name: interaction.user.tag, iconURL: interaction.user.displayAvatarURL({ dynamic: true }) }).setTitle(title)
      .addFields(
        { name: 'Used by', value: `${interaction.member || interaction.user} — ${interaction.user.tag}`, inline: true },
        { name: 'Channel', value: interaction.channel ? `<#${interaction.channel.id}>` : '—', inline: true },
        ...extra)] });
  } catch { /* command log failure is non-critical */ }
}

async function handle(interaction, client) {

    if (interaction.isAutocomplete()) {
      const cmd = client.commands.get(interaction.commandName);
      if (cmd?.autocomplete) { try { await cmd.autocomplete(interaction, client); } catch { /* suggestions are best-effort */ } }
      return;
    }

    // Every button, dropdown menu and pop-up form of this bot goes to the server's Commands log (each kind has its own switch). It is written before the
    // screen that handles it runs, so the screens that answer on their own (/setup, tickets, applications, role menus...) are covered too.
    // Only which one it was is written: never what was typed into a form or picked in a menu.
    useLogFor(client, interaction);

    for (const load of DELEGATES) {
      if (await load()(interaction, client)) return;
    }

    if (interaction.isChatInputCommand()) {
      const command = client.commands.get(interaction.commandName);
      if (!command) return;

      const cmdArgs = interaction.options?.data?.map(o => resolveArg(o, interaction.guild)).join(' ') || '';
      log('INFO', `/${interaction.commandName}${cmdArgs ? ' ' + cmdArgs : ''}`, {
        user:    interaction.user.tag,
        guild:   interaction.guild?.name || 'DM',
        channel: interaction.channel?.name || '—',
      });

      // the bot owner's own /owner screens are never written to a server's log
      if (interaction.commandName !== 'owner') await writeUseLog(client, interaction, 'cmdSlash', 0x5865F2, `/${interaction.commandName}`, cmdArgs ? [{ name: 'Options', value: cmdArgs.length > 1000 ? `${cmdArgs.slice(0, 997)}...` : cmdArgs, inline: false }] : []);

      // Staff commands are open to everyone in the / menu; who may run each one is decided here (Discord permission or a bot manager role, see src/featureAccess.js)
      const denied = require('../src/featureAccess').commandDenied(interaction);
      if (denied) return interaction.reply({ content: `⚠️ ${denied}`, flags: 64 });

      // If a command is slow to get going, tell Discord we are working before its 3 seconds run out; the reply then edits that
      const watchdog = setTimeout(() => { if (!interaction.deferred && !interaction.replied) interaction.deferReply({ flags: 64 }).catch(() => {}); }, Math.max(300, 2300 - (Date.now() - interaction.createdTimestamp)));
      try {
        await command.execute(interaction, client);
        clearTimeout(watchdog);
      } catch (err) {
        clearTimeout(watchdog);
        // a reply that reached Discord after its 3 seconds ran out is a slow answer, not a fault in the command
        if (err?.code === 10062) log('WARN', `/${interaction.commandName} was too slow to answer`, { guild: interaction.guild?.name || 'DM', user: interaction.user.tag, tag: 'COMMAND' });
        else log('ERROR', `Error in /${interaction.commandName}`, { guild: interaction.guild?.name || 'DM', user: interaction.user.tag, err });
        await replyFailure(interaction, err);
      }
      return;
    }

    if ((interaction.isStringSelectMenu() || interaction.isButton()) && interaction.customId.startsWith('rolemenu:') && await require('../src/roleMenus').handle(interaction)) return;

    if (!interaction.isButton() && await require('../src/voicePanel').handle(interaction, client)) return;

    if (interaction.isStringSelectMenu() && interaction.customId === 'cl:pick') {
      return interaction.update(await require('../src/announcements').changelogView(Number(interaction.values[0])));
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'lb:period') {
      await interaction.deferUpdate();
      return interaction.editReply(await require('../src/leaderboard').view(interaction.guild, interaction.values[0], interaction.user.id));
    }

    if (!interaction.isButton()) return;

    if (interaction.customId.startsWith('lb:') && interaction.guild) {
      const [, kind0, arg] = interaction.customId.split(':'), lb = require('../src/leaderboard');
      const kind = kind0.replace(/p$/, ''), priv = kind !== kind0;   // "lvlp" and "kindp" come from the post in the channel: answer in private
      if (priv) { await interaction.deferReply({ flags: MessageFlags.Ephemeral }); } else await interaction.deferUpdate();
      if (kind === 'kind' && arg === 'voice') return interaction.editReply(await lb.view(interaction.guild, 'all', interaction.user.id));
      if (!lb.levelsOn(interaction.guild.id)) return interaction.editReply({ content: 'Levels are not switched on in this server.', embeds: [], components: [] });
      return interaction.editReply(await lb.levelsView(interaction.guild, interaction.user.id, kind === 'lvl' ? Number(arg) : 0));
    }

    if (interaction.customId.startsWith('patch:') && await require('../src/patchReader').handle(interaction)) return;

    log('INFO', `Button: ${interaction.customId}`, { user: interaction.user.tag, guild: interaction.guild?.name || 'DM' });
    if (await require('../src/voicePanel').handle(interaction, client)) return;
}

const EXPIRED_CODES = new Set([10062, 40060]);   // Unknown interaction · already acknowledged

/** Tell the user something went wrong without ever throwing from here. */
async function replyFailure(interaction, err) {
  try {
    // a permission or missing-channel problem gets a plain "what and how to fix"; anything else stays general
    const known = require('../src/serverProblems').explain(err);
    const reply = { content: known || 'Something went wrong. The bot owner has been notified.', flags: [MessageFlags.Ephemeral] };
    if (interaction.replied || interaction.deferred) await interaction.followUp(reply);
    else await interaction.reply(reply);
  } catch { /* the interaction may have expired — nothing more we can do */ }
}

function describeInteraction(i) {
  if (i.isChatInputCommand()) {
    const group = i.options.getSubcommandGroup(false), sub = i.options.getSubcommand(false);
    return `/${i.commandName}${group ? ' ' + group : ''}${sub ? ' ' + sub : ''}`;
  }
  if (i.isButton())      return `Button: ${i.customId}`;
  if (i.isModalSubmit()) return `Modal: ${i.customId}`;
  if (i.isAutocomplete()) return `Autocomplete: /${i.commandName}`;
  if (i.isAnySelectMenu?.()) return `Menu: ${i.customId}`;
  return 'Interaction';
}

/** Blocked users/servers and maintenance mode. The bot owner and bot admins always pass. */
/** A button's area for the usage numbers: its first two parts, without any IDs. */
const areaOf = (id) => String(id || '').split(':').slice(0, 2).filter(p => !/\d{8,}/.test(p)).join(':') || 'other';

async function passesGlobalGates(interaction) {
  const uid = interaction.user?.id;
  if (!uid || isBotAdmin(uid)) return true;

  const features = require('../src/features'), messages = require('../src/messages'), approval = require('../src/approval');
  const gid = interaction.guildId, server = interaction.guild?.name || 'this server';
  const wording = (key, vars = {}) => { const v = messages.render(key, gid, { server, ...vars }); return { embeds: [new EmbedBuilder().setColor(v.colour).setTitle(v.title).setDescription(v.description)] }; };

  let reply = null;
  if (gid && globalConfig.isGuildBanned(gid)) reply = wording('system.serverBlocked');
  else if (gid && approval.isPending(gid)) reply = wording('system.pending');
  else if (globalConfig.isUserBanned(uid)) reply = wording('system.userBlocked');
  else if (interaction.isChatInputCommand?.() && (globalConfig.get().disabledCommands || []).includes(interaction.commandName)) reply = wording('system.commandOff', { command: `/${interaction.commandName}` });
  else if (globalConfig.isMaintenance()) reply = { content: globalConfig.get().maintenance.message || 'The bot is in maintenance mode. Please try again shortly.' };
  else if (interaction.isChatInputCommand?.() || interaction.isAutocomplete?.()) {
    const feature = features.forCommand(interaction.commandName);
    if (feature && !features.on(feature, gid)) reply = features.offReply(feature, gid, server);
    // a command the server gave a cooldown (off unless staff set one in /setup)
    if (!reply && gid && interaction.isChatInputCommand?.()) {
      const wait = require('../src/cooldowns').check(gid, interaction.member, uid, interaction.commandName);
      if (wait) reply = wording('system.cooldown', { command: `/${interaction.commandName}`, time: `<t:${Math.ceil((Date.now() + wait) / 1000)}:R>` });
    }
  }
  if (!reply) return true;

  try {
    if (interaction.isAutocomplete()) await interaction.respond([]);
    else await interaction.reply({ ...reply, flags: [MessageFlags.Ephemeral] });
  } catch { /* already answered / expired */ }
  return false;
}

module.exports = {
  name: Events.InteractionCreate,
  once: false,
  _writeUseLog: writeUseLog,
  _useLogFor: useLogFor,

  async execute(interaction, client) {
    if (!(await passesGlobalGates(interaction))) return;

    // buttons, menus and forms pressed faster than a person could: slow down (the bot owner and bot admins are never limited)
    if (!interaction.isChatInputCommand?.() && !interaction.isAutocomplete?.() && !require('../src/permissions').isBotAdmin(interaction.user.id)) {
      const flood = require('../src/floodGuard').check(interaction.user.id);
      if (flood !== 'ok') {
        if (flood === 'notice') await interaction.reply({ content: 'Slow down a little, you are pressing buttons too fast. Try again in a few seconds.', flags: [MessageFlags.Ephemeral] }).catch(() => {});
        else if (!interaction.replied && !interaction.deferred) await (interaction.deferUpdate?.() || Promise.resolve()).catch(() => {});
        return;
      }
    }

    const label = describeInteraction(interaction);
    if (interaction.isChatInputCommand()) { diagnostics.bump('commands'); require('../src/usageStats').record('commands', interaction.commandName, { guild: interaction.guildId, feature: require('../src/features').forCommand(interaction.commandName) }); diagnostics.addBreadcrumb('command', `${label} (${interaction.user.tag} · ${interaction.guild?.name || 'DM'})`); }
    else if (interaction.isButton())      { diagnostics.bump('buttons'); require('../src/usageStats').record('buttons', areaOf(interaction.customId), { guild: interaction.guildId, feature: require('../src/features').forArea(interaction.customId) });  diagnostics.addBreadcrumb('button',  `${label} (${interaction.user.tag} · ${interaction.guild?.name || 'DM'})`); }

    // a button on a public message that answers privately replaces that person's earlier private answer to the same button
    require('../src/privateReplies').watch(interaction);

    // Everything below runs "inside" this label, so any log line or crash says what triggered it.
    await diagnostics.runWithContext(diagnostics.interactionContext(interaction, label), async () => {
      const started = Date.now();
      const answered = require('../src/slowAnswers').begin(interaction, label);   // logs a slow answer, and acknowledges a slow /setup or /owner click
      try {
        await handle(interaction, client);
        if (interaction.isChatInputCommand()) require('../src/usageStats').record('timing', null, { ms: Date.now() - started });
      } catch (err) {
        // Discord drops an interaction that isn't answered within 3 seconds (10062), and refuses a second answer (40060).
        // Both are normal when the bot is briefly slow or a button is clicked twice, so they are logged quietly.
        if (EXPIRED_CODES.has(err?.code)) {
          log('WARN', `${label} could not be answered in time`, { guild: interaction.guild?.name || 'DM', user: interaction.user?.tag, code: err.code });
          return;
        }
        // the private message was replaced by a newer one (src/privateReplies.js) while this press was still using it
        if (err?.code === 10008) {
          log('WARN', `${label}: the message it belonged to was already gone`, { guild: interaction.guild?.name || 'DM', user: interaction.user?.tag, code: err.code });
          return;
        }
        log('ERROR', `Unhandled error in ${label}`, { guild: interaction.guild?.name || 'DM', user: interaction.user?.tag, err });
        await replyFailure(interaction, err);
      } finally { answered(); }
    });
  },
};
