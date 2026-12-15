/**
 * /setup pages for the voice commands and the voice panel:
 *
 *   stats        where /stats works and who sees the answers
 *   panelstyle   which buttons the live voice panel has, and how it looks
 *   callcard     the control card the bot can post in a call's text chat
 *   extras       the extra panels under the voice panel that list the other calls: on or off, which calls, in what order
 *   extrasizes   how big those panels are, their heading, and the channels they never list
 *
 * customIds: setup:stats[:mode|chan] · setup:panelstyle[:buttons|look|reset] · setup:callcard[:on|keep|buttons|look|who|wording|wordmodal|wordingm|mcol|lcol|preview]
 *            setup:extras[:mode|vis|roles|sort|preview] · setup:extrasizes[:panels|calls|people|skip|times|label|labelm|reset]
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } = require('discord.js');
const kit = require('./setupKit');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const { chan, noteBad, noteGood, channelSelect, missingIn, respond, screen, bar } = kit;
const PAGES = ['stats', 'panelstyle', 'callcard', 'extras', 'extrasizes'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

const MODES = {
  anywhere: { label: 'Anywhere, private answers', desc: 'Works in any channel. Only the person who asked sees the answer' },
  channel:  { label: 'One channel only',          desc: 'Works only in the channel you pick. People choose to keep it private or post it for everyone' },
};

function viewStats(guild, user, note) {
  const s = require('./statsPanel').settings(guild.id), c = getGuildConfig(guild.id).statsCmd || {};
  const mode = c.mode === 'channel' ? 'channel' : 'anywhere';
  return {
    embeds: [screen({ section: 'Stats command', title: 'Stats command', state: null, note,
      intro: '/stats opens a private panel with a member\'s card, a card lookup, busy times, the weekly recap and Wrapped. It is there for servers with no voice panel, and for people who would rather type a command.',
      fields: [['Where it works', `${MODES[s.mode].label}${s.mode === 'channel' ? ` (${chan(s.channelId)})` : ''}`], ['Anywhere', MODES.anywhere.desc], ['One channel only', MODES.channel.desc]],
      ...(mode === 'channel' && !s.channelId ? { footer: 'One channel only is chosen, but no channel is. Until you pick one, /stats works anywhere.' } : {}) })],
    components: [
      row(new StringSelectMenuBuilder().setCustomId('setup:stats:mode').setPlaceholder('Where /stats works').addOptions(Object.entries(MODES).map(([value, m]) => ({ label: m.label, value, description: m.desc.slice(0, 100), default: value === mode })))),
      ...(mode === 'channel' ? [channelSelect('setup:stats:chan', 'The channel for /stats', c.channelId)] : []),
      bar({ help: 'stats', back: ['home', 'Back'] }),
    ],
  };
}

kit.helpFor('stats', 'Controls where /stats works: anywhere with private answers, or in one channel you pick, where people choose to keep the answer private or post it for everyone.');
kit.helpFor('panelstyle', 'Join, Move and Leave are always buttons on the voice panel. The extras (Leaderboard, My card, User lookup, Busy times, Weekly recap and the two Wrapped views) can each be a button that everyone sees, an entry in the More menu under the buttons, or left off. The wording of the menu names what is inside it, because people often miss a plain dropdown. Reset to default brings back the standard layout: Leaderboard and My card as buttons, the rest in the More menu.\n\nChanging the look posts the panel again, because Discord does not let a message change between a classic message and a container.');
kit.helpFor('callcard', 'A small control card posted in a voice channel\'s own chat when the bot joins, so the people in the call can move it or send it away. The On/Off button switches it, Preview shows the card.\n\nThe bot needs View Channel and Send Messages in the voice channel.');
async function handleStats(interaction, { guild, by, action }) {
  const show = async (note) => respond(interaction, viewStats(guild, by, note));
  const done = (a, d) => audit({ action: `Setup: ${a}`, actor: by, guild, details: d });
  const c = getGuildConfig(guild.id).statsCmd || {};
  if (!action) return await show();
  if (action === 'mode') {
    const mode = interaction.values[0] === 'channel' ? 'channel' : 'anywhere';
    setGuildConfig(guild.id, { statsCmd: { mode, channelId: c.channelId || null } });
    done(`Stats command: ${MODES[mode].label}`);
    return await show(noteGood(mode === 'channel' ? (c.channelId ? `/stats now works only in ${chan(c.channelId)}.` : 'Now pick the channel below.') : '/stats works in any channel, with private answers.'));
  }
  if (action === 'chan') {
    const channel = interaction.channels.first();
    if (!channel) return await show(noteBad('I could not find that channel.'));
    const missing = missingIn(channel, guild, [...kit.POST_PERMS, 'AttachFiles']);
    if (missing.length) return await show(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**. People may choose to post their answers there.`));
    setGuildConfig(guild.id, { statsCmd: { mode: 'channel', channelId: channel.id } });
    done('Stats command channel set', `→ #${channel.name}`);
    return await show(noteGood(`/stats now works only in ${channel}. People choose whether to keep their answer private or post it for everyone.`));
  }
  return false;
}

const LOOKS = {
  auto:      { label: 'Follow Display',  desc: 'A drawn card or a classic embed, as chosen in Display' },
  embed:     { label: 'Classic embed',   desc: 'Always an embed, with text that can be copied' },
  container: { label: 'Container',       desc: 'Discord\'s container layout, with the buttons inside the box' },
};

/** What the Display page currently gives a picture card, in words, for a panel that follows Display. */
function displayLook(guild) {
  const style = require('./ui/style').styleFor(guild.id, 'posts', true);
  return style === 'card' ? 'a drawn card' : style === 'embed' ? 'a classic embed' : 'a drawn card, or a classic embed when it is long';
}

