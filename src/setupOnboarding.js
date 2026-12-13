/**
 * /setup > Discord Onboarding (engine: src/discordOnboarding.js).
 *
 * A front end for Discord's own onboarding (Server Settings > Onboarding). The page reads it live, keeps a working copy that
 * the person edits, and writes it back only when they press Save to Discord (or Turn on / Turn off). Put it back as it was
 * undoes the last save for an hour. If Discord refuses to show onboarding to the bot, the page says why and changes nothing.
 *
 *   main      status, default channels, the questions, what Discord needs before it can be switched on
 *   add       ready-made questions to start from
 *   question  one question: its answers and its three switches
 *   answer    one answer: the roles it gives, the channels it adds, its text
 *
 * customIds: setup:onboarding[:<action>[:<question id>[.<answer id>]]]   (ids that start with n are new and not saved yet)
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const kit = require('./setupKit');
const ob = require('./discordOnboarding');
const { audit } = require('./diagnostics');

const { noteBad, noteGood, backButton, respond, screen, bar } = kit;
const SECTION = 'Discord Onboarding';

kit.helpFor('onboarding', 'This is Discord\'s own onboarding, the questions and default channels new members see when they join (Server Settings > Onboarding). I read it live.\n\nChanges stay in a working copy until you press **Save to Discord**. **Put it back as it was** undoes the last save for an hour.\n\nEach answer can give roles and add channels. Discord wants every answer to do at least one of those. To switch onboarding on, Discord needs at least 7 default channels, 5 of them open to @everyone. Roles that are powerful, made by a bot or @everyone are never offered as answers.\n\nI need **Manage Server** and **Manage Roles** to read or change it. Rules Screening is a separate Discord setting that bots cannot reach.');

const PAGES = ['onboarding'];
const owns = (page) => PAGES.includes(page);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(String(label).slice(0, 80)).setStyle(style).setDisabled(disabled);
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const onOff = (v) => v ? 'on' : 'off';
const pair = (qid, oid) => `${qid}.${oid}`;
const unpair = (arg) => { const [q, o] = String(arg || '').split('.'); return [q || '', o || '']; };

/** Save to Discord, shown on every editing screen so nobody has to go back to find it. */
const saveButton = (guild, d) => button('setup:onboarding:save', 'Save to Discord', ButtonStyle.Success, !ob.dirty(d) || ob.problems(guild, d.work).length > 0);

const rolesText = (guild, ids) => ids.length ? ids.map(id => guild.roles.cache.has(id) ? `<@&${id}>` : '*a role that was deleted*').join(' ') : '';
const chansText = (guild, ids) => ids.length ? ids.map(id => guild.channels.cache.has(id) ? `<#${id}>` : '*a channel that was deleted*').join(' ') : '';
const answerLine = (guild, o) => {
  const gives = rolesText(guild, o.roleIds), adds = chansText(guild, o.channelIds);
  const what = [gives && `gives ${gives}`, adds && `adds ${adds}`].filter(Boolean).join(' · ');
  return `${ob.showEmoji(o.emoji) ? `${ob.showEmoji(o.emoji)} ` : ''}**${clip(o.title || '(no title)', 50)}** ${what ? `— ${what}` : '— ⚠️ gives no role and adds no channel'}`;
};

// ── screens ──────────────────────────────────────────────────────────────────────────────────────────

function viewFailed(error) {
  return {
    embeds: [screen({ section: SECTION, title: 'Discord Onboarding', state: null, intro: `I could not read it.\n\n${error}\n\nNothing was changed. You can still set it up by hand in **Server Settings > Onboarding**.` })],
    components: [row(button('setup:onboarding:retry', 'Try again', ButtonStyle.Primary), backButton('home', 'Back to setup'))],
  };
}

function banner(guild, d, note) {
  const lines = [note];
  if (ob.dirty(d)) {
    const bad = ob.problems(guild, d.work);
    lines.push(`✏️ **Not saved yet.** ${ob.diffText(d.base, d.work) || 'Changes'}. Press **Save to Discord** to apply them, or **Discard changes**.`);
    if (bad.length) lines.push(...bad.slice(0, 4).map(b => `⚠️ ${b}`), ...(bad.length > 4 ? [`…and ${bad.length - 4} more.`] : []));
  }
  return lines.filter(Boolean).join('\n\n') || null;
}

