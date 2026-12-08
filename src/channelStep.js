/**
 * One step for every feature that makes channels: show what is about to be created, let the person change it, then create it.
 *
 *   - untick any channel they do not want
 *   - rename any of them
 *   - choose where they go: a new category (with a name they can change), an existing category, or no category
 *   - the bot remembers what it made, so a feature's page can offer "Remove the channels I made" later
 *
 * A feature opens it with channelStep.open(interaction, plan). The plan says what to make and what to do afterwards:
 *
 *   feature       key the made channels are remembered under ('checkpoint', 'birthdays', ...)
 *   title, intro  the words on the screen
 *   items         [{ key, name, kind: 'text' | 'voice' | 'category', topic?, on?: true, locked?: true }]   a locked item cannot be unticked; a category is never put inside another one
 *   categoryName  the suggested new category ('' or missing: no category to start with)
 *   overwrites    (guild, item) => permission overwrites for that channel (optional)
 *   position      put each channel at this place in the list (optional, 0 = the top)
 *   onDone        async (interaction, created, ctx) => the screen to show next, { ok, created: [{ key, id, name }], category, madeCategory }
 *   cancelled     async (interaction) => the screen to show when they back out
 *
 * The screen is private to the person who opened it and is kept in memory for 20 minutes.
 * customIds: chs:<screen>:<action>[:<arg>] · chs:rm:<feature>[:yes]
 */

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  ChannelType, PermissionFlagsBits: P, MessageFlags,
} = require('discord.js');
const crypto = require('crypto');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const BLUE = 0x5865F2, RED = 0xED4245, eph = [MessageFlags.Ephemeral];
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const TTL = 20 * 60_000;
const screens = new Map();   // screen id → { plan state }

/** Which /setup page each feature lives on, for the Back buttons. */
const PAGE_OF = { logs: 'logs', checkpoint: 'checkpoint', birthdays: 'birthdays', tempvoice: 'tempvoice', statchan: 'statchan', invites: 'invites', tickets: 'tickets', applications: 'applications', 'applications-log': 'applications' };

const sweep = () => { const now = Date.now(); for (const [k, v] of screens) if (v.expires < now) screens.delete(k); };
const icon = (kind) => (kind === 'voice' ? '🔊' : kind === 'category' ? '📁' : '#');

/** What Discord would call this channel: text channels are lowercase with dashes, voice channels keep their name. */
function tidyName(name, kind) {
  const text = String(name ?? '').trim().slice(0, 100);
  return kind === 'voice' || kind === 'category' ? text : text.toLowerCase().replace(/\s+/g, '-');
}

const remembered = (guildId, feature) => (getGuildConfig(guildId).madeChannels?.[feature] || []);
function remember(guildId, feature, entries) {
  const all = { ...(getGuildConfig(guildId).madeChannels || {}) };
  all[feature] = [...(all[feature] || []), ...entries];
  setGuildConfig(guildId, { madeChannels: all });
}
function forget(guildId, feature) {
  const all = { ...(getGuildConfig(guildId).madeChannels || {}) };
  delete all[feature];
  setGuildConfig(guildId, { madeChannels: all });
}
/** The remembered channels that still exist. */
const stillThere = (guild, feature) => remembered(guild.id, feature).filter(e => guild.channels.cache.has(e.id));

/** Delete the channels this feature made (and the category too, when the bot made it and it is empty now). Returns how many channels went. */
async function removeMade(guild, feature, by) {
  let removed = 0;
  const entries = remembered(guild.id, feature), cats = new Set();
  for (const e of entries) {
    const ch = guild.channels.cache.get(e.id);
    if (e.categoryMade && e.categoryId) cats.add(e.categoryId);
    if (!ch) continue;
    try { await ch.delete(`Channels made for ${feature} removed by ${by?.tag || by?.username || 'staff'}`); removed++; } catch (err) { log('WARN', 'Could not remove a channel the bot made', { tag: 'CHANNELS', guild: guild.name, err }); }
  }
  for (const id of cats) {
    const cat = guild.channels.cache.get(id);
    if (cat && !guild.channels.cache.some(c => c.parentId === id)) await cat.delete(`Category made for ${feature}, now empty`).catch(() => {});
  }
  forget(guild.id, feature);
  return removed;
}