function viewPanelStyle(guild, user, note) {
  const c = getGuildConfig(guild.id);
  const { OPTIONAL_BUTTONS, panelLayout } = require('./statusUpdater');
  const layout = panelLayout(c);
  const look = LOOKS[c.panelLook] ? c.panelLook : 'auto';
  const name = (k) => { const o = OPTIONAL_BUTTONS.find(x => x.key === k); return o.menuLabel || o.label; };
  const restOfButtons = OPTIONAL_BUTTONS.filter(o => !layout.buttons.includes(o.key));
  const rows = [
    row(new StringSelectMenuBuilder().setCustomId('setup:panelstyle:buttons').setPlaceholder('Buttons on the panel (besides Join, Move and Leave)').setMinValues(0).setMaxValues(OPTIONAL_BUTTONS.length)
      .addOptions(OPTIONAL_BUTTONS.map(o => ({ label: o.label, value: o.key, description: o.desc.slice(0, 100), default: layout.buttons.includes(o.key) })))),
  ];
  if (restOfButtons.length) rows.push(row(new StringSelectMenuBuilder().setCustomId('setup:panelstyle:menu').setPlaceholder('In the More menu under the buttons').setMinValues(0).setMaxValues(restOfButtons.length)
    .addOptions(restOfButtons.map(o => ({ label: o.menuLabel || o.label, value: o.key, description: o.desc.slice(0, 100), default: layout.menu.includes(o.key) })))));
  rows.push(row(new StringSelectMenuBuilder().setCustomId('setup:panelstyle:look').setPlaceholder('How the panel looks').addOptions(Object.entries(LOOKS).map(([value, l]) => ({ label: l.label, value, description: l.desc.slice(0, 100), default: value === look })))));
  rows.push(bar({ preview: 'setup:panelstyle:preview', reset: 'setup:panelstyle:reset', extra: [btn('setup:callcard', 'Call card…', ButtonStyle.Primary)], help: 'panelstyle', back: ['panel', 'Back to Voice panel'] }));
  const left = OPTIONAL_BUTTONS.filter(o => !layout.buttons.includes(o.key) && !layout.menu.includes(o.key)).map(o => o.menuLabel || o.label);
  return {
    embeds: [screen({ section: 'Voice panel', title: 'Panel buttons and look', state: null, note,
      intro: 'Join, Move and Leave are always buttons on the panel. Pick the extras you want as **buttons**, which everyone sees, and the extras for the **More menu**, a dropdown under them that names what is inside. Anything you leave out is not on the panel. Changing the look posts the panel again, because Discord does not let a message change between a classic message and a container.',
      fields: [['Panel', c.panelChannelId ? chan(c.panelChannelId) : 'Not posted yet. Post it from Voice panel'], ['Look', look === 'auto' ? `${LOOKS.auto.label}. Display says ${displayLook(guild)}` : LOOKS[look].label],
        ['Buttons', `Join, Move and Leave${layout.buttons.length ? `, ${layout.buttons.map(name).join(', ')}` : ''}`],
        ['More menu', layout.menu.length ? layout.menu.map(name).join(', ') : (layout.custom ? 'None' : '*(none)*')],
        ...(left.length ? [['Not on the panel', left.join(', ')]] : []), ...(layout.custom ? [] : [['Layout', 'The standard one. Change anything above and it becomes yours.']])] })],
    components: rows,
  };
}