function viewMain(guild, user, note) {
  const d = ob.draftOf(guild, user);
  if (!d) return viewFailed('This page was open for too long. Press Try again.');
  const w = d.work, c = ob.check(guild, w), dirty = ob.dirty(d), bad = ob.problems(guild, w);
  const questions = w.prompts.length ? w.prompts.map(p => `“${clip(p.title, 40)}”`).join(', ') : 'None yet';
  const embed = screen({
    section: SECTION, title: 'Discord Onboarding', state: w.enabled ? 'on' : 'off', note: banner(guild, d, note),
    intro: [
      'This is what new members see when they join, from Server Settings > Onboarding in Discord. I read it live. Nothing changes there until you press **Save to Discord**.',
      !c.ok && !(w.enabled && dirty) ? `${w.enabled ? '⚠️ ' : ''}${c.text}` : null,
    ].filter(Boolean).join('\n\n'),
    fields: [
      ['Status', w.enabled ? 'On' : 'Off'],
      ['Default channels', `${c.have} chosen · ${ob.NEED_CHANNELS} needed`],
      ['Open to everyone', `${c.open} of the ${ob.NEED_OPEN} Discord needs`],
      ['Questions', clip(`${w.prompts.length}: ${questions}`, 900)],
    ],
  });

  const rows = [];
  const defaults = w.defaultChannelIds.filter(id => guild.channels.cache.has(id));
  if (defaults.length <= ob.MAX_FIELD_ITEMS) {
    const menu = new ChannelSelectMenuBuilder().setCustomId('setup:onboarding:chs').setPlaceholder(`Default channels · ${defaults.length} chosen`).setChannelTypes(...ob.DEFAULT_TYPES).setMinValues(0).setMaxValues(ob.MAX_FIELD_ITEMS);
    if (defaults.length) menu.setDefaultChannels(...defaults);
    rows.push(row(menu));
  } else embed.setFooter({ text: `Discord has ${defaults.length} default channels. Change a list this long in Server Settings > Onboarding.` });
  if (w.prompts.length) {
    rows.push(row(new StringSelectMenuBuilder().setCustomId('setup:onboarding:qpick').setPlaceholder('Pick a question to edit…')
      .addOptions(w.prompts.slice(0, 25).map(p => ({ label: clip(p.title || '(no title)', 100), value: p.id, description: clip(`${ob.plural(p.options.length, 'answer')} · ${p.singleSelect ? 'one choice' : 'one or more'}${p.required ? ' · required' : ''}`, 100) })))));
  }
  rows.push(row(
    button('setup:onboarding:tg', w.enabled ? 'Turn off' : 'Turn on', w.enabled ? ButtonStyle.Secondary : ButtonStyle.Success, dirty || (!w.enabled && !c.ok)),
    button('setup:onboarding:qadd', 'Add a question', ButtonStyle.Primary, w.prompts.length >= ob.MAX_QUESTIONS),
    button('setup:onboarding:save', 'Save to Discord', ButtonStyle.Success, !dirty || bad.length > 0),
    button('setup:onboarding:discard', dirty ? 'Discard changes' : 'Refresh', ButtonStyle.Secondary),
  ));
  const extra = ob.undoOf(guild) ? [button('setup:onboarding:undo', 'Put it back as it was')] : [];
  rows.push(bar({ help: 'onboarding', back: ['home', 'Back to setup'], extra }));
  return { embeds: [embed], components: rows.slice(0, 5) };
}

function viewAdd(guild, user, note) {
  const d = ob.draftOf(guild, user);
  if (!d) return viewFailed('This page was open for too long. Press Try again.');
  const embed = screen({
    section: SECTION, title: 'Add a question', state: null, note,
    intro: ['Start from a ready-made question and change anything. Each answer can give roles and add channels.',
      ...ob.PRESETS.map(p => `**${p.label}** ${p.id === 'blank' ? '' : p.answers.map(a => a[0]).join(', ')}`.trim()),
      'Roles and channels that already have the same name as an answer are attached for you.'].join('\n'),
  });
  const menu = new StringSelectMenuBuilder().setCustomId('setup:onboarding:qpreset').setPlaceholder('Start from…')
    .addOptions(ob.PRESETS.map(p => ({ label: p.label, value: p.id, description: p.id === 'blank' ? 'Two empty answers' : clip(p.answers.map(a => a[0]).join(', '), 100) })));
  return { embeds: [embed], components: [row(menu), row(backButton('onboarding', 'Back'))] };
}

