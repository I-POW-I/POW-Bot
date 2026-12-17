/**
 * /setup pages for welcome and leave posts (engine: src/welcome.js, settings: src/cards.js).
 *
 *   main      channels, on/off, and the way into each post and the extras
 *   post      one post (welcome or leave): format, style, avatar shape, text, preview
 *   extras    welcome message to the member, "welcome back" text (roles for new members: src/setupAutoRole.js)
 *
 * customIds: setup:welcome[:<action>[:<w|l>]]   (w = welcome, l = leave)
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');

const kit = require('./setupKit');
const cards = require('./cards');
const welcome = require('./welcome');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const { chan, onOff, noteBad, noteGood, channelSelect, respond, missingIn, POST_PERMS, screen, bar } = kit;

const PAGES = ['welcome'];
const owns = (page) => PAGES.includes(page);

const TYPE = { w: 'welcome', l: 'leave' };
const NAME = { welcome: 'Welcome', leave: 'Leave' };
const invitesOn = (guild) => { try { return require('./features').on('invites', guild.id) && require('./inviteTracker').settings(guild.id).on; } catch { return false; } };

const button = (id, label, style = ButtonStyle.Secondary, disabled = false) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const short = (v, n = 40) => (v ? `\`${v.length > n ? v.slice(0, n - 1) + '…' : v}\`` : '*none*');
const letter = (type) => (type === 'welcome' ? 'w' : 'l');

function summaryOf(guildId, type) {
  const o = cards.options(guildId, type);
  const parts = [cards.FORMATS[o.format].label];
  if (o.card) parts.push(`${cards.STYLES[o.style].label} style`, cards.SHAPES[o.shape].toLowerCase());
  return parts.join(' · ');
}

const stateOf = (c) => ((c.welcomeEnabled !== false || c.leaveEnabled !== false) ? (c.welcomeChannelId ? 'on' : 'setup') : 'off');

kit.helpFor('welcome', 'Pick a channel for welcome posts, then press **Welcome post** or **Leave post** to change how each one looks. Preview shows exactly what will be posted.\n\nThe On/Off button switches both posts. Each post also has its own switch on its page.\n\nOn each post page, **Banner** puts the member\'s own profile banner behind the image (members without one keep the style you picked, and an animated banner makes an animated image).\n\nReset to default puts the look and wording of both posts back to the defaults. Channels and switches are not touched.\n\n**Placeholders.** Write these in any text on a post. They are replaced when it is posted.\n`{user}` the member\'s name · `{username}` their username · `{mention}` pings them · `{server}` the server\'s name · `{count}` how many members there are · `{ordinal}` their place, like 1,204th · `{accountage}` how old their account is · `{rules}` a link to the rules channel set in Discord (or the words "the rules" if there is none)\n`{joined}` how long they were here (leave posts only)\n`{inviter}` who invited them · `{invites}` how many people that person has invited (welcome posts only, and they need Invite tracking to be on in /setup > Invite tracking)');

function viewMain(guild, user, note) {
  const c = getGuildConfig(guild.id);
  const wOn = c.welcomeEnabled !== false, lOn = c.leaveEnabled !== false;
  const extras = [c.welcomeDm ? 'welcome message on' : null, c.welcomeBackText ? 'welcome back text' : null].filter(Boolean);
  const embed = screen({
    section: 'Welcome & leave', title: 'Welcome & leave', state: stateOf(c), note,
    intro: 'Greets new members in a channel and says goodbye when they leave.',
    fields: [
      ['Welcome post', `${chan(c.welcomeChannelId)} · ${onOff(wOn)}\n${summaryOf(guild.id, 'welcome')}`],
      ['Leave post', `${chan(c.leaveChannelId || c.welcomeChannelId)}${c.leaveChannelId ? '' : ' (same as welcome)'} · ${onOff(lOn)}\n${summaryOf(guild.id, 'leave')}`],
      ['Extras', extras.length ? extras.join(', ') : 'None'],
    ],
  });
  return {
    embeds: [embed],
    components: [
      channelSelect('setup:welcome:wch', 'Where should welcome posts go?', c.welcomeChannelId),
      channelSelect('setup:welcome:lch', 'Where should leave posts go? (optional)', c.leaveChannelId),
      new ActionRowBuilder().addComponents(
        button('setup:welcome:post:w', 'Welcome post', ButtonStyle.Primary), button('setup:welcome:post:l', 'Leave post', ButtonStyle.Primary),
        button('setup:welcome:extras', 'Extras', ButtonStyle.Primary)),
      bar({ toggle: { id: 'setup:welcome:tg', on: wOn || lOn }, preview: 'setup:welcome:pv', reset: 'setup:welcome:rsa', help: 'welcome', back: ['home', 'Back to setup'] }),
    ],
  };
}

function viewPost(guild, type, note) {
  const o = cards.options(guild.id, type), L = letter(type);
  const hasEmbed = o.format === 'embed' || o.format === 'both';
  const postOn = getGuildConfig(guild.id)[type === 'welcome' ? 'welcomeEnabled' : 'leaveEnabled'] !== false;
  const greyed = [!hasEmbed ? '**Edit embed** needs the format Embed or Image inside an embed' : null, !o.card ? '**Image style**, **Avatar** and **Banner** need the format Image or Image inside an embed' : null, o.format !== 'embed' ? '**Embed avatar** needs the format Embed' : null].filter(Boolean);
  const lines = [note,
    `**Format:** ${cards.FORMATS[o.format].label}`,
    o.card ? `**Image:** ${cards.STYLES[o.style].label} style · ${cards.SHAPES[o.shape].toLowerCase()} avatar · profile banner ${onOff(o.banner)} · title ${short(o.title)} · subtitle ${short(o.subtitle)}` : null,
    `**Message above:** ${short(o.message, 60)}`,
    hasEmbed ? `**Embed:** title ${short(o.embedTitle)} · text ${short(o.embedText, 50)} · footer ${short(o.embedFooter)} · colour ${o.accent ? `\`${o.accent}\`` : '*default*'}` : null,
    '',
    `**Placeholders:** \`{mention}\` · \`{user}\` · \`{server}\` · \`{count}\` · \`{ordinal}\`${type === 'leave' ? ' · `{joined}`' : ''}. Press **Help** for the full list.`,
    type === 'welcome' && !invitesOn(guild) ? '-# `{inviter}` and `{invites}` only fill in when Invite tracking is on (/setup > Invite tracking).' : null,
    greyed.length ? `-# Greyed out: ${greyed.join(' · ')}.` : null,
  ];

  const formatMenu = new StringSelectMenuBuilder().setCustomId(`setup:welcome:fmt:${L}`).setPlaceholder('How should it look?')
    .addOptions(Object.entries(cards.FORMATS).map(([value, f]) => ({ label: f.label, value, description: f.desc, default: o.format === value })));
  const styleMenu = new StringSelectMenuBuilder().setCustomId(`setup:welcome:sty:${L}`).setPlaceholder(o.card ? 'Image style' : 'Image style (turn on a format with the image to use it)')
    .setDisabled(!o.card).addOptions(Object.entries(cards.STYLES).map(([value, s]) => ({ label: s.label, value, description: s.desc, default: o.style === value })));

  return {
    embeds: [screen({ section: 'Welcome & leave', title: `${NAME[type]} post`, state: postOn ? 'on' : 'off', intro: lines.filter(v => v != null).join('\n') })],
    components: [
      new ActionRowBuilder().addComponents(formatMenu),
      new ActionRowBuilder().addComponents(styleMenu),
      new ActionRowBuilder().addComponents(
        button(`setup:welcome:ct:${L}`, 'Edit message & image'), button(`setup:welcome:et:${L}`, 'Edit embed', ButtonStyle.Secondary, !hasEmbed),
        button(`setup:welcome:shp:${L}`, `Avatar: ${o.shape === 'circle' ? 'circle' : 'rounded'}`, ButtonStyle.Secondary, !o.card),
        button(`setup:welcome:bnr:${L}`, `${o.banner ? 'Turn off' : 'Turn on'} banner`, ButtonStyle.Secondary, !o.card),
        button(`setup:welcome:ava:${L}`, `${o.avatar ? 'Turn off' : 'Turn on'} embed avatar`, ButtonStyle.Secondary, !(o.format === 'embed'))),
      bar({ toggle: { id: `setup:welcome:pt:${L}`, on: postOn }, preview: `setup:welcome:pv:${L}`, reset: `setup:welcome:rs:${L}`, help: 'welcome', back: ['welcome', 'Back'] }),
    ],
  };
}

function messageModal(guild, type) {
  const o = cards.options(guild.id, type);
  const input = (id, label, style, value, max, placeholder) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(false).setMaxLength(max).setPlaceholder(placeholder).setValue(String(value || '').slice(0, max)));
  return new ModalBuilder().setCustomId(`setup:welcome:ctm:${letter(type)}`).setTitle(`${NAME[type]}: message and image`).addComponents(
    input('message',  'Message above (blank = none)',        TextInputStyle.Paragraph, o.message,  cards.LIMITS.message,  type === 'leave' ? 'Goodbye {user}, we will miss you' : '{mention} welcome to {server}!'),
    input('title',    'Image title',                          TextInputStyle.Short,     o.title,    cards.LIMITS.title,    '{user}'),
    input('subtitle', 'Image subtitle (blank = none)',        TextInputStyle.Short,     o.subtitle, cards.LIMITS.subtitle, type === 'leave' ? '{user} has left the server' : 'Member {ordinal}'),
    input('accent',   'Accent colour (hex, blank = default)', TextInputStyle.Short,    o.accent,   7,                     '#5865F2'),
  );
}

function embedModal(guild, type) {
  const o = cards.options(guild.id, type);
  const input = (id, label, style, value, max, placeholder) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(false).setMaxLength(max).setPlaceholder(placeholder).setValue(String(value || '').slice(0, max)));
  return new ModalBuilder().setCustomId(`setup:welcome:etm:${letter(type)}`).setTitle(`${NAME[type]}: embed`).addComponents(
    input('title',  'Embed title',                TextInputStyle.Short,     o.embedTitle,  cards.LIMITS.embedTitle,  type === 'leave' ? '{user} left' : 'Welcome to {server}!'),
    input('text',   'Embed text',                 TextInputStyle.Paragraph, o.embedText,   cards.LIMITS.embedText,   type === 'leave' ? '{user} has left {server} after {joined}.' : '{mention} just joined. You are member {ordinal}.'),
    input('footer', 'Footer (blank = none)',      TextInputStyle.Short,     o.embedFooter, cards.LIMITS.embedFooter, type === 'leave' ? '{count} members' : 'Account created {accountage} ago'),
  );
}

function viewExtras(guild, note) {
  const c = getGuildConfig(guild.id);
  const embed = screen({
    section: 'Welcome & leave', title: 'Welcome extras', state: c.welcomeDm ? 'on' : 'off', note,
    intro: 'A private message to each new member, and the text shown when someone comes back. Bots are skipped, and members with closed direct messages simply do not get it.',
    fields: [
      ['Welcome message', c.welcomeDm ? `On\n${short(c.welcomeDmText || cards.DM_DEFAULT, 90)}` : 'Off'],
      ['Welcome back text', c.welcomeBackText ? short(c.welcomeBackText, 90) : 'Same as a new member'],
    ],
  });
  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(button('setup:welcome:dmt', 'Edit welcome message'), button('setup:welcome:bk', 'Edit welcome back text'), button('setup:autorole', 'Auto roles…')),
      bar({ toggle: { id: 'setup:welcome:dm', on: !!c.welcomeDm }, back: ['welcome', 'Back'] }),
    ],
  };
}

const dmModal = (guild) => new ModalBuilder().setCustomId('setup:welcome:dmtm').setTitle('Welcome message to the member').addComponents(
  new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel('Message').setStyle(TextInputStyle.Paragraph).setRequired(false)
    .setMaxLength(cards.LIMITS.dm).setPlaceholder(cards.DM_DEFAULT).setValue(String(getGuildConfig(guild.id).welcomeDmText || '').slice(0, cards.LIMITS.dm))));

const backModal = (guild) => new ModalBuilder().setCustomId('setup:welcome:bkm').setTitle('Welcome back text').addComponents(
  new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel('Returning members text (blank = same)').setStyle(TextInputStyle.Paragraph).setRequired(false)
    .setMaxLength(cards.LIMITS.embedText).setPlaceholder('Welcome back, {mention}! Good to see you again.').setValue(String(getGuildConfig(guild.id).welcomeBackText || '').slice(0, cards.LIMITS.embedText))));

const VIEWS = { welcome: (guild, user, note) => viewMain(guild, user, note) };

async function preview(interaction, guild, type) {
  await interaction.deferReply({ flags: kit.ephemeral });
  try {
    const payload = await welcome.buildPost(guild, type, interaction.member, { joinedMs: 3 * 86_400_000 + 4 * 3_600_000, mention: false });
    payload.content = [`**${NAME[type]} preview**, exactly what will be posted:`, payload.content].filter(Boolean).join('\n\n');
    await interaction.editReply(payload);
  } catch (err) {
    log('ERROR', 'Welcome preview failed', { guild: guild.name, err });
    await interaction.editReply({ content: 'Could not generate the preview. The bot owner has been notified.' });
  }
}

async function handle(interaction, { guild, by, action, arg }) {
  const type = TYPE[arg];
  const done = (what, details, content) => audit({ action: `Setup: welcome and leave, ${what}`, actor: by, guild, details, content });
  const main = (note) => respond(interaction, viewMain(guild, by, note));
  const post = (note) => respond(interaction, viewPost(guild, type, note));
  const extras = (note) => respond(interaction, viewExtras(guild, note));
  const patch = (obj) => setGuildConfig(guild.id, obj);
  const k = type ? cards.keys(type) : null;

  if (!action) return main();
  if (action === 'post' && type) return post();
  if (action === 'extras') return extras();

  if (action === 'wch' || action === 'lch') {
    await interaction.deferUpdate();
    const channel = interaction.channels.first();
    const missing = missingIn(channel, guild, [...POST_PERMS, 'AttachFiles']);
    if (missing.length) return main(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    patch(action === 'wch' ? { welcomeChannelId: channel.id, welcomeEnabled: true } : { leaveChannelId: channel.id });
    done(action === 'wch' ? 'welcome channel set' : 'leave channel set', `#${channel.name}`);
    return main(noteGood(`${action === 'wch' ? 'Welcome' : 'Leave'} posts go to ${channel}.`));
  }
  if (action === 'tg') {
    await interaction.deferUpdate();
    const c = getGuildConfig(guild.id), now = c.welcomeEnabled !== false || c.leaveEnabled !== false;
    patch({ welcomeEnabled: !now, leaveEnabled: !now });
    done(`welcome and leave ${!now ? 'on' : 'off'}`);
    return main(noteGood(`Welcome and leave posts are ${!now ? 'on' : 'off'}.`));
  }
  if (action === 'pt' && type) {
    await interaction.deferUpdate();
    const key = type === 'welcome' ? 'welcomeEnabled' : 'leaveEnabled', now = getGuildConfig(guild.id)[key] !== false;
    patch({ [key]: !now });
    done(`${type} ${!now ? 'on' : 'off'}`);
    return post();
  }
  if (action === 'pv' && !type) return preview(interaction, guild, 'welcome'), true;
  if (action === 'rsa') {
    await interaction.deferUpdate();
    patch(Object.fromEntries(['welcome', 'leave'].flatMap(t => cards.resetKeys(t)).map(key => [key, null])));
    done('welcome and leave reset to defaults');
    return main(noteGood('The look and wording of both posts are back to the defaults.'));
  }

  // One post
  if (type && action === 'fmt') { await interaction.deferUpdate(); patch({ [k.format]: interaction.values[0], [k.card]: ['card', 'both'].includes(interaction.values[0]) }); done(`${type} format`, interaction.values[0]); return post(noteGood('Saved. Press **Preview** to see it.')); }
  if (type && action === 'sty') { await interaction.deferUpdate(); patch({ [k.style]: interaction.values[0] }); done(`${type} style`, interaction.values[0]); return post(noteGood('Saved. Press **Preview** to see it.')); }
  if (type && action === 'shp') { await interaction.deferUpdate(); patch({ [k.shape]: cards.options(guild.id, type).shape === 'circle' ? 'rounded' : 'circle' }); return post(); }
  if (type && action === 'bnr') { await interaction.deferUpdate(); const on = !cards.options(guild.id, type).banner; patch({ [k.banner]: on }); done(`${type} profile banner`, on ? 'on' : 'off'); return post(noteGood(on ? 'Banner on. The member\'s profile banner is the image background; members without one keep the style you picked. An animated banner makes an animated image. Press **Preview** to see it.' : 'Banner off.')); }
  if (type && action === 'ava') { await interaction.deferUpdate(); patch({ [k.avatar]: !cards.options(guild.id, type).avatar }); return post(); }
  if (type && action === 'ct') return interaction.showModal(messageModal(guild, type)), true;
  if (type && action === 'et') return interaction.showModal(embedModal(guild, type)), true;
  if (type && action === 'pv') return preview(interaction, guild, type), true;
  if (type && action === 'rs') {
    await interaction.deferUpdate();
    patch(Object.fromEntries(cards.resetKeys(type).map(key => [key, null])));
    done(`${type} reset to defaults`);
    return post(noteGood('Back to the defaults.'));
  }
  if (type && action === 'ctm') {
    const text = (id) => interaction.fields.getTextInputValue(id).trim();
    const rawAccent = text('accent'), accent = rawAccent ? cards.parseColour(rawAccent) : null;
    if (rawAccent && !accent) return post(noteBad('That is not a colour. Use a hex code such as `#5865F2`.'));
    patch({ [k.message]: text('message'), [k.title]: text('title') || null, [k.subtitle]: text('subtitle'), [k.accent]: accent });
    done(`${type} message and image wording`, null, [text('title') && `**${text('title')}**`, text('subtitle'), text('message')].filter(Boolean).join('\n'));
    return post(noteGood('Saved. Press **Preview** to see it.'));
  }
  if (type && action === 'etm') {
    const text = (id) => interaction.fields.getTextInputValue(id).trim();
    patch({ [k.embedTitle]: text('title'), [k.embedText]: text('text'), [k.embedFooter]: text('footer') });
    done(`${type} embed wording`, null, [text('title') && `**${text('title')}**`, text('text'), text('footer') && `-# ${text('footer')}`].filter(Boolean).join('\n'));
    return post(noteGood('Saved. Press **Preview** to see it.'));
  }

  // Extras
  if (action === 'dm') { await interaction.deferUpdate(); const now = !!getGuildConfig(guild.id).welcomeDm; patch({ welcomeDm: !now }); done('welcome message', !now ? 'on' : 'off'); return extras(); }
  if (action === 'dmt') return interaction.showModal(dmModal(guild)), true;
  if (action === 'bk')  return interaction.showModal(backModal(guild)), true;
  if (action === 'dmtm') { patch({ welcomeDmText: interaction.fields.getTextInputValue('text').trim() || null }); done('welcome message text', null, interaction.fields.getTextInputValue('text').trim()); return extras(noteGood('Saved.')); }
  if (action === 'bkm')  { patch({ welcomeBackText: interaction.fields.getTextInputValue('text').trim() || null }); done('welcome back text', null, interaction.fields.getTextInputValue('text').trim()); return extras(noteGood('Saved.')); }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