async function handlePanelStyle(interaction, { guild, by, client, action }) {
  const show = async (note) => respond(interaction, viewPanelStyle(guild, by, note));
  const done = (a, d) => audit({ action: `Setup: ${a}`, actor: by, guild, details: d });
  const { OPTIONAL_BUTTONS, panelLayout, updateGuildPanel } = require('./statusUpdater');
  const refresh = async () => { try { await updateGuildPanel(client, guild); } catch (err) { log('WARN', 'Could not refresh the voice panel after a change', { tag: 'PANEL', guild: guild.name, err }); } };
  if (!action) return await show();
  if (action === 'buttons' || action === 'menu') {
    const known = OPTIONAL_BUTTONS.map(o => o.key), picked = interaction.values.filter(v => known.includes(v));
    const now = panelLayout(getGuildConfig(guild.id));
    const buttons = action === 'buttons' ? picked : now.buttons;
    const demoted = action === 'buttons' ? now.buttons.filter(k => !picked.includes(k)) : [];   // a button that is taken off moves into the menu, so nothing disappears by accident
    const menu = (action === 'menu' ? picked : [...now.menu, ...demoted]).filter(k => !buttons.includes(k));   // an extra picked as a button leaves the menu
    setGuildConfig(guild.id, { panelButtons: buttons, panelMenu: menu });
    done('Voice panel buttons', `buttons: ${buttons.join(', ') || 'none'} · menu: ${menu.join(', ') || 'none'}`);
    await refresh();
    return await show(noteGood(action === 'buttons' ? 'Those are now buttons on the panel. A button you took off moved into the More menu, and one that was in the menu moved out of it.' : (menu.length ? 'The More menu now holds those.' : 'The More menu is gone.')));
  }
  if (action === 'look') {
    const look = LOOKS[interaction.values[0]] ? interaction.values[0] : 'auto';
    setGuildConfig(guild.id, { panelLook: look });
    done('Voice panel look', LOOKS[look].label);
    await refresh();
    return await show(noteGood(`The panel look is now **${LOOKS[look].label}**.`));
  }
  if (action === 'preview') {
    // the panel as it would be posted now, with every button switched off, shown only to the person who asked
    const payload = await require('./statusUpdater').buildPanelMessage(guild);
    const off = (c) => { const j = c?.toJSON ? c.toJSON() : { ...c }; if (j.custom_id) j.disabled = true; for (const k of ['components', 'accessory']) { if (Array.isArray(j[k])) j[k] = j[k].map(off); else if (j[k]) j[k] = off(j[k]); } return j; };
    await interaction.reply({ ...payload, components: (payload.components || []).map(off), flags: MessageFlags.Ephemeral | (payload.flags || 0) });
    return true;
  }
  if (action === 'reset') {
    setGuildConfig(guild.id, { panelButtons: undefined, panelMenu: undefined, panelLook: undefined });   // undefined is dropped when the settings are saved, so both go back to their defaults
    done('Voice panel back to the standard layout');
    await refresh();
    return await show(noteGood('The panel is back to the standard layout.'));
  }
  return false;
}


const callCard = () => require('./callCard');
const accentText = (n) => (Number.isInteger(n) ? `#${n.toString(16).padStart(6, '0').toUpperCase()}` : 'default blue');

