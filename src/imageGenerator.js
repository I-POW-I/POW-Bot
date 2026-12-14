/**
 * Welcome / leave card generator.
 * Uses @napi-rs/canvas — prebuilt Linux x64 binaries, works on Discloud.
 *
 * Design:
 *   - Transparent background (floats on Discord's dark chat)
 *   - Large circular avatar centered
 *   - Bold username text below avatar
 *   - Smaller subtitle line beneath that
 */

const { createCanvas, loadImage } = require('@napi-rs/canvas');
const gifs = require('./gif');

const W        = 640;  // Canvas width
const H        = 350;  // Canvas height (room under the subtitle for the panel styles)
const AVATAR_R = 96;   // Avatar radius (192px diameter)
const AVATAR_X = W / 2;
const AVATAR_Y = 130;

async function fetchAvatar(url) {
  // Force PNG format for consistency
  const pngUrl = url.split('?')[0] + '?size=512&format=png';
  const res    = await fetch(pngUrl, { signal: AbortSignal.timeout(10000) });
  return Buffer.from(await res.arrayBuffer());
}

/** '#RRGGBB' -> 'rgba(r,g,b,a)' */
function rgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

const PANELS = {
  midnight: ['#1b1f3b', '#0b0d1c'],
  aurora:   ['#3a1c71', '#168a9a'],
  sunset:   ['#b3345f', '#e8803a'],
  graphite: ['#2f3136', '#1e1f22'],
};

/** A rounded rectangle path. */
function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The outline of the avatar: a circle or a rounded square of the same size. */
function avatarPath(ctx, grow, shape) {
  if (shape === 'rounded') roundedRect(ctx, AVATAR_X - AVATAR_R - grow, AVATAR_Y - AVATAR_R - grow, (AVATAR_R + grow) * 2, (AVATAR_R + grow) * 2, 36 + grow);
  else { ctx.beginPath(); ctx.arc(AVATAR_X, AVATAR_Y, AVATAR_R + grow, 0, Math.PI * 2); }
}

/** Panel behind the card for the built-in styles. Classic draws nothing (transparent). */
function drawPanel(ctx, style, accent, isLeave) {
  const colours = PANELS[style];
  if (!colours) return;
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, colours[0]); g.addColorStop(1, colours[1]);
  roundedRect(ctx, 2, 2, W - 4, H - 4, 28);
  ctx.fillStyle = g; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.stroke();
  if (style === 'midnight') {   // an accent edge down the left side
    ctx.save(); roundedRect(ctx, 2, 2, W - 4, H - 4, 28); ctx.clip();
    ctx.fillStyle = accent || (isLeave ? '#747F8D' : '#5865F2'); ctx.fillRect(0, 0, 10, H);
    ctx.restore();
  }
}

