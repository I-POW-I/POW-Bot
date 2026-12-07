/**
 * /stats: one private panel for everything a member can look at: their card, another member's card, busy times, the weekly recap
 * and Wrapped. The same things the live voice panel has, for servers that have no panel or for people who would rather type a command.
 *
 * The server chooses where it works (/setup > Stats command):
 *   anywhere   the panel opens in any channel and every answer is private to whoever asked
 *   channel    it only works in the chosen channel, and each answer asks "Just me" or "Post for everyone" first
 *
 * Buttons: pnl:stats:<what> · pnl:stats:pick (the member picker) · pnl:stats:run:<what>.<me|all> · pnl:stats:cancel
 * Opened by commands/stats.js and answered by src/commandPanels.js. Nothing here saves anything.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, UserSelectMenuBuilder, MessageFlags } = require('discord.js');
const { getGuildConfig } = require('./guildConfig');
const { log } = require('./logger');

const eph = [MessageFlags.Ephemeral], BLUE = 0x5865F2;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
const screen = (title, description) => new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Voice stats' }).setTitle(title).setDescription(description);

/** What the panel can show. `lookup` asks for a member first. */
const THINGS = { card: 'My card', lookup: 'Look up a member', busy: 'Busy times', recap: 'Weekly recap', mywrapped: 'My Wrapped', swrapped: 'Server Wrapped' };

/** The feature the owner has switched off for this server that this item belongs to, or null when it may run. */
function offFeature(guildId, what) {
  const features = require('./features'), key = features.forStat(String(what).split('-')[0]);
  return key && !features.on(key, guildId) ? key : null;
}

/** Where /stats works in a server: { mode: 'anywhere' | 'channel', channelId }. */
function settings(guildId) {
  const s = getGuildConfig(guildId).statsCmd || {};
  return { mode: s.mode === 'channel' && s.channelId ? 'channel' : 'anywhere', channelId: s.channelId || null };
}

/** The line that says use the other channel, or null when this channel is fine. */
function wrongChannel(i) {
  const s = settings(i.guildId);
  return s.mode === 'channel' && i.channelId !== s.channelId ? `Use **/stats** in <#${s.channelId}>.` : null;
}

/** The message for one thing. `how` = 'all' leaves out anything personal to the person asking. */
async function viewFor(i, what, how = 'me', targetId = null) {
  const statusUpdater = require('./statusUpdater'), wrapped = require('./wrapped');
  const { guild, member } = i;
  switch (what) {
    case 'card': return { embeds: [await statusUpdater.buildMemberEmbed(member, guild, 'My card')], showpiece: true };
    case 'lookup': {
      const target = await guild.members.fetch(targetId).catch(() => null);
      return target ? { embeds: [await statusUpdater.buildMemberEmbed(target, guild, 'Member')], showpiece: true } : null;
    }
    case 'busy': return wrapped.busyTimes(guild);
    case 'recap': return wrapped.weeklyRecap(guild, how === 'me' ? i.user.id : null);
    case 'mywrapped': return wrapped.memberWrapped(guild, member);
    case 'swrapped': return wrapped.serverWrapped(guild);
  }
  return null;
}

/** Answer privately. A card or recap can be several messages, so the first one replaces whatever the button left and the rest follow. */
async function sendPrivate(i, view) {
  const list = require('./wrapped').parts(view).map(p => ({ content: null, components: [], ...p }));
  await i.editReply(list[0]);
  for (const p of list.slice(1)) await i.followUp({ ...p, flags: eph });
}

