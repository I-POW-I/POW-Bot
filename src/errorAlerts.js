/**
 * Private alerts — errors, crashes, changes, restarts and log digests delivered ONLY to you.
 *
 * Destinations (Discloud variables — set any combination; nothing is sent if none are set):
 *
 *   ERROR_ALERT_WEBHOOK_URL   Private-channel webhook. Works even if the bot can't connect to Discord.
 *   ERROR_ALERT_CHANNEL_ID    OR a private channel the bot can post in (can carry buttons).
 *   ERROR_ALERT_DM            "true" → also DM every user in OWNER_IDS (with Restart / Logs / Mute buttons).
 *
 *   ERROR_ALERT_PING_USER_ID  Optional — pinged on ERROR alerts (max once per 15 minutes).
 *   ERROR_ALERT_LEVELS        Levels to alert on. Default: ERROR,AUDIT   (also: WARN, GHOST)
 *   ERROR_ALERT_STARTUP       "false" to skip the "Bot online" notice.
 *
 * What gets sent: anything logged with log('ERROR' | 'AUDIT' …), plus crashes, restarts,
 * memory events and the hourly console digest (see ownerMonitor.js). Error alerts include
 * the plain-English cause, where in the code it happened, what triggered it and the
 * activity leading up to it (see diagnostics.js).
 *
 * Safety: identical alerts collapse for 10 minutes, at most 6 per minute, secrets are
 * scrubbed, and this module never calls log() — a failing alert can't cause more alerts.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, Routes } = require('discord.js');
const { duration } = require('./duration');

// How long the same alert is held back, how many alerts can go out per minute, and how often you are pinged: set in /owner > Alerts > Timing
const timing = () => { const a = saved(); return { dedupe: (Number(a.repeatMinutes) || 10) * 60_000, perMinute: Number(a.perMinute) || 6, ping: (Number(a.pingMinutes) || 15) * 60_000 }; };
const SEND_TIMEOUT_MS  = 12_000;
const SEND_FAIL_LOG_MS = 30 * 60_000;

// What the owner can switch on, off or hold for the digest. Each has a default; /owner > Alerts > Alert rules overrides it.
const CATEGORIES = [
  { key: 'errors',       label: 'Errors',                   level: 'ERROR', def: 'instant', help: 'Something broke. Errors can also ping you and DM you with Restart and Logs buttons.' },
  { key: 'warnings',     label: 'Warnings',                 level: 'WARN',  def: 'off',     help: 'Something went wrong but the bot carried on (a post that could not be sent, a slow platform).' },
  { key: 'calls',        label: 'Voice calls lost',         level: 'GHOST', def: 'off',     help: 'The bot lost a voice call and is rejoining.' },
  { key: 'ownerChanges', label: 'Your own changes',         level: 'AUDIT', def: 'digest',  help: 'Anything you change through /owner, or as the bot owner in a server.' },
  { key: 'setupChanges', label: 'Server setup changes',     level: 'AUDIT', def: 'instant', help: 'Someone changed a setting with /setup in a server.' },
  { key: 'system',       label: 'Restarts and memory',      level: null,    def: 'instant', help: 'Bot online, shutting down, restarts and memory warnings.' },
  { key: 'verify',       label: 'Verification feed',        level: null,    def: 'instant', help: 'Verification events copied to you (only if VERIFY_OWNER_FEED is on).' },
];
const MODES = { instant: 'Send straight away', digest: 'Digest only (not sent straight away)', off: 'Off' };
const DESTS = { auto: 'Usual place (webhook or channel, plus DMs for errors)', webhook: 'Webhook or alerts channel only', dm: 'My DMs only', both: 'Webhook or channel, and my DMs' };

const COLOURS = { ERROR: 0xED4245, WARN: 0xFEE75C, GHOST: 0xEB459E, INFO: 0x57F287, MEMORY: 0xFAA61A, AUDIT: 0x5865F2, DIGEST: 0x3498DB };

const LABELS = { ERROR: 'Error', WARN: 'Warning', GHOST: 'Call lost', INFO: 'Notice', MEMORY: 'Memory', AUDIT: 'Change', DIGEST: 'Console digest' };

let client       = null;
let queue        = Promise.resolve();
let lastPingAt   = 0;
let lastSendFail = 0;
let droppedCount = 0;
let mutedUntil   = 0;
const recentSends = [];
const seen        = new Map();

// ── Config (read lazily so Discloud variables are always loaded first) ────────

function saved() { try { return require('./globalConfig').get().alerts || {}; } catch { return {}; } }
const envSet = (name) => process.env[name] !== undefined && String(process.env[name]).trim() !== '';

/** Discloud variables win; otherwise whatever was saved by /owner alerts → Set up. */
function config() {
  const sv = saved();
  const levels = (envSet('ERROR_ALERT_LEVELS') ? process.env.ERROR_ALERT_LEVELS : (Array.isArray(sv.levels) && sv.levels.length ? sv.levels.join(',') : 'ERROR,AUDIT'))
    .split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  return {
    webhookUrl: (process.env.ERROR_ALERT_WEBHOOK_URL || sv.webhookUrl || '').trim(),
    channelId:  (process.env.ERROR_ALERT_CHANNEL_ID  || '').trim(),
    dm:         envSet('ERROR_ALERT_DM') ? String(process.env.ERROR_ALERT_DM).toLowerCase() === 'true' : sv.dm === true,
    pingUserId: (process.env.ERROR_ALERT_PING_USER_ID || '').trim(),
    levels:     new Set(levels),
    startup:    String(process.env.ERROR_ALERT_STARTUP || 'true').toLowerCase() !== 'false',
    from: {
      webhook: process.env.ERROR_ALERT_WEBHOOK_URL ? 'Discloud variable' : (sv.webhookUrl ? 'setup' : null),
      dm:      envSet('ERROR_ALERT_DM') ? 'Discloud variable' : 'setup',
      levels:  envSet('ERROR_ALERT_LEVELS') ? 'Discloud variable' : 'setup',
    },
  };
}

