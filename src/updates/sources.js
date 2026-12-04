/**
 * Game update sources — every source returns the same "update" shape:
 *   { id, title, url, body, bodyKind, image, icon, date, version, game, source, buttons }
 * which src/updates/format.js turns into the readable card.
 *
 * A subscription row (game_subscriptions) keeps its source in app_id:
 *   "570"                → Steam app 570 (unchanged from before, so existing alerts keep working)
 *   "minecraft:bedrock"  → source:game
 *   "rss:https://…"      → any RSS / Atom feed
 *
 * Confirmed sources (documented / verified feeds): steam, minecraft, rss
 * Beta sources (read the publisher's news page; may need tweaking if a site changes): riot, fortnite
 */

const steam = require('../platforms/steam');
const { parseFeed } = require('./feed');
const page = require('./page');
const { toBlocks, decode } = require('./format');
const { log } = require('../logger');
const { dominantColour } = require('./colour');

const MC_BASE = 'https://launchercontent.mojang.com';
const ZD_BASE = 'https://feedback.minecraft.net/api/v2/help_center/en-us';

const SOURCES = {
  steam:     { label: 'Steam',            beta: false, games: null },
  minecraft: { label: 'Minecraft',        beta: false, games: [
    { value: 'java',            name: 'Java Edition — releases' },
    { value: 'java-snapshots',  name: 'Java Edition — snapshots' },
    { value: 'bedrock',         name: 'Bedrock Edition — releases' },
    { value: 'bedrock-preview', name: 'Bedrock Edition — Beta & Preview' },
  ] },
  riot:      { label: 'Riot Games',       beta: true, games: [
    { value: 'lol',      name: 'League of Legends' },
    { value: 'valorant', name: 'VALORANT' },
    { value: 'tft',      name: 'Teamfight Tactics' },
  ] },
  fortnite:  { label: 'Fortnite',         beta: true, games: [
    { value: 'patch-notes', name: 'Fortnite: updates and patch notes' },
    { value: 'news',        name: 'Fortnite: all news' },
  ] },
  rss:       { label: 'RSS / Atom feed',  beta: false, games: null },
};

// Pages for the "beta" sources: where the list of articles is, and which links are patch notes.
const PAGES = {
  'riot:lol':      { name: 'League of Legends', listing: 'https://www.leagueoflegends.com/en-us/news/tags/patch-notes/', re: /\/en-us\/news\/game-updates\/league-of-legends-patch-[a-z0-9-]*\/?$/i },
  'riot:tft':      { name: 'Teamfight Tactics', listing: 'https://teamfighttactics.leagueoflegends.com/en-us/news/tags/patch-notes/', re: /\/en-us\/news\/game-updates\/teamfight-tactics-patch-[a-z0-9-]*\/?$/i },
  'riot:valorant': { name: 'VALORANT',          listing: 'https://playvalorant.com/en-us/news/tags/patch-notes/',        re: /\/en-us\/news\/game-updates\/valorant-patch-notes-[a-z0-9-]*\/?$/i },
};

const FN_NEWS = 'https://www.fortnite.com/news';
const FN_TAGS = { all: 'https://www.fortnite.com/news/tag/all-news', battle: 'https://www.fortnite.com/news/tag/battle-royale' };
const FN_ARTICLE = /^https:\/\/www\.fortnite\.com\/news\/[a-z0-9][a-z0-9-]*\/?$/i;
const FN_PATCH = /patch|update|hotfix|release-notes|\bv?\d{1,2}[.-]\d{1,2}\b/i;