function viewCallCard(guild, user, note) {
  const cc = callCard(), s = cc.settings(guild.id);
  return {
    embeds: [screen({ section: 'Voice panel', title: 'Call card', state: s.on ? 'on' : 'off', note,
      intro: 'When the bot joins a voice channel it can post a small control card in that channel\'s own text chat, so the people in the call can move it or send it away without leaving the call. The bot needs View Channel and Send Messages in the voice channel, and a voice channel\'s chat is only visible to people who can see that channel.',
      fields: [['Look', `${s.look === 'container' ? 'Container' : 'Classic embed'} · accent ${accentText(s.accent)}`],
        ['Who can press Move and Leave', cc.WHO[s.who]], ['When the bot leaves', s.keep ? 'The card stays and says the bot has left' : 'The card is removed'],
        ['Buttons', s.buttons.map(k => (k === 'move' || k === 'leave' ? `${s[k].label} (${s[k].style})` : cc.BUTTONS[k].label)).join(', ')],
        ['Title', s.title || cc.DEFAULT_TITLE]] })],
    components: [
      row(btn('setup:callcard:keep', s.keep ? 'When I leave: keep card' : 'When I leave: remove card'), btn('setup:callcard:wording', 'Wording and colours…', ButtonStyle.Primary)),
      row(new StringSelectMenuBuilder().setCustomId('setup:callcard:buttons').setPlaceholder('Buttons on the card').setMinValues(1).setMaxValues(Object.keys(cc.BUTTONS).length)
        .addOptions(Object.entries(cc.BUTTONS).map(([value, b]) => ({ label: b.label, value, default: s.buttons.includes(value) })))),
      row(new StringSelectMenuBuilder().setCustomId('setup:callcard:look').setPlaceholder('How the card looks').addOptions(
        { label: 'Classic embed', value: 'embed', description: 'An embed with the buttons under it', default: s.look === 'embed' },
        { label: 'Container', value: 'container', description: 'Discord\'s container layout, with the buttons inside the box', default: s.look === 'container' })),
      row(new StringSelectMenuBuilder().setCustomId('setup:callcard:who').setPlaceholder('Who can press Move and Leave').addOptions(Object.entries(cc.WHO).map(([value, label]) => ({ label, value, default: value === s.who })))),
      bar({ toggle: { id: 'setup:callcard:on', on: s.on }, preview: 'setup:callcard:preview', help: 'callcard', back: ['panelstyle', 'Back'] }),
    ],
  };
}

const COLOUR_NAMES = { blurple: 'Blurple', grey: 'Grey', green: 'Green', red: 'Red' };

/** Wording and colours: a colour dropdown for each button, and the text is changed in a pop-up. */
function viewCallCardWords(guild, user, note) {
  const cc = callCard(), s = cc.settings(guild.id);
  const colours = (id, ph, current) => row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(ph).addOptions(Object.entries(COLOUR_NAMES).map(([value, label]) => ({ label, value, default: value === current }))));
  return {
    embeds: [screen({ section: 'Voice panel', title: 'Call card wording and colours', state: null, note,
      intro: 'The words on the card, and the colour of its Move and Leave buttons. Pick a colour here; press the button to change the words.',
      fields: [['Title', s.title || cc.DEFAULT_TITLE], ['Text', (s.text || cc.DEFAULT_TEXT).slice(0, 300)], ['Accent colour', accentText(s.accent)],
        ['Move button', `${s.move.label} (${COLOUR_NAMES[s.move.style]})`], ['Leave button', `${s.leave.label} (${COLOUR_NAMES[s.leave.style]})`]] })],
    components: [
      colours('setup:callcard:mcol', 'Colour of the Move button', s.move.style),
      colours('setup:callcard:lcol', 'Colour of the Leave button', s.leave.style),
      row(btn('setup:callcard:wordmodal', 'Change the words…', ButtonStyle.Primary), btn('setup:callcard', 'Back')),
    ],
  };
}

function wordingModal(guild) {
  const cc = callCard(), s = cc.settings(guild.id);
  const input = (id, label, value, ph, o = {}) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(o.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
    .setRequired(false).setMaxLength(o.max || 100).setPlaceholder(ph).setValue(String(value || '').slice(0, o.max || 100)));
  return new ModalBuilder().setCustomId('setup:callcard:wordingm').setTitle('Call card wording').addComponents(
    input('title', 'Title (empty = default)', s.title, cc.DEFAULT_TITLE),
    input('text', 'Text. {channel} is the voice channel', s.text, cc.DEFAULT_TEXT, { long: true, max: 600 }),
    input('accent', 'Accent colour, like #5865F2 (empty = default)', s.accent == null ? '' : accentText(s.accent), '#5865F2', { max: 7 }),
    input('move', 'Move button wording', s.move.label, 'Move', { max: 40 }),
    input('leave', 'Leave button wording', s.leave.label, 'Leave', { max: 40 }));
}

