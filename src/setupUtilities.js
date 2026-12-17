/**
 * /setup > Starboard, Counting game, Sticky messages and AFK notes. Four small pages, one file.
 * Engines: src/starboard.js, src/counting.js, src/sticky.js, src/afk.js.
 *
 * customIds: setup:<starboard|counting|sticky|afk>[:<action>[:<arg>]]
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ChannelSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType,
} = require('discord.js');
const kit = require('./setupKit');
const starboard = require('./starboard');
const counting = require('./counting');
const sticky = require('./sticky');
const afk = require('./afk');
const { audit } = require('./diagnostics');

const { chan, noteBad, noteGood, backButton, respond, screen, bar, missingIn } = kit;

const PAGES = ['starboard', 'counting', 'sticky', 'afk'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(String(label).slice(0, 80)).setStyle(style).setDisabled(disabled);
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const num = (n) => Number(n).toLocaleString('en-GB');
const field = (id, label, value, { max = 100, long = false, required = true, placeholder = '' } = {}) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(required).setMaxLength(max);
  if (value !== '' && value != null) t.setValue(String(value).slice(0, max));
  if (placeholder) t.setPlaceholder(placeholder);
  return row(t);
};
const modal = (id, title, ...rows) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(...rows);
const TEXT_CHANNELS = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const IGNORE_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildVoice, ChannelType.GuildCategory];

kit.helpFor('starboard', 'When a message gets enough reactions of the emoji you choose, the bot copies it into the starboard channel with a link back. If the reactions drop below the number, the copy is removed.\n\nMessages from private channels and age-restricted channels are never copied, so nothing leaves a place only some members can see. Members cannot normally star their own message unless you allow it.');
kit.helpFor('counting', 'Members count up together in one channel: 1, 2, 3 … Each number must be the next one, and nobody can count twice in a row (unless you allow it). Messages that are not a number are left alone, so people can still chat.\n\nA wrong number starts the count again from 1. If you prefer, the wrong message can just be deleted and the count carries on. If the message that holds the current number is deleted, the bot says what the next number is.');
kit.helpFor('sticky', 'A sticky message is a note the bot keeps at the bottom of a channel, such as rules or a reminder about where to post. A few seconds after people chat, the bot deletes its old copy and posts it again underneath.\n\nThe channel needs View Channel, Send Messages and Embed Links for the bot. A server can have up to ' + sticky.MAX_ITEMS + ' sticky messages.');
kit.helpFor('afk', '**/afk** sets a short note such as "back in an hour". While it is set, anyone who mentions that member gets a reply with the note, and the note is removed the next time the member writes in the server.\n\nThe bot keeps only the member, the note and the time. Members can delete it with **/privacy**.');

// ── Starboard ────────────────────────────────────────────────────────────────────────────────────────

function viewStarboard(guild, user, note) {
  const s = starboard.settings(guild.id);
  const target = s.channelId && guild.channels.cache.get(s.channelId);
  const miss = target ? missingIn(target, guild, ['ViewChannel', 'SendMessages', 'EmbedLinks']) : [];
  const embed = screen({ section: 'Starboard', title: 'Starboard', state: s.on ? (s.channelId ? 'on' : 'setup') : 'off',
    note: note || (miss.length ? noteBad(`I can't post in ${target}: missing **${miss.join(', ')}**.`) : null),
    intro: 'Well-liked messages are copied into a showcase channel. Pick the channel and how many reactions it takes.',
    fields: [['Channel', chan(s.channelId)], ['Emoji', s.emoji], ['Reactions needed', String(s.threshold)], ['Own message', s.selfStar ? 'Their own reaction counts' : 'Their own reaction does not count'],
      ['Never copied from', s.ignoreChannels.length ? s.ignoreChannels.map(id => `<#${id}>`).join(' ') : 'Private and age-restricted channels only']] });
  const ch = channelSelectWith('setup:starboard:chan', 'Channel for the starboard', s.channelId);
  const ignore = new ChannelSelectMenuBuilder().setCustomId('setup:starboard:ignore').setPlaceholder('Channels to leave out (optional)').setChannelTypes(...IGNORE_TYPES).setMinValues(0).setMaxValues(starboard.LIMITS.ignore);
  const keep = s.ignoreChannels.filter(id => guild.channels.cache.has(id)); if (keep.length) ignore.setDefaultChannels(...keep);
  return { embeds: [embed], components: [
    row(ch), row(ignore),
    row(button('setup:starboard:emoji', `Emoji: ${s.emoji}`.slice(0, 80), ButtonStyle.Primary), button('setup:starboard:count', `Needs ${s.threshold}`, ButtonStyle.Primary), button('setup:starboard:self', `Own reaction counts: ${s.selfStar ? 'yes' : 'no'}`)),
    bar({ toggle: { id: 'setup:starboard:tg', on: s.on }, help: 'starboard', back: ['home', 'Back to setup'] }),
  ] };
}
function channelSelectWith(id, placeholder, current) {
  const m = new ChannelSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setChannelTypes(...TEXT_CHANNELS).setMinValues(1).setMaxValues(1);
  if (current) m.setDefaultChannels(current);
  return m;
}

