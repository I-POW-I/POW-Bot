/**
 * Bot-wide settings (not per server) — stored in data/global-config.json
 *
 * {
 *   maintenance: { enabled, message, since, by },
 *   features:    { streamerAlerts, gameAlerts },        // global kill switches (default on)
 *   blacklist:   { users: { id: {reason, at, by, until?} }, guilds: { id: {reason, at, by, until?} } },   // until = when a temporary block ends
 *   audit:       [ { at, action, actor, guild, details } ],   // last 1000 changes
 *   beta:        { <feature>: { guilds: { <serverId>: true } } },   // a feature in beta works only for the servers listed (see features.js)
 *   resetUndo:   { <serverId>: [ { id, at, scope, config, rows } ] },   // what a settings reset removed, kept 7 days (see serverSettings.js)
 *   alerts:      { webhookUrl, webhookId, dm, levels, digestMinutes, memoryPercent },   // set by /owner alerts → Set up (Discloud variables override these)
 *   presence:    { status, rotateSeconds, list }       // bot status line, managed in /owner (see presence.js)
 *   announce:    { lastChannels: { guildId: channelId } }   // channels the owner chose for earlier announcements
 *   logLocks:    { all, guilds: { id: true } }          // servers whose log settings only the owner can change (see logs.locked)
 *   backup:      { lastAt, size, scope, error, failedAt, level, leftOut, full }   // the weekly backup (see backup.js)
 *   restarts:    [ ms timestamps of automatic restarts ],
 *   pendingRestart: { reason, by, requestedAt, memory… }      // read after the restart
 * }
 *
 * Kept in memory and written through, so checking it on every interaction is free.
 */

const fs   = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'global-config.json');
const DEFAULTS = () => ({
  maintenance: { enabled: false, message: '', since: null, by: null },
  features:    { streamerAlerts: true, gameAlerts: true },
  blacklist:   { users: {}, guilds: {} },
  audit:       [],
  alerts:      { webhookUrl: null, webhookId: null, dm: null, levels: null, digestMinutes: null, digestTo: null, memoryPercent: null, repeatMinutes: null, pingMinutes: null, perMinute: null, rules: null, quiet: null },
  presence:    { status: 'dnd', rotateSeconds: 30, list: null },
  announce:    { lastChannels: {} },
  logLocks:    { all: false, guilds: {} },
  limits:      {},
  beta:        {},
  resetUndo:   {},
  backup:      { lastAt: null, size: null, scope: null, error: null, failedAt: null },
  restarts:    [],
  disabledCommands: [],
  access:      { caps: {} },
  messages:    {},
  logging:     { level: null, tags: {} },
  approval:    { on: false, approved: {}, pending: {} },
  tasks:       [],
  dbHistory:   {},
  pendingRestart: null,
});

/** Features that start in beta: they depend on Reddit, YouTube and Discord behaving as expected from the host. */
const BETA_AT_LAUNCH = ['feeds', 'serverTemplates'];

let state = null;

function load() {
  if (state) return state;
  let raw = {};
  const stored = require('./settingsStore').read('global-config');      // PostgreSQL: the saved document; SQLite: null, so the file is used
  if (stored) raw = stored;
  else { try { raw = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* first run */ } }
  const d = DEFAULTS();
  state = {
    ...d, ...raw,
    maintenance: { ...d.maintenance, ...(raw.maintenance || {}) },
    features:    { ...d.features,    ...(raw.features    || {}) },
    blacklist:   { users: { ...(raw.blacklist?.users || {}) }, guilds: { ...(raw.blacklist?.guilds || {}) } },
    audit:       Array.isArray(raw.audit) ? raw.audit : [],
    alerts:      { ...d.alerts, ...(raw.alerts || {}) },
    presence:    { ...d.presence, ...(raw.presence || {}) },
    announce:    { lastChannels: { ...(raw.announce?.lastChannels || {}) } },
    logLocks:    { all: !!raw.logLocks?.all, guilds: { ...(raw.logLocks?.guilds || {}) } },
    limits:      { ...(raw.limits || {}) },
    beta:        { ...(raw.beta || {}) },
    resetUndo:   { ...(raw.resetUndo || {}) },
    backup:      { ...d.backup, ...(raw.backup || {}) },
    restarts:    Array.isArray(raw.restarts) ? raw.restarts : [],
    disabledCommands: Array.isArray(raw.disabledCommands) ? raw.disabledCommands : [],
    access:      { caps: { ...(raw.access?.caps || {}) } },
    messages:    { ...(raw.messages || {}) },
    logging:     { level: raw.logging?.level || null, tags: { ...(raw.logging?.tags || {}) } },
    tasks:       Array.isArray(raw.tasks) ? raw.tasks : [],
    dbHistory:   { ...(raw.dbHistory || {}) },
    approval:    { on: !!raw.approval?.on, approved: { ...(raw.approval?.approved || {}) }, pending: { ...(raw.approval?.pending || {}) } },
  };
  // The first time this version runs, the two features that could not be tried on the real services start in beta (see features.js).
  // The flag is saved with the next change, so taking them out of beta later is never undone.
  if (!raw.betaSeeded) { for (const k of BETA_AT_LAUNCH) if (!state.beta[k]) state.beta[k] = { guilds: {} }; state.betaSeeded = true; }
  return state;
}