async function handleCallCard(interaction, { guild, by, action }) {
  const cc = callCard();
  const show = async (note) => respond(interaction, viewCallCard(guild, by, note));
  const done = (a, d) => audit({ action: `Setup: ${a}`, actor: by, guild, details: d });
  const s = cc.settings(guild.id);
  if (!action) return await show();
  if (action === 'on') { cc.save(guild.id, { on: !s.on }); done(`Call card ${s.on ? 'off' : 'on'}`); return await show(noteGood(s.on ? 'The call card is off.' : 'The call card is on. It is posted the next time the bot joins a voice channel.')); }
  if (action === 'keep') { cc.save(guild.id, { keep: !s.keep }); done(`Call card ${s.keep ? 'removed' : 'kept'} when the bot leaves`); return await show(noteGood(s.keep ? 'The card is removed when the bot leaves.' : 'The card stays when the bot leaves, and changes to say so.')); }
  if (action === 'buttons') {
    const keys = interaction.values.filter(v => cc.BUTTONS[v]);
    if (!keys.length) return await show(noteBad('Pick at least one button.'));
    cc.save(guild.id, { buttons: keys }); done('Call card buttons', keys.join(', '));
    return await show(noteGood('The buttons are saved.'));
  }
  if (action === 'look') { const look = cc.LOOKS.includes(interaction.values[0]) ? interaction.values[0] : 'embed'; cc.save(guild.id, { look }); done('Call card look', look); return await show(noteGood(`The card is now a ${look === 'container' ? 'container' : 'classic embed'}.`)); }
  if (action === 'who') { const who = interaction.values[0] === 'incall' ? 'incall' : 'staff'; cc.save(guild.id, { who }); done('Call card who can press', who); return await show(noteGood(who === 'incall' ? 'People in the call can press Move and Leave, and so can staff.' : 'Only staff can press Move and Leave.')); }
  if (action === 'wording') return respond(interaction, viewCallCardWords(guild, by));
  if (action === 'wordmodal') return await interaction.showModal(wordingModal(guild));
  if (action === 'mcol' || action === 'lcol') {
    const colour = COLOUR_NAMES[interaction.values[0]] ? interaction.values[0] : null, which = action === 'mcol' ? 'move' : 'leave';
    if (!colour) return respond(interaction, viewCallCardWords(guild, by, noteBad('That is not a colour I have.')));
    cc.save(guild.id, { [which]: { label: s[which].label === cc.BUTTONS[which].label ? null : s[which].label, style: colour } }); done(`Call card ${which} button colour`, colour);
    return respond(interaction, viewCallCardWords(guild, by, noteGood(`The ${which === 'move' ? 'Move' : 'Leave'} button is now ${COLOUR_NAMES[colour].toLowerCase()}.`)));
  }
  if (action === 'wordingm') {
    const get = (id) => { try { return interaction.fields.getTextInputValue(id).trim(); } catch { return ''; } };
    const accentText2 = get('accent'), accent = accentText2 ? cc.hex(accentText2) : null;
    if (accentText2 && accent == null) return await show(noteBad('The accent colour needs six hex digits, like #5865F2.'));
    const label = (text, which) => (text && text !== cc.BUTTONS[which].label ? text : null);
    cc.save(guild.id, { title: get('title') || null, text: get('text') || null, accent, move: { label: label(get('move'), 'move'), style: s.move.style }, leave: { label: label(get('leave'), 'leave'), style: s.leave.style } });
    done('Call card wording changed');
    return respond(interaction, viewCallCardWords(guild, by, noteGood('The wording is saved.')));
  }
  if (action === 'preview') {
    // the same card with its buttons switched off, shown only to the person who asked
    const view = cc.build(guild, 'the voice channel', s, { preview: true });
    await interaction.reply(view.flags ? { ...view, flags: MessageFlags.Ephemeral | view.flags } : { ...view, content: '-# Preview. The buttons do nothing here.', flags: MessageFlags.Ephemeral });   // a container cannot carry a text line above it
    return true;
  }
  return false;
}

const extras = () => require('./voiceExtras');
const pluralOf = (n, one, many) => `${n} ${n === 1 ? one : many}`;

kit.helpFor('extras', 'Under the main voice panel the bot can post extra panels that list the other calls in the server, so people can see where everyone is. They are separate messages in the same channel: posted when someone is in another call, edited while they are, and deleted when the calls end. While they show, they list the call the bot is in too, so the main panel leaves that call and its people out and keeps its numbers and buttons. When they go away, the main panel is whole again.\n\n**Counts only** shows each call with how many people are in it and how long it has run. **Names** also lists the people.\n\n**Channels shown** decides which calls may be listed. By default only channels that @everyone can see. Pick roles if @everyone sees nothing in your server (a call is listed when at least one role you pick can see it), or pick every channel I can see to include hidden and staff channels. A hidden channel\'s name and who is in it are then shown to everyone who can read the panel channel, so keep that channel private if it matters.\n\nThe call the bot is in is on the main panel, so it is not repeated. Channels I cannot see are never listed. A panel is drawn again when someone joins or leaves, and every few minutes so the times stay right.');
kit.helpFor('extrasizes', 'The extra panels are split for you: a panel is filled until the next call would make it too big to read as a picture, then the next panel starts, up to the number of extra panels you allow. Calls that still do not fit become one line at the bottom of the last panel, like "+ 3 more calls · 7 people". When the server shows posts as embeds, or the panel look is an embed or a container, the same splitting is done by length instead.\n\nCalls on each panel can also be capped (for example three), and People per call is how many names each call lists before "+ 2 more". Times switches the time next to each name. The heading is the small label at the top of each panel. Never list these channels takes voice channels or whole categories that the extra panels leave out, like an AFK or staff area.\n\nCounts only mode lists no people, so People per call only applies to Names.');