async function handleStarboard(interaction, { guild, by, action }) {
  const s = starboard.settings(guild.id), show = (note) => respond(interaction, viewStarboard(guild, by, note));
  const done = (what, d) => audit({ action: `Setup: starboard, ${what}`, actor: by, guild, details: d });
  if (!action) { await interaction.deferUpdate(); return show(); }
  if (action === 'tg') {
    await interaction.deferUpdate();
    if (!s.on && !s.channelId) return show(noteBad('Pick the channel first.'));
    starboard.save(guild.id, { on: !s.on }); done(s.on ? 'off' : 'on'); return show(noteGood(s.on ? 'The starboard is off.' : `The starboard is on. Messages with ${s.threshold} ${s.emoji} go to ${chan(s.channelId)}.`));
  }
  if (action === 'chan') {
    await interaction.deferUpdate();
    const c = interaction.channels.first(), missing = missingIn(c, guild, ['ViewChannel', 'SendMessages', 'EmbedLinks']);
    if (missing.length) return show(noteBad(`I can't post in ${c}: missing **${missing.join(', ')}**.`));
    starboard.save(guild.id, { channelId: c.id }); done('channel', `#${c.name}`); return show(noteGood(`The starboard is ${c}.`));
  }
  if (action === 'ignore') { await interaction.deferUpdate(); starboard.save(guild.id, { ignoreChannels: [...interaction.channels.keys()] }); done('left out channels', `${interaction.channels.size}`); return show(noteGood('Saved.')); }
  if (action === 'emoji') return await interaction.showModal(modal('setup:starboard:emojisave', 'Starboard emoji', field('e', 'An emoji, or a server emoji', s.emoji, { max: 64, placeholder: '⭐' }))), true;
  if (action === 'emojisave') {
    await interaction.deferUpdate();
    const e = starboard.parseEmojiText(interaction.fields.getTextInputValue('e'));
    if (!e) return show(noteBad('That is not an emoji. Use a normal emoji, or a server emoji like <:name:123456789012345678>.'));
    starboard.save(guild.id, { emoji: e }); done('emoji', e); return show(noteGood(`Messages need ${s.threshold} ${e}.`));
  }
  if (action === 'count') return await interaction.showModal(modal('setup:starboard:countsave', 'Reactions needed', field('n', `How many (${starboard.LIMITS.threshold[0]} to ${starboard.LIMITS.threshold[1]})`, s.threshold, { max: 2 }))), true;
  if (action === 'countsave') {
    await interaction.deferUpdate();
    const t = interaction.fields.getTextInputValue('n').trim(), n = /^\d{1,2}$/.test(t) ? Number(t) : NaN;
    if (!(n >= starboard.LIMITS.threshold[0] && n <= starboard.LIMITS.threshold[1])) return show(noteBad(`Use a whole number from ${starboard.LIMITS.threshold[0]} to ${starboard.LIMITS.threshold[1]}.`));
    starboard.save(guild.id, { threshold: n }); done('reactions needed', String(n)); return show(noteGood(`It takes ${n} reactions now.`));
  }
  if (action === 'self') { await interaction.deferUpdate(); starboard.save(guild.id, { selfStar: !s.selfStar }); done('own reaction', s.selfStar ? 'no' : 'yes'); return show(noteGood(s.selfStar ? 'A member\'s own reaction no longer counts.' : 'A member\'s own reaction counts too.')); }
  return false;
}

// ── Counting game ────────────────────────────────────────────────────────────────────────────────────

