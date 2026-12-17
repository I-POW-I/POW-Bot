/**
 * /owner > Features: one switch per feature for the whole bot, and a lock per server.
 * Also the server side of /owner > Blocked: block a server by ID, and approve or refuse new servers.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const features = require('./features');
const approval = require('./approval');
const ui = require('./ownerUi');
const { audit } = require('./diagnostics');

const BLUE = 0x5865F2, AMBER = 0xFAA61A;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const clip = (t, n) => String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t);
const nameOf = (client, id) => client?.guilds?.cache?.get(id)?.name || `Server ${id}`;

ui.helpFor('features', 'Maintenance mode pauses the bot for everyone except you and your bot admins, and shows them your message.\n\nEvery feature can be switched off for the whole bot, or locked off for one server. A switched-off feature answers with your wording (Messages, Switched off and blocked). Settings stay saved.\n\nOpen a feature to switch it off everywhere, lock it for a server, or put it in beta so only the servers you pick can use it.');
ui.helpFor('approval', 'With approval on, a server that adds the bot cannot use it until you approve it. You get a DM with Approve and Block buttons, and you can also pick a waiting server here. Servers already in were approved when you switched this on.\n\nBlock servers by ID stops a server from using the bot at all.');
function viewList(note) {
  const lines = features.LIST.map(f => {
    const locked = features.lockedGuilds(f.key).length;
    const beta = features.inBeta().includes(f.key) ? features.betaGuilds(f.key).length : null;
    return `${features.offEverywhere(f.key) ? '🔴' : '🟢'} **${f.label}**: ${features.offEverywhere(f.key) ? 'off everywhere' : 'on'}${beta !== null ? `, 🧪 in beta, open to ${beta} server${beta === 1 ? '' : 's'}` : ''}${locked ? `, locked off in ${locked} server${locked === 1 ? '' : 's'}` : ''}`;
  });
  const globalConfig = require('./globalConfig'), m = globalConfig.get().maintenance;
  const maintenance = m.enabled ? `🔧 **Maintenance mode is on** since <t:${Math.floor(m.since / 1000)}:R>.${m.message ? ` Everyone except you and your bot admins sees: "${m.message}"` : ''}` : null;
  const embed = ui.screen({ section: 'Features', title: 'Features', note, colour: m.enabled ? AMBER : BLUE, intro: [maintenance, 'Every feature can be switched off for the whole bot, or locked off for one server. A switched-off feature answers with your wording (Messages, Switched off and blocked).', '', ...lines].filter(x => x !== null).join('\n').slice(0, 3900) });
  // Discord allows 25 options in one menu, so a long list is split across several.
  const menus = [];
  for (let i = 0; i < features.LIST.length; i += 25) {
    const part = features.LIST.slice(i, i + 25);
    menus.push(row(new StringSelectMenuBuilder().setCustomId(`owner:fx_open${i ? i / 25 + 1 : ''}`)
      .setPlaceholder(menus.length ? `Open a feature (${part[0].label} onwards)…` : 'Open a feature…')
      .addOptions(part.map(f => ({ label: f.label, value: f.key, description: clip(f.desc, 100) })))));
  }
  return { embeds: [embed], components: [...menus, row(btn('owner:mt_toggle', m.enabled ? 'Turn maintenance OFF' : 'Turn maintenance ON', m.enabled ? ButtonStyle.Success : ButtonStyle.Danger), ui.helpButton('features'), btn('owner:to:grp_control', 'Back'))] };
}

function viewFeature(key, client, note) {
  const f = features.get(key);
  if (!f) return viewList('That feature does not exist.');
  const locked = features.lockedGuilds(key), off = features.offEverywhere(key), beta = features.inBeta().includes(key), betaList = features.betaGuilds(key);
  const embed = ui.screen({ section: 'Features', title: f.label, state: off ? 'off' : 'on', colour: off ? AMBER : BLUE, note,
    intro: [f.desc, f.commands.length ? `Commands: ${f.commands.map(c => `/${c}`).join(', ')}` : null].filter(Boolean).join('\n'),
    fields: [['Whole bot', off ? 'Switched off' : 'On'],
      ...(f.lockable === false ? [['Per server', 'This one is a bot-wide switch only']] : [['Locked off in', locked.length ? locked.map(id => nameOf(client, id)).join(', ').slice(0, 900) : 'No server'],
        ['Beta', beta ? `In beta. Only these servers can use it: ${betaList.length ? betaList.map(id => nameOf(client, id)).join(', ').slice(0, 800) : 'none yet'}` : 'Not in beta, every server can use it']])] });
  const buttons = [btn(`owner:fx_tog:${key}`, off ? 'Switch on everywhere' : 'Switch off everywhere', off ? ButtonStyle.Success : ButtonStyle.Danger)];
  if (f.lockable !== false) buttons.push(btn(`owner:fx_lock:${key}`, 'Lock for a server…'), btn(`owner:fx_clear:${key}`, 'Unlock all', ButtonStyle.Secondary, !locked.length));
  const rows = [row(...buttons)];
  if (f.lockable !== false) rows.push(row(btn(`owner:fx_beta:${key}`, beta ? 'Take out of beta' : 'Put in beta', beta ? ButtonStyle.Success : ButtonStyle.Secondary),
    btn(`owner:fx_bsrv:${key}`, 'Beta servers…', ButtonStyle.Secondary, !beta), btn(`owner:fx_bhere:${key}`, 'Add the server I am in', ButtonStyle.Secondary, !beta)));
  return { embeds: [embed], components: [...rows, row(ui.helpButton('features'), btn('owner:fx_list', 'Back to features'))] };
}

const lockModal = (key) => new ModalBuilder().setCustomId(`owner:fx_locksave:${key}`).setTitle(`Lock ${features.label(key)}`.slice(0, 45)).addComponents(
  row(new TextInputBuilder().setCustomId('ids').setLabel('Server IDs (one or more, to lock or unlock)').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000).setPlaceholder('123456789012345678')));

const betaModal = (key) => new ModalBuilder().setCustomId(`owner:fx_bsave:${key}`).setTitle(`Beta: ${features.label(key)}`.slice(0, 45)).addComponents(
  row(new TextInputBuilder().setCustomId('ids').setLabel('Server IDs (open ones close, new ones open)').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000).setPlaceholder('123456789012345678')));

/** Server IDs found in a pasted block of text. */
const idsIn = (text) => [...new Set(String(text).match(/\d{15,25}/g) || [])];

