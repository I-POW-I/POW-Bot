/**
 * /setup > Birthdays (engine: src/birthdays.js, look and wording: src/cards.js type 'birthday').
 *
 *   main   channel (pick one or let the bot make it), on/off, who can add for others, post time, time zone, ages, the way into the rest
 *   post   how the post looks: format, card style, avatar shape, message, embed, preview
 *   role   the birthday role for 24 hours
 *
 * customIds: setup:birthdays[:<action>[:<arg>]]
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType } = require('discord.js');
const kit = require('./setupKit');
const cards = require('./cards');
const b = require('./birthdays');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const { BLUE, chan, role, onOff, noteBad, noteGood, backButton, channelSelect, roleSelect, respond, missingIn, POST_PERMS, screen, bar } = kit;

kit.helpFor('birthdays', 'Members save their birthday with /birthday, and friends can add one there too, depending on who you allow. On the day the bot posts in the channel and mentions them.\n\nThe post can be a picture, an embed or both, set under The post. An optional birthday role is given for 24 hours.\n\nOn/Off switches the posts. Saved birthdays are kept when it is off.');
const PAGES = ['birthdays'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const short = (v, n = 40) => (v ? `\`${v.length > n ? v.slice(0, n - 1) + '…' : v}\`` : '*none*');
const TYPE = 'birthday';
const hourText = (h) => `${String(h).padStart(2, '0')}:00`;

async function viewMain(guild, user, note) {
  const s = b.settings(guild.id), n = await b.count(guild.id), o = cards.options(guild.id, TYPE);
  const lacking = s.channelId ? missingIn(guild.channels.cache.get(s.channelId) || { permissionsFor: () => null }, guild, [...POST_PERMS, 'AttachFiles']) : [];
  const embed = screen({
    section: 'Birthdays', title: 'Birthdays', state: !s.enabled ? 'off' : (!s.channelId || lacking.length ? 'setup' : 'on'),
    note: [note, !s.channelId ? 'No channel yet. Pick one, or press **Make the channel for me**.' : null, lacking.length ? noteBad(`I am missing **${lacking.join(', ')}** in that channel.`) : null].filter(Boolean).join('\n\n') || null,
    intro: 'Members save their birthday with /birthday. On the day the bot posts in a channel and mentions them.',
    fields: [
      ['Channel', chan(s.channelId)],
      ['Posts at', `${hourText(s.hour)} in the ${s.tz} time zone ${s.ownTz ? '(set here)' : '(the server time zone from Display)'}. A member can set their own zone.`],
      ['Who can add for others', b.WHO[s.who]],
      ['Ages', s.showAge ? 'Shown when the member gave a year' : 'Never shown'],
      ['Birthday role', s.roleOn ? `${role(s.roleId)} for 24 hours` : 'Off'],
      ['The post', `${cards.FORMATS[o.format].label}${o.card ? ` · ${cards.STYLES[o.style].label} style` : ''}`],
      ['Saved here', `${n} birthday${n === 1 ? '' : 's'}`],
    ],
  });
  return { embeds: [embed], components: [
    channelSelect('setup:birthdays:chn', 'Which channel for birthday posts?', s.channelId),
    row(new StringSelectMenuBuilder().setCustomId('setup:birthdays:who').setPlaceholder('Who can add a birthday for someone else?').addOptions(Object.entries(b.WHO).map(([value, label]) => ({ label: label.slice(0, 100), value, default: s.who === value })))),
    row(new StringSelectMenuBuilder().setCustomId('setup:birthdays:hour').setPlaceholder('What time should the post go out?').addOptions(Array.from({ length: 24 }, (_, h) => ({ label: hourText(h), value: String(h), default: s.hour === h })))),
    row(button('setup:birthdays:mk', 'Make the channel for me', ButtonStyle.Primary, !!s.channelId), button('setup:birthdays:ps', 'The post…', ButtonStyle.Primary), button('setup:birthdays:rl', 'Birthday role…'), button('setup:birthdays:tz', 'Time zone'), button('setup:birthdays:ag', `${s.showAge ? 'Turn off' : 'Turn on'} show ages`)),
    bar({ toggle: { id: 'setup:birthdays:tg', on: s.enabled }, preview: 'setup:birthdays:pv', help: 'birthdays', extra: require('./channelStep').hasMade(guild, 'birthdays') ? [button('setup:birthdays:rmmade', 'Remove the channel I made', ButtonStyle.Danger)] : [], back: ['home', 'Back to setup'] }),
  ] };
}

function viewPost(guild, note) {
  const o = cards.options(guild.id, TYPE), hasEmbed = o.format === 'embed' || o.format === 'both';
  const lines = [note,
    `**Format:** ${cards.FORMATS[o.format].label}`,
    o.card ? `**Image:** ${cards.STYLES[o.style].label} style · ${cards.SHAPES[o.shape].toLowerCase()} avatar · title ${short(o.title)} · subtitle ${short(o.subtitle)}` : null,
    `**Message above:** ${short(o.message, 60)}`,
    hasEmbed ? `**Embed:** title ${short(o.embedTitle)} · text ${short(o.embedText, 50)} · footer ${short(o.embedFooter)} · colour ${o.accent ? `\`${o.accent}\`` : '*default*'}` : null,
    '', '**Placeholders:** `{user}` name · `{username}` · `{mention}` · `{server}` · `{date}` (14 March) · `{age}` (when shown) · `{agenth}` (21st) · `{count}` (how many share the day)'];
  const formatMenu = new StringSelectMenuBuilder().setCustomId('setup:birthdays:fmt').setPlaceholder('How should it look?').addOptions(Object.entries(cards.FORMATS).map(([value, f]) => ({ label: f.label, value, description: f.desc, default: o.format === value })));
  const styleMenu = new StringSelectMenuBuilder().setCustomId('setup:birthdays:sty').setPlaceholder(o.card ? 'Image style' : 'Image style (pick a format with the image to use it)').setDisabled(!o.card).addOptions(Object.entries(cards.STYLES).map(([value, s]) => ({ label: s.label, value, description: s.desc, default: o.style === value })));
  return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle('The birthday post').setDescription(lines.filter(v => v != null).join('\n'))], components: [
    row(formatMenu), row(styleMenu),
    row(button('setup:birthdays:ct', 'Edit message & image'), button('setup:birthdays:et', 'Edit embed', ButtonStyle.Secondary, !hasEmbed), button('setup:birthdays:shp', `Avatar: ${o.shape === 'circle' ? 'circle' : 'rounded'}`, ButtonStyle.Secondary, !o.card), button('setup:birthdays:ava', `${o.avatar ? 'Turn off' : 'Turn on'} embed avatar`, ButtonStyle.Secondary, o.format !== 'embed')),
    row(button('setup:birthdays:pv:p', 'Preview', ButtonStyle.Success), button('setup:birthdays:rs', 'Reset to defaults', ButtonStyle.Danger), backButton('birthdays', 'Back')),
  ] };
}

const input = (id, label, style, value, max, placeholder, required = false) => row(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max).setPlaceholder(placeholder).setValue(String(value || '').slice(0, max)));
const messageModal = (guild) => { const o = cards.options(guild.id, TYPE); return new ModalBuilder().setCustomId('setup:birthdays:ctm').setTitle('Birthday: message and image').addComponents(
  input('message', 'Message above (blank = none)', TextInputStyle.Paragraph, o.message, cards.LIMITS.message, '🎂 Happy birthday {mention}!'),
  input('title', 'Image title', TextInputStyle.Short, o.title, cards.LIMITS.title, '{user}'),
  input('subtitle', 'Image subtitle (blank = none)', TextInputStyle.Short, o.subtitle, cards.LIMITS.subtitle, 'Happy birthday! {agenth}'),
  input('accent', 'Accent colour (hex, blank = default)', TextInputStyle.Short, o.accent, 7, '#F5B642')); };
const embedModal = (guild) => { const o = cards.options(guild.id, TYPE); return new ModalBuilder().setCustomId('setup:birthdays:etm').setTitle('Birthday: embed').addComponents(
  input('title', 'Embed title', TextInputStyle.Short, o.embedTitle, cards.LIMITS.embedTitle, 'Happy birthday, {user}!'),
  input('text', 'Embed text', TextInputStyle.Paragraph, o.embedText, cards.LIMITS.embedText, '{mention} is celebrating today.'),
  input('footer', 'Footer (blank = none)', TextInputStyle.Short, o.embedFooter, cards.LIMITS.embedFooter, '{date}')); };
/** The time zone for birthday posts: the same dropdown of plain names as Display, plus "follow the server". */
function viewZone(guild, note) {
  const s = b.settings(guild.id), tz = require('./timezone'), listed = tz.ZONES.some(z => z[0] === s.tz);
  const embed = kit.screen({ section: 'Birthdays', title: 'Time zone', state: null, note, intro: 'The post goes out at the chosen hour in this time zone. A member can still set their own zone with /birthday.',
    fields: [['Now', `${s.tz} ${s.ownTz ? '(set here)' : '(follows the server time zone from Display)'}`]] });
  const options = [{ label: 'Follow the server time zone', value: '-', description: 'The one chosen in /setup > Display', default: !s.ownTz },
    ...tz.ZONES.slice(0, 24).map(([v, label]) => ({ label: String(label).slice(0, 100), value: v, default: s.ownTz && v === s.tz }))];
  return { embeds: [embed], components: [row(new StringSelectMenuBuilder().setCustomId('setup:birthdays:tzp').setPlaceholder('Time zone for birthday posts').addOptions(options)),
    kit.bar({ back: ['birthdays', 'Back'], extra: [button('setup:birthdays:tzo', listed || !s.ownTz ? 'Another zone…' : `Typed zone: ${s.tz}…`)] })] };
}
const zoneModal = (guild) => new ModalBuilder().setCustomId('setup:birthdays:tzm').setTitle('Server time zone').addComponents(
  input('zone', 'Time zone (blank = server time zone)', TextInputStyle.Short, b.settings(guild.id).ownTz ? b.settings(guild.id).tz : '', 60, 'Europe/London or America/New_York', false));

