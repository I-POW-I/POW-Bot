/**
 * /setup > Feeds
 *
 * Follow a subreddit, an RSS or Atom feed, or a YouTube channel's videos or Shorts, and have new posts
 * land in a channel. The page has two parts: the add form (what to follow, where, who to ping) and a
 * page for each feed already followed (channel, ping, style, word filters, pause, test post, remove).
 *
 * customIds: setup:feeds[:<action>[:<feed id>]]
 */

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType,
} = require('discord.js');

const kit = require('./setupKit');
const feeds = require('./feeds');
const sources = require('./feeds/sources');
const { audit } = require('./diagnostics');
const { log } = require('./logger');

const { BLUE, chan, role, noteBad, noteGood, backButton, channelSelect, roleSelect, missingIn, respond, screen, bar } = kit;

kit.helpFor('feeds', 'Follow a subreddit, a YouTube channel or any RSS feed and have new posts appear in a channel. Pick what to follow, enter the source, pick the channel and an optional role to ping, then press Add feed.\n\nOnly posts made after you add a feed are sent. Manage feeds lets you pause, edit the keyword filters or remove one. Each server has a limit on how many feeds it can follow.');
const { KINDS, KIND_KEYS } = sources;
const FEED_CHANNELS = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

const PAGES = ['feeds'];
const owns = (page) => PAGES.includes(page);

const drafts = new Map();
const DRAFT_TTL = 20 * 60_000;
function draftOf(guildId, userId) {
  const now = Date.now();
  for (const [k, v] of drafts) if (v.expires < now) drafts.delete(k);
  const key = `${guildId}:${userId}`;
  let d = drafts.get(key);
  if (!d) { d = {}; drafts.set(key, d); }
  d.expires = now + DRAFT_TTL;
  return d;
}

const button = (id, label, style = ButtonStyle.Secondary, disabled = false) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const row = (...parts) => new ActionRowBuilder().addComponents(...parts.filter(Boolean));
const when = (ms) => (ms ? `<t:${Math.floor(Number(ms) / 1000)}:R>` : 'not yet');
const wordsText = (text) => feeds.words(text).join(', ');

function state(sub) {
  if (sub.enabled) return sub.error ? `Working, but the last check failed: ${sub.error}` : 'Working';
  return `Paused${sub.error ? `: ${sub.error}` : ''}`;
}

/** Why feeds are not running here, in words. The bot owner is also told where to change it. */
function offReason(guild, user) {
  const g = require('./globalConfig'), where = user && require('./permissions').isOwner(user.id) ? ' (Bot owner: `/owner` > Features > Feeds.)' : '';
  if (g.get().features?.feeds === false) return `Feeds are switched off for the whole bot by the bot owner.${where}`;
  if (g.isLocked(guild.id, 'feeds')) return `Feeds are locked off for this server by the bot owner.${where}`;
  return `Feeds are in beta and this server is not one of the servers let in yet.${where}`;
}

async function viewFeeds(guild, user, note) {
  const d = draftOf(guild.id, user.id);
  const subs = await feeds.all(guild.id);
  const cap = require('./limits').of(guild.id, 'feeds');
  const off = !require('./globalConfig').featureEnabled('feeds', guild.id);
  const lines = subs.slice(0, 10).map(s => `${s.enabled ? '' : '⏸️ '}**${s.label || s.target}** (${KINDS[s.kind]?.short || s.kind}) → ${chan(s.channel_id)}${s.role_id ? ` · ${role(s.role_id)}` : ''}`);
  const ready = !!(d.kind && d.resolved && d.channelId);

  const embed = screen({
    section: 'Feeds', title: 'Feeds', state: off ? 'locked' : (subs.length ? 'on' : 'off'),
    note: [note, off ? `${offReason(guild, user)} Nothing is being posted.` : null].filter(Boolean).join('\n\n') || null,
    intro: 'Posts from Reddit, YouTube and RSS feeds in a channel. Only posts made after you add one are sent. Nothing old is posted.',
    fields: [
      ['Following', `${lines.length ? lines.join('\n').slice(0, 850) + (subs.length > 10 ? `\n…and ${subs.length - 10} more` : '') : 'Nothing yet'}\n${subs.length} of ${cap} feeds used`],
      ['1. What to follow', d.kind ? KINDS[d.kind].label : 'Not chosen'],
      [`2. ${d.kind ? KINDS[d.kind].hint : 'Source'}`, d.resolved ? d.resolved.label : 'Not entered'],
      ['3. Channel', chan(d.channelId)],
      ['4. Role to ping (optional)', d.roleId ? role(d.roleId) : 'None'],
    ],
  });

  return {
    embeds: [embed],
    components: [
      row(new StringSelectMenuBuilder().setCustomId('setup:feeds:kind').setPlaceholder('1. What do you want to follow?')
        .addOptions(KIND_KEYS.map(k => ({ label: KINDS[k].label, value: k, description: KINDS[k].hint, default: d.kind === k })))),
      channelSelect('setup:feeds:ch', '3. Channel for the posts…', d.channelId, FEED_CHANNELS),
      roleSelect('setup:feeds:role', '4. Role to ping (optional)', d.roleId, true),
      row(button('setup:feeds:src', d.kind ? `2. Enter ${KINDS[d.kind].short === 'RSS' ? 'feed address' : KINDS[d.kind].short === 'Reddit' ? 'subreddit' : 'channel'}` : '2. Enter source', ButtonStyle.Secondary, !d.kind),
        button('setup:feeds:add', 'Add feed', ButtonStyle.Primary, !ready),
        button('setup:feeds:manage', 'Manage feeds', ButtonStyle.Secondary, subs.length === 0)),
      bar({ help: 'feeds' }),
    ],
  };
}

