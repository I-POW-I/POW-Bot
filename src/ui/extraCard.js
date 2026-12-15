/**
 * The card of an extra voice panel: the other calls that have people in them, one block per call, drawn with the same
 * fonts, colours and rows as the main panel card. No buttons and no numbers along the bottom.
 */

const { createCanvas } = require('@napi-rs/canvas');
const rich = require('./richText');
const R = require('./render');
const { T } = R;
const { drawLines, preload, fetchImage, spaced, rule } = R.draw;
const { paintFrame, firstLine, W, PAD, INNER } = require('./panelCard');
const layoutOf = (probe, text, size, maxW, opts) => rich.layout(probe, text, { size, lineH: Math.round(size * 1.25), maxW, markdown: false, colour: T.white, weight: 800, ...opts });

const ROW = 26, GAP = 16, HEAD = 26, NAME = 24, STATUS = 22, MORE = 22;

/**
 * How tall the card is for these calls (each with `rows` and `more`), with or without the line at the end. The same sums as the drawing,
 * so the panels can be split before anything is drawn.
 */
function heightOf(calls, hasTail) {
  let y = PAD + 8 + HEAD;
  for (const c of calls) y += NAME + STATUS + (c.rows || []).length * ROW + (c.more ? MORE : 0) + GAP;
  if (calls.length) y -= GAP;
  if (hasTail) y += 34;
  return y + PAD - 4;
}

const hex = (n) => `#${(n & 0xFFFFFF).toString(16).padStart(6, '0')}`;

/** One line at a fixed size: text that is too long is cut short with an ellipsis instead of being made smaller. */
function oneLine(probe, text, size, maxW, opts = {}) {
  for (let end = text.length; end > 0; end--) {
    const L = layoutOf(probe, end === text.length ? text : `${text.slice(0, end).trimEnd()}…`, size, maxW, opts);
    if (L.lines.length <= 1 || end === 1) return { L: { ...L, lines: L.lines.slice(0, 1), height: L.lines[0]?.h || 0 }, size };
  }
  return { L: { lines: [], height: 0 }, size };
}

/**
 * data = { kind: 'calls', accent, label, position, of,
 *          calls: [{ name, status, rows: [{ avatar, name, text }], more }],
 *          tail }       (`tail`: a line under the last call, like "+ 3 more calls · 7 people")
 */
async function renderCalls(data, opts = {}) {
  R.ensureFonts();
  const probe = createCanvas(10, 10).getContext('2d');
  const calls = data.calls || [];

  // what each call block says: its name, the status in green just under it, then the people
  const blocks = calls.map(c => ({
    c, rows: c.rows || [],
    name: oneLine(probe, c.name, 16, INNER - 18, { weight: 700 }),
    status: oneLine(probe, c.status, 13, INNER - 18, { weight: 600, colour: hex(c.colour ?? 0x57F287) }),
  }));

  let y = PAD + 8;
  const headY = y; y += HEAD;
  for (const b of blocks) {
    b.y = y; y += NAME;
    b.statusY = y; y += STATUS;
    b.rowsY = y; y += b.rows.length * ROW;
    if (b.c.more) { b.moreY = y; y += MORE; }
    y += GAP;
  }
  if (blocks.length) y -= GAP;
  let tailY = null; if (data.tail) { y += 10; tailY = y + 8; y += 24; }
  const H = y + PAD - 4;

  if (opts.dry) return { height: H, width: W };

  const canvas = createCanvas(W * T.scale, H * T.scale), ctx = canvas.getContext('2d');
  ctx.scale(T.scale, T.scale);
  paintFrame(ctx, H, data.accent);

  const images = new Map();
  const avatars = await Promise.all(blocks.map(b => Promise.all(b.rows.map(r => (r.avatar ? fetchImage(r.avatar) : null)))));
  const nameLs = blocks.map(b => b.rows.map(r => firstLine(probe, r.name, 15, 150, { weight: 600 })));
  const timeLs = blocks.map(b => b.rows.map(r => rich.layout(probe, r.text || '', { size: 14, lineH: 20, maxW: INNER - 200, colour: T.muted, markdown: false })));
  await preload([...blocks.flatMap(b => [...b.name.L.lines, ...b.status.L.lines]), ...nameLs.flat().flatMap(n => n.L.lines)], images);

  // top line: the label on the left, which panel this is on the right
  spaced(ctx, String(data.label).toUpperCase(), PAD, headY + 9, '600 11.5px Inter, sans-serif', T.label, 1.5);
  ctx.font = '400 12.5px Inter, sans-serif'; ctx.fillStyle = T.muted; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
  ctx.fillText(`PANEL ${data.position} OF ${data.of}`, W - PAD, headY + 9); ctx.textAlign = 'left';

  blocks.forEach((b, bi) => {
    ctx.fillStyle = hex(b.c.colour ?? 0x57F287); ctx.beginPath(); ctx.arc(PAD + 5, b.y + 11, 3.5, 0, Math.PI * 2); ctx.fill();
    drawLines(ctx, b.name.L.lines, PAD + 18, b.y + 11 - b.name.L.height / 2, images, T.white);
    drawLines(ctx, b.status.L.lines, PAD + 18, b.statusY + 8 - b.status.L.height / 2, images, T.white);

    b.rows.forEach((r, i) => {
      const cy = b.rowsY + i * ROW + 11;
      ctx.save(); ctx.beginPath(); ctx.arc(PAD + 12, cy, 12, 0, Math.PI * 2); ctx.clip();
      if (avatars[bi][i]) ctx.drawImage(avatars[bi][i], PAD, cy - 12, 24, 24);
      else { ctx.fillStyle = '#3a3d52'; ctx.fillRect(PAD, cy - 12, 24, 24); }
      ctx.restore();
      drawLines(ctx, nameLs[bi][i].L.lines, PAD + 36, cy - nameLs[bi][i].L.height / 2, images, T.white);
      if (r.text) drawLines(ctx, timeLs[bi][i].lines, PAD + 200, cy - timeLs[bi][i].height / 2, images, T.muted);
    });
    if (b.moreY != null) { ctx.font = '400 13.5px Inter, sans-serif'; ctx.fillStyle = T.muted; ctx.textBaseline = 'middle'; ctx.fillText(`+ ${b.c.more} more`, PAD + 36, b.moreY + 8); }
  });

  if (tailY != null) {
    rule(ctx, PAD, tailY - 10, INNER);
    ctx.font = '400 13.5px Inter, sans-serif'; ctx.fillStyle = T.muted; ctx.textBaseline = 'middle'; ctx.fillText(data.tail, PAD, tailY + 4);
  }

  const alt = [data.label, `Panel ${data.position} of ${data.of}`, ...calls.map(c => `${c.name}. ${c.status}. ${(c.rows || []).map(r => `${r.name} ${r.text || ''}`.trim()).join(', ')}${c.more ? `, and ${c.more} more` : ''}`), data.tail].filter(Boolean).join('. ').slice(0, 1000);
  return { png: await canvas.encode('png'), links: [], alt, width: W, height: H };
}

module.exports = { renderCalls, heightOf };