function viewRole(guild, note) {
  const s = b.settings(guild.id), c = require('./guildConfig').getGuildConfig(guild.id);
  const embed = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Setup · Birthdays' }).setTitle('Birthday role').setDescription([note,
    'The bot gives this role when it posts a birthday and takes it back 24 hours later. Use it for a coloured name or a perk for the day.', '',
    `**Role:** ${role(c.birthdayRoleId)}`, `**Gives the role:** ${onOff(s.roleOn)}`,
    !guild.members.me.permissions.has('ManageRoles') ? '\n⚠️ I need the **Manage Roles** permission, and my role has to sit above the birthday role.' : null].filter(v => v != null && v !== undefined).join('\n'));
  return { embeds: [embed], components: [roleSelect('setup:birthdays:role', 'Pick the birthday role', c.birthdayRoleId), row(button('setup:birthdays:rt', s.roleOn ? 'Turn off the role' : 'Turn on the role', s.roleOn ? ButtonStyle.Secondary : ButtonStyle.Success, !c.birthdayRoleId), backButton('birthdays', 'Back'))] };
}

const VIEWS = { birthdays: (guild, user, note) => viewMain(guild, user, note) };

async function preview(interaction, guild) {
  await interaction.deferReply({ flags: kit.ephemeral });
  try {
    const member = interaction.member, now = new Date(), s = b.settings(guild.id);
    const sample = { guild_id: guild.id, user_id: member.id, month: now.getUTCMonth() + 1, day: now.getUTCDate(), year: now.getFullYear() - 21 };
    const payload = await b.buildPost(guild, [{ member, row: sample }], { mention: false });
    payload.content = [`**Preview**, exactly what will be posted${s.showAge ? '' : ' (ages are off, so no age shows)'}:`, payload.content].filter(Boolean).join('\n\n');
    await interaction.editReply(payload);
  } catch (err) { log('ERROR', 'Birthday preview failed', { guild: guild.name, err }); await interaction.editReply({ content: 'Could not make the preview. The bot owner has been notified.' }); }
}

