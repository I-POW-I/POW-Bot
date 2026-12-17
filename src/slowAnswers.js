/**
 * Slow answers.
 *
 * Discord gives a bot 3 seconds to answer a button, menu or command. After that the person sees "This interaction failed".
 * This module does two things, and changes nothing for a click that is answered in time:
 *
 *   1. Tells the log what happened. A click that reached the bot late, or took long to answer, is logged with both times, so
 *      "the bot was frozen" can be told apart from "the bot was waiting for the database or for Discord".
 *   2. For the /setup and /owner pages, a click that has not been answered after 2 seconds is acknowledged for the handler
 *      (Discord then shows it as loading and allows 15 minutes). The handler carries on and its answer replaces the page as
 *      usual. A form (showModal) cannot be opened after that, so it ends the same way it did before: quietly, as too slow.
 */
const { MessageFlags, MessageFlagsBitField } = require('discord.js');
const { monitorEventLoopDelay } = require('perf_hooks');
const { log } = require('./logger');

// How long the bot itself was frozen lately (its code busy and not answering). Cleared every 10 seconds, so a slow answer
// is logged with the worst freeze of the last 10 to 20 seconds; with "reachedBotAfter" that tells a frozen bot from a waiting one.
let freeze = null, freezeSince = 0;
function recentFreezeMs() {
  try {
    if (!freeze) { freeze = monitorEventLoopDelay({ resolution: 20 }); freeze.enable(); freezeSince = Date.now(); }
    const worst = Math.max(0, Math.round(freeze.max / 1e6 - 20));      // the monitor's own 20 ms tick is not a freeze
    if (Date.now() - freezeSince > 10_000) { freeze.reset(); freezeSince = Date.now(); }
    return worst;
  } catch { return null; }
}
recentFreezeMs();
setInterval(recentFreezeMs, 10_000).unref();   // so "lately" really is the last 10 to 20 seconds, not everything since the last slow answer was written

// What is being answered right now, and how long each kind of command or button takes (since the last restart).
// The freeze log reads the first to say what the bot was in the middle of; Health shows the second as "slowest".
const inFlight = new Set();
const timings = new Map();       // key -> { n, sum, max }
const MAX_KEYS = 200;
const AREA_SEGMENTS = 2;
function keyOf(interaction) {
  try {
    if (interaction.isChatInputCommand?.()) return `/${interaction.commandName}`;
    if (interaction.isAutocomplete?.()) return null;
    const id = String(interaction.customId || '');
    if (!id) return null;
    return `${interaction.isModalSubmit?.() ? 'form' : 'click'} ${id.split(':').slice(0, AREA_SEGMENTS).filter(p => !/\d{8,}/.test(p)).join(':')}`;
  } catch { return null; }
}
function addTiming(key, ms) {
  if (!key) return;
  let t = timings.get(key);
  if (!t) { if (timings.size >= MAX_KEYS) return; t = { n: 0, sum: 0, max: 0 }; timings.set(key, t); }
  t.n++; t.sum += ms; t.max = Math.max(t.max, ms);
}
/** What is being answered right now: [{ what, ms }]. */
const answering = (now = Date.now()) => [...inFlight].map(t => ({ what: t.key, ms: now - t.started }));
/** The slowest kinds of command and button by average time, with at least `min` answers each. */
const slowest = (limit = 5, min = 3) => [...timings].filter(([, t]) => t.n >= min).map(([what, t]) => ({ what, n: t.n, avg: Math.round(t.sum / t.n), max: t.max })).sort((a, b) => b.avg - a.avg).slice(0, limit);

const SLOW_MS = 1500;          // logged when a click reaches the bot later than this (little of Discord's 3 seconds is left)
const TOO_LATE_MS = 2900;       // the first answer reached Discord after this long: the person sees "This interaction failed"
const SLOW_HANDLE_MS = 3000;   // or takes longer than this to answer; pictures sent to Discord alone can take 2 seconds, so less is normal
const REPEAT_MS = 10 * 60_000; // the same button or menu is written once per this long, with a count of the ones left out
const lastWarn = new Map();
/** Is this the first slow answer of its kind in a while? Returns how many were left out since the last line, or null when this one is left out too. */
function warnNow(label, now = Date.now()) {
  const w = lastWarn.get(label);
  if (w && now - w.at < REPEAT_MS) { w.skipped++; return null; }
  if (!w && lastWarn.size >= 200) lastWarn.delete(lastWarn.keys().next().value);
  lastWarn.set(label, { at: now, skipped: 0 });
  return w ? w.skipped : 0;
}
const ACK_AFTER_MS = 2000;     // a /setup or /owner click still unanswered after this is acknowledged
const GUARDED = /^(setup|owner):/;