function sourceModal(kind) {
  const k = KINDS[kind];
  return new ModalBuilder().setCustomId('setup:feeds:srcmodal').setTitle(k.label).addComponents(row(
    new TextInputBuilder().setCustomId('q').setLabel(kind === 'reddit' ? 'Subreddit' : kind === 'rss' ? 'Feed address' : 'YouTube channel')
      .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(300)
      .setPlaceholder(kind === 'reddit' ? 'r/pcgaming or a reddit.com link' : kind === 'rss' ? 'https://example.com/feed.xml' : '@name or a youtube.com channel link')));
}

async function viewList(guild) {
  const subs = (await feeds.all(guild.id)).slice(0, 25);
  const menu = new StringSelectMenuBuilder().setCustomId('setup:feeds:pick').setPlaceholder('Pick a feed to change…')
    .addOptions(subs.map(s => ({ label: String(s.label || s.target).slice(0, 100), value: String(s.id), description: `${KINDS[s.kind]?.short || s.kind} · ${s.enabled ? '#' + (guild.channels.cache.get(s.channel_id)?.name || 'deleted-channel') : 'paused'}` })));
  return {
    embeds: [new EmbedBuilder().setColor(BLUE).setTitle('Manage feeds').setDescription(subs.length ? 'Pick a feed to change where it posts, who it pings, how it looks, which words it needs or skips, or to remove it.' : 'No feeds yet.')],
    components: subs.length ? [row(menu), row(backButton('feeds'))] : [row(backButton('feeds'))],
  };
}

function viewOne(guild, sub, note) {
  const kind = KINDS[sub.kind] || { label: sub.kind, short: sub.kind };
  const inc = wordsText(sub.include_words), exc = wordsText(sub.exclude_words);
  return {
    embeds: [new EmbedBuilder().setColor(kind.colour || BLUE).setTitle(sub.label || sub.target).setDescription([
      note,
      `Type: ${kind.label}`,
      `Channel: ${chan(sub.channel_id)}`,
      `Ping: ${sub.role_id ? role(sub.role_id) : '*none*'}`,
      `Format: ${sub.style === 'link' ? 'a plain link (Discord shows its own preview)' : 'an embed with the title, text and picture'}`,
      `Only posts with: ${inc || '*any*'}`,
      `Skip posts with: ${exc || '*nothing*'}`,
      `Status: ${state(sub)}`,
      `Last checked ${when(sub.last_checked)} · last post ${when(sub.last_posted)}`,
    ].filter(Boolean).join('\n'))],
    components: [
      channelSelect(`setup:feeds:och:${sub.id}`, 'Move this feed to another channel…', sub.channel_id, FEED_CHANNELS),
      roleSelect(`setup:feeds:orole:${sub.id}`, 'Role to ping (deselect for none)', sub.role_id, true),
      row(
        button(`setup:feeds:ostyle:${sub.id}`, sub.style === 'link' ? 'Format: link' : 'Format: embed'),
        button(`setup:feeds:ofilter:${sub.id}`, 'Word filters…'),
        sub.enabled ? button(`setup:feeds:opause:${sub.id}`, 'Pause') : button(`setup:feeds:oresume:${sub.id}`, 'Resume', ButtonStyle.Success),
        button(`setup:feeds:otest:${sub.id}`, 'Send latest as a test', ButtonStyle.Primary),
      ),
      row(button(`setup:feeds:orm:${sub.id}`, 'Remove feed', ButtonStyle.Danger), backButton('feeds:manage', 'Back to the list')),
    ],
  };
}