/** What the extra panels show right now, in words. */
async function extrasNow(guild, s) {
  if (s.mode === 'off') return 'Off';
  const calls = (await extras().listing(guild, s)).calls, { pages, tail } = extras().paginate(s, calls);
  if (!calls.length) {
    const mine = require('./connectionStore').getEntry(guild.id)?.channelId;
    const busy = [...(await require('./panelStats').inCalls(guild)).keys()].filter(id => id !== mine && id !== guild.afkChannelId && guild.channels.cache.get(id)?.type === ChannelType.GuildVoice);
    return busy.length
      ? `On. ${pluralOf(busy.length, 'other call has', 'other calls have')} people in ${busy.length === 1 ? 'it' : 'them'}, but none can be listed with these settings (check Calls listed and the never-list under Sizes and wording)`
      : 'On. Nobody is in another call right now';
  }
  return `On. ${pluralOf(calls.length, 'call', 'calls')} in ${pluralOf(pages.length, 'extra panel', 'extra panels')}${tail ? `, ${tail.replace('+ ', '')} not shown` : ''}`;
}

async function viewExtras(guild, user, note) {
  const ex = extras(), s = ex.settings(guild.id), c = getGuildConfig(guild.id);
  const roles = s.roles.filter(id => guild.roles.cache.has(id));
  const warnings = [];
  if (s.mode !== 'off' && !(c.panelChannelId && c.panelMessageId)) warnings.push('The main voice panel is not posted yet, so there is nothing for the extra panels to sit under. Post it from Voice panel.');
  if (s.mode !== 'off' && s.visibility === 'roles' && !roles.length) warnings.push('Pick at least one role below, or no calls are listed.');
  if (s.mode !== 'off' && s.visibility === 'all') warnings.push('Hidden channels are listed too. Everyone who can read the panel channel sees their names and who is in them.');
  const rows = [
    row(new StringSelectMenuBuilder().setCustomId('setup:extras:mode').setPlaceholder('What the extra panels show').addOptions(Object.entries(ex.MODES).map(([value, m]) => ({ label: m.label, value, description: m.desc.slice(0, 100), default: value === s.mode })))),
    row(new StringSelectMenuBuilder().setCustomId('setup:extras:vis').setPlaceholder('Which calls are listed').addOptions(Object.entries(ex.VISIBILITY).map(([value, m]) => ({ label: m.label, value, description: m.desc.slice(0, 100), default: value === s.visibility })))),
    ...(s.visibility === 'roles' ? [row((() => { const m = new RoleSelectMenuBuilder().setCustomId('setup:extras:roles').setPlaceholder('Roles whose channels are listed (any one of them is enough)').setMinValues(0).setMaxValues(10); if (roles.length) m.setDefaultRoles(...roles); return m; })())] : []),
    row(new StringSelectMenuBuilder().setCustomId('setup:extras:sort').setPlaceholder('Order of the calls').addOptions(Object.entries(ex.SORTS).map(([value, m]) => ({ label: m.label, value, description: m.desc.slice(0, 100), default: value === s.sort })))),
    bar({ preview: 'setup:extras:preview', extra: [btn('setup:extrasizes', 'Sizes and wording…', ButtonStyle.Primary)], help: 'extras', back: ['panel', 'Back to Voice panel'] }),
  ];
  return {
    embeds: [kit.screen({ section: 'Voice panel', title: 'Other calls', state: null, note,
      intro: 'Extra panels under the main voice panel that list the calls going on in the rest of the server. While they show, they list the bot\'s own call too, and the main panel keeps just its numbers and buttons.',
      fields: [['Extra panels', ex.MODES[s.mode].label], ['Right now', await extrasNow(guild, s)],
        ['Calls listed', `${ex.VISIBILITY[s.visibility].label}${s.visibility === 'roles' ? (roles.length ? `: ${roles.map(id => `<@&${id}>`).join(' ')}` : ': *no role picked*') : ''}`],
        ['Order', ex.SORTS[s.sort].label], ['Panel channel', c.panelChannelId ? chan(c.panelChannelId) : 'Not posted yet']],
      footer: warnings.join(' ') || null })],
    components: rows,
  };
}

