/**
 * The banner image for the Embed with fields and Container formats: a wide dark banner with a soft glow in the post's colour, a thin accent
 * line, a small label (usually the server's name) and the title in large type. Drawn here, so nothing is downloaded.
 */

const { createCanvas } = require('@napi-rs/canvas');
const { ensureFonts } = require('./render');

const W = 1200, H = 320;
const rgb = (n) => { const v = Number(n) & 0xFFFFFF; return [v >> 16, (v >> 8) & 255, v & 255]; };
const rgba = (n, a) => { const [r, g, b] = rgb(n); return `rgba(${r},${g},${b},${a})`; };

/** Emoji and other pictures are not in the banner font, so they are left out of the picture (the post itself keeps them). */
const plain = (t) => String(t || '').replace(/[\p{Extended_Pictographic}‍️]/gu, '').replace(/<[^>]+>/g, '').replace(/[*_`~#>]/g, '').replace(/\s+/g, ' ').trim();

/** Make the title fit on one or two lines at the largest size that works. */
function layout(ctx, title, maxW) {
  for (let size = 84; size >= 44; size -= 4) {
    ctx.font = `800 ${size}px Inter, sans-serif`;
    if (ctx.measureText(title).width <= maxW) return { size, lines: [title] };
  }
  const words = title.split(' '); let size = 52;
  ctx.font = `800 ${size}px Inter, sans-serif`;
  const lines = [''];
  for (const w of words) {
    const next = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${w}` : w;
    if (ctx.measureText(next).width <= maxW || !lines[lines.length - 1]) lines[lines.length - 1] = next; else lines.push(w);
  }
  if (lines.length > 2) { lines.length = 2; lines[1] = `${lines[1].slice(0, Math.max(1, lines[1].length - 1))}…`; }
  return { size, lines };
}

/** @returns {Buffer} a PNG */
function make({ title, label, colour = 0x5865F2 }) {
  ensureFonts();
  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');

  ctx.fillStyle = '#14151a'; ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.12, H * 0.1, 10, W * 0.12, H * 0.1, W * 0.75);
  glow.addColorStop(0, rgba(colour, 0.55)); glow.addColorStop(0.5, rgba(colour, 0.14)); glow.addColorStop(1, rgba(colour, 0));
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);

  const far = ctx.createRadialGradient(W * 0.98, H * 1.05, 10, W * 0.98, H * 1.05, W * 0.5);
  far.addColorStop(0, rgba(colour, 0.28)); far.addColorStop(1, rgba(colour, 0));
  ctx.fillStyle = far; ctx.fillRect(0, 0, W, H);

  // a faint grid of dots, fading out to the right
  for (let x = 28; x < W; x += 34) for (let y = 26; y < H; y += 34) {
    ctx.fillStyle = `rgba(255,255,255,${Math.max(0, 0.06 * (1 - x / W))})`;
    ctx.beginPath(); ctx.arc(x, y, 1.6, 0, Math.PI * 2); ctx.fill();
  }

  // accent bar on the left edge and a thin line along the bottom
  ctx.fillStyle = rgba(colour, 1); ctx.fillRect(0, 0, 10, H);
  const line = ctx.createLinearGradient(0, 0, W, 0); line.addColorStop(0, rgba(colour, 0.9)); line.addColorStop(1, rgba(colour, 0));
  ctx.fillStyle = line; ctx.fillRect(0, H - 4, W, 4);

  const text = plain(title) || 'Welcome', small = plain(label).toUpperCase().slice(0, 60);
  const padX = 72, { size, lines } = layout(ctx, text, W - padX * 2);
  const block = lines.length * size * 1.12, top = (H - block) / 2 + (small ? 18 : 0);

  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  if (small) {
    ctx.font = '700 22px Inter, sans-serif'; ctx.fillStyle = rgba(colour, 1);
    let x = padX; for (const ch of small) { ctx.fillText(ch, x, top - size * 0.95); x += ctx.measureText(ch).width + 4; }
  }
  ctx.font = `800 ${size}px Inter, sans-serif`;
  lines.forEach((l, i) => {
    const y = top + size * 0.82 + i * size * 1.12;
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillText(l, padX + 3, y + 4);
    ctx.fillStyle = '#ffffff'; ctx.fillText(l, padX, y);
  });
  return canvas.toBuffer('image/png');
}

module.exports = { make, plain, W, H };