function viewQuestion(guild, user, qid, note) {
  const d = ob.draftOf(guild, user), q = d && ob.findQ(d.work, qid);
  if (!d) return viewFailed('This page was open for too long. Press Try again.');
  if (!q) return viewMain(guild, user, noteBad('That question is gone.'));
  const lines = q.options.map(o => answerLine(guild, o));
  const embed = screen({
    section: SECTION, title: clip(q.title || '(no title)', 250), state: null, note: banner(guild, d, note),
    intro: [q.singleSelect ? 'Members choose one.' : 'Members choose one or more.', lines.length ? clip(lines.join('\n'), 3300) : 'No answers yet. Press **Add an answer**.'].join('\n\n'),
    fields: [['One choice', onOff(q.singleSelect)], ['Required', onOff(q.required)], ['Show in onboarding', onOff(q.inOnboarding)]],
  });
  const rows = [];
  if (q.options.length) rows.push(row(new StringSelectMenuBuilder().setCustomId(`setup:onboarding:apick:${q.id}`).setPlaceholder('Pick an answer to edit…')
    .addOptions(q.options.slice(0, 25).map(o => ({ label: clip(o.title || '(no title)', 100), value: o.id, description: clip([o.roleIds.length ? ob.plural(o.roleIds.length, 'role') : null, o.channelIds.length ? ob.plural(o.channelIds.length, 'channel') : null].filter(Boolean).join(' · ') || 'Gives nothing yet', 100) })))));
  const sw = (flag, label, on) => button(`setup:onboarding:qf:${q.id}.${flag}`, `${on ? 'Turn off' : 'Turn on'} ${String(label).replace(/^./, c => c.toLowerCase())}`, on ? ButtonStyle.Secondary : ButtonStyle.Success);
  rows.push(row(sw('single', 'One choice', q.singleSelect), sw('required', 'Required', q.required), sw('shown', 'Show in onboarding', q.inOnboarding), button(`setup:onboarding:qt:${q.id}`, 'Rename…', ButtonStyle.Primary)));
  const i = d.work.prompts.findIndex(p => p.id === q.id);
  rows.push(row(
    button(`setup:onboarding:aadd:${q.id}`, 'Add an answer', ButtonStyle.Primary, q.options.length >= ob.MAX_ANSWERS),
    button(`setup:onboarding:qup:${q.id}`, 'Move question up', ButtonStyle.Secondary, i <= 0),
    button(`setup:onboarding:qdn:${q.id}`, 'Move question down', ButtonStyle.Secondary, i >= d.work.prompts.length - 1),
    button(`setup:onboarding:qrm:${q.id}`, 'Remove question', ButtonStyle.Danger),
  ));
  rows.push(row(backButton('onboarding', 'Back'), saveButton(guild, d)));
  return { embeds: [embed], components: rows };
}

function viewRemove(guild, user, qid) {
  const d = ob.draftOf(guild, user), q = d && ob.findQ(d.work, qid);
  if (!q) return viewMain(guild, user, noteBad('That question is gone.'));
  const embed = screen({ section: SECTION, title: `Remove “${clip(q.title, 60)}”?`, state: null, colour: kit.RED,
    intro: `This takes the question and its ${ob.plural(q.options.length, 'answer')} out of your working copy. Nothing changes in Discord until you press **Save to Discord**, and **Discard changes** brings it back.` });
  return { embeds: [embed], components: [row(button(`setup:onboarding:qrmyes:${q.id}`, 'Yes, remove it', ButtonStyle.Danger), backButton('onboarding', 'No, keep it'))] };
}

