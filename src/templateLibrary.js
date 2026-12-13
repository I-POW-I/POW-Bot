/**
 * The template library: what other servers shared (after the bot owner looked at it), found by words, category and sort,
 * liked once per server, reported when it should not be there, and marked Featured by the bot owner.
 */

const { selectAll, selectOne, run } = require('./database');
const tpl = require('./templates');
const { audit } = require('./diagnostics');

const PAGE = 10;
const SORTS = {
  used:    { label: 'Most used',        sql: 'uses DESC, likes DESC, updated_at DESC' },
  liked:   { label: 'Most liked',       sql: 'likes DESC, uses DESC, updated_at DESC' },
  newest:  { label: 'Newest',           sql: 'created_at DESC' },
  updated: { label: 'Recently updated', sql: 'updated_at DESC' },
  small:   { label: 'Smallest',         sql: 'size ASC, uses DESC' },
};
const SORT_ORDER = ['used', 'liked', 'newest', 'updated', 'small'];

/** Templates saved before sizes were kept get theirs worked out once. */
let sized = false;
async function ensureSizes() {
  if (sized) return;
  const rows = await selectAll('SELECT id, data FROM server_templates WHERE size = 0', []);
  for (const r of rows) { try { await run('UPDATE server_templates SET size = ? WHERE id = ?', [tpl.sizeOf(tpl.sanitise(JSON.parse(r.data))), r.id]); } catch { /* a damaged template stays at 0 */ } }
  sized = true;
}

/** The text of one word as a LIKE pattern (so % and _ in what someone types match themselves). */
const like = (w) => `%${w.toLowerCase().replace(/[\\%_]/g, m => `\\${m}`)}%`;

/**
 * Browse the library. query: words in the name or description; category: one of tpl.CATEGORIES or null.
 * → { rows, total, pages, page }
 */