/** Download a picture (a banner). Throws when Discord's picture server will not give it or it is too big. */
async function download(url, maxBytes = 8 * 1024 * 1024) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`picture answered ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new Error('picture too big');
  return buf;
}

/**
 * The member's profile banner filling the card (cropped to fit), darkened a little, more so at the bottom, so the name stays easy to read.
 * `img` is a loaded image or a canvas (one frame of an animated banner).
 */
function paintBanner(ctx, img) {
  const x = 2, y = 2, w = W - 4, h = H - 4, scale = Math.max(w / img.width, h / img.height);
  ctx.save();
  roundedRect(ctx, x, y, w, h, 28); ctx.clip();
  ctx.drawImage(img, x + (w - img.width * scale) / 2, y + (h - img.height * scale) / 2, img.width * scale, img.height * scale);
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, 'rgba(0,0,0,0.25)'); g.addColorStop(0.5, 'rgba(0,0,0,0.35)'); g.addColorStop(1, 'rgba(0,0,0,0.75)');
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  ctx.restore();
  roundedRect(ctx, x, y, w, h, 28); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.stroke();
}

/** The still banner on the card. Returns false, leaving the card as it was, when the banner cannot be loaded. */
async function drawBanner(ctx, url) {
  try { paintBanner(ctx, await loadImage(await download(url))); return true; } catch { return false; }
}

/** The avatar with its ring, then the name and subtitle: everything that sits on top of the background. */
async function drawFront(ctx, type, displayName, avatarUrl, opts, lightText) {
  const isLeave = type === 'leave';
  const accent  = /^#[0-9a-f]{6}$/i.test(opts.accent || '') ? opts.accent : null;
  const titleText = opts.title || displayName;
  const subtitleText = opts.subtitle !== undefined ? opts.subtitle : (isLeave ? `${displayName} has left the server` : '');
  const shape = opts.shape === 'rounded' ? 'rounded' : 'circle';

  // Subtle shadow ring so avatar stands out against dark backgrounds
  ctx.save();
  ctx.shadowColor = accent ? rgba(accent, 0.6) : isLeave ? 'rgba(100,100,100,0.5)' : 'rgba(88,101,242,0.6)';
  ctx.shadowBlur  = 28;
  avatarPath(ctx, 2, shape);
  ctx.strokeStyle = accent ? rgba(accent, 0.9) : isLeave ? 'rgba(120,120,120,0.8)' : 'rgba(255,255,255,0.25)';
  ctx.lineWidth   = 3;
  ctx.stroke();
  ctx.restore();

  try {
    const buf = await fetchAvatar(avatarUrl);
    const img = await loadImage(buf);

    // Clip avatar to circle
    ctx.save();
    avatarPath(ctx, 0, shape);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(img, AVATAR_X - AVATAR_R, AVATAR_Y - AVATAR_R, AVATAR_R * 2, AVATAR_R * 2);
    ctx.restore();
  } catch {
    // Fallback: plain coloured circle if avatar fails to load
    avatarPath(ctx, 0, shape);
    ctx.fillStyle = accent || (isLeave ? '#747F8D' : '#5865F2');
    ctx.fill();
  }

  ctx.textAlign    = 'center';
  ctx.textBaseline = 'middle';

  // Shrink long text to fit, then truncate as a last resort
  let size = 50;
  ctx.font = `bold ${size}px sans-serif`;
  while (size > 26 && ctx.measureText(titleText).width > W - 60) { size -= 2; ctx.font = `bold ${size}px sans-serif`; }
  let name = titleText;
  while (name.length > 1 && ctx.measureText(name).width > W - 60) {
    name = name.slice(0, -1);
  }
  if (name !== titleText) name += '…';

  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur  = 6;
  ctx.fillText(name, W / 2, AVATAR_Y + AVATAR_R + 44);
  ctx.shadowBlur  = 0;

  if (subtitleText) {
    ctx.font      = '22px sans-serif';
    ctx.fillStyle = lightText ? '#e5e7eb' : '#9ca3af';

    const subtitle = subtitleText;

    // Truncate subtitle too
    let sub = subtitle;
    while (sub.length > 1 && ctx.measureText(sub).width > W - 80) {
      sub = sub.slice(0, -1);
    }
    if (sub !== subtitle) sub += '…';

    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur  = 4;
    ctx.fillText(sub, W / 2, AVATAR_Y + AVATAR_R + 82);
  }
}

/**
 * Generate a welcome or leave card.
 * @param {'welcome'|'leave'} type
 * @param {string}  displayName  Member's display name
 * @param {string}  avatarUrl    Discord avatar URL
 * @param {number}  memberCount  Guild member count
 * @param {{ title?: string, subtitle?: string, accent?: string|null, style?: string, shape?: string, bannerUrl?: string|null }} [opts]  Server-customised text, colour and look; `bannerUrl` (a still picture) is drawn as the background
 * @returns {Buffer}  PNG image buffer
 */
async function generateCard(type, displayName, avatarUrl, memberCount, opts = {}) {
  const canvas = createCanvas(W, H);
  const ctx    = canvas.getContext('2d');
  const accent = /^#[0-9a-f]{6}$/i.test(opts.accent || '') ? opts.accent : null;

  // Classic is transparent; the other styles draw a panel first
  drawPanel(ctx, opts.style, accent, type === 'leave');
  const hasBanner = opts.bannerUrl ? await drawBanner(ctx, opts.bannerUrl) : false;   // over the panel, so a missing banner leaves the chosen style
  await drawFront(ctx, type, displayName, avatarUrl, opts, hasBanner);
  return canvas.encode('png');   // not toBuffer: that one stops the whole bot while the picture is made
}

const ANIMATION = { maxFrames: 50, maxMs: 8000, maxBytes: 7.5 * 1024 * 1024, maxSourcePixels: 1_000_000 };

/**
 * The same card with an animated banner (a GIF) behind it, as an animated GIF.
 * Returns null when it cannot be done: the banner is not really animated, too big, too slow to draw or the result is too large for Discord.
 * The caller then uses the still card. Long banners are thinned to at most 50 frames, keeping their running time.
 * @param {string} opts.bannerGifUrl  The animated banner (GIF)
 * @returns {Promise<Buffer|null>}
 */
async function generateAnimatedCard(type, displayName, avatarUrl, memberCount, opts = {}) {
  const started = Date.now();
  const tooSlow = () => Date.now() - started > ANIMATION.maxMs;
  const accent = /^#[0-9a-f]{6}$/i.test(opts.accent || '') ? opts.accent : null;
  const source = gifs.readGif(await download(opts.bannerGifUrl), { maxPixels: ANIMATION.maxSourcePixels });
  if (source.frames.length < 2) return null;

  // The parts that do not move are drawn once: the panel behind, and the avatar and text in front
  const back = createCanvas(W, H), front = createCanvas(W, H);
  drawPanel(back.getContext('2d'), opts.style, accent, type === 'leave');
  await drawFront(front.getContext('2d'), type, displayName, avatarUrl, opts, true);

  const step = Math.ceil(source.frames.length / ANIMATION.maxFrames);
  const card = createCanvas(W, H), cctx = card.getContext('2d');
  const still = createCanvas(source.width, source.height), sctx = still.getContext('2d');
  const data = sctx.createImageData(source.width, source.height);
  const pictures = [], delays = [];
  let i = 0, pending = 0;
  for (const f of gifs.frames(source)) {
    pending += f.delay;
    i++;
    if (i % step !== 0 && i !== source.frames.length) continue;   // thinned out: its delay is added to the next frame shown
    data.data.set(f.rgba); sctx.putImageData(data, 0, 0);
    cctx.clearRect(0, 0, W, H);
    cctx.drawImage(back, 0, 0);
    paintBanner(cctx, still);
    cctx.drawImage(front, 0, 0);
    pictures.push(cctx.getImageData(0, 0, W, H).data);
    delays.push(pending); pending = 0;
    if (tooSlow()) return null;
    await new Promise(resolve => setImmediate(resolve));   // let the bot do other things between frames
  }

  // One set of 255 colours for the whole animation (the last colour number is kept for the see-through corners), taken from frames spread across it
  const picks = pictures.filter((_, n) => n % Math.max(1, Math.floor(pictures.length / 6)) === 0);
  const palette = gifs.buildPalette(picks, 255);
  const index = gifs.indexer(palette, 255);
  const out = pictures.map((rgba, n) => ({ indices: index(rgba), delay: delays[n] }));
  if (tooSlow()) return null;
  const buffer = gifs.writeGif({ width: W, height: H, palette, transparent: 255, frames: out });
  return buffer.length <= ANIMATION.maxBytes ? buffer : null;
}

module.exports = { generateCard, generateAnimatedCard, STYLE_KEYS: ['classic', ...Object.keys(PANELS)] };
