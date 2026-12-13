/**
 * Since 16 November 2026 Discord hides channels a bot cannot view (View Channel): over the Gateway such a channel is called
 * "___hidden___" and has the CHANNEL_OBFUSCATED flag. Never save or show that name; use this instead.
 * (Discord developer change log, "Channel Obfuscation is Now Live for All Bots".)
 */

const OBFUSCATED = 1 << 17;
const HIDDEN_NAME = '___hidden___';

/** True when Discord hid this channel from the bot. */
function isHidden(channel) {
  if (!channel) return false;
  const flags = Number(channel.flags?.bitfield ?? channel.flags ?? 0);
  return channel.name === HIDDEN_NAME || (Number.isFinite(flags) && (flags & OBFUSCATED) !== 0);
}

/** A name that is safe to save or show: the channel's own name, else `fallback` (a name known from before, or a plain description). */
function labelOf(channel, fallback = 'a channel I cannot see') {
  if (!channel) return fallback;
  return isHidden(channel) ? fallback : (channel.name || fallback);
}

module.exports = { isHidden, labelOf, HIDDEN_NAME, OBFUSCATED };
