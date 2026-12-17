/**
 * Welcome and leave posts, the welcome message to the new member and the roles given on join.
 * Settings and placeholders: src/cards.js. Screens: src/setupWelcome.js.
 */

const { EmbedBuilder, AttachmentBuilder, GuildMemberFlags } = require('discord.js');
const { getGuildConfig } = require('./guildConfig');
const { selectOne } = require('./database');
const { generateCard, generateAnimatedCard } = require('./imageGenerator');
const cards = require('./cards');
const { log } = require('./logger');
const expiry = require('./expiry');

const BLUE = 0x5865F2, GREY = 0x747F8D;
const colourOf = (hex, fallback) => (/^#[0-9a-f]{6}$/i.test(hex || '') ? parseInt(hex.slice(1), 16) : fallback);

/**
 * A member's profile banner: `still` is a picture address (an animated banner gives its first frame) and `gif` is the animated one,
 * when they have one. Both are null when they have no banner (or Discord would not say).
 * The server profile banner comes first, then the main profile banner. Discord's member data often says "no banner" when it has simply
 * not looked, so the banner is asked for directly. A member who has left can only be checked with what the bot already knew.
 */
async function bannerOf(member, { left = false } = {}) {
  const user = member.user || member;
  const pick = (holder) => {
    const hash = holder?.banner;
    if (!hash) return null;
    const still = holder.bannerURL({ extension: 'png', size: 1024, forceStatic: true }) || null;
    return { still, gif: still && String(hash).startsWith('a_') ? holder.bannerURL({ extension: 'gif', size: 512 }) || null : null };
  };
  let found = pick(member.guild ? member : null);
  try {
    if (!found && !left && member.guild && typeof member.fetch === 'function') { const fresh = await member.fetch(true); found = pick(fresh); }
    if (!found) found = pick(user.banner ? user : await user.fetch(true));
  } catch (err) { log('WARN', 'Could not look up a member\'s profile banner', { err }); }
  return found || { still: null, gif: null };
}

// Drawing an animated card takes a second or two of real work, so only one at a time and a few a minute; any other join gets the still card.
const ANIMATED_PER_MINUTE = 4;
let animating = false;
const animatedAt = [];
function animatedAllowed(now = Date.now()) {
  while (animatedAt.length && now - animatedAt[0] > 60_000) animatedAt.shift();
  if (animating || animatedAt.length >= ANIMATED_PER_MINUTE) return false;
  animatedAt.push(now); animating = true;
  return true;
}

/**
 * The message for a welcome or leave post: { content, embeds, files, allowedMentions }.
 * `target` is a member (or a user, for the preview), `count` and `joinedMs` describe the moment.
 */
async function buildPost(guild, type, member, { count, joinedMs = null, returning = false, avatarUrl = null, mention = true, drawCard = true, look = null } = {}) {
  const ctx = cards.contextFor(member, { count, joinedMs, returning });
  const post = cards.compose(guild.id, type, ctx, look);
  const user = member.user || member;
  const avatar = avatarUrl || user.displayAvatarURL({ extension: 'png', size: 512 });
  const payload = { allowedMentions: mention ? { users: [member.id] } : { parse: [] } };
  if (post.text) payload.content = post.text;
  let extension = 'png';   // 'gif' when the card is animated

  if (post.card && drawCard) {
    const banner = post.image.banner ? await bannerOf(member, { left: type === 'leave' }) : { still: null, gif: null };
    let buffer = null;
    if (banner.gif && animatedAllowed()) {   // an animated banner makes an animated card, if it can be done
      try { buffer = await generateAnimatedCard(type, ctx.user, avatar, ctx.count, { ...post.image, bannerGifUrl: banner.gif }); extension = buffer ? 'gif' : 'png'; }
      catch (err) { log('WARN', 'Could not draw the animated welcome card, using a still one', { guild: guild.name, err }); }
      finally { animating = false; }
    }
    if (!buffer) buffer = await generateCard(type, ctx.user, avatar, ctx.count, { ...post.image, bannerUrl: banner.still });
    payload.files = [new AttachmentBuilder(buffer, { name: `${type}.${extension}` })];
  }
  if (post.embed) {
    const e = post.embed;
    const embed = new EmbedBuilder().setColor(colourOf(e.colour, type === 'leave' ? GREY : BLUE));
    if (e.title) embed.setTitle(e.title);
    if (e.description) embed.setDescription(e.description);
    if (e.footer) embed.setFooter({ text: e.footer });
    if (post.format === 'both' && post.card && drawCard) embed.setImage(`attachment://${type}.${extension}`);
    else if (e.avatar) embed.setThumbnail(avatar);
    payload.embeds = [embed];
  }
  return payload;
}

// Drawing a welcome picture costs real work (fetching the avatar, painting a card). In a raid, hundreds of people can arrive in a minute,
// so only the first few joins each minute get a picture; the rest still get the text, if the welcome has any.
const CARD_BURST = 8, BURST_MS = 60_000;
const recentJoins = new Map();   // guild id → [join times]
expiry.track('welcome.recentJoins', recentJoins, { stale: expiry.olderThan(5 * 60_000) });
function cardAllowed(guildId, now = Date.now()) {
  const list = (recentJoins.get(guildId) || []).filter(t => now - t < BURST_MS);
  list.push(now); recentJoins.set(guildId, list);
  return list.length <= CARD_BURST;
}

const hasContent = (p) => !!(p.content || p.files?.length || p.embeds?.length);

/** Has this person been in the server before? (From the join and leave history, which is kept 90 days.) */
async function isReturning(guildId, userId) {
  try { return !!await selectOne("SELECT 1 AS x FROM member_events WHERE guild_id = ? AND user_id = ? AND event = 'leave' LIMIT 1", [String(guildId), String(userId)]); }
  catch { return false; }
}

async function postTo(guild, channelId, payload, label) {
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased() || !hasContent(payload)) return;
  const sent = await channel.send(payload).then(() => true).catch(err => { log('WARN', `Failed to send the ${label} post`, { guild: guild.name, err }); return false; });
  if (sent) require('./botLog').note(guild, 'autoWelcome', { channelId: channel.id, title: `${label} post`, message: payload, fields: [{ name: 'Channel', value: `<#${channel.id}>` }] });
}