async function viewExtraSizes(guild, user, note) {
  const ex = extras(), s = ex.settings(guild.id);
  const skip = s.skip.filter(id => guild.channels.cache.has(id));
  const pick = (id, ph, values, current, word) => row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(ph).addOptions(values.map(v => ({ label: word(v), value: String(v), default: v === current }))));
  const upTo = (n) => Array.from({ length: n }, (_, i) => i + 1);
  return {
    embeds: [kit.screen({ section: 'Voice panel', title: 'Other calls: sizes and wording', state: null, note,
      intro: 'How many extra panels there can be, how much fits on each, and what they say. Calls that do not fit become one line at the end of the last panel.',
      fields: [['Extra panels', `Up to ${s.panels}`], ['Calls per panel', s.calls ? `At most ${s.calls}` : 'As many as fit'], ['People per call', s.mode === 'counts' ? 'None (counts only)' : String(s.people)],
        ['Times', s.times ? 'Shown next to each name' : 'Hidden'], ['Heading', s.label || `${ex.DEFAULT_LABEL} (default)`], ['Never listed', skip.length ? skip.map(id => `<#${id}>`).join(' ').slice(0, 1000) : 'Nothing left out']] })],
    components: [
      pick('setup:extrasizes:panels', 'How many extra panels at most', upTo(ex.MAX_PANELS), s.panels, (v) => `Up to ${pluralOf(v, 'extra panel', 'extra panels')}`),
      pick('setup:extrasizes:calls', 'Calls on each panel', [0, ...upTo(ex.MAX_CALLS)], s.calls, (v) => (v ? `At most ${pluralOf(v, 'call', 'calls')} on each panel` : 'As many calls as fit on each panel')),
      pick('setup:extrasizes:people', 'People listed in each call', upTo(ex.MAX_PEOPLE), s.people, (v) => `${pluralOf(v, 'person', 'people')} in each call`),
      (() => { const m = new ChannelSelectMenuBuilder().setCustomId('setup:extrasizes:skip').setPlaceholder('Never list these channels or categories').setChannelTypes(ChannelType.GuildVoice, ChannelType.GuildCategory).setMinValues(0).setMaxValues(25); if (skip.length) m.setDefaultChannels(...skip); return row(m); })(),
      bar({ reset: 'setup:extrasizes:reset', extra: [btn('setup:extrasizes:times', `Times: ${s.times ? 'On' : 'Off'}`, s.times ? ButtonStyle.Success : ButtonStyle.Secondary), btn('setup:extrasizes:label', 'Heading…', ButtonStyle.Primary)], help: 'extrasizes', back: ['extras', 'Back to Other calls'] }),
    ],
  };
}