async function handle(interaction, { guild, by, action, arg }) {
  const done = (what, details, content) => audit({ action: `Setup: birthdays, ${what}`, actor: by, guild, details, content });
  const main = async (note) => respond(interaction, await viewMain(guild, by, note));
  const post = (note) => respond(interaction, viewPost(guild, note));
  const roleView = (note) => respond(interaction, viewRole(guild, note));
  const patch = (obj) => b.save(guild.id, obj);
  const k = cards.keys(TYPE), text = (id) => interaction.fields.getTextInputValue(id).trim();

  if (!action) return main();
  if (action === 'ps') return post();
  if (action === 'rl') return roleView();
  if (action === 'chn') {
    await interaction.deferUpdate();
    const channel = interaction.channels.first(), missing = missingIn(channel, guild, [...POST_PERMS, 'AttachFiles']);
    if (missing.length) return main(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    patch({ birthdayChannelId: channel.id, birthdayEnabled: true }); done('channel set', `#${channel.name}`);
    return main(noteGood(`Birthday posts go to ${channel}.`));
  }
  if (action === 'mk') {
    const existing = guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.name === 'birthdays');
    if (!existing) {
      // the shared step: they see the channel, can rename it or put it in a category, then it is made (src/channelStep.js)
      return require('./channelStep').open(interaction, {
        feature: 'birthdays', title: 'The birthdays channel',
        intro: 'Everyone can read this channel, and only I can post in it. Birthday posts go here.',
        items: [{ key: 'birthdays', name: 'birthdays', kind: 'text', topic: b.CHANNEL_TOPIC, locked: true }],
        overwrites: (g) => b.channelOverwrites(g),
        cancelled: async () => viewMain(guild, by),
        onDone: async (i, created) => {
          const channel = guild.channels.cache.get(created[0]?.id);
          if (!channel) return viewMain(guild, by, noteBad('The channel was made, but I can no longer see it.'));
          patch({ birthdayChannelId: channel.id, birthdayEnabled: true }); done('channel made', `#${channel.name}`);
          return viewMain(guild, by, noteGood(`Made ${channel}. Everyone can read it and only I can post there.`));
        },
      });
    }
    await interaction.deferUpdate();
    try { const channel = await b.createChannel(guild, by); patch({ birthdayChannelId: channel.id, birthdayEnabled: true }); done('channel made', `#${channel.name}`); return main(noteGood(`Using the existing ${channel}. Everyone can read it and only I can post there.`)); }
    catch (err) { return main(noteBad(err.message)); }
  }
  if (action === 'rmmade') return respond(interaction, require('./channelStep').removeView(guild, 'birthdays'));
  if (action === 'tg') { await interaction.deferUpdate(); const now = b.settings(guild.id).enabled; patch({ birthdayEnabled: !now }); done(`posts ${!now ? 'on' : 'off'}`); return main(); }
  if (action === 'ag') { await interaction.deferUpdate(); const now = b.settings(guild.id).showAge; patch({ birthdayShowAge: !now }); done(`ages ${!now ? 'shown' : 'hidden'}`); return main(noteGood(!now ? 'Ages show on a post when the member gave a year.' : 'Ages are never shown.')); }
  if (action === 'who') { await interaction.deferUpdate(); const v = interaction.values[0]; if (b.WHO[v]) { patch({ birthdayWho: v }); done('who can add', v); } return main(noteGood('Saved.')); }
  if (action === 'hour') { await interaction.deferUpdate(); const h = Number(interaction.values[0]); if (Number.isInteger(h) && h >= 0 && h <= 23) { patch({ birthdayHour: h }); done('post time', hourText(h)); } return main(noteGood(`Posts go out at ${hourText(h)}.`)); }
  if (action === 'tz') return respond(interaction, viewZone(guild));
  if (action === 'tzo') return interaction.showModal(zoneModal(guild)), true;
  if (action === 'tzp') {
    await interaction.deferUpdate(); const zone = interaction.values[0];
    if (zone === '-') { patch({ birthdayTz: null }); done('time zone', 'follows the server time zone'); return respond(interaction, viewZone(guild, noteGood('Birthdays now use the server time zone from Display.'))); }
    if (!b.validZone(zone)) return respond(interaction, viewZone(guild, noteBad('I do not know that time zone.')));
    patch({ birthdayTz: zone }); done('time zone', zone); return respond(interaction, viewZone(guild, noteGood(`Birthday posts use **${zone}**.`)));
  }
  if (action === 'tzm') {
    const zone = text('zone');
    if (!zone) { patch({ birthdayTz: null }); done('time zone', 'follows the server time zone'); return main(noteGood('Birthdays now use the server time zone from Display.')); }
    if (!b.validZone(zone)) return main(noteBad(`\`${zone}\` is not a time zone I know. Use a name like \`Europe/London\` or \`America/New_York\`.`));
    patch({ birthdayTz: zone }); done('time zone', zone); return main(noteGood(`The server time zone is **${zone}**.`));
  }
  if (action === 'pv') { await preview(interaction, guild); return true; }

  // The post
  if (action === 'fmt') { await interaction.deferUpdate(); patch({ [k.format]: interaction.values[0], [k.card]: ['card', 'both'].includes(interaction.values[0]) }); done('post format', interaction.values[0]); return post(noteGood('Saved. Press **Preview** to see it.')); }
  if (action === 'sty') { await interaction.deferUpdate(); patch({ [k.style]: interaction.values[0] }); done('post style', interaction.values[0]); return post(noteGood('Saved. Press **Preview** to see it.')); }
  if (action === 'shp') { await interaction.deferUpdate(); patch({ [k.shape]: cards.options(guild.id, TYPE).shape === 'circle' ? 'rounded' : 'circle' }); return post(); }
  if (action === 'ava') { await interaction.deferUpdate(); patch({ [k.avatar]: !cards.options(guild.id, TYPE).avatar }); return post(); }
  if (action === 'ct') return interaction.showModal(messageModal(guild)), true;
  if (action === 'et') return interaction.showModal(embedModal(guild)), true;
  if (action === 'rs') { await interaction.deferUpdate(); patch(Object.fromEntries(cards.resetKeys(TYPE).map(key => [key, null]))); done('post reset to defaults'); return post(noteGood('Back to the defaults.')); }
  if (action === 'ctm') {
    const rawAccent = text('accent'), accent = rawAccent ? cards.parseColour(rawAccent) : null;
    if (rawAccent && !accent) return post(noteBad('That is not a colour. Use a hex code such as `#F5B642`.'));
    patch({ [k.message]: text('message'), [k.title]: text('title') || null, [k.subtitle]: text('subtitle'), [k.accent]: accent }); done('post message and image wording', null, [text('title') && `**${text('title')}**`, text('subtitle'), text('message')].filter(Boolean).join('\n'));
    return post(noteGood('Saved. Press **Preview** to see it.'));
  }
  if (action === 'etm') { patch({ [k.embedTitle]: text('title'), [k.embedText]: text('text'), [k.embedFooter]: text('footer') }); done('post embed wording', null, [text('title') && `**${text('title')}**`, text('text'), text('footer') && `-# ${text('footer')}`].filter(Boolean).join('\n')); return post(noteGood('Saved. Press **Preview** to see it.')); }

  // Role
  if (action === 'role') {
    await interaction.deferUpdate();
    const picked = interaction.roles.first();
    if (!picked) { patch({ birthdayRoleId: null, birthdayRoleOn: false }); done('role cleared'); return roleView(noteGood('Cleared.')); }
    const refused = require('./roleGuard').refusal(guild, picked);
    if (refused) return roleView(noteBad(refused));
    patch({ birthdayRoleId: picked.id, birthdayRoleOn: true }); done('role set', picked.name); return roleView(noteGood(`${picked} is given for 24 hours on each birthday.`));
  }
  if (action === 'rt') { await interaction.deferUpdate(); const now = b.settings(guild.id).roleOn; patch({ birthdayRoleOn: !now }); done(`role ${!now ? 'on' : 'off'}`); return roleView(); }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