/** The rule for one category: what you saved, else the default (which follows the old "what to send" levels). */
function ruleFor(key) {
  const cat = CATEGORIES.find(c => c.key === key);
  const sv = (saved().rules || {})[key] || {};
  let def = cat?.def || 'instant';
  if (cat?.level === 'WARN' || cat?.level === 'GHOST') def = config().levels.has(cat.level) ? 'instant' : 'off';
  if (key === 'setupChanges' && !config().levels.has('AUDIT')) def = 'off';
  if (key === 'ownerChanges' && !config().levels.has('AUDIT')) def = 'off';
  if (key === 'errors' && !config().levels.has('ERROR')) def = 'off';
  const mode = MODES[sv.mode] ? sv.mode : def;
  const to = DESTS[sv.to] ? sv.to : 'auto';
  return { mode, to, custom: !!(sv.mode || sv.to) };
}

/** Quiet hours: while they apply, pings stop and everything except errors and restarts waits for the digest. */
function quietNow(date = new Date()) {
  const q = saved().quiet;
  if (!q || !q.on) return false;
  const from = Number(q.from), to = Number(q.to);
  if (!(from >= 0 && from <= 23 && to >= 0 && to <= 23) || from === to) return false;
  let h; try { h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: process.env.TZ || 'Europe/London' }).format(date)); } catch { h = date.getHours(); }
  return from < to ? (h >= from && h < to) : (h >= from || h < to);
}

/** Which category does a log line belong to? */
function classify(level, message, context = {}) {
  if (level === 'ERROR') return 'errors';
  if (level === 'WARN')  return 'warnings';
  if (level === 'GHOST') return 'calls';
  if (level === 'AUDIT') {
    let id = null; try { id = require('./diagnostics').auditActorId(); } catch (_) {}
    const mine = (id && ownerIds().includes(id)) || /^(Owner:|Alert|Announcement|Restart|Automatic restart)/i.test(String(message));
    return mine ? 'ownerChanges' : 'setupChanges';
  }
  return null;
}