function filterModal(sub) {
  const input = (id, label, value) => row(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Paragraph)
    .setRequired(false).setMaxLength(600).setValue(wordsText(value)).setPlaceholder('words or phrases, separated by commas'));
  return new ModalBuilder().setCustomId(`setup:feeds:filtermodal:${sub.id}`).setTitle('Word filters').addComponents(
    input('inc', 'Only post if the title or text has one of…', sub.include_words),
    input('exc', 'Never post if the title or text has…', sub.exclude_words));
}

async function addFeed(guild, by, d) {
  const fail = (text) => ({ ok: false, text });
  const channel = guild.channels.cache.get(d.channelId);
  if (!channel) return fail('The channel no longer exists. Pick it again.');
  const missing = missingIn(channel, guild);
  if (missing.length) return fail(`I can't post in ${channel}: missing **${missing.join(', ')}**.`);
  if (d.resolved.nsfw && !channel.nsfw) return fail(`**${d.resolved.label}** is marked 18+ on Reddit, so it can only go to an age-restricted channel. Pick one, or turn on the age restriction in that channel's settings.`);
  const res = await feeds.add({ guild, by, resolved: d.resolved, channelId: channel.id, roleId: d.roleId || null });
  if (!res.ok) return res;
  audit({ action: 'Feed added', actor: by, guild, details: `${res.sub.label} (${KINDS[res.sub.kind].label}) → #${channel.name}` });
  return { ok: true, sub: res.sub, text: `Now following **${res.sub.label}** in ${channel}${d.roleId ? `, pinging ${role(d.roleId)}` : ''}.${res.latest ? ` Latest right now: *${res.latest.title}*. Only newer posts will be sent.` : ' Only posts made from now on will be sent.'}` };
}

