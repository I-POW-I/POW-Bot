/**
 * Server events: Discord's own scheduled events (voice, stage or somewhere else), made with /event.
 * People press Interested on the event (that is the RSVP). The bot can remind them before the start and make the next
 * one when a repeating event is over. Plans are kept in the server config: eventPlans: { [eventId]: { ... } } (up to 10).
 */

const { GuildScheduledEventEntityType: T, GuildScheduledEventPrivacyLevel: Privacy, GuildScheduledEventStatus: S } = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { log } = require('./logger');

const MAX = 10, REPEATS = { none: 'Does not repeat', daily: 'Every day', weekly: 'Every week', monthly: 'Every month' };
const TYPES = { voice: T.Voice, stage: T.StageInstance, external: T.External };
const plans = (guildId) => getGuildConfig(guildId).eventPlans || {};
const savePlans = (guildId, p) => setGuildConfig(guildId, { eventPlans: p });
const settings = (guildId) => { const c = getGuildConfig(guildId); return { channelId: c.eventsChannelId || null }; };

/** The start of the next occurrence of a repeating event. */
function shift(startMs, repeat) {
  const d = new Date(startMs);
  if (repeat === 'daily') d.setUTCDate(d.getUTCDate() + 1); else if (repeat === 'weekly') d.setUTCDate(d.getUTCDate() + 7); else if (repeat === 'monthly') d.setUTCMonth(d.getUTCMonth() + 1);
  return d.getTime();
}

async function create(guild, o) {
  const cap = require('./limits').of(guild.id, 'plannedEvents');
  if (Object.keys(plans(guild.id)).length >= cap) throw new Error(`There are already ${cap} planned events.`);
  const type = TYPES[o.type]; if (!type) throw new Error('Pick voice, stage or external.');
  if (o.startMs < Date.now() + 60_000) throw new Error('The start has to be at least a minute from now.');
  const payload = { name: o.name.slice(0, 100), description: (o.description || '').slice(0, 1000) || undefined, scheduledStartTime: new Date(o.startMs), scheduledEndTime: o.type === 'external' || o.durationMs ? new Date(o.startMs + (o.durationMs || 3_600_000)) : undefined, privacyLevel: Privacy.GuildOnly, entityType: type, reason: 'Created with /event' };
  if (o.type === 'external') payload.entityMetadata = { location: (o.location || 'See the description').slice(0, 100) }; else payload.channel = o.channelId;
  const ev = await guild.scheduledEvents.create(payload);
  savePlans(guild.id, { ...plans(guild.id), [ev.id]: { repeat: o.repeat || 'none', remind: o.remind || 0, reminded: false, name: o.name, description: o.description || '', type: o.type, channelId: o.channelId || null, location: o.location || null, durationMs: o.durationMs || null, startMs: o.startMs } });
  return ev;
}
function forget(guildId, eventId) { const p = { ...plans(guildId) }; delete p[eventId]; savePlans(guildId, p); }

async function remind(guild, ev, plan) {
  const id = settings(guild.id).channelId, ch = id ? await guild.channels.fetch(id).catch(() => null) : null;
  if (!ch?.isTextBased()) return false;
  const subs = await ev.fetchSubscribers({ limit: 25 }).catch(() => null), users = subs ? [...subs.values()].map(s => s.user.id) : [];
  await ch.send({ content: require('./messages').plain('event.reminder', guild.id, { name: ev.name, time: `<t:${Math.floor(ev.scheduledStartTimestamp / 1000)}:R>`, people: users.map(u => `<@${u}>`).join(' '), link: ev.url }), allowedMentions: { users } }).catch(() => {});
  return true;
}

async function tick(client, now = Date.now()) {
  let n = 0;
  for (const guild of client.guilds.cache.values()) {
    for (const [id, plan] of Object.entries(plans(guild.id))) {
      try {
        const ev = await guild.scheduledEvents.fetch(id).catch(err => (err?.code === 10070 ? null : Promise.reject(err)));   // only "that event no longer exists" forgets the plan: a slow or failed answer from Discord must not end a repeating event
        if (!ev || ev.status === S.Canceled) { forget(guild.id, id); continue; }
        if (ev.status === S.Scheduled && plan.remind && !plan.reminded && ev.scheduledStartTimestamp - now <= plan.remind * 60_000 && ev.scheduledStartTimestamp > now) {
          await remind(guild, ev, plan); savePlans(guild.id, { ...plans(guild.id), [id]: { ...plan, reminded: true } }); n++;
        }
        if (ev.status === S.Completed) {
          forget(guild.id, id);
          if (plan.repeat !== 'none') { let next = shift(plan.startMs, plan.repeat); while (next < now + 60_000) next = shift(next, plan.repeat); await create(guild, { ...plan, startMs: next }); n++; }
        }
      } catch (err) { log('WARN', 'Event check failed', { guild: guild.name, err }); }
    }
  }
  return n;
}
let timer = null;
const start = (client) => { if (timer) return; timer = setInterval(() => tick(client).catch(() => {}), 60_000); timer.unref?.(); };

module.exports = { MAX, REPEATS, TYPES, plans, settings, shift, create, forget, remind, tick, start };