/** Decide what happens to an alert in a category: null = do not send now, else the delivery options. */
function route(key) {
  if (!key) return { send: true, to: undefined, quiet: false };
  const r = ruleFor(key);
  if (r.mode !== 'instant') return { send: false };
  const quiet = quietNow();
  const q = saved().quiet || {};
  if (quiet && !((key === 'errors' || key === 'system') && q.errors !== false)) return { send: false };
  return { send: true, to: r.to === 'auto' ? undefined : r.to, quiet };
}

function isEnabled() {
  const c = config();
  return !!(c.webhookUrl || c.channelId || (c.dm && ownerIds().length));
}

function ownerIds() { try { return require('./permissions').ownerIds(); } catch { return []; } }

// ── Helpers ───────────────────────────────────────────────────────────────────

const SECRET_ENV = /(TOKEN|SECRET|API_KEY|WEBHOOK_URL|PASSWORD|SERVICE_KEY|DATABASE_URL)/i;   // DATABASE_URL holds the database password

/** Remove anything that looks like a credential before text leaves the process. */
function redact(text) {
  let out = String(text ?? '');
  for (const [key, value] of Object.entries(process.env)) {
    if (value && value.length >= 8 && SECRET_ENV.test(key)) out = out.split(value).join('[redacted]');
  }
  const savedUrl = saved().webhookUrl; if (savedUrl) out = out.split(savedUrl).join('[redacted]');
  out = out.replace(/[MNO][A-Za-z0-9_-]{23,26}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}/g, '[redacted-token]');
  out = out.replace(/\bpostgres(?:ql)?:\/\/[^\s'"]+/gi, '[redacted-database-address]');
  out = out.replace(/https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+/g, '[redacted-webhook]');
  return out;
}

const trunc = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

const formatUptime = (sec) => duration(sec * 1000);

function footerText() {
  let ram = '';
  try { ram = ` • ${require('./system').formatMemory()}`; } catch { ram = ` • ${Math.round(process.memoryUsage().rss / 1024 / 1024)} MB RAM`; }
  let version = '';
  try { version = ' • v' + require('../package.json').version; } catch (_) {}
  return `up ${formatUptime(process.uptime())}${ram}${version}`;
}

function prune() {
  if (seen.size < 200) return;
  const cutoff = Date.now() - 60 * 60_000;
  for (const [k, v] of seen) if (v.at < cutoff) seen.delete(k);
}

function allowedByRateLimit() {
  const now = Date.now();
  while (recentSends.length && now - recentSends[0] > 60_000) recentSends.shift();
  if (recentSends.length >= timing().perMinute) return false;
  recentSends.push(now);
  return true;
}

// ── Buttons (only on messages the BOT sends — DMs and bot channel posts) ─────

/** [View logs] [Restart bot] [Mute 1 hour] — handled in ownerMonitor.handleAlertButton */
function alertButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('alert_logs').setLabel('View logs').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('alert_restart').setLabel('Restart bot').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('alert_mute').setLabel('Mute 1 hour').setStyle(ButtonStyle.Secondary),
  );
}

// ── Building ──────────────────────────────────────────────────────────────────