function viewApproval(client, note) {
  const on = approval.isOn(), list = approval.pendingList();
  const embed = ui.screen({ section: 'Server approval', title: 'Server approval', state: on ? 'on' : 'off', colour: on ? AMBER : BLUE, note,
    intro: on ? 'A server that adds the bot can\'t use it until you approve it. You get a DM with Approve and Block buttons. Servers already in were approved when you switched this on.' : 'Anyone can add the bot to a server. Switch this on to approve each new server yourself.',
    fields: [[`Waiting for approval (${list.length})`, list.length ? list.slice(0, 15).map(p => `**${p.name}** \`${p.id}\` · ${p.members ?? '?'} members`).join('\n') : 'None']] });
  const rows = [];
  if (list.length) rows.push(row(new StringSelectMenuBuilder().setCustomId('owner:ap_pick').setPlaceholder('Pick a waiting server…').addOptions(list.slice(0, 25).map(p => ({ label: clip(p.name || p.id, 100), value: p.id, description: `${p.members ?? '?'} members` })))));
  rows.push(row(btn('owner:ap_toggle', on ? 'Switch approval off' : 'Switch approval on', on ? ButtonStyle.Danger : ButtonStyle.Success), btn('owner:ap_blockmodal', 'Block servers by ID…', ButtonStyle.Danger), ui.helpButton('approval'), btn('owner:to:grp_servers', 'Back')));
  return { embeds: [embed], components: rows };
}