async function onJoin(member) {
  const { guild } = member;
  if (!require('./features').on('welcome', guild.id)) return;   // switched off by the bot owner (/owner > Features)
  const c = getGuildConfig(guild.id);

  if (c.welcomeChannelId && c.welcomeEnabled !== false) {
    try {
      const payload = await buildPost(guild, 'welcome', member, { returning: await isReturning(guild.id, member.id), drawCard: cardAllowed(guild.id) });
      await postTo(guild, c.welcomeChannelId, payload, 'welcome');
    } catch (err) { log('WARN', 'Failed to build the welcome post', { guild: guild.name, err }); }
  }

  if (member.user.bot) { await giveJoinRoles(member); return; }   // a bot gets no direct message, only the bot roles (if the server chose any)

  if (c.welcomeDm) {   // a short message to the new member, in their DMs
    try {
      const ctx = cards.contextFor(member);
      await member.send({ embeds: [new EmbedBuilder().setColor(BLUE).setAuthor({ name: guild.name, iconURL: guild.iconURL() || undefined })
        .setDescription(cards.fill(c.welcomeDmText || require('./messages').plain('welcome.dm', guild.id, { server: '{server}', user: '{user}' }) || cards.DM_DEFAULT, ctx).slice(0, 4000))], components: require('./serverButton').sentFrom(guild) });
    } catch { /* their DMs are closed */ }
  }

  await giveJoinRoles(member);
}

/** When a new member gets the join roles: at once, after they accept the rules (Discord's rules screening), after Discord's onboarding, or both. */
const WHEN = {
  join:       { label: 'Straight away', desc: 'The moment they join. This skips Discord\'s rules screening, so do not use it with that.' },
  rules:      { label: 'After they accept the rules', desc: 'Once they agree in Discord\'s rules screening (Safety Setup > DM and Spam Protection)' },
  onboarding: { label: 'After they finish Discord\'s onboarding', desc: 'Once they finish Discord\'s onboarding questions. Needs onboarding to be switched on in Server Settings' },
  both:       { label: 'After rules and Discord\'s onboarding', desc: 'Both of the above' },
  verified:   { label: 'After they pass verification', desc: 'Once they pass this server\'s verification. Needs Verification to be set up' },
};
const whenOf = (c) => (WHEN[c.welcomeRoleWhen] ? c.welcomeRoleWhen : 'join');

/** Has this member reached the point the server chose? `pending` is Discord's own "has not accepted the rules yet". */
function ready(member, when) {
  const rules = member.pending !== true;
  const onboarded = !!member.flags?.has?.(GuildMemberFlags.CompletedOnboarding);
  return when === 'rules' ? rules : when === 'onboarding' ? onboarded : when === 'both' ? rules && onboarded : true;
}

/** Roles every new member gets (and the bot roles for a new bot). All the rules are in src/autoRoles.js. */
async function giveJoinRoles(member, trigger = 'join') {
  await require('./autoRoles').apply(member, trigger).catch(err => log('WARN', 'Could not give the join roles', { guild: member.guild?.name, err }));
}

async function onLeave(member) {
  const { guild } = member;
  if (!require('./features').on('welcome', guild.id)) return;
  const c = getGuildConfig(guild.id);
  const channelId = c.leaveChannelId || c.welcomeChannelId;
  if (!channelId || c.leaveEnabled === false) return;
  try {
    const joinedMs = member.joinedTimestamp ? Date.now() - member.joinedTimestamp : null;
    const payload = await buildPost(guild, 'leave', member, { joinedMs, mention: false });
    await postTo(guild, channelId, payload, 'leave');
  } catch (err) { log('WARN', 'Failed to build the leave post', { guild: guild.name, err }); }
}

/** A member changed: if they just accepted the rules or finished onboarding, they may be due their join roles. Only members who joined in the last two weeks. */
async function onMemberUpdate(before, after) {
  if (after.user?.bot || !after.guild) return;
  const c = getGuildConfig(after.guild.id);
  if (!(c.welcomeRoleIds || []).length || ['join', 'verified'].includes(whenOf(c)) || !require('./features').on('welcome', after.guild.id)) return;
  const changed = before.partial || before.pending !== after.pending || (before.flags?.bitfield ?? 0) !== (after.flags?.bitfield ?? 0);
  if (!changed || !after.joinedTimestamp || Date.now() - after.joinedTimestamp > 14 * 86_400_000) return;
  await giveJoinRoles(after, 'update');
}

module.exports = { animatedAllowed, buildPost, onJoin, onLeave, onMemberUpdate, giveJoinRoles, WHEN, whenOf, ready, isReturning, hasContent, cardAllowed, CARD_BURST };