function viewCounting(guild, user, note) {
  const c = counting.read(guild.id);
  const ch = c.channelId && guild.channels.cache.get(c.channelId);
  const miss = ch ? missingIn(ch, guild, ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AddReactions', 'ManageMessages']) : [];
  const embed = screen({ section: 'Counting game', title: 'Counting game', state: c.on ? (c.channelId ? 'on' : 'setup') : 'off',
    note: note || (miss.length ? noteBad(`In ${ch} I am missing **${miss.join(', ')}**.`) : null),
    intro: 'Everyone counts up together in one channel. A wrong number or the same person twice in a row breaks the streak.',
    fields: [['Channel', chan(c.channelId)], ['Count now', num(c.count)], ['Best count', num(c.best)], ['Same person twice', c.allowSame ? 'Allowed' : 'Not allowed'], ['A wrong number', c.resetOnFail ? 'Starts again from 1' : 'Is deleted, the count carries on']] });
  return { embeds: [embed], components: [
    row(channelSelectWith('setup:counting:chan', 'Channel for counting', c.channelId)),
    row(button('setup:counting:same', `Same person twice: ${c.allowSame ? 'allowed' : 'not allowed'}`), button('setup:counting:fail', `Wrong number: ${c.resetOnFail ? 'start again' : 'delete it'}`), button('setup:counting:reset', 'Start again from 0', ButtonStyle.Danger, !c.count), button('setup:counting:set', 'Set the count…', ButtonStyle.Primary, !c.channelId)),
    bar({ toggle: { id: 'setup:counting:tg', on: c.on }, help: 'counting', back: ['home', 'Back to setup'] }),
  ] };
}

async function handleCounting(interaction, { guild, by, action }) {
  const c = counting.read(guild.id), show = (note) => respond(interaction, viewCounting(guild, by, note));
  const done = (what, d) => audit({ action: `Setup: counting, ${what}`, actor: by, guild, details: d });
  if (!action) { await interaction.deferUpdate(); return show(); }
  if (action === 'tg') {
    await interaction.deferUpdate();
    if (!c.on && !c.channelId) return show(noteBad('Pick the channel first.'));
    counting.save(guild.id, { on: !c.on }); done(c.on ? 'off' : 'on'); return show(noteGood(c.on ? 'The counting game is off. The count is kept.' : `The counting game is on in ${chan(c.channelId)}. The next number is **${c.count + 1}**.`));
  }
  if (action === 'chan') {
    await interaction.deferUpdate();
    const ch = interaction.channels.first(), missing = missingIn(ch, guild, ['ViewChannel', 'SendMessages', 'AddReactions', 'ManageMessages']);
    if (missing.length) return show(noteBad(`I need **${missing.join(', ')}** in ${ch}.`));
    const moved = c.channelId && c.channelId !== ch.id;
    counting.save(guild.id, { channelId: ch.id, ...(moved ? { count: 0, lastUserId: null, lastMessageId: null } : {}) });
    done('channel', `#${ch.name}`); return show(noteGood(`Counting happens in ${ch}.${moved ? ' The count starts again from 1.' : ''}`));
  }
  if (action === 'same') { await interaction.deferUpdate(); counting.save(guild.id, { allowSame: !c.allowSame }); done('same person twice', c.allowSame ? 'not allowed' : 'allowed'); return show(noteGood(c.allowSame ? 'Nobody can count twice in a row.' : 'The same person may count twice in a row.')); }
  if (action === 'fail') { await interaction.deferUpdate(); counting.save(guild.id, { resetOnFail: !c.resetOnFail }); done('wrong number', c.resetOnFail ? 'delete' : 'start again'); return show(noteGood(c.resetOnFail ? 'A wrong number is deleted and the count carries on.' : 'A wrong number starts the count again from 1.')); }
  if (action === 'reset') { await interaction.deferUpdate(); counting.save(guild.id, { count: 0, lastUserId: null, lastMessageId: null }); done('count reset'); return show(noteGood('The count is 0. The next number is **1**. The best count is kept.')); }
  if (action === 'set') return await interaction.showModal(modal('setup:counting:setsave', 'Set the count', field('n', 'The number the count is at now', c.count, { max: 9 }))), true;
  if (action === 'setsave') {
    await interaction.deferUpdate();
    const t = interaction.fields.getTextInputValue('n').trim(), n = /^\d{1,9}$/.test(t) ? Number(t) : NaN;
    if (!Number.isFinite(n)) return show(noteBad('Use a whole number, 0 or more.'));
    counting.save(guild.id, { count: n, lastUserId: null, lastMessageId: null, best: Math.max(c.best, n) }); done('count set', String(n)); return show(noteGood(`The count is ${num(n)}. The next number is **${num(n + 1)}**.`));
  }
  return false;
}

// ── Sticky messages ──────────────────────────────────────────────────────────────────────────────────

function viewSticky(guild, user, note) {
  const list = sticky.items(guild.id);
  const embed = screen({ section: 'Sticky messages', title: 'Sticky messages', state: list.length ? 'on' : 'off', note,
    intro: list.length ? list.map(i => `<#${i.channelId}> · ${clip(i.text.replace(/\s+/g, ' '), 70)}`).join('\n') : 'No sticky messages yet. Pick a channel below, then write the message.',
    fields: [['In use', `${list.length} of ${sticky.MAX_ITEMS}`]] });
  const rows = [row(channelSelectWith('setup:sticky:add', 'Add or change one: pick the channel', null))];
  if (list.length) {
    rows.push(row(new StringSelectMenuBuilder().setCustomId('setup:sticky:del').setPlaceholder('Remove a sticky message…')
      .addOptions(list.map(i => ({ label: clip(`#${guild.channels.cache.get(i.channelId)?.name || 'deleted channel'}`, 100), description: clip(i.text.replace(/\s+/g, ' '), 100), value: i.channelId })))));
  }
  rows.push(row(button('setup:sticky:help', 'Help'), backButton('home', 'Back to setup')));
  return { embeds: [embed], components: rows };
}

async function handleSticky(interaction, { guild, by, action, arg }) {
  const show = (note) => respond(interaction, viewSticky(guild, by, note));
  const done = (what, d, content) => audit({ action: `Setup: sticky messages, ${what}`, actor: by, guild, details: d, content });
  if (!action) { await interaction.deferUpdate(); return show(); }
  if (action === 'add') {
    const ch = interaction.channels.first(), missing = missingIn(ch, guild, ['ViewChannel', 'SendMessages', 'EmbedLinks']);
    if (missing.length) { await interaction.deferUpdate(); return show(noteBad(`I need **${missing.join(', ')}** in ${ch}.`)); }
    const have = sticky.find(guild.id, ch.id);
    return await interaction.showModal(modal(`setup:sticky:addsave:${ch.id}`, clip(`Sticky message for #${ch.name}`, 45), field('t', 'The message', have?.text || '', { max: sticky.MAX_TEXT, long: true }))), true;
  }
  if (action === 'addsave') {
    await interaction.deferUpdate();
    const ch = guild.channels.cache.get(arg); if (!ch) return show(noteBad('That channel is gone.'));
    const r = sticky.setItem(guild.id, ch.id, interaction.fields.getTextInputValue('t'));
    if (!r.ok) return show(noteBad(r.error));
    const msg = await sticky.repost(guild, ch.id);
    done('saved', `#${ch.name}`, interaction.fields.getTextInputValue('t')); return show(msg ? noteGood(`Posted at the bottom of ${ch}. It stays there.`) : noteBad(`Saved, but I could not post in ${ch}. Check my permissions there.`));
  }
  if (action === 'del') {
    await interaction.deferUpdate();
    const id = interaction.values[0]; await sticky.removeItem(guild, id); done('removed', id); return show(noteGood('Removed, and the message was deleted from the channel.'));
  }
  return false;
}

// ── AFK notes ────────────────────────────────────────────────────────────────────────────────────────

async function viewAfk(guild, user, note) {
  const on = require('./guildConfig').getGuildConfig(guild.id).afk?.on === true, n = await afk.count(guild.id);
  const embed = screen({ section: 'AFK notes', title: 'AFK notes', state: on ? 'on' : 'off', note,
    intro: 'Members use **/afk** to leave a short note. Anyone who mentions them sees it, and it goes away when they write again.',
    fields: [['Away right now', n ? `${num(n)} ${n === 1 ? 'member' : 'members'}` : 'Nobody']] });
  return { embeds: [embed], components: [row(button('setup:afk:clear', 'Clear every AFK note', ButtonStyle.Danger, !n)), bar({ toggle: { id: 'setup:afk:tg', on }, help: 'afk', back: ['home', 'Back to setup'] })] };
}

async function handleAfk(interaction, { guild, by, action }) {
  const show = async (note) => respond(interaction, await viewAfk(guild, by, note));
  const done = (what) => audit({ action: `Setup: AFK notes, ${what}`, actor: by, guild });
  const on = require('./guildConfig').getGuildConfig(guild.id).afk?.on === true;
  if (!action) { await interaction.deferUpdate(); return show(); }
  if (action === 'tg') { await interaction.deferUpdate(); afk.setOn(guild.id, !on); done(on ? 'off' : 'on'); return show(noteGood(on ? '/afk notes are off. Notes already set are kept.' : '/afk notes are on.')); }
  if (action === 'clear') { await interaction.deferUpdate(); const n = await afk.clearAll(guild.id); done('cleared'); return show(noteGood(`Cleared ${num(n)} ${n === 1 ? 'note' : 'notes'}.`)); }
  return false;
}

const VIEWS = { starboard: viewStarboard, counting: viewCounting, sticky: viewSticky, afk: viewAfk };
const HANDLERS = { starboard: handleStarboard, counting: handleCounting, sticky: handleSticky, afk: handleAfk };

async function handle(interaction, ctx) { return HANDLERS[ctx.page](interaction, ctx); }

module.exports = { PAGES, owns, handle, VIEWS };