function view(sid, st) {
  const { plan, guild } = st;
  const on = plan.items.filter(i => i.on);
  const where = plan.categoryMode === 'new' ? `a new category called **${plan.categoryName}** (an existing one with that name is reused)`
    : plan.categoryMode === 'existing' ? `the category **${guild.channels.cache.get(plan.categoryId)?.name || 'that category'}**` : 'no category (at the top level)';
  const lines = [st.note,
    plan.intro,
    '',
    ...plan.items.map(i => `${i.on ? '✅' : '⬜'} ${icon(i.kind)}${i.name}${i.topic ? ` · ${i.topic}` : ''}${i.locked ? ' *(needed)*' : ''}`),
    '',
    `**Where:** ${where}`,
  ].filter(v => v !== null && v !== undefined).join('\n').slice(0, 3900);
  const cats = guild.channels.cache.filter(c => c.type === ChannelType.GuildCategory).sort((a, b) => a.rawPosition - b.rawPosition).first(23);
  const whereOptions = [
    { label: 'A new category', value: 'new', description: `Called ${plan.categoryName || 'the name you pick'}`.slice(0, 100), default: plan.categoryMode === 'new' },
    { label: 'No category', value: 'none', description: 'Put them at the top level', default: plan.categoryMode === 'none' },
    ...cats.map(c => ({ label: `In ${c.name}`.slice(0, 100), value: `c${c.id}`, default: plan.categoryMode === 'existing' && plan.categoryId === c.id })),
  ];
  return {
    embeds: [new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Create channels' }).setTitle(plan.title).setDescription(lines)],
    components: [
      row(new StringSelectMenuBuilder().setCustomId(`chs:${sid}:pick`).setPlaceholder('Tick the channels to make').setMinValues(0).setMaxValues(plan.items.length)
        .addOptions(plan.items.map(i => ({ label: `${icon(i.kind)}${i.name}`.slice(0, 100), value: i.key, description: (i.topic || (i.kind === 'voice' ? 'Voice channel' : i.kind === 'category' ? 'Category' : 'Text channel')).slice(0, 100), default: i.on })))),
      row(new StringSelectMenuBuilder().setCustomId(`chs:${sid}:rename`).setPlaceholder('Rename one…').addOptions(plan.items.map(i => ({ label: `${icon(i.kind)}${i.name}`.slice(0, 100), value: i.key })))),
      row(new StringSelectMenuBuilder().setCustomId(`chs:${sid}:where`).setPlaceholder('Where do they go?').addOptions(whereOptions)),
      row(button(`chs:${sid}:go`, on.length === 1 ? 'Create the channel' : `Create ${on.length} channels`, ButtonStyle.Success, !on.length),
        button(`chs:${sid}:catname`, 'Category name…', ButtonStyle.Secondary, plan.categoryMode !== 'new'),
        button(`chs:${sid}:cancel`, 'Cancel')),
    ],
  };
}

const modal = (id, title, label, value, max = 100) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(
  row(new TextInputBuilder().setCustomId('name').setLabel(label).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(max).setValue(String(value).slice(0, max))));

/** Show the screen. `interaction` can be a button, a menu or a command. */
async function open(interaction, plan) {
  sweep();
  const guild = interaction.guild;
  if (!guild.members.me.permissions.has(P.ManageChannels)) {
    const msg = { content: 'I need the **Manage Channels** permission to create channels. Give it to my role, or choose existing channels instead.', embeds: [], components: [] };
    return interaction.isMessageComponent?.() ? interaction.update(msg) : interaction.reply({ ...msg, flags: eph });
  }
  const sid = crypto.randomBytes(5).toString('hex');
  const items = plan.items.map(i => ({ on: true, ...i, name: tidyName(i.name, i.kind) }));
  const st = { guild, userId: interaction.user.id, expires: Date.now() + TTL, note: null, plan: { ...plan, items, categoryMode: plan.categoryName ? 'new' : 'none', categoryId: null } };
  screens.set(sid, st);
  const v = view(sid, st);
  return interaction.isMessageComponent?.() ? interaction.update(v) : interaction.reply({ ...v, flags: eph });
}

async function create(st, by) {
  const { guild, plan } = st;
  const chosen = plan.items.filter(i => i.on);
  const created = [];
  let category = null, madeCategory = false;
  try {
    if (plan.categoryMode === 'new' && plan.categoryName) {
      category = guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name.toLowerCase() === plan.categoryName.toLowerCase()) || null;
      if (!category) {
        category = await guild.channels.create({ name: plan.categoryName, type: ChannelType.GuildCategory, permissionOverwrites: plan.categoryOverwrites?.(guild), reason: `${plan.title}: category made by ${by.tag}` });
        madeCategory = true;
      }
    } else if (plan.categoryMode === 'existing') category = guild.channels.cache.get(plan.categoryId) || null;

    for (const item of chosen) {
      const made = await guild.channels.create({
        name: item.name, type: item.kind === 'voice' ? ChannelType.GuildVoice : item.kind === 'category' ? ChannelType.GuildCategory : ChannelType.GuildText, parent: item.kind === 'category' ? undefined : category?.id,
        topic: item.kind === 'text' || !item.kind ? item.topic || undefined : undefined, position: category && item.kind !== 'category' ? undefined : plan.position,
        permissionOverwrites: plan.overwrites?.(guild, item), reason: `${plan.title}: made by ${by.tag}`,
      });
      created.push({ key: item.key, id: made.id, name: made.name });
    }
  } catch (err) {
    const why = /Missing Permissions|50013/i.test(String(err.message) + String(err.code))
      ? 'Discord refused. I can only give a channel permissions I have myself, so my role needs View Channel, Send Messages and Embed Links, and it must be allowed to manage channels.'
      : err.message;
    if (created.length) remember(guild.id, plan.feature, created.map(c => ({ ...c, categoryId: category?.id || null, categoryMade: madeCategory })));
    return { ok: false, error: `${why}${created.length ? ` (${created.length} channel${created.length === 1 ? ' was' : 's were'} made before that: ${created.map(c => `<#${c.id}>`).join(' ')})` : ''}`, created, category, madeCategory };
  }
  remember(guild.id, plan.feature, created.map(c => ({ ...c, categoryId: category?.id || null, categoryMade: madeCategory })));
  return { ok: true, created, category, madeCategory };
}

