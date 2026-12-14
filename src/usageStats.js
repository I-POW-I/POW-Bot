/**
 * How much the bot is used. Counts only, never who said what: per day, commands (by name), buttons (by area), features,
 * servers (a count per server), errors and how long commands took to answer.
 * Kept in the bot's own settings (database or file) so a restart does not lose it. The owner chooses how long to keep it.
 */

const globalConfig = require('./globalConfig');

const RETENTION_CHOICES = [30, 90, 180, 365, 730];
const DEFAULT_DAYS = 365;
const dayKey = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const retentionDays = () => { const n = Number(globalConfig.get().usageDays); return RETENTION_CHOICES.includes(n) ? n : DEFAULT_DAYS; };
const blank = () => ({ commands: 0, buttons: 0, errors: 0, by: {}, areas: {}, features: {}, guilds: {}, gf: {}, ms: { sum: 0, n: 0, max: 0 } });

let pending = null, timer = null;
const add = (into, from) => { for (const [k, v] of Object.entries(from || {})) into[k] = (into[k] || 0) + v; };

/** Counts are added in memory and written at most every 30 seconds. */
function flush() {
  timer = null;
  if (!pending) return;
  const p = pending; pending = null;
  globalConfig.update(s => {
    s.usage = s.usage || {};
    const d = s.usage[p.day] = Object.assign(blank(), s.usage[p.day] || {});
    d.ms = Object.assign({ sum: 0, n: 0, max: 0 }, d.ms);
    d.commands += p.commands; d.buttons += p.buttons; d.errors += p.errors;
    for (const f of ['by', 'areas', 'features', 'guilds']) { d[f] = d[f] || {}; add(d[f], p[f]); }
    d.gf = d.gf || {};                                                       // which features each server used: { guildId: { feature: uses } }
    for (const [g, feats] of Object.entries(p.gf || {})) { d.gf[g] = d.gf[g] || {}; add(d.gf[g], feats); }
    d.ms.sum += p.ms.sum; d.ms.n += p.ms.n; d.ms.max = Math.max(d.ms.max, p.ms.max);
    const oldest = dayKey(Date.now() - retentionDays() * 86_400_000);
    for (const k of Object.keys(s.usage)) if (k < oldest) delete s.usage[k];
  });
}

const bumpKey = (obj, key, cap = 40) => { if (!key) return; key = String(key).slice(0, cap); obj[key] = (obj[key] || 0) + 1; };

/** record('commands', name, { guild, feature, ms }) · record('buttons', area, { guild, feature }) · record('errors') */
function record(kind, name, extra = {}) {
  const day = dayKey();
  if (pending && pending.day !== day) flush();
  pending = pending || { day, ...blank() };
  if (kind in pending && typeof pending[kind] === 'number') pending[kind]++;
  if (kind === 'commands') bumpKey(pending.by, name);
  if (kind === 'buttons') bumpKey(pending.areas, name);
  if (kind !== 'errors' && kind !== 'timing') {
    bumpKey(pending.guilds, extra.guild, 25); bumpKey(pending.features, extra.feature);
    if (extra.guild && extra.feature) { const g = String(extra.guild).slice(0, 25); pending.gf[g] = pending.gf[g] || {}; bumpKey(pending.gf[g], extra.feature); }
  }
  if (kind === 'timing' && Number.isFinite(extra.ms)) { pending.ms.sum += extra.ms; pending.ms.n++; pending.ms.max = Math.max(pending.ms.max, extra.ms); }
  if (!timer) { timer = setTimeout(flush, 30_000); timer.unref?.(); }
}

/** What one server used over the last `days` days: [[feature, uses]], most used first. */
function featuresFor(guildId, days = 30, now = Date.now()) {
  const usage = globalConfig.get().usage || {}, out = {};
  for (let i = 0; i < days; i++) add(out, usage[dayKey(now - i * 86_400_000)]?.gf?.[String(guildId).slice(0, 25)]);
  if (pending?.gf?.[String(guildId).slice(0, 25)]) add(out, pending.gf[String(guildId).slice(0, 25)]);
  return Object.entries(out).sort((a, b) => b[1] - a[1]);
}

function windowOf(usage, from, days) {
  const total = { commands: 0, buttons: 0, errors: 0 }, by = {}, areas = {}, features = {}, guilds = {}, ms = { sum: 0, n: 0, max: 0 }, perDay = [];
  for (let i = days - 1; i >= 0; i--) {
    const k = dayKey(from - i * 86_400_000), d = usage[k] || blank();
    total.commands += d.commands; total.buttons += d.buttons; total.errors += d.errors;
    add(by, d.by); add(areas, d.areas); add(features, d.features); add(guilds, d.guilds);
    if (d.ms) { ms.sum += d.ms.sum; ms.n += d.ms.n; ms.max = Math.max(ms.max, d.ms.max); }
    perDay.push({ day: k, uses: d.commands + d.buttons, errors: d.errors });
  }
  return { total, by, areas, features, guilds, ms, perDay };
}
const ranked = (o, n = 8) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);

/** The last `days` days, set against the `days` before them. */
function summary(days = 30) {
  flush();
  const usage = globalConfig.get().usage || {};
  const now = windowOf(usage, Date.now(), days), before = windowOf(usage, Date.now() - days * 86_400_000, days);
  const uses = now.total.commands + now.total.buttons, usesBefore = before.total.commands + before.total.buttons;
  return {
    total: now.total, perDay: now.perDay, days,
    top: ranked(now.by), features: ranked(now.features, 20), areas: ranked(now.areas), guilds: ranked(now.guilds, 8), usedCommands: Object.keys(now.by),
    avgMs: now.ms.n ? Math.round(now.ms.sum / now.ms.n) : null, maxMs: now.ms.max || null,
    errorRate: uses ? now.total.errors / uses : 0,
    trend: usesBefore ? (uses - usesBefore) / usesBefore : null,
    first: Object.keys(usage).sort()[0] || null,
  };
}

/** Commands the bot has that nobody used in the last `days` days. */
const neverUsed = (names, days = 30) => { const used = new Set(summary(days).usedCommands); return [...names].filter(n => !used.has(n)).sort(); };

/** How many times one server used the bot in the last `days` days. */
function guildUses(guildId, days = 30) { flush(); return windowOf(globalConfig.get().usage || {}, Date.now(), days).guilds[guildId] || 0; }

function setRetention(days) { if (!RETENTION_CHOICES.includes(days)) return false; globalConfig.update(s => { s.usageDays = days; }); return true; }

module.exports = { record, summary, guildUses, neverUsed, featuresFor, flush, dayKey, retentionDays, setRetention, RETENTION_CHOICES };