/** Edits cannot be private: drop that flag, keep the rest (a container message needs its flag). */
function forEdit(options) {
  if (!options || options.flags === undefined || options.flags === null) return options;
  try { return { ...options, flags: MessageFlagsBitField.resolve(options.flags) & ~MessageFlags.Ephemeral }; } catch { return options; }
}

/**
 * Call before the handler runs. Returns done(); call it when the handler has finished.
 * `ackAfter` is only for tests.
 */
function begin(interaction, label, { ackAfter = ACK_AFTER_MS } = {}) {
  const started = Date.now();
  const late = Math.max(0, started - (interaction.createdTimestamp || started));
  let ack = null, timer = null, answeredAt = 0;
  const key = keyOf(interaction), token = { key, started };
  inFlight.add(token);

  // When was the first answer (a reply, an update, a "thinking" or a form) accepted by Discord? Only watches: nothing is changed.
  for (const name of ['reply', 'update', 'deferReply', 'deferUpdate', 'showModal']) {
    const original = interaction[name];
    if (typeof original === 'function') interaction[name] = function (...args) {
      const result = original.apply(this, args);
      if (!answeredAt) Promise.resolve(result).then(() => { if (!answeredAt) answeredAt = Date.now(); }, () => {});
      return result;
    };
  }

  if (interaction.isMessageComponent?.() && GUARDED.test(interaction.customId || '')) {
    const update = interaction.update, reply = interaction.reply, showModal = interaction.showModal, realDefer = interaction.deferUpdate;
    if (typeof update === 'function') interaction.update = async function (options) {
      if (ack) { await ack; return interaction.editReply(forEdit(options)); }
      return update.call(interaction, options);
    };
    if (typeof reply === 'function') interaction.reply = async function (options) {
      if (ack) { await ack; return interaction.followUp(options); }
      return reply.call(interaction, options);
    };
    if (typeof showModal === 'function') interaction.showModal = async function (modal) {
      if (ack) { const err = new Error('The form was opened too late'); err.code = 10062; throw err; }
      return showModal.call(interaction, modal);
    };
    for (const name of ['deferUpdate', 'deferReply']) {   // a handler that acknowledges the click itself, after it was acknowledged here, is not refused by Discord
      const original = interaction[name];
      if (typeof original === 'function') interaction[name] = async function (...args) { if (ack) { await ack; return undefined; } return original.apply(interaction, args); };
    }
    timer = setTimeout(() => {
      if (interaction.deferred || interaction.replied) return;
      ack = Promise.resolve(realDefer.call(interaction)).catch(() => { /* answered in the same moment, or already expired */ });
    }, ackAfter);
    timer.unref?.();
  }

  return function done() {
    if (timer) clearTimeout(timer);
    inFlight.delete(token);
    const took = Date.now() - started;
    addTiming(key, took);
    // Discord shows "This interaction failed" when its first answer arrives after 3 seconds. Say so by name.
    const answeredAfter = answeredAt ? answeredAt - (interaction.createdTimestamp || started) : null;
    if (answeredAfter !== null && answeredAfter > TOO_LATE_MS) {
      const left = warnNow(`late:${label}`);
      if (left !== null) log('WARN', `${label} was answered too late: the person saw "This interaction failed"`, {
        guild: interaction.guild?.name || 'DM', user: interaction.user?.tag,
        firstAnswerAfter: `${answeredAfter} ms`, reachedBotAfter: `${late} ms`, handledIn: `${took} ms`, worstFreezeLately: `${recentFreezeMs()} ms`,
        ...(left ? { leftOutSinceLastLine: left } : {}),
      });
    }
    if (late > SLOW_MS || took > SLOW_HANDLE_MS || ack) {
      const left = warnNow(label);
      if (left !== null) log('WARN', `${label} was slow to answer`, {
        guild: interaction.guild?.name || 'DM', user: interaction.user?.tag,
        reachedBotAfter: `${late} ms`, ...(answeredAfter !== null ? { firstAnswerAfter: `${answeredAfter} ms` } : {}), handledIn: `${took} ms`, worstFreezeLately: `${recentFreezeMs()} ms`, ...(ack ? { acknowledged: 'automatically after 2 s' } : {}),
        ...(left ? { leftOutSinceLastLine: left } : {}),
      });
    }
  };
}

module.exports = { begin, warnNow, SLOW_MS, SLOW_HANDLE_MS, ACK_AFTER_MS, answering, slowest, _timings: timings, _inFlight: inFlight };