function viewAnswer(guild, user, qid, oid, note) {
  const d = ob.draftOf(guild, user), q = d && ob.findQ(d.work, qid), o = q && ob.findA(d.work, qid, oid);
  if (!d) return viewFailed('This page was open for too long. Press Try again.');
  if (!o) return q ? viewQuestion(guild, user, qid, noteBad('That answer is gone.')) : viewMain(guild, user, noteBad('That question is gone.'));
  const roles = o.roleIds.filter(id => guild.roles.cache.has(id)), chans = o.channelIds.filter(id => guild.channels.cache.has(id));
  const embed = screen({
    section: SECTION, title: `Answer: ${clip(o.title || '(no title)', 100)}`, state: null, note: banner(guild, d, note),
    intro: [`To the question “${clip(q.title, 60)}”.${o.description ? `\n${clip(o.description, 100)}` : ''}${ob.showEmoji(o.emoji) ? `\nEmoji: ${ob.showEmoji(o.emoji)}` : ''}`,
      !o.roleIds.length && !o.channelIds.length ? '⚠️ Discord wants an answer to give a role or add a channel. Pick at least one below.' : null].filter(Boolean).join('\n\n'),
    fields: [['Gives these roles', rolesText(guild, o.roleIds) || 'None'], ['Adds these channels', chansText(guild, o.channelIds) || 'None']],
  });
  const rows = [];
  const roleMax = Math.min(25, Math.max(10, roles.length));
  if (roles.length <= 25) {
    const m = new RoleSelectMenuBuilder().setCustomId(`setup:onboarding:aroles:${pair(qid, oid)}`).setPlaceholder('Roles this answer gives').setMinValues(0).setMaxValues(roleMax);
    if (roles.length) m.setDefaultRoles(...roles);
    rows.push(row(m));
  }
  if (chans.length <= ob.MAX_FIELD_ITEMS) {
    const m = new ChannelSelectMenuBuilder().setCustomId(`setup:onboarding:achans:${pair(qid, oid)}`).setPlaceholder('Channels this answer adds').setChannelTypes(...ob.ANSWER_TYPES).setMinValues(0).setMaxValues(ob.MAX_FIELD_ITEMS);
    if (chans.length) m.setDefaultChannels(...chans);
    rows.push(row(m));
  }
  const i = q.options.findIndex(x => x.id === oid);
  rows.push(row(
    button(`setup:onboarding:atext:${pair(qid, oid)}`, 'Edit text…', ButtonStyle.Primary),
    button(`setup:onboarding:amake:${pair(qid, oid)}`, 'Make a role for it', ButtonStyle.Secondary, !o.title.trim()),
    button(`setup:onboarding:aup:${pair(qid, oid)}`, 'Move up', ButtonStyle.Secondary, i <= 0),
    button(`setup:onboarding:adn:${pair(qid, oid)}`, 'Move down', ButtonStyle.Secondary, i >= q.options.length - 1),
    button(`setup:onboarding:arm:${pair(qid, oid)}`, 'Remove answer', ButtonStyle.Danger),
  ));
  rows.push(row(button(`setup:onboarding:q:${qid}`, 'Back to the question'), saveButton(guild, d)));
  return { embeds: [embed], components: rows.slice(0, 5) };
}

const VIEWS = {
  onboarding: async (guild, user, note) => {
    const got = await ob.open(guild, user);
    return got.ok ? viewMain(guild, user, note) : viewFailed(got.error);
  },
};

// ── pressing things ──────────────────────────────────────────────────────────────────────────────────