/** Fortnite's news page: the article links in it (the page's own data first, then plain links), newest first as the page lists them. */
function fortniteLinks(html) {
  const found = [], add = (u) => { const abs = absolute(String(u).replace(/\\u002F/g, '/').replace(/\\\//g, '/'), FN_NEWS); if (abs && FN_ARTICLE.test(abs) && !found.includes(abs.replace(/\/$/, ''))) found.push(abs.replace(/\/$/, '')); };
  const data = /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (data) for (const m of data[1].matchAll(/"(?:slug|url|link|href|path)"\s*:\s*"([^"]+)"/g)) { const v = m[1]; if (/^[a-z0-9][a-z0-9-]*$/i.test(v) && v.length > 6) add(`/news/${v}`); else if (/\/news\//.test(v)) add(v); }
  for (const l of page.findLinks(html, FN_NEWS, FN_ARTICLE)) add(l);
  return found;
}

const FN_FEED = 'https://fortnitecontent-website-prod07.ol.epicgames.com/content/api/pages/fortnite-game';
/** Epic's own news feed (the same news the game shows). Used when fortnite.com refuses this server, which hosting companies' addresses often get. */
async function fortniteFromFeed(value, name) {
  const data = await page.fetchJson(FN_FEED);
  let items = (data.battleroyalenews?.news?.messages || []).filter(m => m && m.title && !m.hidden);
  if (value === 'patch-notes') items = items.filter(m => FN_PATCH.test(m.title));
  if (!items.length) throw new Error(value === 'patch-notes' ? 'there is no update article in it right now' : 'it has no news right now');
  const m = items[0];
  return { id: `fortnite-news:${m.title}`, title: m.title, url: FN_NEWS, body: m.body || '', bodyKind: 'text', image: m.image || null, icon: null, date: Date.parse(data.lastModified || '') || null, version: verFrom(m.title), game: name || 'Fortnite', source: 'Fortnite', buttons: [{ label: 'Read more on fortnite.com', url: FN_NEWS }] };
}

/** The newest article on fortnite.com/news (the newest patch or update article for 'patch-notes'). */
async function fortniteLatest(value, name) {
  // the "all news" and "battle royale" tag pages list the articles; the main news page is the fallback
  const lists = value === 'patch-notes' ? [FN_TAGS.battle, FN_TAGS.all, FN_NEWS] : [FN_TAGS.all, FN_NEWS];
  let links = [], blocked = null;
  for (const list of lists) {
    try {
      let found = fortniteLinks(await page.fetchText(`${list}?lang=en-US`, { browser: true }));
      if (value === 'patch-notes') found = found.filter(l => FN_PATCH.test(l.split('/').pop()));
      if (found.length) { links = found; break; }
    } catch (err) { blocked = err; }
  }
  if (!links.length && blocked) {
    try { return await fortniteFromFeed(value, name); }
    catch (feedErr) { throw new Error(`fortnite.com would not let the bot in (${blocked.message}), and Epic's news feed did not help (${feedErr.message}). Fortnite may be blocking this server.`); }
  }
  if (!links.length) throw new Error(blocked ? `fortnite.com would not let the bot in (${blocked.message}). Fortnite may be blocking this server.` : `Couldn't find any ${value === 'patch-notes' ? 'update articles' : 'articles'} on fortnite.com. The page may have changed.`);
  const url = links[0], art = await page.fetchText(url, { browser: true }), m = page.pageMeta(art);
  const title = (m.title || '').replace(/\s*[|–-]\s*Fortnite\s*$/i, '').trim() || 'Fortnite news';
  return { id: url, title, url, body: page.mainContent(art), bodyKind: 'html', image: m.image || null, icon: null, date: Date.parse(m.published || '') || null, version: verFrom(title), game: name || 'Fortnite', source: 'Fortnite', buttons: [{ label: 'Read on fortnite.com', url }] };
}

// ── Keys ──────────────────────────────────────────────────────────────────────

const FREE_KEYS = new Set(require('../freeGames').IDS);

/** app_id stored in the database → { source, value } (source null = a free-games row). */
function parseKey(appId) {
  const id = String(appId ?? '');
  if (FREE_KEYS.has(id)) return { source: null, value: id };
  if (/^\d+$/.test(id)) return { source: 'steam', value: id };
  const i = id.indexOf(':');
  return i > 0 ? { source: id.slice(0, i), value: id.slice(i + 1) } : { source: null, value: id };
}
const makeKey = (source, value) => source === 'steam' ? String(value) : `${source}:${value}`;
const isUpdateKey = (appId) => !!parseKey(appId).source;

const absolute = (u, base) => { try { return new URL(u, base).toString(); } catch { return null; } };
const firstImage = (html) => (toBlocks(html, 'html').images.find(x => /^https?:\/\//.test(x)) || null);
const verFrom = (s) => (/(\d+(?:\.\d+){1,3}[a-z]?|\d{2}w\d{2}[a-z])/i.exec(String(s)) || [])[1] || null;

// ── Adapters ──────────────────────────────────────────────────────────────────

const iconCache = new Map();

/** The game's cover art from Steam's CDN, used as the small picture in the corner of the post. */
async function steamIcon(appId) {
  if (iconCache.has(appId)) return iconCache.get(appId);
  const base = `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}`;
  let found = null;
  for (const file of ['library_600x900.jpg', 'capsule_231x87.jpg']) {
    try {
      const res = await fetch(`${base}/${file}`, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
      if (res.ok) { found = `${base}/${file}`; break; }
    } catch { /* try the next one */ }
  }
  iconCache.set(appId, found);
  return found;
}

/**
 * Steam's own news feed for the game: the whole post as HTML, formatted the same way as the Minecraft and Riot posts.
 *
 * The feed names a post with a different number than Steam's news API does, and servers already remember the API's
 * number. So the number is taken from the API entry with the same title and date. That keeps every existing alert
 * recognising the post it last saw, and nothing is announced twice. (If the API cannot be reached the feed's own
 * number is used, which only matters for a game being added for the first time.)
 */
async function steamFeedLatest(appId, name) {
  const feed = parseFeed(await page.fetchText(`https://store.steampowered.com/feeds/news/app/${appId}/?cc=US&l=english`, { accept: 'application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.8' }));
  const it = feed.items.find(i => steam.isUpdateTitle(i.title));
  if (!it) return null;
  const html = /<\w/.test(it.content) ? it.content : decode(it.content);
  const own = (/(\d{6,})\/?$/.exec(String(it.id)) || /(\d{6,})\/?$/.exec(String(it.url)) || [])[1] || String(it.id);
  const same = (n) => String(n.title).trim() === String(it.title).trim() && (!it.date || Math.abs(n.date * 1000 - it.date) < 2 * 86_400_000);
  const match = (await steam.getGameNews(appId, 10).catch(() => [])).find(same);
  return {
    id: match ? String(match.gid) : own, altIds: [own, ...(match ? [String(match.gid)] : [])], title: it.title, url: it.url, body: html, bodyKind: 'html',
    image: it.image || steam.getHeaderImage(appId), icon: await steamIcon(appId),
    date: it.date, version: null, game: name, source: 'Steam',
    buttons: [{ label: 'Open store page', url: `https://store.steampowered.com/app/${appId}` }],
  };
}

/** Steam's news API with the whole post (maxlength=0: any other value gives a short, flattened summary). Used if the feed fails. */
async function steamApiLatest(appId, name) {
  const n = (await steam.getGameNews(appId, 5))[0];
  if (!n) return null;
  return {
    id: String(n.gid), title: n.title, url: `https://store.steampowered.com/news/app/${appId}/view/${n.gid}`, body: n.contents, bodyKind: 'bbcode',
    image: steam.getHeaderImage(appId), icon: await steamIcon(appId),
    date: (n.date || 0) * 1000 || null, version: null, game: name, source: 'Steam',
    buttons: [{ label: 'Open store page', url: `https://store.steampowered.com/app/${appId}` }],
  };
}

async function steamLatest(appId, name) {
  try {
    const fromFeed = await steamFeedLatest(appId, name);
    if (fromFeed) return fromFeed;
  } catch (err) { log('WARN', `Steam's news feed failed for ${name || appId}, using the news API instead`, { err }); }
  return steamApiLatest(appId, name);
}

async function minecraftJava(value, name) {
  const data = await page.fetchJson(`${MC_BASE}/v2/javaPatchNotes.json`);
  const wanted = value === 'java-snapshots' ? 'snapshot' : 'release';
  const e = (data.entries || []).filter(x => x.type === wanted).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
  if (!e) return null;

  let body = e.shortText || '';
  const path = String(e.contentPath || '').replace(/^\//, '');
  if (path) {
    for (const u of [`${MC_BASE}/v2/${path}`, `${MC_BASE}/${path}`]) {
      try { const t = await page.fetchText(u); try { body = JSON.parse(t).body ?? t; } catch { body = t; } break; } catch { /* try next */ }
    }
  }
  return {
    id: String(e.id || e.version), title: e.title || `Minecraft ${e.version}`, url: `https://minecraft.wiki/w/Java_Edition_${encodeURIComponent(e.version)}`,
    body, bodyKind: 'html', image: e.image?.url ? absolute(e.image.url, MC_BASE) : null, icon: null,
    date: Date.parse(e.date) || null, version: e.version, game: name || 'Minecraft: Java Edition', source: 'Minecraft', buttons: [],
  };
}

async function minecraftBedrock(value, name) {
  const preview = value === 'bedrock-preview';
  let articles = null;
  try {
    const secs = (await page.fetchJson(`${ZD_BASE}/sections.json?per_page=100`)).sections || [];
    const sec = secs.find(s => (preview ? /beta.*preview/i : /release\s*changelog/i).test(s.name));
    if (sec) articles = (await page.fetchJson(`${ZD_BASE}/sections/${sec.id}/articles.json?sort_by=created_at&sort_order=desc&per_page=5`)).articles;
  } catch { /* fall back below */ }
  if (!articles?.length) {
    const all = (await page.fetchJson(`${ZD_BASE}/articles.json?sort_by=created_at&sort_order=desc&per_page=40`)).articles || [];
    articles = all.filter(a => /bedrock/i.test(a.title) && (/beta|preview/i.test(a.title) === preview));
  }
  const a = (articles || []).find(x => !x.draft);
  if (!a) return null;
  return {
    id: String(a.id), title: a.title, url: a.html_url, body: a.body, bodyKind: 'html', image: firstImage(a.body), icon: null,
    date: Date.parse(a.created_at) || null, version: verFrom(a.title), game: name || 'Minecraft: Bedrock Edition', source: 'Minecraft', buttons: [],
  };
}

/** Reads a publisher's news page: finds the newest matching article, then reads that article. */
async function pageLatest(key, cfg, sourceId) {
  const html = await page.fetchText(cfg.listing);
  let links = page.findLinks(html, cfg.listing, cfg.re);
  if (cfg.slug) links = links.filter(l => cfg.slug.test(l));
  const url = links[0];
  if (!url) throw new Error(`Couldn't find any patch notes on ${new URL(cfg.listing).hostname} — the site layout may have changed.`);

  const art = await page.fetchText(url);
  const m = page.pageMeta(art);
  const title = (m.title || '').replace(/\s*[|–-]\s*(League of Legends|VALORANT|Site)\s*$/i, '').trim() || cfg.name;
  return {
    id: url, title, url, body: page.mainContent(art), bodyKind: 'html', image: m.image || null, icon: null,
    date: Date.parse(m.published || '') || null, version: verFrom(title), game: cfg.name, source: SOURCES[sourceId].label, buttons: [],
  };
}

async function rssLatest(url, name) {
  const feed = parseFeed(await page.fetchText(url, { accept: 'application/rss+xml,application/atom+xml,application/xml,text/xml;q=0.9,*/*;q=0.8' }));
  const it = feed.items[0];
  if (!it) return null;
  return {
    id: String(it.id), title: it.title, url: it.url, body: it.content, bodyKind: 'html', image: it.image, icon: null,
    date: it.date, version: null, game: name || feed.title || new URL(url).hostname, source: 'RSS', buttons: [],
  };
}

// ── Public ────────────────────────────────────────────────────────────────────

/** Newest update for a source → update object, or null if there is none yet. Throws a readable Error on failure. */
async function fetchLatestFor(source, value, name) {
  const u = await fetchRaw(source, value, name);
  if (u && u.colour == null) u.colour = await dominantColour(u.icon || u.image);   // the embed takes the game's colour
  return u;
}

async function fetchRaw(source, value, name) {
  switch (source) {
    case 'steam':     return steamLatest(value, name);
    case 'rss':       return rssLatest(value, name);
    case 'fortnite':  return fortniteLatest(value, name);
    case 'minecraft': return value.startsWith('bedrock') ? minecraftBedrock(value, name) : minecraftJava(value, name);
    case 'riot': {
      const cfg = PAGES[`${source}:${value}`];
      if (!cfg) throw new Error(`Unknown ${source} game "${value}".`);
      return pageLatest(`${source}:${value}`, cfg, source);
    }
    default: throw new Error(`Unknown update source "${source}".`);
  }
}

/** Convenience: fetch for a database row. */
function fetchLatest(sub) {
  const { source, value } = parseKey(sub.app_id);
  if (!source) return Promise.resolve(null);
  return fetchLatestFor(source, value, sub.game_name);
}

module.exports = { SOURCES, PAGES, fortniteLinks, parseKey, makeKey, isUpdateKey, fetchLatest, fetchLatestFor };