function buildEmbed({ level, title, description, fields = [], codeBlocks = [] }) {
  const embed = new EmbedBuilder()
    .setColor(COLOURS[level] ?? COLOURS.ERROR)
    .setAuthor({ name: `POW-Bot  ·  ${LABELS[level] || 'Notice'}` })
    .setTitle(trunc(redact(title), 250))
    .setFooter({ text: footerText() });

  const parts = [];
  if (description) parts.push(redact(description));
  for (const b of codeBlocks) {
    if (b?.text) parts.push(`**${b.label}**\n\`\`\`\n${trunc(redact(b.text).replace(/```/g, "'''"), b.max || 900)}\n\`\`\``);
  }
  if (parts.length) embed.setDescription(trunc(parts.join('\n'), 3900));

  const clean = fields.filter(f => f && f.value !== undefined && f.value !== null && f.value !== '').slice(0, 12)
    .map(f => ({ name: trunc(f.name, 250), value: trunc(redact(f.value), 1000) || '—', inline: f.inline ?? true }));
  if (clean.length) embed.addFields(clean);
  return embed;
}

/** Turn a log() call into a full diagnostic embed spec. */
function buildFromLog(level, message, context) {
  let d = null, diag = null;
  try { diag = require('./diagnostics'); } catch (_) {}

  const err = context.err instanceof Error ? context.err : null;
  if (diag && err) d = diag.describeError(err);

  if (level === 'AUDIT') {
    return {
      level, title: message,
      fields: [
        { name: 'By',     value: context.by },
        { name: 'Server', value: context.guild },
        { name: 'Details', value: context.details, inline: false },
      ],
    };
  }

  const fields = [];
  const lines  = [];
  if (d?.summary) lines.push(`${d.title ? `**${d.title}.** ` : ''}${d.summary}`);
  else if (context.error) lines.push(String(context.error));
  if (d?.hint) lines.push(`-# Likely fix: ${d.hint}`);

  const trigger = diag ? diag.describeContext(diag.currentContext()) : null;
  if (context.guild) fields.push({ name: 'Server', value: context.guild });
  if (context.user)  fields.push({ name: 'User', value: context.user });
  if (d?.code != null) fields.push({ name: 'Code', value: String(d.code) });
  if (trigger)    fields.push({ name: 'Triggered by', value: trigger, inline: false });
  if (d?.origin)  fields.push({ name: 'Where', value: d.origin, inline: false });
  if (d?.route)   fields.push({ name: 'Request', value: d.route, inline: false });
  if (d?.details) fields.push({ name: 'Details', value: d.details, inline: false });

  for (const [k, v] of Object.entries(context)) {
    if (['stack', 'err', 'error', 'tag', 'guild', 'user'].includes(k) || v === undefined || v === null) continue;
    fields.push({ name: k.charAt(0).toUpperCase() + k.slice(1), value: String(v) });
  }

  const codeBlocks = [];
  if (d?.frames?.length) codeBlocks.push({ label: 'Stack', text: d.frames.slice(0, 4).map(f => `${f.fn}  ${f.file}:${f.line}`).join('\n'), max: 500 });
  else if (context.stack) codeBlocks.push({ label: 'Stack', text: String(context.stack).split('\n').slice(0, 6).join('\n'), max: 700 });
  if (diag) {
    const trail = diag.formatBreadcrumbs(diag.recentBreadcrumbs({ limit: 6, withinMs: 5 * 60_000 }));
    if (trail.length > 1) codeBlocks.push({ label: 'Just before', text: trail.join('\n'), max: 1100 });
  }

  return { level, title: message, description: lines.join('\n'), fields, codeBlocks };
}

// ── Delivery ──────────────────────────────────────────────────────────────────

function toRestFiles(files) { return (files || []).map(f => ({ name: f.name, data: Buffer.from(f.data) })); }

async function sendWebhook(url, body, files, retried = false) {
  let res;
  if (files?.length) {
    const form = new FormData();
    form.append('payload_json', JSON.stringify(body));
    files.forEach((f, i) => form.append(`files[${i}]`, new Blob([f.data]), f.name));
    res = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
  } else {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
  }
  if (res.status === 429 && !retried) {
    // Rate limited: wait the time Discord asks for (max 15 s), then try once more
    let wait = Number(res.headers.get('retry-after')) || 0;
    if (!wait) { try { wait = Number((await res.json()).retry_after) || 0; } catch (_) {} }
    await new Promise(r => setTimeout(r, Math.min(Math.max(wait, 1), 15) * 1000));
    return sendWebhook(url, body, files, true);
  }
  if (!res.ok) throw new Error(`webhook returned ${res.status}`);
}

