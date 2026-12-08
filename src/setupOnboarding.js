/**
 * /setup > Onboarding (engine: src/onboarding.js).
 *
 *   main   where the Get started message goes, which roles can be picked, the introductions channel, on/off, preview, reset
 *   rules  the rules text: start from a ready-made set, edit it or write your own, and switch the step on or off
 *   more   the role given at the end, and shortcuts to the wording of every step
 *
 * The wording of each message is set by the bot owner (/owner > Messages); the buttons here open the message and show it as locked unless the owner has opened it.
 * customIds: setup:onboarding[:<action>]
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const kit = require('./setupKit');
const ob = require('./onboarding');
const messages = require('./messages');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');

const { chan, role, onOff, noteBad, noteGood, backButton, channelSelect, respond, missingIn, ephemeral, screen, bar } = kit;

kit.helpFor('onboarding', 'Posts a Get started message in the channel you pick. Members work through the steps you switch on: accept the rules, pick roles, write an intro. Every step is optional.\n\nThe wording of each message is set by the bot owner; the wording buttons open it and show it as locked unless the owner has opened it.\n\nPreview shows every message a member sees, in order. Reset everything removes the posted message and clears this page\'s settings.');
const PAGES = ['onboarding'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const frame = (title, description) => screen({ section: 'Onboarding', title, state: null, intro: description });
const KEYS = ['onboardOn', 'onboardChannelId', 'onboardMessageId', 'onboardRules', 'onboardRulesOn', 'onboardRoleIds', 'onboardIntroChannelId', 'onboardFinalRoleId'];

function viewMain(guild, user, note) {
  const s = ob.settings(guild.id), list = ob.steps(guild), problems = [];
  if (s.on && !s.channelId) problems.push('Pick a channel to post the Get started message in.');
  const bad = s.roleIds.map(id => guild.roles.cache.get(id)).filter(r => r && !r.editable);
  if (bad.length) problems.push(`My role has to be **above** ${bad.slice(0, 5).map(r => r.name).join(', ')} so I can hand ${bad.length === 1 ? 'it' : 'them'} out. Move my role up in Server Settings > Roles.`);
  const fin = s.finalRoleId && guild.roles.cache.get(s.finalRoleId);
  if (fin && !fin.editable) problems.push(`My role has to be above **${fin.name}** so I can give it at the end.`);
  const stepName = { rules: 'accept the rules', roles: 'pick roles', intro: 'write an intro' };
  const embed = screen({
    section: 'Onboarding', title: 'Onboarding', state: !s.on ? 'off' : (problems.length || !s.channelId ? 'setup' : 'on'),
    note: [note, ...problems.map(p => noteBad(p))].filter(Boolean).join('\n') || null,
    intro: 'A Get started message for new members. Every step is optional: accept the rules, pick roles, write an intro. Switch on only the steps you want.',
    fields: [
      ['Message', chan(s.channelId)],
      ['Steps', list.length ? list.map(x => stepName[x]).join(' → ') : 'None yet. Add rules, roles or an introductions channel.'],
      ['Roles to pick from', s.roleIds.length ? s.roleIds.map(id => `<@&${id}>`).join(' ') : 'None'],
      ['Introductions go to', chan(s.introChannelId)],
      ['Role at the end', role(s.finalRoleId)],
    ],
  });
  const picker = new RoleSelectMenuBuilder().setCustomId('setup:onboarding:roles').setPlaceholder('Roles members can pick (optional)').setMinValues(0).setMaxValues(ob.MAX_ROLES);
  const pickable = s.roleIds.filter(id => guild.roles.cache.has(id)); if (pickable.length) picker.setDefaultRoles(...pickable);
  return { embeds: [embed], components: [
    channelSelect('setup:onboarding:post', 'Post the Get started message in…', s.channelId),
    row(picker),
    channelSelect('setup:onboarding:intro', 'Introductions channel (optional)', s.introChannelId),
    row(button('setup:onboarding:rules', 'Rules…', ButtonStyle.Primary), button('setup:onboarding:more', 'Role at the end and wording…', ButtonStyle.Primary), button('setup:onboarding:upd', 'Update the posted message', ButtonStyle.Primary, !s.messageId)),
    bar({ toggle: { id: 'setup:onboarding:tg', on: s.on }, preview: 'setup:onboarding:preview', reset: 'setup:onboarding:reset', help: 'onboarding', back: ['home', 'Back to setup'] }),
  ] };
}

function viewRules(guild, user, note) {
  const s = ob.settings(guild.id), has = !!String(getGuildConfig(guild.id).onboardRules || '').trim();
  const menu = new StringSelectMenuBuilder().setCustomId('setup:onboarding:ruleset').setPlaceholder('Start from a ready-made set…').addOptions(ob.RULE_SETS.map(r => ({ label: r.label, value: r.id, description: r.text.split('\n')[0].slice(0, 100) })));
  return { embeds: [frame('Onboarding · the rules', [note, 'Members read these and press **I accept**. Start from a ready-made set and change it, or write your own. Leave it empty and this step is skipped.', '',
    `**Step:** ${has ? onOff(s.rulesOn) : 'off (no rules written)'}`, '', has ? `${s.rules.slice(0, 1500)}` : '*No rules written yet.*'].filter(v => v != null).join('\n'))], components: [
    row(menu),
    row(button('setup:onboarding:ruleedit', 'Write or edit the rules…', ButtonStyle.Primary), button('setup:onboarding:ruletg', s.rulesOn ? 'Rules step on' : 'Rules step off', s.rulesOn ? ButtonStyle.Success : ButtonStyle.Secondary, !has), button('setup:wording:go:onboarding.rules', 'Wording of this step…'), backButton('onboarding', 'Back')),
  ] };
}

function viewMore(guild, user, note) {
  const s = ob.settings(guild.id);
  return { embeds: [frame('Onboarding · role at the end and wording', [note, 'A role given to members who finish, and shortcuts to the wording of each message. Each message has ready-made presets, or write your own.', '', `**Role at the end:** ${role(s.finalRoleId)} *(optional)*`].filter(v => v != null).join('\n'))], components: [
    kit.roleSelect('setup:onboarding:final', 'Role given when they finish (optional)', s.finalRoleId, true),
    row(button('setup:wording:go:onboarding.prompt', 'The message…'), button('setup:wording:go:onboarding.roles', 'Roles step…'), button('setup:wording:go:onboarding.intro', 'Intro step…'), button('setup:wording:go:onboarding.introPost', 'Intro post…'), button('setup:wording:go:onboarding.done', 'All set…')),
    row(button('setup:onboarding:clearintro', 'Stop asking for intros', ButtonStyle.Secondary, !s.introChannelId), backButton('onboarding', 'Back')),
  ] };
}

const VIEWS = { onboarding: (g, u, n) => viewMain(g, u, n) };

async function handle(interaction, { guild, by, action }) {
  const main = (note) => respond(interaction, viewMain(guild, by, note)), rules = (note) => respond(interaction, viewRules(guild, by, note)), more = (note) => respond(interaction, viewMore(guild, by, note));
  const done = (what, details) => audit({ action: `Setup: onboarding, ${what}`, actor: by, guild, details });
  const set = (patch) => setGuildConfig(guild.id, patch);
  const s = ob.settings(guild.id);

  if (!action) return main();
  if (action === 'rules') return rules();
  if (action === 'more') return more();
  if (action === 'post') {
    const channel = interaction.channels.first(), missing = missingIn(channel, guild);
    if (missing.length) return main(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    await interaction.deferUpdate();
    try { await ob.postPrompt(channel); } catch (err) { return main(noteBad(`Discord refused the message: ${err.message}`)); }
    set({ onboardOn: true }); done('message posted', `#${channel.name}`); return main(noteGood(`Posted in ${channel}. Onboarding is on.`));
  }
  if (action === 'roles') { const guard = require('./roleGuard'), all = [...interaction.roles.values()], ids = all.filter(r => !guard.powerful(r).length && r.id !== guild.id && !r.managed).map(r => r.id), dropped = all.filter(r => !ids.includes(r.id)); await interaction.deferUpdate(); set({ onboardRoleIds: ids }); done('roles', `${ids.length}`); return main(dropped.length ? noteBad(`Saved, without ${dropped.map(r => r.name).join(', ')}: a role with powerful permissions, @everyone or a bot role cannot be handed out.`) : noteGood('Saved.')); }
  if (action === 'intro') { await interaction.deferUpdate(); const c = interaction.channels.first(), missing = missingIn(c, guild); if (missing.length) return main(noteBad(`I can't post in ${c}: missing **${missing.join(', ')}**.`)); set({ onboardIntroChannelId: c.id }); done('intro channel', `#${c.name}`); return main(noteGood(`Introductions go to ${c}.`)); }
  if (action === 'clearintro') { await interaction.deferUpdate(); set({ onboardIntroChannelId: null }); done('intro channel cleared'); return more(noteGood('Members are no longer asked for an intro.')); }
  if (action === 'final') { await interaction.deferUpdate(); const r = interaction.roles.first(), refused = r && require('./roleGuard').refusal(guild, r); if (refused) return more(noteBad(refused)); set({ onboardFinalRoleId: r ? r.id : null }); done('final role', r ? `@${r.name}` : 'none'); return more(noteGood(r ? `${r} is given at the end.` : 'No role is given at the end.')); }
  if (action === 'tg') { await interaction.deferUpdate(); if (!s.on && !s.channelId) return main(noteBad('Pick a channel to post the message in first.')); set({ onboardOn: !s.on }); done(s.on ? 'off' : 'on'); return main(); }
  if (action === 'upd') { await interaction.deferUpdate(); const ok = await ob.updatePrompt(guild); if (!ok && s.channelId) { const ch = await guild.channels.fetch(s.channelId).catch(() => null); if (ch) { await ob.postPrompt(ch).catch(() => {}); return main(noteGood('The old message was gone, so I posted it again.')); } } return main(ok ? noteGood('Updated in place.') : noteBad('I could not find the message. Pick the channel again to post it.')); }
  if (action === 'reset') { await interaction.deferUpdate(); const old = ob.settings(guild.id); if (old.channelId && old.messageId) { const ch = await guild.channels.fetch(old.channelId).catch(() => null); const m = await ch?.messages.fetch(old.messageId).catch(() => null); await m?.delete().catch(() => {}); } set(Object.fromEntries(KEYS.map(k => [k, null]))); done('reset'); return main(noteGood('Onboarding is reset and the message removed. The wording is in Message wording.')); }
  if (action === 'preview') {
    const sample = { server: guild.name }, embeds = [messages.embedOf('onboarding.prompt', guild.id, sample), ...(s.rulesOn ? [messages.embedOf('onboarding.rules', guild.id, { ...sample, rules: s.rules })] : []), ...(ob.steps(guild).includes('roles') ? [messages.embedOf('onboarding.roles', guild.id, sample)] : []), ...(ob.steps(guild).includes('intro') ? [messages.embedOf('onboarding.intro', guild.id, sample)] : [])];
    return interaction.reply({ content: `${embeds.length} message${embeds.length === 1 ? '' : 's'} a member sees, in order, then: ${messages.plain('onboarding.done', guild.id, sample)}`, embeds, flags: ephemeral }), true;
  }
  if (action === 'ruleset') { await interaction.deferUpdate(); const r = ob.RULE_SETS.find(x => x.id === interaction.values[0]); if (r) { set({ onboardRules: r.text, onboardRulesOn: true }); done('rule set', r.label); } return rules(noteGood(`Started from the **${r?.label}** set. Press **Write or edit** to change it.`)); }
  if (action === 'ruletg') { await interaction.deferUpdate(); set({ onboardRulesOn: !s.rulesOn }); done('rules step', s.rulesOn ? 'off' : 'on'); return rules(); }
  if (action === 'ruleedit') {
    return interaction.showModal(new ModalBuilder().setCustomId('setup:onboarding:rulesave').setTitle('The rules').addComponents(row(new TextInputBuilder().setCustomId('rules').setLabel('Rules (empty switches this step off)').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(ob.RULES_MAX).setValue(String(getGuildConfig(guild.id).onboardRules || '').slice(0, ob.RULES_MAX))))), true;
  }
  if (action === 'rulesave') { const text = interaction.fields.getTextInputValue('rules').trim(); set({ onboardRules: text || null, onboardRulesOn: !!text }); done('rules text'); return rules(noteGood(text ? 'Saved.' : 'Empty, so the rules step is off.')); }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
