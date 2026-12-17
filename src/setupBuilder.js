/**
 * /setup > Message builder (engine: src/messageBuilder.js).
 *
 *   main     pick a message, see it, the way into the other pages
 *   look     format, colour, image and thumbnail
 *   buttons  link, role and private reply buttons
 *   post     where it goes, post it, update it, take it down
 *   dm       send it to members by direct message (engine: src/messageDms.js)
 *
 * customIds: setup:builder[:<action>[:<arg>]]   (arg is a message key, or <key>.<button number>)
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, UserSelectMenuBuilder, ChannelSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType, MessageFlags } = require('discord.js');
const kit = require('./setupKit');
const B = require('./messageBuilder');
const looks = require('./ui/looks');
const { duration } = require('./duration');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const { chan, noteBad, noteGood, respond, screen, bar, missingIn, POST_PERMS } = kit;
const PAGES = ['builder'];
const owns = (page) => PAGES.includes(page);
const SECTION = 'Message builder';
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const clip = looks.clip;
const eph = (payload) => ({ ...payload, flags: (payload.flags || 0) | MessageFlags.Ephemeral });
const okEmoji = (e) => /^(\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]️?⃣|<a?:\w+:\d+>)/u.test(e);
const input = (id, label, style, value, max, placeholder = '', required = false) => row(new TextInputBuilder().setCustomId(id).setLabel(clip(label, 45)).setStyle(style).setRequired(required).setMaxLength(max).setPlaceholder(clip(placeholder, 100)).setValue(String(value || '').slice(0, max)));
const menu = (id, placeholder, options) => row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(clip(placeholder, 150)).addOptions(options.slice(0, 25)));
const short = (v, n = 80) => (v ? `\`${clip(String(v).replace(/\n/g, ' '), n)}\`` : '*none*');

function viewMain(guild, key, note) {
  const list = B.items(guild.id), item = list.find(i => i.key === key) || list[0] || null;
  const embed = screen({ section: SECTION, title: 'Message builder', state: null, note,
    intro: item ? 'Design a message, then post it in any channel. Press Preview to see it.' : 'Make your own messages: rules, info, links, role buttons. Press **New message** to start.',
    fields: item ? [['Name', item.name], ['Format', B.FORMATS[item.format]], ['Title', short(item.title, 60)], ['Text', short(item.text, 120)], ['Buttons', String((item.buttons || []).length)],
      ['Posted', item.messageId && item.channelId ? `[Jump to it](https://discord.com/channels/${guild.id}/${item.channelId}/${item.messageId})` : 'Not yet']] : [] });
  const comps = [];
  if (list.length) comps.push(menu('setup:builder:pick', 'Which message?', list.map(i => ({ label: clip(i.name, 100), value: i.key, description: `${B.FORMATS[i.format]}${i.messageId ? ' · posted' : ''}`, default: item && i.key === item.key }))));
  const k = item?.key;
  comps.push(row(...(item ? [button(`setup:builder:txt:${k}`, 'Wording', ButtonStyle.Primary), button(`setup:builder:look:${k}`, 'Look'), button(`setup:builder:btns:${k}`, 'Buttons'), button(`setup:builder:post:${k}`, 'Post', ButtonStyle.Success)] : []), ...(list.length < B.MAX_ITEMS ? [button('setup:builder:new', 'New message', ButtonStyle.Primary)] : [])));
  comps.push(bar({ preview: item ? `setup:builder:pv:${k}` : null, back: ['home', 'Back'], extra: item ? [button(`setup:builder:dup:${k}`, 'Duplicate'), button(`setup:builder:dm:${k}`, 'Send by DM'), button(`setup:builder:rm:${k}`, 'Remove', ButtonStyle.Danger)] : [] }));
  return { embeds: [embed], components: comps.slice(0, 5) };
}

const textModal = (item) => new ModalBuilder().setCustomId(`setup:builder:txtm:${item.key}`).setTitle('Wording').addComponents(
  input('name', 'Name (only staff see it)', TextInputStyle.Short, item.name, 60, 'Rules', true), input('title', 'Title (blank = none)', TextInputStyle.Short, item.title, 200, 'Welcome to {server}'),
  input('text', 'Text', TextInputStyle.Paragraph, item.text, 3000, 'Write it like a normal message.\nUse ## Heading to start a section.\n{server} {members} {date} are filled in.'), input('footer', 'Footer (blank = none)', TextInputStyle.Short, item.footer, 200));

function viewLook(guild, key, note) {
  const item = B.itemOf(guild.id, key); if (!item) return viewMain(guild, null, noteBad('That message no longer exists.'));
  const embed = screen({ section: SECTION, title: 'Look', state: null, note, intro: 'How the message is drawn. A message cannot have a colour, so that choice is ignored there.',
    fields: [['Format', B.FORMATS[item.format]], ['Colour', looks.colourName(Number.isInteger(item.colour) ? item.colour : looks.COLOURS.blue)], ['Image', short(item.image, 40)], ['Thumbnail', short(item.thumb, 40)]] });
  return { embeds: [embed], components: [
    menu(`setup:builder:lfmt:${key}`, 'Format', Object.entries(B.FORMATS).map(([value, label]) => ({ label, value, description: { container: 'One block with sections, dividers and buttons inside', embed: 'A coloured bar with the title and text', message: 'Ordinary message text' }[value], default: item.format === value }))),
    menu(`setup:builder:lcol:${key}`, 'Colour', Object.keys(looks.COLOURS).map(value => ({ label: value[0].toUpperCase() + value.slice(1), value, default: Number.isInteger(item.colour) ? looks.COLOURS[value] === item.colour : value === 'blue' }))),
    row(button(`setup:builder:img:${key}`, 'Image and thumbnail')),
    bar({ preview: `setup:builder:pv:${key}`, back: [`builder:main:${key}`, 'Back'] }),
  ] };
}

function viewButtons(guild, arg, note) {
  const [key, n] = String(arg || '').split('.'), item = B.itemOf(guild.id, key); if (!item) return viewMain(guild, null, noteBad('That message no longer exists.'));
  const list = item.buttons || [], i = Number.isInteger(Number(n)) && list[Number(n)] ? Number(n) : 0, cur = list[i] || null;
  const role = cur?.kind === 'role' && cur.roleId ? `<@&${cur.roleId}>` : null;
  const embed = screen({ section: SECTION, title: 'Buttons', state: null, note, intro: list.length ? 'Pick a button to change it. Up to 10 buttons, five to a row.' : 'No buttons yet. A button can open a link, give or take a role, or show a short private reply.',
    fields: cur ? [['Label', cur.label], ['Does', B.KINDS[cur.kind]], [cur.kind === 'link' ? 'Link' : cur.kind === 'role' ? 'Role' : 'Reply', cur.kind === 'link' ? short(cur.url, 60) : cur.kind === 'role' ? (role || '*pick a role below*') : short(cur.text, 100)], ['Colour', cur.kind === 'link' ? 'Links are always grey' : (cur.style || 'grey')]] : [] });
  const comps = [];
  if (list.length) comps.push(menu(`setup:builder:bsel:${key}`, 'Which button?', list.map((b, idx) => ({ label: clip(b.label, 100), value: String(idx), description: B.KINDS[b.kind], default: idx === i }))));
  if (cur?.kind === 'role') comps.push(row(new RoleSelectMenuBuilder().setCustomId(`setup:builder:brole:${key}.${i}`).setPlaceholder('Which role does it give or take?').setMinValues(1).setMaxValues(1)));
  if (cur && cur.kind !== 'link') comps.push(menu(`setup:builder:bcol:${key}.${i}`, 'Colour', Object.keys(B.STYLES).map(v => ({ label: v[0].toUpperCase() + v.slice(1), value: v, default: (cur.style || 'grey') === v }))));
  const nav = [];
  if (cur) nav.push(button(`setup:builder:bedit:${key}.${i}`, 'Change this one', ButtonStyle.Primary), button(`setup:builder:bdel:${key}.${i}`, 'Remove this one', ButtonStyle.Danger));
  if (list.length < B.MAX_BUTTONS) nav.push(button(`setup:builder:badd:${key}`, 'Add a button', ButtonStyle.Success));
  if (nav.length) comps.push(row(...nav));
  comps.push(bar({ preview: `setup:builder:pv:${key}`, back: [`builder:main:${key}`, 'Back'] }));
  return { embeds: [embed], components: comps.slice(0, 5) };
}

function viewKind(key) {
  return { embeds: [screen({ section: SECTION, title: 'Add a button', state: null, intro: 'What should the button do?' })], components: [menu(`setup:builder:bkind:${key}`, 'What should it do?', Object.entries(B.KINDS).map(([value, label]) => ({ label, value }))), bar({ back: [`builder:btns:${key}`, 'Back'] })] };
}

const buttonModal = (id, title, b) => {
  const m = new ModalBuilder().setCustomId(id).setTitle(title).addComponents(input('label', 'Label', TextInputStyle.Short, b.label, 80, 'Read the rules', true), input('emoji', 'Emoji (blank = none)', TextInputStyle.Short, b.emoji, 50));
  if (b.kind === 'link') m.addComponents(input('url', 'Link (https://…)', TextInputStyle.Short, b.url, 500, 'https://example.com', true));
  if (b.kind === 'reply') m.addComponents(input('text', 'The private reply', TextInputStyle.Paragraph, b.text, 1800, 'Only the person who pressed it sees this.', true));
  return m;
};

function viewPost(guild, key, note) {
  const item = B.itemOf(guild.id, key); if (!item) return viewMain(guild, null, noteBad('That message no longer exists.'));
  const problems = (item.buttons || []).some(b => b.kind === 'role' && !b.roleId) ? noteBad('A role button has no role yet. Pick one under Buttons.') : null;
  const embed = screen({ section: SECTION, title: 'Post it', state: item.messageId ? 'on' : null, note: [note, problems].filter(Boolean).join('\n') || null, intro: 'Pick the channel, then post. If it is already posted, **Update post** changes that message in place.',
    fields: [['Channel', chan(item.channelId)], ['Posted', item.messageId && item.channelId ? `[Jump to it](https://discord.com/channels/${guild.id}/${item.channelId}/${item.messageId})` : 'Not yet']] });
  return { embeds: [embed], components: [
    row(new ChannelSelectMenuBuilder().setCustomId(`setup:builder:pch:${key}`).setPlaceholder('Which channel?').setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(1).setMaxValues(1).setDefaultChannels(...(item.channelId && guild.channels.cache.has(item.channelId) ? [item.channelId] : []))),
    bar({ preview: `setup:builder:pv:${key}`, back: [`builder:main:${key}`, 'Back'], extra: [button(`setup:builder:go:${key}`, item.messageId ? 'Update post' : 'Post it', ButtonStyle.Success, !item.channelId), ...(item.messageId ? [button(`setup:builder:down:${key}`, 'Take it down', ButtonStyle.Danger)] : [])] }),
  ] };
}

/** Send by DM: who gets it, a test to yourself, and the send. */
async function viewDm(guild, key, note) {
  const item = B.itemOf(guild.id, key); if (!item) return viewMain(guild, null, noteBad('That message no longer exists.'));
  const D = require('./messageDms'), a = D.audience(item), job = D.jobOf(guild.id), r = await D.recipients(guild, item), ok = D.tested(item), last = item.dmLast;
  const roles = a.roles.filter(id => guild.roles.cache.has(id));
  const who = a.who === 'all' ? 'Everyone in the server' : a.who === 'roles' ? (roles.map(id => `<@&${id}>`).join(' ') || '*pick roles below*') : (a.people.length ? `${a.people.length} hand-picked` : '*pick members below*');
  const links = (item.buttons || []).filter(b => b.kind === 'link').length, dropped = (item.buttons || []).length - links;
  const state = job ? `Sending now: ${D.progress(job).done} of ${job.total} done${job.pausedUntil > Date.now() ? ` (paused until <t:${Math.floor(job.pausedUntil / 1000)}:t>: Discord asked the bot to slow down)` : `, about ${duration(job.queue.length * D.GAP_MS)} left`}`
    : last ? `Last send <t:${Math.floor(last.at / 1000)}:R>: ${last.sent} delivered, ${last.closed} with DMs closed${last.failed ? `, ${last.failed} failed` : ''}${last.left ? `, ${last.left} had pressed Stop` : ''}${last.ended ? `. ${last.ended}.` : ''}` : 'Not sent yet';
  const embed = screen({ section: SECTION, title: 'Send by DM', state: null, note,
    intro: 'Send this message to members by direct message. Only people whose DMs are open to this server can get it. Every DM says which server sent it and has a Stop button. Send yourself a test first.',
    fields: [['Message', item.name], ['Goes to', who], ['People', `${r.ids.length} would get it${r.left ? `, ${r.left} left out because they pressed Stop` : ''}`], ['Buttons', dropped ? `${links} link button${links === 1 ? '' : 's'} (role and reply buttons cannot work in a DM, so ${dropped} left out)` : `${links} link button${links === 1 ? '' : 's'}`],
      ['Test', ok ? 'Sent to you. It is up to date.' : item.dmTest ? 'The message changed. Send yourself a test again.' : 'Not sent yet'], ['Status', state]] });
  const comps = [menu(`setup:builder:dmwho:${key}`, 'Who gets it?', Object.entries(D.WHO).map(([value, label]) => ({ label, value, default: a.who === value })))];
  if (a.who === 'roles') comps.push(row(new RoleSelectMenuBuilder().setCustomId(`setup:builder:dmroles:${key}`).setPlaceholder('Members with any of these roles').setMinValues(1).setMaxValues(D.ROLE_MAX).setDefaultRoles(...roles)));
  if (a.who === 'people') comps.push(row(new UserSelectMenuBuilder().setCustomId(`setup:builder:dmpeople:${key}`).setPlaceholder('Pick members (up to 25)').setMinValues(1).setMaxValues(D.PICK_MAX).setDefaultUsers(...a.people.filter(id => guild.members.cache.has(id)))));
  comps.push(row(button(`setup:builder:dmtest:${key}`, 'Send me a test', ButtonStyle.Primary), button(`setup:builder:dmgo:${key}`, r.ids.length ? `Send to ${r.ids.length} ${r.ids.length === 1 ? 'person' : 'people'}` : 'Send', ButtonStyle.Success, !ok || !r.ids.length || !!job), ...(job ? [button(`setup:builder:dm:${key}`, 'Refresh')] : [])));
  comps.push(bar({ preview: `setup:builder:pv:${key}`, back: [`builder:main:${key}`, 'Back'] }));
  return { embeds: [embed], components: comps };
}

