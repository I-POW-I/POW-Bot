/**
 * "Make it for me": a button next to every channel picker in /setup that makes the channel instead of asking the person to.
 *
 * It does not know anything about the pages. A page shows a channel picker; if that picker is in SPOTS below, respond() (src/setupKit.js)
 * adds a "Make #name for me" button to the same screen. The button opens the shared step (src/channelStep.js): the person sees the channel,
 * can rename it, and chooses its category. When it is made, the picker's own handler is run as if the person had chosen the new channel
 * in the picker, so every check, setting and note on the page behaves exactly as it does for a channel they picked by hand.
 *
 * customId: setup:mk:go:<spot key>      (the key is the picker's customId with the colons turned into dots)
 */

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits: P, Collection } = require('discord.js');

// access: 'readonly' = everyone reads, only the bot posts · 'staff' = hidden from everyone but the person who made it, the bot and administrators · 'public' = the channel starts like any other
const SPOTS = [
  { picker: 'setup:welcome:wch',        name: 'welcome',           access: 'readonly', topic: 'New members are welcomed here.' },
  { picker: 'setup:welcome:lch',        name: 'goodbyes',          access: 'readonly', topic: 'People who have left the server.' },
  { picker: 'setup:free:ch',            name: 'free-games',        access: 'readonly', topic: 'Free games from Epic, Steam and GOG.' },
  { picker: 'setup:streamers:ch',       name: 'live-now',          access: 'readonly', topic: 'Streamers who are live right now.' },
  { picker: 'setup:updates:ch',         name: 'game-updates',      access: 'readonly', topic: 'Game updates and patch notes.' },
  { picker: 'setup:feeds:ch',           name: 'feeds',             access: 'readonly', topic: 'Posts from the feeds this server follows.' },
  { picker: 'setup:leaderboard:postchan', name: 'voice-leaderboard', access: 'readonly', topic: 'Who spends the most time in voice.' },
  { picker: 'setup:roles:dc',           name: 'get-roles',         access: 'readonly', topic: 'Choose your roles here.' },
  { picker: 'setup:raid:alerts',        name: 'raid-alerts',       access: 'staff',    topic: 'Alerts when a raid is spotted.' },
  { picker: 'setup:onboarding:chs',    name: 'start-here',        access: 'readonly', topic: 'Where new members start.', multi: true },
  { picker: 'setup:sticky:add',         name: 'chat',              access: 'public',   topic: 'Chat.', modalNext: true },
  { picker: 'setup:automod:log',        name: 'automod-log',       access: 'staff',    topic: 'What AutoMod caught.' },
  { picker: 'setup:digest:chn',         name: 'staff-digest',      access: 'staff',    topic: 'The weekly summary for staff.' },
  { picker: 'setup:autorole:log',       name: 'auto-role-log',     access: 'staff',    topic: 'Who got which role when they joined.' },
  { picker: 'setup:stats:chan',         name: 'stats',             access: 'public',   topic: 'Voice stats. Use /stats here.' },
  { picker: 'setup:panel:set',          name: 'voice-panel',       access: 'readonly', topic: 'Join, move and leave voice rooms from here.' },
  { picker: 'setup:verify:postch',      name: 'verify',            access: 'readonly', topic: 'Press the button to verify and get in.' },
  { picker: 'setup:announce:set',       name: 'announcements',     access: 'readonly', topic: 'News from the bot.' },
  { picker: 'setup:wrapped:chan',       name: 'wrapped',           access: 'readonly', topic: 'The yearly Server Wrapped post.' },
  { picker: 'setup:suggest:chn',        name: 'suggestions',       access: 'readonly', topic: 'Suggestions to vote on. Add yours with /suggest.' },
  { picker: 'setup:autopost:chn',       name: 'updates',           access: 'readonly', topic: 'Automatic posts.' },
  { picker: 'setup:events:chn',         name: 'events',            access: 'readonly', topic: 'Events and reminders.' },
  { picker: 'setup:levels:annch',       name: 'level-ups',         access: 'readonly', topic: 'Who just levelled up.' },
  { picker: 'setup:starboard:chan',     name: 'starboard',         access: 'readonly', topic: 'The best messages in the server.' },
  { picker: 'setup:counting:chan',      name: 'counting',          access: 'public',   topic: 'Count up together: 1, 2, 3 … nobody counts twice in a row.' },
];
// pickers whose customId carries something extra (a log type, a panel id): the name and who may see it follow from the customId
const PATTERNS = [
  { re: /^setup:logs:set:([a-z0-9_-]+)$/i,           name: (m) => ({ modlog: 'mod-log', protect: 'bot-protection-log', server: 'server-log', commands: 'command-log' }[m[1]] || `${m[1]}-log`), access: 'staff', topic: 'A server log.' },
  { re: /^setup:tickets:log(?::\w+)?$/,                name: () => 'ticket-log',          access: 'staff',    topic: 'What happens to tickets.' },
  { re: /^setup:tickets:tchan(?::\w+)?$/,              name: () => 'ticket-transcripts',  access: 'staff',    topic: 'Saved copies of closed tickets.' },
  { re: /^setup:tickets:(?:pchn:[\w-]+|wpchn)$/,      name: () => 'open-a-ticket',       access: 'readonly', topic: 'Press the button to open a ticket.' },
  { re: /^setup:applications:log$/,                   name: () => 'application-log',     access: 'staff',    topic: 'What happens to applications.' },
  { re: /^setup:applications:(?:qchn:[\w-]+|wpchn)$/, name: () => 'apply',               access: 'readonly', topic: 'Press the button to apply.' },
  { re: /^setup:suggest:rvch$/,                       name: () => 'suggestion-review',   access: 'staff',    topic: 'Staff review of suggestions.' },
  { re: /^setup:suggest:dch$/,                        name: () => 'suggestion-decisions', access: 'readonly', topic: 'What was decided about suggestions.' },
  { re: /^setup:checkpoint:log$/,                     name: () => 'checkpoint-log',      access: 'staff',    topic: 'Who the Security Check Point caught.' },
  { re: /^setup:logs:rtc:(?!none$)([A-Za-z0-9]+)$/,            name: (m) => { const logs = require('./logs'), ev = Object.values(logs.EVENTS).flat().find(e => e.key === m[1]); const slug = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); return ev ? `${slug(logs.KIND_TYPE[m[1]])}-${slug(ev.label)}`.slice(0, 90) : 'log'; }, access: 'staff', topic: 'One kind of event from the logs.' },
  { re: /^setup:onboarding:achans:[\w.-]+$/,         name: () => 'community',           access: 'public',   topic: 'A channel this Onboarding answer unlocks.', multi: true },
  { re: /^setup:replies:ch:[\w-]+$/,                  name: () => 'bot-chat',            access: 'public',   topic: 'Where the bot answers keywords.', multi: true },
  { re: /^setup:builder:pch:[\w-]+$/,                 name: () => 'info',                access: 'readonly', topic: 'Information for the server.' },
];
for (const s of SPOTS) { s.key = s.picker.slice('setup:'.length).replace(/:/g, '.'); s.page = s.picker.split(':')[1]; }
const BY_PICKER = new Map(SPOTS.map(s => [s.picker, s]));

