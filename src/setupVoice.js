/**
 * /setup pages for the voice commands and the voice panel:
 *
 *   stats        where /stats works and who sees the answers
 *   panelstyle   which buttons the live voice panel has, and how it looks
 *   callcard     the control card the bot can post in a call's text chat
 *
 * customIds: setup:stats[:mode|chan] · setup:panelstyle[:buttons|look|reset] · setup:callcard[:on|keep|buttons|look|who|wording|wordingm|preview]
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } = require('discord.js');
const kit = require('./setupKit');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const { chan, noteBad, noteGood, channelSelect, missingIn, respond, screen, bar } = kit;
const PAGES = ['stats', 'panelstyle', 'callcard'];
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
      channelSelect('setup:stats:chan', 'The channel for /stats (used by One channel only)', c.channelId),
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
  rows.push(bar({ reset: 'setup:panelstyle:reset', extra: [btn('setup:callcard', 'Call card…', ButtonStyle.Primary)], help: 'panelstyle', back: ['panel', 'Back to Voice panel'] }));
  const left = OPTIONAL_BUTTONS.filter(o => !layout.buttons.includes(o.key) && !layout.menu.includes(o.key)).map(o => o.menuLabel || o.label);
  return {
    embeds: [screen({ section: 'Voice panel', title: 'Panel buttons and look', state: null, note,
      intro: 'Join, Move and Leave are always buttons on the panel. Pick the extras you want as **buttons**, which everyone sees, and the extras for the **More menu**, a dropdown under them that names what is inside. Anything you leave out is not on the panel. Changing the look posts the panel again, because Discord does not let a message change between a classic message and a container.',
      fields: [['Panel', c.panelChannelId ? chan(c.panelChannelId) : 'Not posted yet. Post it from Voice panel'], ['Look', LOOKS[look].label],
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
  if (action === 'reset') {
    setGuildConfig(guild.id, { panelButtons: undefined, panelMenu: undefined, panelLook: undefined });   // undefined is dropped when the settings are saved, so both go back to their defaults
    done('Voice panel back to the standard layout');
    await refresh();
    return await show(noteGood('The panel is back to the standard layout.'));
  }
  return false;
}


const callCard = () => require('./callCard');
const SWATCH = { blurple: 'blurple', grey: 'grey', green: 'green', red: 'red' };
const accentText = (n) => (Number.isInteger(n) ? `#${n.toString(16).padStart(6, '0').toUpperCase()}` : 'default blue');

function viewCallCard(guild, user, note) {
  const cc = callCard(), s = cc.settings(guild.id);
  return {
    embeds: [screen({ section: 'Voice panel', title: 'Call card', state: s.on ? 'on' : 'off', note,
      intro: 'When the bot joins a voice channel it can post a small control card in that channel\'s own text chat, so the people in the call can move it or send it away without leaving the call. The bot needs View Channel and Send Messages in the voice channel, and a voice channel\'s chat is only visible to people who can see that channel.',
      fields: [['Look', `${s.look === 'container' ? 'Container' : 'Classic embed'} · accent ${accentText(s.accent)}`],
        ['Who can press Move and Leave', cc.WHO[s.who]], ['When the bot leaves', s.keep ? 'The card stays and says the bot has left' : 'The card is removed'],
        ['Buttons', s.buttons.map(k => (k === 'move' || k === 'leave' ? `${s[k].label} (${SWATCH[s[k].style]})` : cc.BUTTONS[k].label)).join(', ')],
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

function wordingModal(guild) {
  const cc = callCard(), s = cc.settings(guild.id);
  const input = (id, label, value, ph, o = {}) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(o.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
    .setRequired(false).setMaxLength(o.max || 100).setPlaceholder(ph).setValue(String(value || '').slice(0, o.max || 100)));
  return new ModalBuilder().setCustomId('setup:callcard:wordingm').setTitle('Call card wording').addComponents(
    input('title', 'Title (empty = default)', s.title, cc.DEFAULT_TITLE),
    input('text', 'Text. {channel} is the voice channel', s.text, cc.DEFAULT_TEXT, { long: true, max: 600 }),
    input('accent', 'Accent colour, like #5865F2 (empty = default)', s.accent == null ? '' : accentText(s.accent), '#5865F2', { max: 7 }),
    input('move', 'Move button: wording | colour', `${s.move.label} | ${s.move.style}`, 'Move | blurple', { max: 60 }),
    input('leave', 'Leave button: wording | colour', `${s.leave.label} | ${s.leave.style}`, 'Leave | red', { max: 60 }));
}

/** "Move | green" → { label, style } (an empty box means the default). Returns an error text when the colour is not one Discord has. */
function parseButton(text, fallback) {
  const [label, colour] = String(text || '').split('|').map(t => t.trim());
  if (colour && !callCard().STYLES[colour.toLowerCase()]) return { error: `Button colours are ${callCard().STYLE_NAMES.join(', ')}. "${colour.slice(0, 20)}" is not one of them.` };
  return { label: label || null, style: colour ? colour.toLowerCase() : fallback };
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
  if (action === 'wording') return await interaction.showModal(wordingModal(guild));
  if (action === 'wordingm') {
    const get = (id) => { try { return interaction.fields.getTextInputValue(id).trim(); } catch { return ''; } };
    const accentText2 = get('accent'), accent = accentText2 ? cc.hex(accentText2) : null;
    if (accentText2 && accent == null) return await show(noteBad('The accent colour needs six hex digits, like #5865F2.'));
    const move = parseButton(get('move'), 'blurple'), leave = parseButton(get('leave'), 'red');
    if (move.error || leave.error) return await show(noteBad(move.error || leave.error));
    cc.save(guild.id, { title: get('title') || null, text: get('text') || null, accent, move: { label: move.label, style: move.style }, leave: { label: leave.label, style: leave.style } });
    done('Call card wording changed');
    return await show(noteGood('The wording and colours are saved.'));
  }
  if (action === 'preview') {
    // the same card with its buttons switched off, shown only to the person who asked
    const view = cc.build(guild, 'the voice channel', s, { preview: true });
    await interaction.reply(view.flags ? { ...view, flags: MessageFlags.Ephemeral | view.flags } : { ...view, content: '-# Preview. The buttons do nothing here.', flags: MessageFlags.Ephemeral });   // a container cannot carry a text line above it
    return true;
  }
  return false;
}

const VIEWS = { stats: (guild, user, note) => viewStats(guild, user, note), panelstyle: (guild, user, note) => viewPanelStyle(guild, user, note), callcard: (guild, user, note) => viewCallCard(guild, user, note) };

async function handle(interaction, ctx) {
  return ctx.page === 'stats' ? handleStats(interaction, ctx) : ctx.page === 'callcard' ? handleCallCard(interaction, ctx) : handlePanelStyle(interaction, ctx);
}

module.exports = { PAGES, owns, handle, VIEWS, LOOKS };