const viewConfirm = (title, yes, no, text) => ({ embeds: [screen({ section: SECTION, title, state: null, intro: text, colour: kit.RED })], components: [row(button(yes, 'Yes, do it', ButtonStyle.Danger), button(no, 'No, keep it'))] });
const VIEWS = { builder: (guild, user, note) => viewMain(guild, null, note) };

async function handle(interaction, { guild, by, action, arg }) {
  const done = (what, details, content) => audit({ action: `Setup: message builder, ${what}`, actor: by, guild, details, content });
  const text = (id) => interaction.fields.getTextInputValue(id).trim();
  const upd = () => interaction.deferUpdate();
  const show = (view) => respond(interaction, view);
  const main = (key, note) => show(viewMain(guild, key, note));
  const [key, num] = String(arg || '').split('.');
  const item = key ? B.itemOf(guild.id, key) : null;

  if (!action || action === 'main') return main(arg || null);
  if (action === 'pick') { await upd(); return main(interaction.values[0]); }
  if (action === 'new') {
    await upd(); const list = B.items(guild.id); if (list.length >= B.MAX_ITEMS) return main(null, noteBad(`A server can have ${B.MAX_ITEMS} saved messages.`));
    const k = B.newKey(list, 'message');
    B.saveItems(guild.id, [...list, { key: k, name: `Message ${list.length + 1}`, format: 'container', title: '', text: 'Write your message here.', footer: '', colour: null, image: '', thumb: '', buttons: [], channelId: null, messageId: null }]);
    done('message added', k); return main(k, noteGood('Added. Press **Wording** to write it.'));
  }
  if (!item) return main(null, noteBad('That message no longer exists.'));

  if (action === 'txt') return interaction.showModal(textModal(item));
  if (action === 'txtm') {
    const name = text('name'); if (!name) return main(key, noteBad('A message needs a name.'));
    B.update(guild.id, key, { name, title: text('title'), text: text('text'), footer: text('footer') }); done('wording', name, [text('title') && `**${text('title')}**`, text('text'), text('footer') && `-# ${text('footer')}`].filter(Boolean).join('\n')); return main(key, noteGood('Saved. Press Preview to see it.' + (item.messageId ? ' Use Post > Update post to change the posted message.' : '')));
  }
  if (action === 'pv') { const out = B.build(guild, item, { preview: true }); return interaction.reply(eph(out.send)); }
  if (action === 'dup') {
    await upd(); const list = B.items(guild.id); if (list.length >= B.MAX_ITEMS) return main(key, noteBad(`A server can have ${B.MAX_ITEMS} saved messages.`));
    const k = B.newKey(list, item.name); B.saveItems(guild.id, [...list, { ...structuredClone(item), key: k, name: clip(`${item.name} copy`, 60), channelId: null, messageId: null, dmTest: null, dmLast: null }]); done('message duplicated', item.name); return main(k, noteGood('Copied. The copy is not posted anywhere.'));
  }
  if (action === 'rm') return show(viewConfirm(`Remove ${item.name}?`, `setup:builder:rmy:${key}`, `setup:builder:main:${key}`, `This deletes the saved message.${item.messageId ? ' The posted copy stays in its channel until you delete it, but its buttons stop working.' : ''}`));
  if (action === 'rmy') { await upd(); B.saveItems(guild.id, B.items(guild.id).filter(i => i.key !== key)); done('message removed', item.name); return main(null, noteGood(`Removed **${item.name}**.`)); }

  // look
  if (action === 'look') return show(viewLook(guild, key));
  if (action === 'lfmt' || action === 'lcol') {
    await upd(); const v = interaction.values[0];
    if (action === 'lfmt' && B.FORMATS[v]) B.update(guild.id, key, { format: v });
    if (action === 'lcol' && looks.COLOURS[v] != null) B.update(guild.id, key, { colour: looks.COLOURS[v] });
    done(`look ${action}`, item.name); return show(viewLook(guild, key, noteGood('Saved.' + (action === 'lfmt' && item.messageId ? ' Use Post > Update post to change the posted message.' : ''))));
  }
  if (action === 'img') return interaction.showModal(new ModalBuilder().setCustomId(`setup:builder:imgm:${key}`).setTitle('Image and thumbnail').addComponents(input('image', 'Image link (blank = none)', TextInputStyle.Short, item.image, 500, 'https://…/picture.png'), input('thumb', 'Thumbnail link (blank = none)', TextInputStyle.Short, item.thumb, 500, 'https://…/small.png')));
  if (action === 'imgm') {
    const image = text('image'), thumb = text('thumb');
    if ((image && !B.safeUrl(image)) || (thumb && !B.safeUrl(thumb))) return show(viewLook(guild, key, noteBad('Use a full web address that starts with https://.')));
    B.update(guild.id, key, { image: image ? B.safeUrl(image) : '', thumb: thumb ? B.safeUrl(thumb) : '' }); done('images', item.name); return show(viewLook(guild, key, noteGood('Saved. If a picture does not show, Discord could not open the link.')));
  }

  // buttons
  if (action === 'btns') return show(viewButtons(guild, arg));
  if (action === 'bsel') { await upd(); return show(viewButtons(guild, `${key}.${interaction.values[0]}`)); }
  if (action === 'badd') return show(viewKind(key));
  if (action === 'bkind') { const kind = interaction.values[0]; if (!B.KINDS[kind]) return show(viewButtons(guild, key)); return interaction.showModal(buttonModal(`setup:builder:baddm:${key}.${kind}`, 'Add a button', { kind })); }
  if (action === 'baddm') {
    const kind = num; if (!B.KINDS[kind]) return show(viewButtons(guild, key));
    const b = readButton(interaction, kind); if (b.error) return show(viewButtons(guild, key, noteBad(b.error)));
    const list = item.buttons || []; if (list.length >= B.MAX_BUTTONS) return show(viewButtons(guild, key, noteBad(`A message can have ${B.MAX_BUTTONS} buttons.`)));
    B.update(guild.id, key, { buttons: [...list, { ...b.button, ...(kind !== 'link' ? { style: 'grey' } : {}) }] }); done('button added', b.button.label);
    return show(viewButtons(guild, `${key}.${list.length}`, noteGood(kind === 'role' ? 'Added. Pick the role below.' : 'Added. Press Post > Update post to put it on the posted message.')));
  }
  if (action === 'bedit') { const b = (item.buttons || [])[Number(num)]; if (!b) return show(viewButtons(guild, key, noteBad('That button is gone.'))); return interaction.showModal(buttonModal(`setup:builder:beditm:${key}.${num}`, 'Change the button', b)); }
  if (action === 'beditm') {
    const cur = (item.buttons || [])[Number(num)]; if (!cur) return show(viewButtons(guild, key, noteBad('That button is gone.')));
    const b = readButton(interaction, cur.kind); if (b.error) return show(viewButtons(guild, arg, noteBad(b.error)));
    B.update(guild.id, key, { buttons: item.buttons.map((x, idx) => (idx === Number(num) ? { ...x, ...b.button } : x)) }); done('button changed', b.button.label); return show(viewButtons(guild, arg, noteGood('Saved.')));
  }
  if (action === 'bdel') { await upd(); B.update(guild.id, key, { buttons: (item.buttons || []).filter((_, idx) => idx !== Number(num)) }); done('button removed'); return show(viewButtons(guild, key, noteGood('Removed.'))); }
  if (action === 'bcol') { await upd(); if (B.STYLES[interaction.values[0]]) B.update(guild.id, key, { buttons: (item.buttons || []).map((x, idx) => (idx === Number(num) ? { ...x, style: interaction.values[0] } : x)) }); return show(viewButtons(guild, arg, noteGood('Saved.'))); }
  if (action === 'brole') {
    await upd(); const role = interaction.roles.first(); if (!role) return show(viewButtons(guild, arg));
    const refused = require('./roleGuard').refusal(guild, role); if (refused) return show(viewButtons(guild, arg, noteBad(refused)));
    B.update(guild.id, key, { buttons: (item.buttons || []).map((x, idx) => (idx === Number(num) ? { ...x, roleId: role.id } : x)) }); done('role button', role.name);
    return show(viewButtons(guild, arg, noteGood(`Pressing it gives ${role}, and takes it back on the next press.`)));
  }

  // post
  if (action === 'post') return show(viewPost(guild, key));
  if (action === 'pch') {
    await upd(); const channel = interaction.channels.first(); if (!channel) return show(viewPost(guild, key));
    const missing = missingIn(channel, guild, POST_PERMS); if (missing.length) return show(viewPost(guild, key, noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`)));
    B.update(guild.id, key, { channelId: channel.id, ...(channel.id !== item.channelId ? { messageId: null } : {}) }); return show(viewPost(guild, key, noteGood(`It will go in ${channel}.`)));
  }
  if (action === 'go') {
    if ((item.buttons || []).some(b => b.kind === 'role' && !b.roleId)) return show(viewPost(guild, key));
    await upd(); const r = await B.post(guild, key); if (!r.ok) return show(viewPost(guild, key, noteBad(r.text)));
    done('posted', `${item.name} in #${r.channel?.name || 'a channel'}`, require('./botLog').describe(B.build(guild, B.itemOf(guild.id, key) || item).send)); return show(viewPost(guild, key, noteGood(`Posted in ${r.channel}.`)));
  }
  if (action === 'down') { await upd(); await B.removePost(guild, key); done('taken down', item.name); return show(viewPost(guild, key, noteGood('Taken down. The saved message is kept.'))); }
  // send by DM
  if (action.startsWith('dm')) {
    const D = require('./messageDms'), access = require('./featureAccess');
    await upd();
    const denied = !require('./features').on('messageDms', guild.id) ? 'Sending messages by DM is switched off for this server.' : !access.canInteraction(interaction, 'builder.dm') ? access.why(guild.id, 'builder.dm') : null;
    if (denied) return main(key, noteBad(denied));
    const dm = (patch) => B.update(guild.id, key, { dm: { ...D.audience(item), ...patch } });
    const page = (n) => viewDm(guild, key, n).then(show);
    if (action === 'dm') return page();
    if (action === 'dmwho') { const v = interaction.values[0]; if (D.WHO[v]) dm({ who: v }); return page(); }
    if (action === 'dmroles') { dm({ roles: interaction.roles.map(r => r.id).filter(id => id !== guild.id) }); return page(noteGood('Saved.')); }
    if (action === 'dmpeople') { dm({ people: interaction.users.filter(u => !u.bot).map(u => u.id) }); return page(noteGood('Saved.')); }
    if (action === 'dmtest') {
      const result = await D.sendTest(guild, item, interaction.user);
      return page(result === 'sent' ? noteGood('Sent. Check your DMs.') : noteBad(result === 'closed' ? 'I could not DM you. Open your DMs for this server (Privacy Settings > Direct Messages) and try again.' : 'I could not send the test. Try again in a moment.'));
    }
    if (action === 'dmgo') {
      const r = await D.recipients(guild, item);
      if (!D.tested(item)) return page(noteBad('Send yourself a test first.'));
      if (!r.ids.length) return page(noteBad('Nobody would get it. Pick who it goes to first.'));
      return show(viewConfirm(`Send ${item.name} to ${r.ids.length} ${r.ids.length === 1 ? 'person' : 'people'}?`, `setup:builder:dmyes:${key}`, `setup:builder:dm:${key}`,
        `One message goes out about every ${D.GAP_MS / 1000} seconds, so this takes about ${duration(r.ids.length * D.GAP_MS)}. A message cannot be taken back, and people whose DMs are closed will not get it.${r.left ? ` ${r.left} ${r.left === 1 ? 'person is' : 'people are'} left out because they pressed Stop.` : ''}`));
    }
    if (action === 'dmyes') {
      const r = await D.start(guild, item, interaction.user.id);
      if (!r.ok) return page(noteBad(r.text));
      done('sending by DM started', `${item.name}: ${r.count} people`, require('./botLog').describe(B.build(guild, item).send)); return page(noteGood(`Sending to ${r.count} ${r.count === 1 ? 'person' : 'people'}. You can leave this page: it carries on, and the status here shows how far it got.`));
    }
  }
  log('WARN', 'Unknown builder setup action', { action });
  return false;
}

/** Read the label, emoji and the link or reply from a button modal. */
function readButton(interaction, kind) {
  const get = (id) => { try { return interaction.fields.getTextInputValue(id).trim(); } catch { return ''; } };
  const label = get('label'), emoji = get('emoji');
  if (!label) return { error: 'A button needs a label.' };
  if (emoji && !okEmoji(emoji)) return { error: 'That is not an emoji I can use. Use a normal emoji or a custom one from this server.' };
  const button = { kind, label, ...(emoji ? { emoji } : {}) };
  if (kind === 'link') { const url = B.safeUrl(get('url')); if (!url) return { error: 'Use a full web address that starts with https://.' }; button.url = url; }
  if (kind === 'reply') { const t = get('text'); if (!t) return { error: 'Write the reply the button shows.' }; button.text = t; }
  return { button };
}

module.exports = { PAGES, owns, handle, VIEWS };