const fromScreen = (interaction) => !!(interaction.isFromMessage?.() || interaction.isMessageComponent?.());
const gone = (interaction) => (fromScreen(interaction)
  ? interaction.update({ content: 'That screen has expired. Open it again from /setup.', embeds: [], components: [] })
  : interaction.reply({ content: 'That screen has expired. Open it again from /setup.', flags: eph }));

/** The remove screen: a list of what the bot made for a feature and a confirm button. */
function removeView(guild, feature, note) {
  const list = stillThere(guild, feature);
  return {
    embeds: [new EmbedBuilder().setColor(RED).setAuthor({ name: 'Remove channels' }).setTitle('Remove the channels I made?').setDescription([note, list.length
      ? `${list.map(e => `<#${e.id}>`).join('\n')}\n\nThese will be deleted. Their messages go with them. A category I made is deleted too if nothing else is in it.`
      : 'There are no channels left that I made for this.'].filter(Boolean).join('\n\n'))],
    components: [row(button(`chs:rm:${feature}:yes`, 'Delete them', ButtonStyle.Danger, !list.length), button(`chs:rm:${feature}:no`, 'Keep them'))],
  };
}

/** Is there anything to remove for this feature? (For a page that shows or hides its Remove button.) */
const hasMade = (guild, feature) => stillThere(guild, feature).length > 0;