async function handle(interaction, { guild, by, action, arg, client }) {
  const d = draftOf(guild.id, by.id);
  const show = async (note) => respond(interaction, await viewFeeds(guild, by, note));
  const showOne = (sub, note) => respond(interaction, viewOne(guild, sub, note));
  const gone = async () => respond(interaction, { ...await viewList(guild), content: 'That feed no longer exists.' });

  if (!action) return await show();
  if (action === 'kind') {
    const v = interaction.values[0];
    if (KINDS[v] && d.kind !== v) { d.kind = v; d.resolved = null; }
    return await show();
  }
  if (action === 'ch') {
    const channel = interaction.channels.first();
    if (!channel) return await show(noteBad('I could not find that channel.'));
    const missing = missingIn(channel, guild);
    if (missing.length) return await show(noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    d.channelId = channel.id; return await show();
  }
  if (action === 'role') { d.roleId = interaction.roles.first()?.id || null; return await show(); }
  if (action === 'src') {
    if (!d.kind) return await show(noteBad('Pick what to follow first.'));
    return interaction.showModal(sourceModal(d.kind));
  }
  if (action === 'srcmodal') {
    await interaction.deferUpdate();
    if (!d.kind) return await show(noteBad('Pick what to follow first.'));
    try {
      d.resolved = await sources.resolve(d.kind, interaction.fields.getTextInputValue('q'));
      return await show(noteGood(`Found **${d.resolved.label}**.${d.resolved.note ? ' ' + d.resolved.note : ''}${d.resolved.nsfw ? ' It is marked 18+, so it needs an age-restricted channel.' : ''}`));
    } catch (err) {
      d.resolved = null;
      if (!(err instanceof sources.FeedError)) log('WARN', 'Feed lookup failed', { tag: 'FEEDS', err });
      return await show(noteBad(err instanceof sources.FeedError ? err.message : 'I could not check that just now. Try again in a moment.'));
    }
  }
  if (action === 'add') {
    await interaction.deferUpdate();
    if (!d.kind || !d.resolved || !d.channelId) return await show(noteBad('Choose a type, enter the source and pick a channel first.'));
    const res = await addFeed(guild, by, d);
    if (res.ok) { d.resolved = null; return showOne(res.sub, noteGood(res.text)); }
    return await show(noteBad(res.text));
  }
  if (action === 'manage') return respond(interaction, await viewList(guild));
  if (action === 'pick') { const s = await feeds.one(interaction.values[0], guild.id); return s ? showOne(s) : await gone(); }

  // Controls for one feed (arg = its id)
  const sub = await feeds.one(arg, guild.id);
  if (!sub) return await gone();
  const name = sub.label || sub.target;
  if (action === 'och') {
    const channel = interaction.channels.first(), missing = missingIn(channel, guild);
    if (missing.length) return showOne(sub, noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`));
    if (sub.kind === 'reddit' && !channel.nsfw) {
      // a subreddit's 18+ mark can change, so look again before moving it somewhere that is not age-restricted
      await interaction.deferUpdate();
      const adult = await sources.resolve('reddit', sub.target).then(r => r.nsfw, () => null);
      if (adult !== false) return showOne(sub, noteBad(adult ? `**${name}** is marked 18+, so it needs an age-restricted channel.` : 'I could not check whether that subreddit is 18+ just now, so I did not move it. Try again in a moment.'));
    }
    await feeds.update(sub.id, { channel_id: channel.id });
    if (!sub.enabled && sub.error) await feeds.resume(sub.id);   // a feed that stopped because of its channel starts again once it has a new one
    audit({ action: 'Feed moved', actor: by, guild, details: `${name} → #${channel.name}` });
    return showOne(await feeds.one(sub.id), noteGood(`Now posts in ${channel}.`));
  }
  if (action === 'orole') {
    const r = interaction.roles.first();
    await feeds.update(sub.id, { role_id: r?.id || null });
    audit({ action: 'Feed ping changed', actor: by, guild, details: `${name} → ${r ? '@' + r.name : 'no ping'}` });
    return showOne({ ...sub, role_id: r?.id || null }, noteGood(r ? `Now pings ${r}.` : 'No longer pings a role.'));
  }
  if (action === 'ostyle') {
    const style = sub.style === 'link' ? 'card' : 'link';
    await feeds.update(sub.id, { style });
    return showOne({ ...sub, style }, noteGood(style === 'link' ? 'Posts are now a plain link.' : 'Posts are now an embed.'));
  }
  if (action === 'ofilter') return interaction.showModal(filterModal(sub));
  if (action === 'filtermodal') {
    const inc = feeds.words(interaction.fields.getTextInputValue('inc')).join(', ') || null;
    const exc = feeds.words(interaction.fields.getTextInputValue('exc')).join(', ') || null;
    await feeds.update(sub.id, { include_words: inc, exclude_words: exc });
    audit({ action: 'Feed filters changed', actor: by, guild, details: name });
    return showOne({ ...sub, include_words: inc, exclude_words: exc }, noteGood('Filters saved. They apply to posts from now on.'));
  }
  if (action === 'opause') { await feeds.update(sub.id, { enabled: 0 }); audit({ action: 'Feed paused', actor: by, guild, details: name }); return showOne({ ...sub, enabled: 0 }, noteGood('Paused. Nothing is posted until you resume it.')); }
  if (action === 'oresume') {
    await feeds.resume(sub.id);
    audit({ action: 'Feed resumed', actor: by, guild, details: name });
    return showOne(await feeds.one(sub.id), noteGood('Back on. It will be checked in the next round.'));
  }
  if (action === 'orm') {
    await feeds.remove(sub.id);
    audit({ action: 'Feed removed', actor: by, guild, details: name });
    return respond(interaction, { ...await viewList(guild), content: `Stopped following **${name}**.` });
  }
  if (action === 'otest') {
    await interaction.deferUpdate();
    try {
      const item = await feeds.sendLatest(client || interaction.client, { ...sub, role_id: null });
      const off = !require('./globalConfig').featureEnabled('feeds', guild.id);
      return showOne(sub, noteGood(`Posted the latest one (*${item.title}*) in ${chan(sub.channel_id)}. A test never pings the role.${off ? `\n⚠️ A test works even while feeds are off here, but new posts will not be sent. ${offReason(guild, by)}` : ''}`));
    } catch (err) {
      return showOne(sub, noteBad(`The test did not work: ${err.message}`));
    }
  }
  return false;
}

const VIEWS = { feeds: async (guild, user, note) => await viewFeeds(guild, user, note) };

module.exports = { PAGES, owns, handle, VIEWS, _drafts: drafts, _viewOne: viewOne, _viewList: viewList };
