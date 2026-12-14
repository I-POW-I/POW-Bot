/**
 * Discloud API client — https://api.discloud.app/v2
 *
 * Needs:
 *   DISCLOUD_TOKEN (or DISCLOUD_API_TOKEN)  your Discloud API token
 *   DISCLOUD_APP_ID  the application ID — optional: if it isn't set, the `ID=` line of this
 *                    project's discloud.config is used
 *
 * The token is only ever sent to the Discloud API and is scrubbed from alerts.
 */

const fs   = require('fs');
const path = require('path');

const baseUrl = () => process.env.DISCLOUD_API_URL || 'https://api.discloud.app/v2';
const token   = () => (process.env.DISCLOUD_TOKEN || process.env.DISCLOUD_API_TOKEN || '').trim();

/** App ID: the variable if set, otherwise the ID= line in discloud.config. */
function appId() {
  const fromEnv = (process.env.DISCLOUD_APP_ID || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const cfg = fs.readFileSync(path.join(__dirname, '..', 'discloud.config'), 'utf8');
    return (/^\s*ID\s*=\s*(\S+)/m.exec(cfg) || [])[1] || '';
  } catch { return ''; }
}

const isConfigured = () => !!(token() && appId());

async function request(method, path, body, { scoped = true, timeout = 15_000 } = {}) {
  if (!isConfigured()) throw new Error('Discloud API not configured — set DISCLOUD_TOKEN (and DISCLOUD_APP_ID if discloud.config has no ID= line)');

  const url = scoped ? `${baseUrl()}/app/${encodeURIComponent(appId())}${path}` : `${baseUrl()}${path}`;
  const res = await fetch(url, {
    method,
    headers: { 'api-token': token(), 'Accept': 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal:  AbortSignal.timeout(timeout),
  });

  let data = null;
  try { data = await res.json(); } catch { /* empty / non-JSON body */ }

  if (!res.ok) {
    const detail = data?.message || data?.status || '';
    throw new Error(`Discloud API ${method} ${path || '/'} returned ${res.status}${detail ? ` (${detail})` : ''}`);
  }
  return data;
}

const unwrap = (body) => body?.apps ?? body?.app ?? body ?? {};

/** Live container stats: container, cpu, memory ("used / limit"), ssd, netIO, last_restart, startedAt. */
async function getStatus() { return unwrap(await request('GET', '/status')); }

/** App details: online, ramKilled, exitCode, ram (allocated), … */
async function getInfo()   { return unwrap(await request('GET', '')); }

/** Console output: { big (full), small (recent), url (view online) }. */
async function getLogs() {
  const apps = unwrap(await request('GET', '/logs'));
  const t = apps.terminal || apps;
  return { big: String(t.big ?? ''), small: String(t.small ?? ''), url: t.url || null };
}

/** Restart the whole container. The bot goes offline while this runs. */
async function restart() { return request('PUT', '/restart'); }


// ---- Controls used by /owner > Discloud. Each one is a single documented call; what comes back is read defensively because
// the docs describe some answers only loosely.

/** The first "url" found anywhere in an answer (download links come in slightly different shapes). */
function findUrl(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 4) return null;
  if (typeof value.url === 'string' && /^https:\/\//i.test(value.url)) return value.url;
  for (const v of Object.values(value)) { const u = findUrl(v, depth + 1); if (u) return u; }
  return null;
}

/** Your Discloud account: plan, time left, RAM total and used. */
async function getUser() { const b = await request('GET', '/user', undefined, { scoped: false }); return b?.user ?? b ?? {}; }

const start = () => request('PUT', '/start');
const stop = () => request('PUT', '/stop');
const setRam = (mb) => request('PUT', '/ram', { ramMB: Math.round(Number(mb)) });

/** A fresh backup of the app's files: a temporary download link. */
async function backupLink() { const url = findUrl(await request('GET', '/backup', undefined, { timeout: 60_000 })); if (!url) throw new Error('Discloud made the backup but gave no download link'); return url; }

/** Versioned copies of the app (Discloud snapshots), newest first. */
async function snapshots() {
  const body = await request('GET', `/snapshot/${encodeURIComponent(appId())}`, undefined, { scoped: false });
  const list = body?.versions || body?.app?.versions || body?.apps?.versions || [];
  return (Array.isArray(list) ? list : []).map(v => (typeof v === 'string' ? { version: v } : { version: v.version || v.id || v.name, size: v.size ?? null, at: v.createdAt || v.date || null })).filter(v => v.version).sort((a, b) => String(b.version).localeCompare(String(a.version)));
}
async function takeSnapshot() { const body = await request('POST', `/snapshot/${encodeURIComponent(appId())}`, undefined, { scoped: false, timeout: 60_000 }); return body?.snapshot || body || {}; }
async function snapshotLink(version) {
  const url = findUrl(await request('GET', `/snapshot/${encodeURIComponent(appId())}/versions/${encodeURIComponent(version)}`, undefined, { scoped: false }));
  if (!url) throw new Error('Discloud gave no download link for that snapshot');
  return url;
}

/** Run one command inside the container. Only the app's owner may; the answer is stdout, stderr and the exit code. */
async function exec(cmd) {
  const body = await request('PUT', '/exec', { cmd: String(cmd) }, { timeout: 60_000 });
  const r = body?.exec || body?.apps?.exec || body || {};
  return { stdout: String(r.stdout ?? ''), stderr: String(r.stderr ?? ''), exitCode: r.exitCode ?? null };
}

// ---- Managed databases. Only the fields that are safe to show are ever returned: the answer for one database also holds its
// variables, which include the password, so they are dropped here before anything else can see them.
const dbPath = (id, rest = '') => `/database/${encodeURIComponent(id)}${rest}`;
function safeDatabase(d) {
  if (!d || typeof d !== 'object') return null;
  const x = d.database || d;                      // `db` inside it is the engine ({ type, version }), not the database itself
  const engine = x.db && typeof x.db === 'object' ? x.db : {};
  return {
    id: String(x._id ?? x.id ?? x.dbID ?? ''),
    name: x.displayName ?? x.name ?? null,
    status: x.status ?? x.state ?? (typeof x.online === 'boolean' ? (x.online ? 'online' : 'offline') : null),
    ramMb: Number(x.totalRam ?? x.ram ?? x.ramMB) || null,
    engine: [engine.type ?? x.type, engine.version ?? x.version].filter(Boolean).join(' ') || null,
  };
}
async function databases() {
  const body = await request('GET', '/database', undefined, { scoped: false });
  const list = body?.data || body?.databases || (Array.isArray(body) ? body : []);
  return (Array.isArray(list) ? list : []).map(safeDatabase).filter(d => d && d.id);
}
async function database(id) { const body = await request('GET', dbPath(id), undefined, { scoped: false }); return safeDatabase(body?.data ?? body?.database ?? body); }
const databaseAction = (id, action) => request('PUT', dbPath(id, `/${action}`), undefined, { scoped: false });          // start, stop, restart
const databaseRam = (id, mb) => request('PATCH', dbPath(id), { totalRam: Math.round(Number(mb)) }, { scoped: false });
const databaseBackup = (id) => request('POST', dbPath(id, '/backup'), {}, { scoped: false, timeout: 60_000 });
async function databaseBackups(id) {
  const body = await request('GET', dbPath(id, '/backups?limit=10&detail=minimal'), undefined, { scoped: false });
  const list = body?.data || body?.backups || (Array.isArray(body) ? body : []);
  return (Array.isArray(list) ? list : []).map(b => ({ id: String(b.backupId ?? b.id ?? b._id ?? ''), at: b.createdAt ?? b.date ?? b.at ?? null, size: b.size ?? null })).filter(b => b.id);
}
async function databaseBackupLink(id, backupId) {
  const url = findUrl(await request('GET', dbPath(id, `/backups/${encodeURIComponent(backupId)}/download?expiresInDays=1`), undefined, { scoped: false }));
  if (!url) throw new Error('Discloud gave no download link for that backup');
  return url;
}
async function databaseLogs(id) { const body = await request('GET', dbPath(id, '/logs'), undefined, { scoped: false }); const t = body?.logs ?? body?.data ?? body?.terminal ?? body; return typeof t === 'string' ? t : JSON.stringify(t ?? ''); }

module.exports = {
  isConfigured, getStatus, getInfo, getLogs, restart,
  getUser, start, stop, setRam, backupLink, snapshots, takeSnapshot, snapshotLink, exec, findUrl,
  databases, database, databaseAction, databaseRam, databaseBackup, databaseBackups, databaseBackupLink, databaseLogs, safeDatabase,
};
