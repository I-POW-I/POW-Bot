/**
 * The rank card: one picture with a member's level, rank, xp bar, messages and voice time. Drawn here, so it needs no outside service.
 * Falls back to the caller's embed when the picture cannot be made.
 */

const { createCanvas } = require('@napi-rs/canvas');
const { duration } = require('./duration');

const W = 760, H = 240;
const STYLES = { midnight: ['#1b1f3b', '#0b0d1c'], aurora: ['#3a1c71', '#168a9a'], sunset: ['#b3345f', '#e8803a'], graphite: ['#2f3136', '#1e1f22'] };

const num = (n) => Number(n).toLocaleString('en-GB');
const short = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}K` : num(n);

function round(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

async function avatar(url) {
  try { return (await require('./ui/render').draw.fetchImage(`${String(url).split('?')[0]}?size=256&format=png`)) || null; } catch { return null; }
}

/**
 * @param {object} d  { name, avatarUrl, level, into, need, xp, rank, msgs, voiceMs, accent, style }
 * @returns {Promise<Buffer>} a PNG
 */
async function draw(d) {
  require('./ui/render').ensureFonts();
  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  const accent = /^#[0-9a-f]{6}$/i.test(d.accent || '') ? d.accent : '#5865F2';
  const [a, b] = STYLES[d.style] || STYLES.graphite;
  const grad = ctx.createLinearGradient(0, 0, W, H); grad.addColorStop(0, a); grad.addColorStop(1, b);
  round(ctx, 0, 0, W, H, 28); ctx.fillStyle = grad; ctx.fill();
  ctx.save(); round(ctx, 0, 0, W, H, 28); ctx.clip(); ctx.fillStyle = accent; ctx.fillRect(0, 0, 8, H); ctx.restore();

  // avatar
  const img = await avatar(d.avatarUrl), cx = 40 + 80, cy = H / 2;
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, 80, 0, Math.PI * 2); ctx.closePath(); ctx.clip();
  if (img) ctx.drawImage(img, cx - 80, cy - 80, 160, 160); else { ctx.fillStyle = '#4f545c'; ctx.fillRect(cx - 80, cy - 80, 160, 160); }
  ctx.restore();
  ctx.lineWidth = 5; ctx.strokeStyle = accent; ctx.beginPath(); ctx.arc(cx, cy, 82, 0, Math.PI * 2); ctx.stroke();

  // name
  const left = 250, right = W - 36;
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  let size = 36; ctx.font = `bold ${size}px Inter, sans-serif`;
  while (size > 20 && ctx.measureText(d.name).width > right - left - 200) { size -= 2; ctx.font = `bold ${size}px Inter, sans-serif`; }
  ctx.fillText(d.name, left, 78);

  // level and rank, right aligned
  ctx.textAlign = 'right';
  ctx.font = 'bold 22px Inter, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fillText('LEVEL', right - 70, 56);
  ctx.font = 'bold 44px Inter, sans-serif'; ctx.fillStyle = accent; ctx.fillText(String(d.level), right, 60);
  ctx.font = 'bold 20px Inter, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillText(d.rank ? `RANK #${num(d.rank)}` : 'UNRANKED', right, 90);

  // the bar
  const bx = left, by = 118, bw = right - left, bh = 30, fill = Math.max(0, Math.min(1, d.need ? d.into / d.need : 0));
  ctx.fillStyle = 'rgba(0,0,0,0.35)'; round(ctx, bx, by, bw, bh, 15); ctx.fill();
  if (fill > 0) { ctx.save(); round(ctx, bx, by, bw, bh, 15); ctx.clip(); ctx.fillStyle = accent; ctx.fillRect(bx, by, Math.max(bh, bw * fill), bh); ctx.restore(); }
  ctx.textAlign = 'left'; ctx.font = '18px Inter, sans-serif'; ctx.fillStyle = '#ffffff'; ctx.fillText(`${num(d.into)} / ${num(d.need)} xp to level ${d.level + 1}`, bx, by + bh + 28);

  // numbers
  const stats = [['MESSAGES', short(d.msgs)], ['IN VOICE', d.voiceMs ? duration(d.voiceMs, { short: true }) : '0m'], ['TOTAL XP', short(d.xp)]];
  stats.forEach(([label, value], i) => {
    const x = left + i * 165;
    ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.font = 'bold 14px Inter, sans-serif'; ctx.fillText(label, x, 200);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px Inter, sans-serif'; ctx.fillText(value, x, 226);
  });
  return canvas.encode('png');   // not toBuffer: that one stops the whole bot while the picture is made
}

module.exports = { draw, W, H, STYLES };