/**
 * @param {EmbedBuilder} embed
 * @param {{ ping?: boolean, dm?: boolean, buttons?: boolean, files?: {name:string,data:string|Buffer}[] }} opts
 */
async function deliver(embed, { ping, dm, buttons, files, to } = {}) {
  const c = config();
  const mention = ping && c.pingUserId ? `<@${c.pingUserId}>` : undefined;
  const allowed = { parse: [], users: mention ? [c.pingUserId] : [] };
  const errors  = [];

  // 1) Webhook (no buttons — a plain webhook can't route button clicks to the bot)
  if (c.webhookUrl && to !== 'dm') {
    try { await sendWebhook(c.webhookUrl, { username: 'POW Bot Alerts', content: mention, embeds: [embed.toJSON()], allowed_mentions: allowed }, files); }
    catch (err) { errors.push(err); }
  }

  // 2) Private channel posted by the bot (can carry buttons)
  if (c.channelId && to !== 'dm') {
    try {
      const cl = client || require('./client');
      await cl.rest.post(Routes.channelMessages(c.channelId), {
        body:  { content: mention, embeds: [embed.toJSON()], allowed_mentions: allowed, ...(buttons ? { components: [alertButtons().toJSON()] } : {}) },
        files: toRestFiles(files),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch (err) { errors.push(err); }
  }

  // 3) DMs to every owner (can carry buttons). dm:'fallback' = only when there is no webhook/channel.
  // `to` ('webhook' | 'dm' | 'both') overrides the usual rules for one message: 'dm' and 'both' always DM the owners
  const forced = to === 'dm' || to === 'both';
  const wantDm = to === 'webhook' ? false : forced ? true : dm === 'fallback' ? !(c.webhookUrl || c.channelId) : dm;
  if (wantDm && (c.dm || forced)) {
    const cl = client || require('./client');
    for (const id of ownerIds()) {
      try {
        const user = await cl.users.fetch(id);
        await user.send({
          embeds: [embed],
          ...(buttons ? { components: [alertButtons()] } : {}),
          ...(files?.length ? { files: files.map(f => new AttachmentBuilder(Buffer.from(f.data), { name: f.name })) } : {}),
        });
      } catch (err) { errors.push(err); }
    }
  }

  if (errors.length) throw errors[0];
}

/** Send one alert, in order, never throwing and never calling log(). */
function enqueue(embed, opts) {
  queue = queue
    .then(() => deliver(embed, opts))
    .catch(err => {
      if (Date.now() - lastSendFail > SEND_FAIL_LOG_MS) {
        lastSendFail = Date.now();
        console.error('[errorAlerts] could not deliver alert:', redact(err?.message || err));
      }
    });
  return queue;
}

// ── Public API ────────────────────────────────────────────────────────────────

/** Called by logger.js for every log line. Cheap no-op unless alerts are configured. */
function capture(level, message, context = {}) {
  try {
    const cfg = config();
    const key = classify(level, message, context);
    if (cfg.from.levels === 'Discloud variable' && !cfg.levels.has(level)) return;   // a Discloud variable limits the levels
    if (!key) { if (!isEnabled() || !cfg.levels.has(level)) return; }
    const way = route(key);
    if (!way.send) return;
    if (!(isEnabled() || ((way.to === 'dm' || way.to === 'both') && ownerIds().length))) return;
    if (level !== 'AUDIT' && Date.now() < mutedUntil) return;

    const detail = context.err?.message || context.error || context.message || context.details || '';
    const dkey   = `${level}|${message}|${String(detail).slice(0, 200)}`;
    const now    = Date.now();
    const prev   = seen.get(dkey);

    if (prev && now - prev.at < timing().dedupe) { prev.suppressed++; return; }
    if (!allowedByRateLimit()) { droppedCount++; return; }

    const spec = buildFromLog(level, message, context);
    if (prev?.suppressed) spec.fields.push({ name: 'Repeated', value: `${prev.suppressed} more times in the last ${Math.round(timing().dedupe / 60000)} minutes`, inline: false });
    if (droppedCount)     spec.fields.push({ name: 'Dropped', value: `${droppedCount} other alert${droppedCount === 1 ? ' was' : 's were'} skipped to avoid flooding`, inline: false });
    droppedCount = 0;

    seen.set(dkey, { at: now, suppressed: 0 });
    prune();

    const ping = level === 'ERROR' && !way.quiet && now - lastPingAt > timing().ping;
    if (ping) lastPingAt = now;

    // Errors also go to your DMs with action buttons, unless the rule says where they go
    const dm = way.to ? false : level === 'ERROR';
    enqueue(buildEmbed(spec), { ping, dm, buttons: level === 'ERROR', to: way.to });
  } catch (err) {
    console.error('[errorAlerts] capture failed:', err?.message || err);
  }
}

/**
 * One-off message (startup, restart, digest…). Bypasses dedupe and mute.
 * @param {{ level?: string, title: string, description?: string, fields?: any[], codeBlocks?: any[],
 *           files?: {name:string,data:string}[], dm?: boolean, buttons?: boolean, ping?: boolean }} o
 */
function notify({ level = 'INFO', title, description, fields, codeBlocks, files, dm = false, buttons = false, ping = false, to, category }) {
  try {
    if (category) {
      const way = route(category);
      if (!way.send) return Promise.resolve();
      if (way.to && !to) { to = way.to; dm = false; }
      if (way.quiet) ping = false;
    }
    if (!isEnabled() && !(to === 'dm' || to === 'both')) return Promise.resolve();
    return enqueue(buildEmbed({ level, title, description, fields, codeBlocks }), { dm, buttons, files, ping, to });
  } catch (err) {
    console.error('[errorAlerts] notify failed:', err?.message || err);
    return Promise.resolve();
  }
}

function notifyStartup(discordClient) {
  if (!isEnabled() || !config().startup) return Promise.resolve();
  return notify({
    level: 'INFO', category: 'system',
    title: 'Bot online',
    fields: [
      { name: 'Account', value: discordClient?.user?.tag || 'unknown' },
      { name: 'Servers', value: String(discordClient?.guilds?.cache?.size ?? '?') },
      { name: 'Node',    value: process.version },
    ],
  });
}

/** Resolves once the shutdown notice is sent, or after `timeoutMs`. */
function notifyShutdown(reason, timeoutMs = 3000) {
  if (!isEnabled()) return Promise.resolve();
  return Promise.race([
    notify({ level: 'WARN', category: 'system', title: `Bot shutting down (${reason})` }),
    new Promise(r => setTimeout(r, timeoutMs)),
  ]);
}

/** Silence ERROR/WARN alerts for a while (AUDIT and one-off notices still arrive). */
function mute(ms) { mutedUntil = Date.now() + ms; return mutedUntil; }
const isMuted = () => Date.now() < mutedUntil;

/** For the owner status page: where alerts go right now. */
function describeDestinations() {
  const c = config();
  return { webhook: !!c.webhookUrl, channel: !!c.channelId, dm: c.dm && ownerIds().length > 0, levels: [...c.levels], muted: isMuted(), mutedUntil, from: c.from };
}

/** Call once after the client exists. */
function init(discordClient) { client = discordClient; }

module.exports = { CATEGORIES, MODES, DESTS, ruleFor, quietNow, classify, route, buildEmbed, buildFromLog, init, capture, notify, notifyStartup, notifyShutdown, isEnabled, redact, alertButtons, mute, isMuted, describeDestinations };
