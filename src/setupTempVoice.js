/**
 * /setup > Join to create: pick a hub voice channel; whoever joins it gets a voice room of their own, deleted when empty.
 * The creator names and runs the room from the message with buttons in its chat; this page sets how rooms start and what a name may not contain.
 *
 * customIds: setup:tempvoice[:hub|make|rmmade|name|limit|own|ownsave|words|wordssave|am|chat|cd|reset|off]
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType } = require('discord.js');
const kit = require('./setupKit');
const tv = require('./tempVoice');
const { audit } = require('./diagnostics');

const { chan, noteBad, noteGood, channelSelect, respond, screen, bar } = kit;

kit.helpFor('tempvoice', 'Pick a hub voice channel. Whoever joins it gets a voice room of their own and is moved into it. The room is deleted when it is empty.\n\nThe creator names and runs the room from the message with buttons in its chat: rename, limit, lock, and switching the chat on or off. This page sets how rooms start and which words a room name may not contain.\n\nTurn off clears the hub so no new rooms are made; rooms already open are deleted when they empty. Reset puts the name, limit, chat and waiting time back to the defaults.');
const PAGES = ['tempvoice'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(`setup:tempvoice:${id}`).setLabel(label).setStyle(style).setDisabled(disabled);

const sample = (name) => name.replace(/\{user\}/g, 'Sam').replace(/\{n\}/g, '1');
const seconds = (n) => (n ? `${n} seconds` : 'none');

function viewTempVoice(guild, user, note) {
  const s = tv.settings(guild.id), rooms = Object.keys(s.rooms).length;
  const lacking = tv.NEEDS.filter(p => !guild.members.me.permissions.has(p));
  const own = !tv.NAMES.some(n => n[0] === s.name);
  const embed = screen({
    section: 'Join to create', title: 'Join to create', state: !s.hubId ? 'off' : (lacking.length ? 'setup' : 'on'),
    note: lacking.length ? noteBad(`I am missing **${lacking.join(', ')}**. Give them to my role so rooms can be made.`) : note,
    intro: 'Members who join the hub channel get a voice room of their own, deleted when it is empty. The creator runs it from buttons in the room\'s chat.',
    fields: [
      ['Hub channel', s.hubId ? chan(s.hubId) : 'Not set'],
      ['Room name', `${sample(s.name)}${own ? ' (your own)' : ''}`],
      ['Starting limit', s.limit ? `${s.limit} people` : 'No limit'],
      ['Room chat', tv.CHAT[s.chat]],
      ['Blocked in names', `${s.blocked.length ? `${s.blocked.length} word${s.blocked.length === 1 ? '' : 's'}` : 'None of your own'}${s.useAutomod ? ', plus the AutoMod word list' : ''}`],
      ['Wait between rooms', seconds(s.cooldown)],
      ['Rooms open now', String(rooms)],
    ],
  });
  return { embeds: [embed], components: [
    channelSelect('setup:tempvoice:hub', 'Choose the hub voice channel', s.hubId, [ChannelType.GuildVoice]),
    row(new StringSelectMenuBuilder().setCustomId('setup:tempvoice:name').setPlaceholder(own ? 'Room name: your own' : 'Room name').addOptions(tv.NAMES.map(([v, label]) => ({ label, value: v, default: v === s.name })))),
    row(new StringSelectMenuBuilder().setCustomId('setup:tempvoice:limit').setPlaceholder('Starting limit').addOptions(tv.LIMITS.map(n => ({ label: n ? `${n} people` : 'No limit', value: String(n), default: n === s.limit })))),
    row(button('own', 'Write my own name…'), button('words', 'Blocked words…'), button('chat', `Chat: ${tv.CHAT[s.chat]}`), button('cd', `Wait: ${s.cooldown ? `${s.cooldown}s` : 'none'}`), button('am', `Block bad words in room names: ${s.useAutomod ? 'on' : 'off'}`)),
    bar({ reset: 'setup:tempvoice:reset', help: 'tempvoice', extra: [button('make', 'Create a hub channel for me', ButtonStyle.Primary), button('off', 'Turn off', ButtonStyle.Danger, !s.hubId), ...(require('./channelStep').hasMade(guild, 'tempvoice') ? [button('rmmade', 'Remove the channel I made', ButtonStyle.Danger)] : [])], back: ['home', 'Back to setup'] }),
  ] };
}
const VIEWS = { tempvoice: (guild, user, note) => viewTempVoice(guild, user, note) };

const ownModal = (s) => new ModalBuilder().setCustomId('setup:tempvoice:ownsave').setTitle('Room name').addComponents(row(
  new TextInputBuilder().setCustomId('name').setLabel('Name ({user} = the creator, {n} = a number)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(tv.NAME_MAX).setValue(s.name.slice(0, tv.NAME_MAX)).setPlaceholder("{user}'s hangout")));
const wordsModal = (s) => new ModalBuilder().setCustomId('setup:tempvoice:wordssave').setTitle('Words not allowed in a room name').addComponents(row(
  new TextInputBuilder().setCustomId('words').setLabel('One per line. * is a wildcard.').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(1500).setValue(s.blocked.join('\n').slice(0, 1500)).setPlaceholder('badword\nsome*phrase\n(leave empty to clear the list)')));

async function handle(interaction, { guild, by, action }) {
  const show = (note) => respond(interaction, viewTempVoice(guild, by, note));
  const done = (a, d) => audit({ action: `Setup: ${a}`, actor: by, guild, details: d });
  const s = tv.settings(guild.id);
  if (!action) return show();
  if (action === 'hub') {
    const channel = interaction.channels.first();
    if (!channel) return show(noteBad('I could not find that channel.'));
    const lacking = kit.missingIn(channel, guild, ['ViewChannel', 'Connect', 'ManageChannels', 'MoveMembers']);
    if (lacking.length) return show(noteBad(`I can't run rooms from ${channel}: missing **${lacking.join(', ')}** there.`));
    s.hubId = channel.id; tv.save(guild.id, s); done('Join to create hub', `→ ${channel.name}`);
    return show(noteGood(`${channel} is the hub. Anyone who joins it gets their own room.`));
  }
  if (action === 'make') {
    if (!guild.members.me.permissions.has('ManageChannels')) return show(noteBad('I need **Manage Channels** to create it.'));
    // the shared step: they see the channel, can rename it or put it in a category, then it is made (src/channelStep.js)
    return require('./channelStep').open(interaction, {
      feature: 'tempvoice', title: 'The Join to create channel',
      intro: 'Whoever joins this voice channel gets a room of their own. The room is deleted when everyone has left.',
      items: [{ key: 'hub', name: '➕ Join to create', kind: 'voice', locked: true }],
      cancelled: async () => viewTempVoice(guild, by),
      onDone: async (i, created) => {
        const channel = guild.channels.cache.get(created[0]?.id);
        if (!channel) return viewTempVoice(guild, by, noteBad('The channel was made, but I can no longer see it.'));
        const now = tv.settings(guild.id); now.hubId = channel.id; tv.save(guild.id, now); done('Join to create hub created', channel.name);
        return viewTempVoice(guild, by, noteGood(`Created ${channel}. Move it wherever you like.`));
      },
    });
  }
  if (action === 'rmmade') return respond(interaction, require('./channelStep').removeView(guild, 'tempvoice'));
  if (action === 'name') { const v = interaction.values[0]; if (tv.NAMES.some(n => n[0] === v)) { s.name = v; tv.save(guild.id, s); done('Join to create room name', v); } return show(noteGood('Room name saved. It applies to new rooms.')); }
  if (action === 'limit') { s.limit = Number(interaction.values[0]) || 0; tv.save(guild.id, s); done('Join to create limit', String(s.limit)); return show(noteGood('Limit saved. It applies to new rooms.')); }
  if (action === 'own') { await interaction.showModal(ownModal(s)); return true; }
  if (action === 'ownsave') {
    const name = interaction.fields.getTextInputValue('name').replace(/[\r\n\t]+/g, ' ').trim();
    if (!tv.validPattern(name)) return show(noteBad(`A name needs some text of its own, up to ${tv.NAME_MAX} characters. {user} and {n} can be part of it, but not all of it.`));
    const bad = tv.blockedBy(sample(name), guild.id);
    if (bad) return show(noteBad(`That name has a blocked word in it (**${bad}**).`));
    s.name = name; tv.save(guild.id, s); done('Join to create room name', name);
    return show(noteGood(`Rooms will be named **${sample(name)}**. It applies to new rooms.`));
  }
  if (action === 'words') { await interaction.showModal(wordsModal(s)); return true; }
  if (action === 'wordssave') {
    const list = [...new Set(interaction.fields.getTextInputValue('words').split('\n').map(w => w.trim().toLowerCase().slice(0, 30)).filter(Boolean))].slice(0, tv.WORDS_MAX);
    s.blocked = list; tv.save(guild.id, s); done('Join to create blocked words', `${list.length} words`);
    return show(noteGood(list.length ? `${list.length} word${list.length === 1 ? '' : 's'} saved. They apply to room names, including ones people type later.` : 'Your own list is empty.'));
  }
  if (action === 'am') { s.useAutomod = !s.useAutomod; tv.save(guild.id, s); done('Join to create AutoMod words', s.useAutomod ? 'on' : 'off'); return show(noteGood(s.useAutomod ? 'Room names also follow the blocked words from AutoMod.' : 'Room names only follow the list on this page.')); }
  if (action === 'chat') { const order = Object.keys(tv.CHAT); s.chat = order[(order.indexOf(s.chat) + 1) % order.length]; tv.save(guild.id, s); done('Join to create room chat', s.chat); return show(noteGood(`Room chat: **${tv.CHAT[s.chat].toLowerCase()}**. It applies to new rooms.`)); }
  if (action === 'cd') { s.cooldown = tv.COOLDOWNS[(tv.COOLDOWNS.indexOf(s.cooldown) + 1) % tv.COOLDOWNS.length]; tv.save(guild.id, s); done('Join to create wait', String(s.cooldown)); return show(noteGood(s.cooldown ? `A member can make another room after ${s.cooldown} seconds.` : 'No wait between rooms.')); }
  if (action === 'reset') { tv.reset(guild.id); done('Join to create reset'); return show(noteGood('Back to how rooms start. The hub is unchanged.')); }
  if (action === 'off') { s.hubId = null; tv.save(guild.id, s); done('Join to create off'); return show(noteGood('Turned off. Rooms already open are deleted when they empty.')); }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