function save() {
  if (require('./settingsStore').write('global-config', state)) return;   // PostgreSQL: saved a moment later
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, FILE);
  } catch (err) {
    console.error('[globalConfig] save failed:', err.message);
  }
}

const get = () => load();

/** Change settings: update(cfg => { cfg.maintenance.enabled = true; }) */
function update(mutator) { const s = load(); mutator(s); save(); return s; }

// ── Convenience helpers ───────────────────────────────────────────────────────

const isMaintenance  = () => load().maintenance.enabled === true;
const featureEnabled = (name, guildId = null) => load().features[name] !== false && !(guildId && isLocked(guildId, name)) && !(guildId && isBetaBlocked(guildId, name));
/** Features the owner has switched off for one server only. */
const isLocked = (guildId, name) => (load().serverLocks?.[String(guildId)] || []).includes(name);
/** A feature in beta works only for the servers the owner added. Features not in beta are never held back. */
const isBeta = (name) => !!load().beta?.[name];
const isBetaBlocked = (guildId, name) => isBeta(name) && !load().beta[name].guilds?.[String(guildId)];

/** A block that has not run out yet (a temporary block ends at `until`), or null. */
const activeBlock = (entry, now = Date.now()) => (entry && (!entry.until || entry.until > now) ? entry : null);
const isUserBanned   = (id) => !!activeBlock(load().blacklist.users[String(id)]);
const isGuildBanned  = (id) => !!activeBlock(load().blacklist.guilds[String(id)]);
/** Every block in force right now, as { users: {...}, guilds: {...} }. */
function activeBlocks(now = Date.now()) {
  const b = load().blacklist, pick = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => activeBlock(v, now)));
  return { users: pick(b.users), guilds: pick(b.guilds) };
}
/** Forget blocks that have run out. Returns what was lifted: [{ kind: 'user' | 'server', id, entry }]. */
function pruneBlocks(now = Date.now()) {
  const b = load().blacklist, lifted = [];
  for (const [kind, key] of [['user', 'users'], ['server', 'guilds']]) for (const [id, v] of Object.entries(b[key])) if (!activeBlock(v, now)) lifted.push({ kind, id, entry: v });
  if (lifted.length) update(s => { for (const l of lifted) delete s.blacklist[l.kind === 'user' ? 'users' : 'guilds'][l.id]; });
  return lifted;
}

const AUDIT_KEEP = 1000;
function pushAudit(entry) {
  update(s => {
    s.audit.push({ at: Date.now(), ...entry });
    if (s.audit.length > AUDIT_KEEP) s.audit.splice(0, s.audit.length - AUDIT_KEEP);
  });
}

/** Test helper: forget cached state so the file is re-read. */
function _reset() { state = null; }

module.exports = { get, update, isMaintenance, featureEnabled, isLocked, isBeta, isBetaBlocked, activeBlock, activeBlocks, pruneBlocks, isUserBanned, isGuildBanned, pushAudit, AUDIT_KEEP, _reset, FILE };