const modal = (id, title, inputs) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(...inputs.map(i => row(
  new TextInputBuilder().setCustomId(i.id).setLabel(i.label).setStyle(i.long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(!!i.required).setMaxLength(i.max).setValue(clip(i.value || '', i.max)).setPlaceholder(i.placeholder || ''))));

async function handle(interaction, { guild, by, action, arg }) {
  const done = (what, details) => audit({ action: `Setup: discord onboarding, ${what}`, actor: by, guild, details });
  const main = (note) => respond(interaction, viewMain(guild, by, note));
  const ask = (qid, note) => respond(interaction, viewQuestion(guild, by, qid, note));
  const ans = (qid, oid, note) => respond(interaction, viewAnswer(guild, by, qid, oid, note));
  const [qid, oid] = unpair(arg);

  if (!action) { await interaction.deferUpdate(); return respond(interaction, await VIEWS.onboarding(guild, by)); }
  if (action === 'retry') { await interaction.deferUpdate(); const r = await ob.open(guild, by, { fresh: true }); return respond(interaction, r.ok ? viewMain(guild, by) : viewFailed(r.error)); }

  // Everything below works on the working copy. It is gone after 30 minutes without a click.
  const d = ob.draftOf(guild, by);
  if (!d) { await interaction.deferUpdate().catch(() => {}); const r = await ob.open(guild, by); return respond(interaction, r.ok ? viewMain(guild, by, noteBad('This page was open for too long, so I read Discord again. Your last changes were not saved.')) : viewFailed(r.error)); }
  const w = d.work;

  if (action === 'discard') { await interaction.deferUpdate(); const was = ob.dirty(d); const r = await ob.open(guild, by, { fresh: true }); return respond(interaction, r.ok ? viewMain(guild, by, noteGood(was ? 'Your changes are thrown away. This is what Discord has now.' : 'Read again from Discord.')) : viewFailed(r.error)); }

  if (action === 'chs') {
    await interaction.deferUpdate();
    w.defaultChannelIds = [...interaction.channels.keys()];
    return main();
  }
  if (action === 'qpick') { await interaction.deferUpdate(); return ask(interaction.values[0]); }
  if (action === 'q') { await interaction.deferUpdate(); return ask(qid); }
  if (action === 'qadd') { await interaction.deferUpdate(); return respond(interaction, viewAdd(guild, by)); }
  if (action === 'qpreset') {
    await interaction.deferUpdate();
    const q = ob.makeQuestion(guild, interaction.values[0]);
    if (!ob.addQuestion(w, q)) return main(noteBad(`Discord allows ${ob.MAX_QUESTIONS} questions at most.`));
    const matched = q.options.filter(o => o.roleIds.length || o.channelIds.length).length;
    return ask(q.id, noteGood(matched ? `Added. ${ob.plural(matched, 'answer')} already had a role or channel with the same name, so I attached ${matched === 1 ? 'it' : 'them'}. Pick the rest below.` : 'Added. Pick an answer below to choose its roles and channels.'));
  }
  if (action === 'qf') {
    await interaction.deferUpdate();
    const q = ob.findQ(w, qid), flag = oid; if (!q) return main(noteBad('That question is gone.'));
    if (flag === 'single') q.singleSelect = !q.singleSelect; else if (flag === 'required') q.required = !q.required; else if (flag === 'shown') q.inOnboarding = !q.inOnboarding;
    return ask(qid);
  }
  if (action === 'qt') { const q = ob.findQ(w, qid); if (!q) return main(noteBad('That question is gone.')); return interaction.showModal(modal(`setup:onboarding:qtsave:${qid}`, 'The question', [{ id: 'title', label: 'Question', value: q.title, max: ob.TITLE_MAX, required: true }])), true; }
  if (action === 'qtsave') {
    await interaction.deferUpdate();
    const q = ob.findQ(w, qid), title = interaction.fields.getTextInputValue('title').trim();
    if (!q) return main(noteBad('That question is gone.'));
    if (!title) return ask(qid, noteBad('A question needs a title.'));
    q.title = title; return ask(qid);
  }
  if (action === 'qrm') { await interaction.deferUpdate(); return respond(interaction, viewRemove(guild, by, qid)); }
  if (action === 'qrmyes') { await interaction.deferUpdate(); ob.removeQuestion(w, qid); return main(noteGood('Taken out of your working copy.')); }
  if (action === 'qup' || action === 'qdn') { await interaction.deferUpdate(); ob.moveQuestion(w, qid, action === 'qup' ? -1 : 1); return ask(qid); }

  if (action === 'apick') { await interaction.deferUpdate(); return ans(qid, interaction.values[0]); }
  if (action === 'aadd') {
    await interaction.deferUpdate();
    const o = ob.addAnswer(w, qid);
    return o ? ans(qid, o.id, noteGood('A new answer. Give it a name with **Edit text**, then pick its roles and channels.')) : ask(qid, noteBad(`Discord allows ${ob.MAX_ANSWERS} answers in a question at most.`));
  }
  if (action === 'aroles') {
    await interaction.deferUpdate();
    const o = ob.findA(w, qid, oid); if (!o) return main(noteBad('That answer is gone.'));
    const { kept, dropped } = ob.pickRoles(guild, [...interaction.roles.values()]);
    o.roleIds = kept;
    return ans(qid, oid, dropped.length ? noteBad(`Left out: ${dropped.slice(0, 5).map(r => `**${r.name}**`).join(', ')}. A role with powerful permissions, a bot role or @everyone is never given by an answer.`) : null);
  }
  if (action === 'achans') {
    await interaction.deferUpdate();
    const o = ob.findA(w, qid, oid); if (!o) return main(noteBad('That answer is gone.'));
    o.channelIds = [...interaction.channels.keys()];
    return ans(qid, oid);
  }
  if (action === 'atext') {
    const o = ob.findA(w, qid, oid); if (!o) return main(noteBad('That answer is gone.'));
    return interaction.showModal(modal(`setup:onboarding:atextsave:${pair(qid, oid)}`, 'The answer', [
      { id: 'title', label: 'Answer', value: o.title, max: ob.ANSWER_MAX, required: true },
      { id: 'description', label: 'Short line under it (optional)', value: o.description, max: ob.DESC_MAX },
      { id: 'emoji', label: 'Emoji (optional)', value: typeof o.emoji === 'string' ? o.emoji : o.emoji ? ob.showEmoji(o.emoji) : '', max: 64, placeholder: 'A normal emoji, or one from this server' },
    ])), true;
  }
  if (action === 'atextsave') {
    await interaction.deferUpdate();
    const o = ob.findA(w, qid, oid); if (!o) return main(noteBad('That answer is gone.'));
    const title = interaction.fields.getTextInputValue('title').trim(), emoji = ob.parseEmojiText(interaction.fields.getTextInputValue('emoji'));
    if (!title) return ans(qid, oid, noteBad('An answer needs a title.'));
    if (emoji === false) return ans(qid, oid, noteBad('That does not look like an emoji. Use a normal emoji, or one from this server like <:name:123456789012345678>.'));
    o.title = title; o.description = interaction.fields.getTextInputValue('description').trim(); o.emoji = emoji;
    return ans(qid, oid);
  }
  if (action === 'amake') {
    await interaction.deferUpdate();
    const o = ob.findA(w, qid, oid); if (!o) return main(noteBad('That answer is gone.'));
    if (guild.roles.cache.size >= 250) return ans(qid, oid, noteBad('The server already has 250 roles, the most Discord allows.'));
    const have = [...guild.roles.cache.values()].find(r => r.name.toLowerCase() === o.title.trim().toLowerCase() && ob.pickRoles(guild, [r]).kept.length);
    try {
      const made = have || await guild.roles.create({ name: o.title.trim().slice(0, 100), permissions: [], mentionable: false, reason: `Made by ${by.tag || by.username} for a Discord onboarding answer` });
      if (!o.roleIds.includes(made.id)) o.roleIds = [...o.roleIds, made.id];
      if (!have) done('role made', `@${made.name}`);
      return ans(qid, oid, noteGood(have ? `${made} already existed, so the answer gives that.` : `Made ${made} (no permissions) and the answer gives it.`));
    } catch (err) { return ans(qid, oid, noteBad(`I could not make the role: ${err.message}. I need **Manage Roles**.`)); }
  }
  if (action === 'aup' || action === 'adn') { await interaction.deferUpdate(); ob.moveAnswer(w, qid, oid, action === 'aup' ? -1 : 1); return ans(qid, oid); }
  if (action === 'arm') { await interaction.deferUpdate(); ob.removeAnswer(w, qid, oid); return ask(qid, noteGood('Answer taken out of your working copy.')); }

  // Writing to Discord
  if (action === 'save' || action === 'tg') {
    await interaction.deferUpdate();
    if (action === 'tg' && ob.dirty(d)) return main(noteBad('Save or discard your changes first. Turn on and Turn off only change the switch.'));
    if (action === 'tg') w.enabled = !w.enabled;
    const r = await ob.save(guild, by, `Changed from /setup by ${by.tag || by.username}`);
    if (!r.ok) { if (action === 'tg') w.enabled = !w.enabled; if (r.stale) { const again = await ob.open(guild, by, { fresh: true }); return respond(interaction, again.ok ? viewMain(guild, by, noteBad(r.error)) : viewFailed(again.error)); } return main(noteBad(r.error)); }
    done(action === 'tg' ? (w.enabled ? 'turned on' : 'turned off') : 'saved', r.what);
    return main(noteGood(`Saved to Discord: ${r.what}.`));
  }
  if (action === 'undo') {
    await interaction.deferUpdate();
    const r = await ob.restore(guild, by, `Put back from /setup by ${by.tag || by.username}`);
    if (!r.ok) return main(noteBad(r.error));
    done('put back as it was');
    const again = await ob.open(guild, by, { fresh: true });
    return respond(interaction, again.ok ? viewMain(guild, by, noteGood('Put back to how it was before your last save.')) : viewFailed(again.error));
  }
  return false;
}

module.exports = { PAGES, owns, handle, VIEWS };