async function search({ query = '', category = null, sort = 'used', page = 0 } = {}) {
  await ensureSizes();
  const where = ["review = 'approved'", "visibility = 'library'"], args = [];
  const words = String(query).toLowerCase().split(/\s+/).map(w => w.replace(/[^\p{L}\p{N}'-]/gu, '')).filter(Boolean).slice(0, 6);
  for (const w of words) { where.push("(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(description, '')) LIKE ? ESCAPE '\\')"); args.push(like(w), like(w)); }
  const cat = tpl.cleanCategory(category);
  if (cat) { where.push('category = ?'); args.push(cat); }
  const total = Number((await selectOne(`SELECT COUNT(*) AS n FROM server_templates WHERE ${where.join(' AND ')}`, args))?.n || 0);
  const pages = Math.max(1, Math.ceil(total / PAGE)), at = Math.min(Math.max(0, Number(page) || 0), pages - 1);
  const plain = !words.length && !cat && (sort || 'used') === 'used';
  const order = `${plain ? 'featured DESC, ' : ''}${(SORTS[sort] || SORTS.used).sql}`;
  const rows = await selectAll(`SELECT ${tpl.LIST_COLS} FROM server_templates WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`, [...args, PAGE, at * PAGE]);
  return { rows, total, pages, page: at, words };
}
const totalShared = async () => Number((await selectOne("SELECT COUNT(*) AS n FROM server_templates WHERE review = 'approved' AND visibility = 'library'", []))?.n || 0);

/** The numbers shown on a listing, worked out from the template itself. */
function countsOf(r) {
  try { return tpl.counts(tpl.sanitise(JSON.parse(r.data))); } catch { return null; }
}
/** One line about a listing: "Gaming · 7 roles · 5 categories · 24 channels · used 214 times · from Pixel Den · with bot settings · ♥ 61" */
async function lineFor(r, { withData = true } = {}) {
  const full = withData && r.data ? r : (withData ? await tpl.row(r.id) : r);
  const c = full?.data ? countsOf(full) : null, by = tpl.creditOf(r);
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  return [
    r.category || null,
    c ? `${plural(c.roles, 'role')} · ${plural(c.categories, 'category', 'categories')} · ${plural(c.text + c.voice, 'channel')}` : null,
    `used ${plural(r.uses, 'time')}`,
    by ? `from ${by}` : null,
    r.has_settings ? 'with bot settings' : null,
    r.likes ? `♥ ${r.likes}` : null,
  ].filter(Boolean).join(' · ');
}

// ---------- likes: one per server ----------
const liked = async (templateId, guildId) => !!(await selectOne('SELECT 1 AS x FROM template_likes WHERE template_id = ? AND guild_id = ?', [templateId, String(guildId)]));
async function toggleLike(templateId, guildId) {
  const t = await tpl.row(templateId); if (!t || !tpl.live(t)) return { ok: false, error: 'That template is not in the library any more.' };
  if (String(t.guild_id) === String(guildId)) return { ok: false, error: 'A server cannot like its own template.' };
  const has = await liked(templateId, guildId);
  if (has) await run('DELETE FROM template_likes WHERE template_id = ? AND guild_id = ?', [templateId, String(guildId)]);
  else await run('INSERT INTO template_likes (template_id, guild_id, at) VALUES (?, ?, ?)', [templateId, String(guildId), Date.now()]);
  const n = Number((await selectOne('SELECT COUNT(*) AS n FROM template_likes WHERE template_id = ?', [templateId]))?.n || 0);
  await run('UPDATE server_templates SET likes = ? WHERE id = ?', [n, templateId]);
  return { ok: true, liked: !has, likes: n };
}

// ---------- reports ----------
async function report(templateId, guildId, reason, { by = null, guild = null } = {}) {
  const t = await tpl.row(templateId); if (!t || !tpl.live(t)) return { ok: false, error: 'That template is not in the library any more.' };
  if (String(t.guild_id) === String(guildId)) return { ok: false, error: 'This is your own template.' };
  if (await selectOne('SELECT 1 AS x FROM template_reports WHERE template_id = ? AND guild_id = ?', [templateId, String(guildId)])) return { ok: false, error: 'This server has already reported that template. The bot owner will look at it.' };
  await run('INSERT INTO template_reports (template_id, guild_id, reason, at) VALUES (?, ?, ?, ?)', [templateId, String(guildId), tpl.clip(reason, 300) || null, Date.now()]);
  const n = Number((await selectOne('SELECT COUNT(*) AS n FROM template_reports WHERE template_id = ?', [templateId]))?.n || 0);
  await run('UPDATE server_templates SET reports = ? WHERE id = ?', [n, templateId]);
  audit({ action: 'Server template reported', actor: by, guild, details: `${t.name} (${n} report${n === 1 ? '' : 's'})` });
  return { ok: true, reports: n };
}
const reportsFor = (templateId) => selectAll('SELECT guild_id, reason, at FROM template_reports WHERE template_id = ? ORDER BY at DESC LIMIT 10', [templateId]);
/** Shared templates somebody reported, most reported first. */
const reported = () => selectAll(`SELECT ${tpl.LIST_COLS} FROM server_templates WHERE reports > 0 AND review = 'approved' AND visibility != 'private' ORDER BY reports DESC, updated_at DESC`, []);
async function clearReports(templateId, by = null) {
  await run('DELETE FROM template_reports WHERE template_id = ?', [templateId]); await run('UPDATE server_templates SET reports = 0 WHERE id = ?', [templateId]);
  audit({ action: 'Server template reports cleared', actor: by, details: `template ${templateId}` });
}

// ---------- featured ----------
async function setFeatured(templateId, on, by = null) {
  const t = await tpl.row(templateId); if (!t) return { ok: false, error: 'That template no longer exists.' };
  await run('UPDATE server_templates SET featured = ? WHERE id = ?', [on ? 1 : 0, templateId]);
  audit({ action: on ? 'Server template featured' : 'Server template no longer featured', actor: by, details: t.name });
  return { ok: true };
}

// ---------- what the bot owner sees ----------
const INVITE = /(discord\.gg|discord(?:app)?\.com\/invite|discord\.new|https?:\/\/|www\.\S+\.\S+)/i;
const signature = (layout) => new Set([...layout.roles.map(r => `r:${r.name.toLowerCase()}`), ...layout.channels.map(c => `c:${c.name.toLowerCase()}`)]);
/**
 * Automatic checks for the review screen. → [{ level: 'ok'|'look', text }]
 * Never blocks anything: it points at what the owner should look at.
 */
async function checks(t) {
  const out = [];
  let layout; try { layout = tpl.open(t).layout; } catch { return [{ level: 'look', text: 'The template is damaged and cannot be read.' }]; }
  const names = [t.name, t.description || '', ...layout.roles.map(r => r.name), ...layout.channels.map(c => c.name), ...layout.channels.map(c => c.topic || '')];
  const linked = names.filter(n => INVITE.test(n));
  out.push(linked.length ? { level: 'look', text: `${linked.length} name${linked.length === 1 ? '' : 's'} or topic${linked.length === 1 ? '' : 's'} hold a link or invite` } : { level: 'ok', text: 'No links or invites in any name, topic or description' });
  const strong = tpl.powerfulRoles(layout);
  out.push(strong.length ? { level: 'look', text: `${strong.length} role${strong.length === 1 ? ' has' : 's have'} strong permissions: ${strong.slice(0, 6).join(', ')}` } : { level: 'ok', text: 'No role has strong permissions' });
  const c = tpl.counts(layout);
  out.push({ level: c.text + c.voice > 150 || c.roles > 60 ? 'look' : 'ok', text: `${c.text + c.voice} channels, ${c.roles} roles, ${c.categories} categories` });
  const mine = signature(layout), others = await selectAll("SELECT id, name, data FROM server_templates WHERE review = 'approved' AND visibility = 'library' AND id != ?", [t.id]);
  let twin = null;
  for (const o of others) {
    let sig; try { sig = signature(tpl.sanitise(JSON.parse(o.data))); } catch { continue; }
    const both = [...mine].filter(x => sig.has(x)).length, jac = both / (mine.size + sig.size - both || 1);
    if (jac >= 0.9) { twin = o; break; }
  }
  out.push(twin ? { level: 'look', text: `Looks like a copy of “${tpl.clip(twin.name, 40)}”, already in the library` } : { level: 'ok', text: 'Not a copy of a listing already in the library' });
  out.push({ level: t.reports ? 'look' : 'ok', text: `Reports: ${t.reports || 0}` });
  return out;
}

module.exports = { PAGE, SORTS, SORT_ORDER, ensureSizes, search, totalShared, countsOf, lineFor, liked, toggleLike, report, reportsFor, reported, clearReports, setFeatured, checks, _resetSizes: () => { sized = false; } };
