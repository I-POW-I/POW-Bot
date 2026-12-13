/**
 * The banner image for the Embed with fields and Container formats: a wide dark banner that takes on the post's colour towards the right,
 * with a field of dots, a small label (usually the server's name) and the title in large type. Drawn here, so nothing is downloaded.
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

/** `a` moved towards `b` by `t` (0 to 1), as an [r, g, b] list. */
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const css = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/** @returns {Buffer} a PNG */
function make({ title, label, colour = 0x5865F2 }) {
  ensureFonts();
  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  const base = rgb(colour), ink = [11, 13, 22];

  // dark on the left, the post's colour coming through towards the right
  const bg = ctx.createLinearGradient(0, 0, W, 0);
  bg.addColorStop(0, css(ink)); bg.addColorStop(1, css(mix(ink, base, 0.42)));
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  // a field of dots that grows from the middle to the right edge
  for (let x = 13; x < W; x += 26) for (let y = 13; y < H; y += 26) {
    const t = Math.max(0, (x - W * 0.45) / (W * 0.55)), r = t * 9;
    if (r < 0.4) continue;
    ctx.fillStyle = css(mix(base, [255, 255, 255], 0.15), 0.1 + t * 0.35);
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }

  ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1.5; ctx.strokeRect(18, 18, W - 36, H - 36);

  const text = plain(title) || 'Welcome', small = plain(label).toUpperCase().slice(0, 60);
  const padX = 64, { size, lines } = layout(ctx, text, W * 0.62);
  // the label and the title are placed as one group, centred between the frame and the bar at the bottom
  const labelH = small ? 21 + 34 : 0, caps = size * 0.73, group = labelH + caps + (lines.length - 1) * size * 1.12;
  const areaTop = 40, areaH = H - 62 - 28 - areaTop, first = areaTop + (areaH - group) / 2 + labelH + caps;

  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  if (small) {
    ctx.font = '700 21px Inter, sans-serif'; ctx.fillStyle = css(mix(base, [255, 255, 255], 0.5));
    let x = padX; for (const ch of small) { ctx.fillText(ch, x, first - caps - 34); x += ctx.measureText(ch).width + 5; }
  }
  ctx.font = `800 ${size}px Inter, sans-serif`; ctx.fillStyle = '#ffffff';
  lines.forEach((l, i) => ctx.fillText(l, padX, first + i * size * 1.12));

  ctx.fillStyle = css(base); ctx.fillRect(padX, H - 62, 90, 6);
  return canvas.toBuffer('image/png');
}

module.exports = { make, plain, W, H };
