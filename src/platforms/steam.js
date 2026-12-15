const { log } = require('../logger');

async function steamFetch(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Steam ${res.status}`);
  return res.json();
}

async function searchGames(term) {
  try {
    const data = await steamFetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=english&cc=US`);
    return (data.items || []).slice(0, 5).map(i => ({ appid: i.id, name: i.name, tinyImage: i.tiny_image }));
  } catch (err) { log('WARN', 'Steam search failed', { err }); return []; }
}

async function getAppDetails(appId) {
  try {
    const data = await steamFetch(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=US&l=english`);
    const app = data[String(appId)];
    if (!app?.success) return null;
    const d = app.data;
    const platforms = Object.entries(d.platforms || {}).filter(([,v])=>v).map(([k])=>k.charAt(0).toUpperCase()+k.slice(1)).join(', ');
    return {
      name: d.name, headerImage: d.header_image,
      screenshots: d.screenshots?.slice(0,1).map(s=>s.path_full) || [],
      description: d.short_description || null, platforms: platforms || null,
      releaseDate: d.release_date?.date || null, price: d.price_overview || null,
      reviews: d.reviews || (d.metacritic?.score ? `Metacritic: ${d.metacritic.score}/100` : null),
    };
  } catch { return null; }
}

const UPDATE_KEYWORDS = ['update','patch','hotfix','hot fix','changelog','maintenance','build','notes','fix','release','series'];
/** Titles that mean a patch, not a sale or an event. */
const isUpdateTitle = (title) => UPDATE_KEYWORDS.some(kw => String(title || '').toLowerCase().includes(kw));

function isActualUpdate(item) {
  const title = (item.title||'').toLowerCase();
  const ok = item.feedname==='steam_community_announcements'||item.feedname==='steam_updates'||item.feed_type===1;
  return ok && UPDATE_KEYWORDS.some(kw=>title.includes(kw));
}

async function getGameNews(appId, count=5) {
  try {
    const data = await steamFetch(`https://api.steampowered.com/ISteamNews/GetNewsForApp/v0002/?appid=${appId}&count=${count}&maxlength=0&format=json`);
    return (data?.appnews?.newsitems||[]).filter(isActualUpdate);
  } catch (err) { log('WARN', `Steam news failed for ${appId}`, { error: err.message }); return []; }
}

const STEAM_GAME = (appid, name, originalPrice, discountExpiry) => ({
  appid, name, originalPrice,
  headerImage: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg`,
  url: `https://store.steampowered.com/app/${appid}`, discountExpiry: discountExpiry || null,
});

/** Games Steam's own storefront lists as 100% off (the featured lists). Misses promos Steam doesn't feature. */
async function featuredFree() {
  const found = new Map();
  const addIfFree = item => {
    if (item?.discount_percent === 100 && item.final_price === 0 && item.type === 0 && item.id && !found.has(item.id)) {
      found.set(item.id, STEAM_GAME(item.id, item.name, item.original_price, item.discount_expiration));
    }
  };
  const featCat = await steamFetch('https://store.steampowered.com/api/featuredcategories?cc=US&l=en');
  for (const section of Object.values(featCat)) {
    if (typeof section === 'object' && Array.isArray(section?.items)) section.items.forEach(addIfFree);
  }
  try {
    const feat = await steamFetch('https://store.steampowered.com/api/featured/?cc=US&l=en');
    [feat.large_capsules, feat.featured_win, feat.featured_mac, feat.featured_linux].forEach(list => {
      if (Array.isArray(list)) list.forEach(addIfFree);
    });
  } catch { /* the second featured list is a bonus: what was found in the first one is still returned */ }
  return found;
}

/**
 * App ids from Steam's own store search with "On Sale" and "Free" ticked, games only.
 * This finds free to keep promos (like a publisher giving a game away) even when Steam doesn't feature them.
 */
async function searchFreePromos() {
  const url = 'https://store.steampowered.com/search/results/?query&start=0&count=50&specials=1&maxprice=free&category1=998&cc=us&l=english&infinite=1';
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Steam search ${res.status}`);
  const data = await res.json();
  const html = String(data?.results_html || '');
  // Bundles carry several ids ("1,2,3"); only single games match this
  return [...new Set([...html.matchAll(/data-ds-appid="(\d+)"/g)].map(m => Number(m[1])))];
}

/** Checks one app against Steam's price data: a game, normally priced, now at 100% off. Returns the game or null. */
async function verifyFree(appid) {
  const data = await steamFetch(`https://store.steampowered.com/api/appdetails?appids=${appid}&cc=US&l=english`);
  const app = data?.[String(appid)];
  if (!app?.success) return null;
  const d = app.data, price = d.price_overview;
  if (d.type !== 'game' || d.is_free || !price) return null;
  if (price.discount_percent !== 100 || price.final !== 0 || !(price.initial > 0)) return null;
  return STEAM_GAME(appid, d.name, price.initial, null);
}

async function getSteamFreeGames() {
  const found = new Map();
  try { for (const [id, g] of await featuredFree()) found.set(id, g); }
  catch (err) { log('WARN', 'Steam featured free games check failed', { err }); }

  // The search finds what the featured lists miss. Each hit is checked against Steam's price data before it counts
  try {
    const ids = (await searchFreePromos()).filter(id => !found.has(id)).slice(0, 25);
    for (const id of ids) {
      try { const g = await verifyFree(id); if (g) found.set(id, g); }
      catch (err) { log('WARN', `Steam free check failed for ${id}`, { err }); }
    }
  } catch (err) { log('WARN', 'Steam free search failed', { err }); }
  return [...found.values()];
}

/** Review summary for a game: { label: 'Very Positive', positive, total } */
async function getReviews(appId) {
  try {
    const data = await steamFetch(`https://store.steampowered.com/appreviews/${appId}?json=1&language=all&purchase_type=all&num_per_page=0`);
    const q = data?.query_summary;
    return q ? { label: q.review_score_desc || null, positive: q.total_positive || 0, total: q.total_reviews || 0 } : null;
  } catch { return null; }
}

function getHeaderImage(appId) { return `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`; }

module.exports = { searchGames, getAppDetails, getGameNews, getSteamFreeGames, getReviews, isUpdateTitle, getHeaderImage };