const blockModal = () => new ModalBuilder().setCustomId('owner:ap_blocksave').setTitle('Block servers').addComponents(
  row(new TextInputBuilder().setCustomId('ids').setLabel('Server IDs (as many as you like)').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1500)),
  row(new TextInputBuilder().setCustomId('reason').setLabel('Reason (optional)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(200)));

async function handle(interaction, client) {
  const parts = interaction.customId.split(':'), action = parts[1], key = parts[2], by = interaction.user;
  const go = async (v) => { if (interaction.deferred || interaction.replied) await interaction.editReply(v); else await interaction.update(v); return true; };

  if (interaction.isModalSubmit()) {
    if (action === 'fx_locksave') {
      if (!features.get(key) || features.get(key).lockable === false) return go(viewList('That feature can\'t be locked per server.'));
      const ids = idsIn(interaction.fields.getTextInputValue('ids'));
      if (!ids.length) return go(viewFeature(key, client, 'No server IDs found.'));
      let on = 0, off = 0;
      for (const id of ids) { if (features.lockedGuilds(key).includes(id)) { features.setLock(id, key, false); off++; } else { features.setLock(id, key, true); on++; } }
      audit({ action: 'Feature locks changed', actor: by, details: `${features.label(key)}: ${on} locked, ${off} unlocked` });
      return go(viewFeature(key, client, `${on ? `Locked in ${on} server${on === 1 ? '' : 's'}. ` : ''}${off ? `Unlocked in ${off}.` : ''}`.trim()));
    }
    if (action === 'fx_bsave') {
      if (!features.inBeta().includes(key)) return go(viewFeature(key, client, 'That feature is not in beta.'));
      const ids = idsIn(interaction.fields.getTextInputValue('ids'));
      if (!ids.length) return go(viewFeature(key, client, 'No server IDs found.'));
      let opened = 0, closed = 0;
      for (const id of ids) { if (features.betaGuilds(key).includes(id)) { features.setBetaGuild(key, id, false); closed++; } else { features.setBetaGuild(key, id, true); opened++; } }
      audit({ action: 'Beta servers changed', actor: by, details: `${features.label(key)}: ${opened} opened, ${closed} closed` });
      return go(viewFeature(key, client, `${opened ? `Opened to ${opened} server${opened === 1 ? '' : 's'}. ` : ''}${closed ? `Closed for ${closed}.` : ''}`.trim()));
    }
    if (action === 'ap_blocksave') {
      const ids = idsIn(interaction.fields.getTextInputValue('ids')), reason = interaction.fields.getTextInputValue('reason').trim() || null;
      if (!ids.length) return go(viewApproval(client, 'No server IDs found.'));
      await interaction.deferUpdate();
      const left = [];
      for (const id of ids) { const name = await approval.block(client, id, reason, by.tag); if (name) left.push(name); }
      audit({ action: 'Servers blocked', actor: by, details: `${ids.length} blocked${reason ? `: ${reason}` : ''}` });
      return go(viewApproval(client, `Blocked ${ids.length} server${ids.length === 1 ? '' : 's'}.${left.length ? ` The bot left: ${left.join(', ').slice(0, 300)}.` : ''}`));
    }
    return false;
  }
  if (interaction.isStringSelectMenu()) {
    const v = interaction.values[0];
    if (/^fx_open\d*$/.test(action)) return go(viewFeature(v, client));
    if (action === 'ap_pick') {
      const p = approval.pendingList().find(x => x.id === v);
      if (!p) return go(viewApproval(client, 'That server is no longer waiting.'));
      return go({ embeds: [new EmbedBuilder().setColor(AMBER).setTitle(p.name || p.id).setDescription(`\`${p.id}\` · ${p.members ?? '?'} members · owner <@${p.owner}>`)],
        components: [row(btn(`owner:ap_okv:${p.id}`, 'Approve', ButtonStyle.Success), btn(`owner:ap_nov:${p.id}`, 'Block and leave', ButtonStyle.Danger), btn('owner:ap_view', 'Back'))] });
    }
    return false;
  }
  switch (action) {
    case 'fx_list': return go(viewList());
    case 'fx_tog': {
      if (!features.get(key)) return go(viewList('That feature does not exist.'));
      const now = !features.offEverywhere(key);
      features.setGlobal(key, !now);
      audit({ action: `Feature ${now ? 'disabled' : 'enabled'}: ${key}`, actor: by });
      return go(viewFeature(key, client, now ? 'Switched off everywhere.' : 'Switched on.'));
    }
    case 'fx_lock': return interaction.showModal(lockModal(key)).then(() => true);
    case 'fx_beta': {
      if (!features.get(key) || features.get(key).lockable === false) return go(viewList('That feature can\'t be put in beta.'));
      const now = !features.inBeta().includes(key);
      features.setBeta(key, now);
      audit({ action: `Feature ${now ? 'put in beta' : 'taken out of beta'}`, actor: by, details: features.label(key) });
      return go(viewFeature(key, client, now ? 'In beta. Only the servers you add can use it.' : 'Out of beta. Every server can use it.'));
    }
    case 'fx_bsrv': return interaction.showModal(betaModal(key)).then(() => true);
    case 'fx_bhere': {
      if (!interaction.guild) return go(viewFeature(key, client, 'Run /owner inside the server you want to add.'));
      if (!features.setBetaGuild(key, interaction.guild.id, true)) return go(viewFeature(key, client, 'That feature is not in beta.'));
      audit({ action: 'Beta servers changed', actor: by, guild: interaction.guild, details: `${features.label(key)}: opened` });
      return go(viewFeature(key, client, `Open to **${interaction.guild.name}**.`));
    }
    case 'fx_clear': features.clearLocks(key); audit({ action: 'Feature locks cleared', actor: by, details: features.label(key) }); return go(viewFeature(key, client, 'Unlocked in every server.'));
    case 'ap_view': return go(viewApproval(client));
    case 'ap_toggle': {
      if (approval.isOn()) approval.turnOff(); else approval.turnOn(client);
      audit({ action: `Server approval ${approval.isOn() ? 'switched on' : 'switched off'}`, actor: by });
      return go(viewApproval(client, approval.isOn() ? 'On. Every server the bot is in now was approved.' : 'Off. Anyone can add the bot again.'));
    }
    case 'ap_blockmodal': return interaction.showModal(blockModal()).then(() => true);
    case 'ap_ok': case 'ap_okv': {
      approval.approve(key, by.tag); audit({ action: 'Server approved', actor: by, details: nameOf(client, key) });
      if (action === 'ap_okv') return go(viewApproval(client, `**${nameOf(client, key)}** approved.`));
      return go({ embeds: [new EmbedBuilder().setColor(0x57F287).setTitle('Approved').setDescription(`**${nameOf(client, key)}** can use the bot now.`)], components: [] });
    }
    case 'ap_no': case 'ap_nov': {
      const name = await approval.block(client, key, 'Not approved', by.tag); audit({ action: 'Server refused', actor: by, details: name || key });
      if (action === 'ap_nov') return go(viewApproval(client, `**${name || key}** is blocked${name ? ' and the bot left it' : ''}.`));
      return go({ embeds: [new EmbedBuilder().setColor(0xED4245).setTitle('Blocked').setDescription(`**${name || key}** is blocked${name ? ' and the bot left it' : ''}.`)], components: [] });
    }
  }
  return false;
}

module.exports = { viewList, viewFeature, viewApproval, handle, idsIn };