const stats = {
  async view(i, d, note) {
    const wrong = wrongChannel(i);
    if (wrong) return { content: wrong };
    const s = settings(i.guildId), off = (what) => !!offFeature(i.guildId, what);
    const embed = screen('Voice stats', [note, s.mode === 'channel'
      ? 'Pick what you want to see. Then you choose whether to keep it to yourself or post it here for everyone.'
      : 'Pick what you want to see. Only you see the answer.'].filter(Boolean).join('\n\n'));
    return {
      embeds: [embed],
      components: [
        row(button('pnl:stats:card', THINGS.card, ButtonStyle.Primary, off('card')), button('pnl:stats:lookup', THINGS.lookup, ButtonStyle.Primary, off('lookup')), button('pnl:stats:busy', THINGS.busy, ButtonStyle.Secondary, off('busy'))),
        row(button('pnl:stats:recap', THINGS.recap, ButtonStyle.Secondary, off('recap')), button('pnl:stats:mywrapped', THINGS.mywrapped, ButtonStyle.Secondary, off('mywrapped')), button('pnl:stats:swrapped', THINGS.swrapped, ButtonStyle.Secondary, off('swrapped'))),
      ],
    };
  },

  async handle(i, action, arg) {
    const wrong = wrongChannel(i);
    if (wrong) { await i.reply({ content: wrong, flags: eph }); return true; }
    const s = settings(i.guildId);

    if (action === 'cancel') { await i.update({ content: 'Cancelled.', embeds: [], components: [] }); return true; }

    // something the bot owner has switched off for this server
    const asked = action === 'run' ? String(arg || '').split('.')[0] : action === 'pick' ? 'lookup' : action;
    const blocked = THINGS[String(asked).split('-')[0]] ? offFeature(i.guildId, asked) : null;
    if (blocked) {
      const features = require('./features');
      await i.reply({ ...features.offReply(blocked, i.guildId, i.guild.name), flags: eph });
      return true;
    }

    // the member picker, opened by the lookup button
    if (action === 'lookup' && i.isButton()) {
      await i.reply({ embeds: [screen('Look up a member', 'Pick a member to see their card.')], components: [row(new UserSelectMenuBuilder().setCustomId('pnl:stats:pick').setPlaceholder('Select a member…'))], flags: eph });
      return true;
    }
    if (action === 'pick' && i.isUserSelectMenu()) {
      const user = i.users.first();
      if (!user) { await i.update({ content: 'I could not find that member.', embeds: [], components: [] }); return true; }
      if (s.mode === 'channel') { await i.update(this.ask(`lookup-${user.id}`)); return true; }
      await i.deferUpdate();
      return this.run(i, 'lookup', 'me', user.id);
    }

    if (action === 'run') {   // the answer to "Just me or everyone?"
      const [what, how] = String(arg || '').split('.');
      const [thing, targetId] = what.split('-');
      if (!THINGS[thing] || !['me', 'all'].includes(how)) { await i.update({ content: 'That button is no longer available. Use /stats again.', embeds: [], components: [] }); return true; }
      await i.deferUpdate();
      return this.run(i, thing, how, targetId || null);
    }

    if (THINGS[action] && action !== 'lookup' && i.isButton()) {
      if (s.mode === 'channel') { await i.reply({ ...this.ask(action), flags: eph }); return true; }
      await i.deferReply({ flags: eph });
      return this.run(i, action, 'me');
    }
    return false;
  },

  /** "Just me or everyone?", for a server that only lets /stats work in one channel. */
  ask(what) {
    return {
      content: null,
      embeds: [screen('Show this to everyone?', 'Keep it to yourself, or post it in this channel for everyone to see.')],
      components: [row(button(`pnl:stats:run:${what}.me`, 'Just me'), button(`pnl:stats:run:${what}.all`, 'Post for everyone', ButtonStyle.Primary), button('pnl:stats:cancel', 'Cancel'))],
    };
  },

  /** Make the answer and send it where it was asked to go. The reply is already deferred. */
  async run(i, what, how, targetId = null) {
    try {
      const view = await viewFor(i, what, how, targetId);
      if (!view) { await i.editReply({ content: 'I could not find that member.', embeds: [], components: [] }); return true; }
      if (how === 'all') {
        const channel = i.channel, me = i.guild.members.me, p = channel?.permissionsFor?.(me);
        const missing = ['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles'].filter(x => !p?.has(x));
        if (!channel?.isTextBased() || missing.length) { await i.editReply({ content: `I cannot post here. I am missing: ${missing.join(', ') || 'access to this channel'}.`, embeds: [], components: [] }); return true; }
        await require('./wrapped').post(channel, view);
        await i.editReply({ content: 'Posted.', embeds: [], components: [] });
        return true;
      }
      await sendPrivate(i, view);
    } catch (err) {
      log('WARN', 'Stats panel failed', { tag: 'STATS', what, err });
      await i.editReply({ content: 'Something went wrong with that. Try again in a moment.', embeds: [], components: [] }).catch(() => {});
    }
    return true;
  },
};

module.exports = Object.assign(stats, { settings, THINGS });