async function handle(interaction) {
  const id = String(interaction.customId || '');
  if (!id.startsWith('chs:') || !interaction.guild) return false;
  if (!require('./featureAccess').canSetupAny(interaction.member, interaction.memberPermissions, interaction.guild.id)) { await interaction.reply({ content: 'You need the **Manage Server** permission, or a bot manager role that allows setup, to do this.', flags: eph }).catch(() => {}); return true; }
  const [, a, b, c] = id.split(':');

  // removing what a feature made
  if (a === 'rm') {
    const feature = b, guild = interaction.guild;
    if (!PAGE_OF[feature]) { await interaction.update({ content: 'That is not something I can remove.', embeds: [], components: [] }); return true; }
    if (c === 'yes') {
      await interaction.deferUpdate();
      const n = await removeMade(guild, feature, interaction.user);
      audit({ action: `Setup: removed the channels made for ${feature}`, actor: interaction.user, guild, details: `${n} channel${n === 1 ? '' : 's'}` });
      await interaction.editReply({ embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Removed').setDescription(`${n} channel${n === 1 ? '' : 's'} deleted.`)], components: [row(button(`setup:${PAGE_OF[feature]}`, 'Back'))] });
      return true;
    }
    if (c === 'no') { await interaction.update({ embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Kept').setDescription('Nothing was deleted.')], components: [row(button(`setup:${PAGE_OF[feature]}`, 'Back'))] }); return true; }
    await interaction.update(removeView(guild, feature));
    return true;
  }

  const st = screens.get(a);
  if (!st || st.expires < Date.now() || st.userId !== interaction.user.id) { await gone(interaction); return true; }
  st.expires = Date.now() + TTL; st.note = null;
  const { plan } = st, show = () => interaction.update(view(a, st));

  if (b === 'pick') {
    const picked = new Set(interaction.values);
    for (const i of plan.items) i.on = i.locked ? true : picked.has(i.key);
    await show(); return true;
  }
  if (b === 'rename' && interaction.isStringSelectMenu()) {
    const item = plan.items.find(i => i.key === interaction.values[0]);
    if (!item) { await show(); return true; }
    await interaction.showModal(modal(`chs:${a}:renamed:${item.key}`, 'Rename the channel', 'New name', item.name)); return true;
  }
  if (b === 'renamed' && interaction.isModalSubmit()) {
    const item = plan.items.find(i => i.key === c), name = tidyName(interaction.fields.getTextInputValue('name'), item?.kind);
    if (!item) { await show(); return true; }
    if (!name || name.length < 1) st.note = '⚠️ A channel needs a name.'; else item.name = name;
    await show(); return true;
  }
  if (b === 'where') {
    const v = interaction.values[0];
    if (v === 'new') { plan.categoryMode = 'new'; plan.categoryName = plan.categoryName || plan.title.slice(0, 40); }
    else if (v === 'none') plan.categoryMode = 'none';
    else if (v.startsWith('c')) { plan.categoryMode = 'existing'; plan.categoryId = v.slice(1); }
    await show(); return true;
  }
  if (b === 'catname') { await interaction.showModal(modal(`chs:${a}:catnamed`, 'Category name', 'Name of the new category', plan.categoryName || '', 100)); return true; }
  if (b === 'catnamed' && interaction.isModalSubmit()) {
    const name = String(interaction.fields.getTextInputValue('name') || '').trim().slice(0, 100);
    if (name) plan.categoryName = name; else st.note = '⚠️ The category needs a name.';
    await show(); return true;
  }
  if (b === 'cancel') {
    screens.delete(a);
    const back = plan.cancelled ? await plan.cancelled(interaction) : { content: 'Cancelled. Nothing was made.', embeds: [], components: [] };
    await interaction.update(back); return true;
  }
  if (b === 'go') {
    if (!plan.items.some(i => i.on)) { st.note = '⚠️ Tick at least one channel.'; await show(); return true; }
    await interaction.deferUpdate();
    const res = await create(st, interaction.user);
    screens.delete(a);
    if (res.created.length) audit({ action: `Setup: channels created for ${plan.feature}`, actor: interaction.user, guild: interaction.guild, details: res.created.map(x => `#${x.name}`).join(', ') });
    let next = null;
    try { next = plan.onDone ? await plan.onDone(interaction, res.created, res) : null; } catch (err) { log('WARN', 'Channel step: the follow-up failed', { tag: 'CHANNELS', err }); }
    if (!res.ok) next = { embeds: [new EmbedBuilder().setColor(RED).setTitle('Could not make every channel').setDescription(res.error)], components: [row(button(`setup:${PAGE_OF[plan.feature] || 'home'}`, 'Back'))] };
    await interaction.editReply(next || { embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Done').setDescription(`Made ${res.created.map(x => `<#${x.id}>`).join(' ')}.`)], components: [row(button(`setup:${PAGE_OF[plan.feature] || 'home'}`, 'Back'))] });
    return true;
  }
  await show();
  return true;
}

module.exports = { open, handle, removeView, hasMade, stillThere, removeMade, remembered, tidyName, PAGE_OF };