/** The "make it" description for a picker's customId, or null when that picker has none. */
function spotFor(picker) {
  if (BY_PICKER.has(picker)) return BY_PICKER.get(picker);
  for (const p of PATTERNS) {
    const m = String(picker).match(p.re);
    if (m) return { picker, key: picker.slice('setup:'.length).replace(/:/g, '.'), page: picker.split(':')[1], name: p.name(m), access: p.access, topic: p.topic, multi: !!p.multi, modalNext: !!p.modalNext };
  }
  return null;
}
/** The same, from the key in a button's customId. */
const spotForKey = (key) => spotFor(`setup:${String(key).split('.').join(':')}`);

const BOT_ALLOW = [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory, P.AddReactions, P.UseExternalEmojis, P.ManageMessages, P.SendMessagesInThreads];

/** Who may do what in a channel made this way. */
function overwrites(guild, spot, by) {
  const me = guild.members.me.id, everyone = guild.roles.everyone.id;
  if (spot.access === 'staff') {
    const list = [{ id: everyone, deny: [P.ViewChannel] }, { id: me, allow: BOT_ALLOW }];
    if (by?.id) list.push({ id: by.id, allow: [P.ViewChannel, P.ReadMessageHistory] });
    return list;
  }
  if (spot.access === 'readonly') return [{ id: everyone, allow: [P.ViewChannel, P.ReadMessageHistory], deny: [P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.CreatePrivateThreads] }, { id: me, allow: BOT_ALLOW }];
  return [{ id: me, allow: BOT_ALLOW }];
}