async function handleExtras(interaction, { guild, by, client, page, action }) {
  const ex = extras(), s = ex.settings(guild.id);
  const sizes = page === 'extrasizes';
  const show = async (note) => respond(interaction, await (sizes ? viewExtraSizes : viewExtras)(guild, by, note));
  const done = (a, d) => audit({ action: `Setup: ${a}`, actor: by, guild, details: d });
  const apply = async (changes, what, detail, message) => {
    ex.save(guild.id, changes); done(what, detail);
    const shown = await show(noteGood(message));
    ex.sync(client, guild, { force: true });   // the panels follow the change straight away: in the background, and it never throws
    return shown;
  };
  if (!action) return await show();
  const count = (max) => Math.min(Math.max(Number.parseInt(interaction.values?.[0], 10) || 1, 1), max);   // the number picked in a menu, kept inside what is allowed

  if (!sizes) {
    if (action === 'mode') {
      const mode = ex.MODES[interaction.values[0]] ? interaction.values[0] : 'off';
      return await apply({ mode }, `Other calls: ${ex.MODES[mode].label}`, null, mode === 'off' ? 'The extra panels are off. Any that were posted are removed.' : `The extra panels show **${ex.MODES[mode].label.toLowerCase()}**. They appear under the main panel while people are in other calls.`);
    }
    if (action === 'vis') {
      const visibility = ex.VISIBILITY[interaction.values[0]] ? interaction.values[0] : 'everyone';
      return await apply({ visibility }, `Other calls: ${ex.VISIBILITY[visibility].label}`, null, visibility === 'all' ? 'Every channel I can see is listed now, hidden ones included. Everyone who can read the panel channel sees their names and who is in them.' : visibility === 'roles' ? 'Pick the roles below. A call is listed when every one of them can see the channel.' : 'Only channels that everyone can see are listed.');
    }
    if (action === 'roles') {
      const roles = [...(interaction.roles?.keys() || [])].slice(0, 10);
      return await apply({ roles }, 'Other calls: roles', roles.length ? `${roles.length} role${roles.length === 1 ? '' : 's'}` : 'none', roles.length ? 'Calls are listed when at least one of those roles can see the channel.' : 'No role is picked, so no calls are listed until you pick one.');
    }
    if (action === 'sort') {
      const sort = ex.SORTS[interaction.values[0]] ? interaction.values[0] : 'people';
      return await apply({ sort }, `Other calls order: ${ex.SORTS[sort].label}`, null, `Calls are in the order: ${ex.SORTS[sort].label.toLowerCase()}.`);
    }
    if (action === 'preview') {
      const view = await ex.preview(guild);
      const lead = view.sample ? 'Nobody is in another call right now, so this uses made-up people.' : 'The extra panels as they look now.';
      await interaction.reply({ content: `-# Preview. ${lead}${view.off ? ' They are off at the moment.' : ''} The panel look (embed or container) is the one chosen in Buttons and look; a container is shown here as a card.`, embeds: view.embeds, flags: MessageFlags.Ephemeral });
      return true;
    }
    return false;
  }

  if (action === 'panels') { const n = count(ex.MAX_PANELS); return await apply({ panels: n }, 'Other calls: extra panels', `up to ${n}`, `There can be up to ${pluralOf(n, 'extra panel', 'extra panels')}.`); }
  if (action === 'calls') {
    const n = Math.min(Math.max(Number.parseInt(interaction.values?.[0], 10) || 0, 0), ex.MAX_CALLS);   // 0 = as many as fit
    return await apply({ calls: n }, 'Other calls: calls per panel', n ? String(n) : 'as many as fit', n ? `At most ${pluralOf(n, 'call goes', 'calls go')} on a panel.` : 'A panel takes as many calls as fit, then the next panel starts.');
  }
  if (action === 'people') { const n = count(ex.MAX_PEOPLE); return await apply({ people: n }, 'Other calls: people per call', String(n), `Up to ${pluralOf(n, 'person is', 'people are')} listed in each call.`); }
  if (action === 'skip') {
    const skip = [...(interaction.channels?.keys() || [])].slice(0, 25);
    return await apply({ skip }, 'Other calls: never listed', `${skip.length} channel${skip.length === 1 ? '' : 's'}`, skip.length ? 'Those channels, and anything in a category you picked, are never listed.' : 'Nothing is left out any more.');
  }
  if (action === 'times') return await apply({ times: !s.times }, `Other calls times ${s.times ? 'hidden' : 'shown'}`, null, s.times ? 'The time next to each name is hidden.' : 'The time is shown next to each name.');
  if (action === 'label') {
    return await interaction.showModal(new ModalBuilder().setCustomId('setup:extrasizes:labelm').setTitle('Heading of the extra panels').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('label').setLabel(`Heading (empty = ${ex.DEFAULT_LABEL})`).setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(ex.LABEL_MAX).setPlaceholder(ex.DEFAULT_LABEL).setValue(s.label))));
  }
  if (action === 'labelm') {
    let text = ''; try { text = interaction.fields.getTextInputValue('label').trim(); } catch { /* left empty */ }
    return await apply({ label: text || undefined }, 'Other calls heading', text || 'default', text ? `The heading is **${text.replace(/\s+/g, ' ').slice(0, ex.LABEL_MAX)}**.` : `The heading is back to ${ex.DEFAULT_LABEL}.`);
  }
  if (action === 'reset') return await apply({ panels: undefined, calls: undefined, people: undefined, times: undefined, label: undefined, skip: undefined }, 'Other calls: sizes and wording back to default', null, 'Sizes, times, heading and the never-listed channels are back to their defaults.');
  return false;
}

const VIEWS = { stats: (guild, user, note) => viewStats(guild, user, note), panelstyle: (guild, user, note) => viewPanelStyle(guild, user, note), callcard: (guild, user, note) => viewCallCard(guild, user, note), extras: viewExtras, extrasizes: viewExtraSizes };

async function handle(interaction, ctx) {
  if (ctx.page === 'extras' || ctx.page === 'extrasizes') return handleExtras(interaction, ctx);
  return ctx.page === 'stats' ? handleStats(interaction, ctx) : ctx.page === 'callcard' ? handleCallCard(interaction, ctx) : handlePanelStyle(interaction, ctx);
}

module.exports = { PAGES, owns, handle, VIEWS, LOOKS };
