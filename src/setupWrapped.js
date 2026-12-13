/**
 * /setup > Wrapped: message and reaction counting, and the December Server Wrapped post.
 *
 * Voice stats need no setup. Counting is what lets My Server Time Wrapped show messages sent and reactions given: numbers only,
 * never text. It is off until a server switches it on, and starts counting from that moment.
 *
 * customIds: setup:wrapped[:auto|now|chan|ann|day|erase|erase_yes|erase_states|erase_states_yes]
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const kit = require('./setupKit');
const activity = require('./activity');
const wrapped = require('./wrapped');
const { audit } = require('./diagnostics');
const { selectOne } = require('./database');
const voiceStates = require('./voiceStates');
const { log } = require('./logger');

const { chan, onOff, noteBad, noteGood, channelSelect, missingIn, respond, screen, bar } = kit;

kit.helpFor('wrapped', 'Counting stores numbers only, never what anyone wrote: how many messages and reactions each member sends per day, hour and channel. Bots are not counted. Wrapped can only cover the time since counting began.\n\nThe December post puts Server Wrapped in a channel with a button so members can open their own.\n\nOn/Off switches counting. Your stored counts are kept when it is off; Erase counts deletes them.\n\n**Muted and deafened time** is always recorded, like voice time: how long each member spends muted or deafened in voice (not in the AFK channel). It shows on their card and in User lookup, from the day the bot first saw your server with this version, never before. Members can hide it, and their usual hours, from other people\'s lookups in /privacy. Erase muted time deletes what was recorded; recording then starts again from now.');
const PAGES = ['wrapped'];
const owns = (page) => PAGES.includes(page);

const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const since = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

async function viewWrapped(guild, user, note) {
  const s = activity.settings(guild.id);
  const stored = Number((await selectOne('SELECT COUNT(*) AS n FROM activity WHERE guild_id = ?', [guild.id]))?.n || 0);
  const storedStates = Number((await selectOne('SELECT COUNT(*) AS n FROM voice_states WHERE guild_id = ?', [guild.id]))?.n || 0);
  const embed = screen({
    section: 'Wrapped', title: 'Wrapped', state: kit.pageState(guild, 'wrapped') || (s.counting ? 'on' : 'off'), colour: 0xFFC857, note,
    intro: 'Members can open My Server Time Wrapped from the voice panel at any time. Voice time needs no setup. Counting adds messages sent and reactions given.',
    fields: [
      ['Counting', s.counting ? `On, counting since ${since(s.countingSince)}` : 'Off'],
      ['December post', s.autoPost ? `On, in ${chan(s.channelId)} on ${s.day} December` : 'Off'],
      ['Stored', stored ? `${stored.toLocaleString('en-GB')} count rows` : 'Nothing yet'],
      ['Muted and deafened time', `Always recorded${s.statesSince ? `, since ${since(s.statesSince)}` : ''}${storedStates ? `\n${storedStates.toLocaleString('en-GB')} stretches stored` : ''}`],
    ],
  });

  const dayOptions = Array.from({ length: 25 }, (_, i) => ({ label: `${i + 1} December`, value: String(i + 1), default: (s.day || 1) === i + 1 }));
  const ann = kit.announcementButton('setup:wrapped:ann', guild);
  return {
    embeds: [embed],
    components: [
      row(btn('setup:wrapped:auto', `${s.autoPost ? 'Turn off' : 'Turn on'} december post`, s.autoPost ? ButtonStyle.Secondary : ButtonStyle.Success),
        btn('setup:wrapped:now', 'Post now', ButtonStyle.Primary, !s.channelId), ...(ann ? [ann] : []), btn('setup:wrapped:erase', 'Erase counts', ButtonStyle.Danger, !stored)),
      channelSelect('setup:wrapped:chan', 'Channel for the December post', s.channelId),
      row(new StringSelectMenuBuilder().setCustomId('setup:wrapped:day').setPlaceholder('Day in December').addOptions(dayOptions)),
      row(btn('setup:wrapped:erase_states', 'Erase muted time', ButtonStyle.Danger, !storedStates)),
      bar({ toggle: kit.pageToggle(guild, 'wrapped'), help: 'wrapped' }),
    ],
  };
}

function viewErase(guild) {
  return {
    embeds: [new EmbedBuilder().setColor(0xED4245).setAuthor({ name: 'Setup · Wrapped' }).setTitle('Erase counts?').setDescription('This deletes every message and reaction count stored for this server. Voice stats are not touched. Counting stays as it is, and starts again from now if it is on.')],
    components: [row(btn('setup:wrapped:erase_yes', 'Yes, erase', ButtonStyle.Danger), btn('setup:wrapped', 'Cancel'))],
  };
}

function viewEraseStates() {
  return {
    embeds: [new EmbedBuilder().setColor(0xED4245).setAuthor({ name: 'Setup · Wrapped' }).setTitle('Erase muted and deafened time?').setDescription('This deletes every muted and deafened stretch stored for this server. Voice time and message counts are not touched. Recording carries on, and starts again from now.')],
    components: [row(btn('setup:wrapped:erase_states_yes', 'Yes, erase', ButtonStyle.Danger), btn('setup:wrapped', 'Cancel'))],
  };
}

const VIEWS = { wrapped: async (guild, user, note) => await viewWrapped(guild, user, note) };

async function handle(interaction, { guild, by, action }) {
  const show = async (note) => respond(interaction, await viewWrapped(guild, by, note));
  const done = (a, d) => audit({ action: `Setup: ${a}`, actor: by, guild, details: d });
  const s = activity.settings(guild.id);

  if (!action) return await show();
  if (action === 'auto') {
    if (!s.autoPost && !s.channelId) return await show(noteBad('Choose a channel first.'));
    activity.setSettings(guild.id, { autoPost: !s.autoPost });
    done(`Wrapped December post ${s.autoPost ? 'off' : 'on'}`);
    return await show(noteGood(s.autoPost ? 'The December post is off.' : `Server Wrapped will be posted in ${chan(s.channelId)} on ${s.day} December.`));
  }
  if (action === 'chan' || action === 'ann') {
    const channel = action === 'ann' ? kit.announcementChannel(guild) : interaction.channels.first();
    if (!channel) return await show(noteBad('I could not find that channel.'));
    const missing = missingIn(channel, guild, [...kit.POST_PERMS, 'AttachFiles']);
    if (missing.length) return await show(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    activity.setSettings(guild.id, { channelId: channel.id });
    done('Wrapped channel set', `→ #${channel.name}`);
    return await show(noteGood(`The December post goes to ${channel}.`));
  }
  if (action === 'day') {
    const day = Number(interaction.values[0]);
    if (!(day >= 1 && day <= 25)) return await show(noteBad('Choose a day between 1 and 25 December.'));
    activity.setSettings(guild.id, { day, postedYear: s.postedYear });
    done('Wrapped post day set', `${day} December`);
    return await show(noteGood(`Server Wrapped will post on ${day} December.`));
  }
  if (action === 'now') {
    const channel = s.channelId && guild.channels.cache.get(s.channelId);
    if (!channel) return await show(noteBad('Choose a channel first.'));
    const missing = missingIn(channel, guild, [...kit.POST_PERMS, 'AttachFiles']);
    if (missing.length) return await show(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    // drawing the card takes a few seconds, so tell Discord the click arrived before starting
    if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate().catch(() => {});
    try { await wrapped.post(channel, { ...(await wrapped.serverWrapped(guild)), components: wrapped.wrappedButtons() }); }
    catch (err) { log('WARN', 'Could not post Wrapped now', { guild: guild.name, err }); return await show(noteBad('Discord refused the message.')); }
    done('Wrapped posted now', `#${channel.name}`);
    return await show(noteGood(`Posted in ${channel}.`));
  }
  if (action === 'erase_states') return respond(interaction, viewEraseStates());
  if (action === 'erase_states_yes') {
    const n = await voiceStates.eraseStates(guild.id);
    done('Wrapped muted and deafened time erased', `${n} stretches`);
    return await show(noteGood(`Erased ${n.toLocaleString('en-GB')} stretches.`));
  }
  if (action === 'erase') return respond(interaction, viewErase(guild));
  if (action === 'erase_yes') {
    const n = await activity.erase(guild.id);
    done('Wrapped counts erased', `${n} rows`);
    return await show(noteGood(`Erased ${n.toLocaleString('en-GB')} count rows.`));
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