const WHO = {
  readonly: 'Everyone can read it, and only I can post in it.',
  staff: 'Only you, administrators and I can see it. To let your staff in, change its permissions in Discord afterwards.',
  public: 'It starts like any other channel: everyone can read and write.',
};

// ---------- the button ----------

const isButtonRow = (row) => (row.components || []).length > 0 && row.components.every(c => (c.data?.type ?? c.type) === 2);
const dataOf = (c) => c.data || c;

/** Add a "Make #name for me" button for each registered channel picker on a screen. Returns the screen (changed in place). */
function augment(view, guild) {
  try {
    if (!view?.components || !guild) return view;
    const spots = [];
    for (const row of view.components) for (const c of row.components || []) {
      const d = dataOf(c);
      const spot = d.type === 8 && spotFor(d.custom_id);
      if (spot && !spots.some(x => x.key === spot.key)) spots.push(spot);
    }
    // a page that already has its own "Make … for me" or "Make what is missing" button does not get a second one
    const own = view.components.some(r => (r.components || []).some(c => /^make (?!#).*(for me|missing)/i.test(dataOf(c).label || '')));
    if (own) return view;
    for (const spot of spots) {
      const id = `setup:mk:go:${spot.key}`;
      if (view.components.some(r => (r.components || []).some(c => dataOf(c).custom_id === id))) continue;
      const button = new ButtonBuilder().setCustomId(id).setLabel(`Make #${spot.name} for me`.slice(0, 80)).setStyle(ButtonStyle.Secondary);
      // a row of buttons with room goes first, before its Back button; then a row of its own
      const room = view.components.filter(r => isButtonRow(r) && r.components.length < 5).pop();
      if (room) {
        const last = room.components[room.components.length - 1], lastData = dataOf(last);
        if (/^Back|^Cancel/i.test(lastData.label || '')) room.components.splice(room.components.length - 1, 0, button); else room.components.push(button);
      } else if (view.components.length < 5) view.components.push(new ActionRowBuilder().addComponents(button));
      else return view;   // no room on this screen: the person picks a channel by hand
    }
  } catch { /* the screen is shown as it is */ }
  return view;
}

// ---------- running the picker's own handler ----------

/** An interaction that looks like the person chose `channel` in the picker `customId`, and keeps whatever screen the page answers with. */
function simulate(real, customId, channelOrList) {
  const list = (Array.isArray(channelOrList) ? channelOrList : channelOrList ? [channelOrList] : []).filter(Boolean), channel = list[list.length - 1] || null;
  const out = { view: null };
  const take = async (v) => { out.view = v; return {}; };
  const fake = Object.create(real);
  Object.defineProperties(fake, {
    customId: { value: customId },
    channels: { value: new Collection(list.map(c => [c.id, c])) },
    values: { value: list.map(c => c.id) },
    deferred: { value: true, writable: true }, replied: { value: false, writable: true },
    deferUpdate: { value: async () => {} }, deferReply: { value: async () => {} },
    update: { value: take }, editReply: { value: take }, reply: { value: take }, followUp: { value: take },
    showModal: { value: async () => {} },
    isFromMessage: { value: () => true }, isMessageComponent: { value: () => true },
    isChannelSelectMenu: { value: () => !!channel }, isStringSelectMenu: { value: () => false }, isButton: { value: () => !channel }, isModalSubmit: { value: () => false },
  });
  return { fake, out };
}

async function runPage(real, customId, channels) {
  const { fake, out } = simulate(real, customId, channels);
  try { await require('./setup').handleInteraction(fake, real.client); } catch (err) { require('./logger').log('WARN', 'Make it for me: the page could not be shown', { tag: 'CHANNELS', err }); }
  return out.view;
}

const fallback = (text) => ({ content: text, embeds: [], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('setup:home').setLabel('Back to setup').setStyle(ButtonStyle.Secondary))] });

/** The channels chosen in a picker on the message the button sits on (so a list picker keeps what is already chosen). */
function chosenIn(components, customId) {
  const seen = (list) => {
    for (const c of list || []) {
      const d = c.data || c;
      if (d.customId === customId || d.custom_id === customId) return (c.defaultValues || d.defaultValues || d.default_values || []).map(v => v.id);
      const inner = seen(c.components || d.components);
      if (inner) return inner;
    }
    return null;
  };
  return seen(components) || [];
}

async function handle(interaction) {
  const spot = spotForKey(String(interaction.customId).split(':')[3]);
  const { guild } = interaction;
  if (!spot || !guild) { await interaction.reply({ content: 'That button is out of date. Open /setup again.', flags: require('discord.js').MessageFlags.Ephemeral }); return true; }
  if (!require('./featureAccess').setupAllowed(interaction, spot.page)) { await interaction.reply({ content: 'You need the **Manage Server** permission, or a bot manager role that allows this part of setup.', flags: require('discord.js').MessageFlags.Ephemeral }); return true; }
  const taken = guild.channels.cache.find(c => c.type === 0 && c.name === spot.name);
  const already = spot.multi ? chosenIn(interaction.message?.components, spot.picker).map(id => guild.channels.cache.get(id)).filter(Boolean) : [];
  await require('./channelStep').open(interaction, {
    feature: `spot:${spot.key}`, title: `The #${spot.name} channel`,
    intro: `${WHO[spot.access]}${taken ? `\n\n⚠️ A channel called #${spot.name} already exists (${taken}). You can rename the new one below, or go back and pick the one you have.` : ''}`,
    items: [{ key: spot.key, name: spot.name, kind: 'text', topic: spot.topic, locked: true }],
    overwrites: (g) => overwrites(g, spot, interaction.user),
    cancelled: async () => (await runPage(interaction, `setup:${spot.page}`, null)) || fallback('Cancelled. Nothing was made.'),
    onDone: async (i, created) => {
      const channel = guild.channels.cache.get(created[0]?.id);
      if (!channel) return fallback('The channel was made, but I can no longer see it.');
      if (spot.modalNext) {   // the page asks for the message in a pop-up, which cannot open from here: show the page and say what is next
        const page = await runPage(i, `setup:${spot.page}`, null);
        const first = page?.embeds?.[0];
        if (first?.setDescription) first.setDescription(`Made ${channel}. Pick it in the first list to write its message.${first.data?.description ? `\n\n${first.data.description}` : ''}`);
        return page || fallback(`Made ${channel}. Open the page again and pick it to write its message.`);
      }
      const shown = await runPage(i, spot.picker, [...already, channel]);
      return shown || fallback(`Made ${channel}. Open the page again to see it.`);
    },
  });
  return true;
}

module.exports = { SPOTS, PATTERNS, chosenIn, spotFor, spotForKey, overwrites, augment, handle, simulate, runPage };
