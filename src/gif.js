/**
 * Reading and writing animated GIFs, so the welcome card can use an animated profile banner.
 * Plain JavaScript with no packages: readGif/frames take a GIF apart, buildPalette/indexer turn
 * pictures into 256 colours, and writeGif puts the frames back together.
 * Used by src/imageGenerator.js.
 */

class GifError extends Error {}

/** Take a GIF file apart. Throws a GifError when it is not a GIF, is cut short or is too big. */
function readGif(buf, { maxPixels = 4_000_000, maxFrames = 400 } = {}) {
  let p = 0;
  const need = (n) => { if (p + n > buf.length) throw new GifError('the GIF is cut short'); };
  const u8 = () => { need(1); return buf[p++]; };
  const u16 = () => { need(2); const v = buf[p] | (buf[p + 1] << 8); p += 2; return v; };
  const skipBlocks = () => { for (;;) { const n = u8(); if (!n) return; need(n); p += n; } };

  need(13);
  const sig = buf.toString('latin1', 0, 6);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') throw new GifError('not a GIF');
  p = 6;
  const width = u16(), height = u16(), flags = u8();
  u8(); u8();   // background colour and pixel shape, not needed
  if (!width || !height || width * height > maxPixels) throw new GifError('the GIF is too big');
  let globalTable = null;
  if (flags & 0x80) { const n = 3 << ((flags & 7) + 1); need(n); globalTable = buf.subarray(p, p + n); p += n; }

  const frames = [];
  let gce = null;
  while (p < buf.length) {
    const b = u8();
    if (b === 0x3B) break;   // the end
    if (b === 0x21) {        // an extension: only the one that holds delay, disposal and transparency matters
      const label = u8();
      if (label === 0xF9) {
        const n = u8(); need(n);
        if (n >= 4) { const f = buf[p]; gce = { disposal: (f >> 2) & 7, transparent: f & 1 ? buf[p + 3] : -1, delay: buf[p + 1] | (buf[p + 2] << 8) }; }
        p += n;
      }
      skipBlocks();
      continue;
    }
    if (b !== 0x2C) throw new GifError('unexpected data in the GIF');
    const x = u16(), y = u16(), w = u16(), h = u16(), f = u8();
    let table = globalTable;
    if (f & 0x80) { const n = 3 << ((f & 7) + 1); need(n); table = buf.subarray(p, p + n); p += n; }
    if (!table) throw new GifError('the GIF has no colours');
    const minCode = u8();
    const chunks = [];
    for (;;) { const n = u8(); if (!n) break; need(n); chunks.push(buf.subarray(p, p + n)); p += n; }
    frames.push({ x, y, w, h, interlaced: !!(f & 0x40), table, minCode, data: Buffer.concat(chunks), gce });
    gce = null;
    if (frames.length > maxFrames) throw new GifError('the GIF has too many frames');
  }
  if (!frames.length) throw new GifError('the GIF has no pictures');
  return { width, height, frames };
}

/** The colour numbers of one frame (w*h of them), from its compressed data. */
function lzwDecode(data, minCode, outLen) {
  if (minCode < 2 || minCode > 8) throw new GifError('bad GIF data');
  const out = new Uint8Array(outLen);
  const clear = 1 << minCode, eoi = clear + 1;
  const prefix = new Uint16Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097);
  for (let i = 0; i < clear; i++) suffix[i] = i;
  let size = minCode + 1, next = eoi + 1, mask = (1 << size) - 1;
  let old = -1, first = 0, bits = 0, acc = 0, pos = 0, op = 0;
  while (op < outLen) {
    while (bits < size) { if (pos >= data.length) return out; acc |= data[pos++] << bits; bits += 8; }
    let code = acc & mask; acc >>>= size; bits -= size;
    if (code === clear) { size = minCode + 1; next = eoi + 1; mask = (1 << size) - 1; old = -1; continue; }
    if (code === eoi) break;
    if (old === -1) { if (code >= clear) throw new GifError('bad GIF data'); out[op++] = suffix[code]; old = code; first = code; continue; }
    const inCode = code;
    let sp = 0;
    if (code >= next) { if (code > next) throw new GifError('bad GIF data'); stack[sp++] = first; code = old; }
    while (code >= clear) { stack[sp++] = suffix[code]; code = prefix[code]; }
    first = suffix[code]; stack[sp++] = first;
    if (next < 4096) { prefix[next] = old; suffix[next] = first; next++; if ((next & mask) === 0 && size < 12) { size++; mask = (1 << size) - 1; } }
    old = inCode;
    while (sp > 0 && op < outLen) out[op++] = stack[--sp];
  }
  return out;
}

/**
 * Go through the frames one after another as full pictures (RGBA, width*height*4), with each frame's
 * position, transparency and disposal applied. The same array is reused, so use or copy it before asking for the next.
 * Yields { rgba, delay } with the delay in hundredths of a second.
 */
function* frames(gif) {
  const { width, height } = gif;
  const canvas = new Uint8ClampedArray(width * height * 4);
  for (const f of gif.frames) {
    const g = f.gce || { disposal: 0, transparent: -1, delay: 10 };
    const saved = g.disposal === 3 ? canvas.slice() : null;
    const idx = lzwDecode(f.data, f.minCode, f.w * f.h);
    const rows = new Int32Array(f.h);
    if (f.interlaced) {
      let r = 0;
      for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = start; y < f.h; y += step) rows[r++] = y;
    } else for (let y = 0; y < f.h; y++) rows[y] = y;
    const t = f.table;
    for (let r = 0; r < f.h; r++) {
      const y = f.y + rows[r];
      if (y >= height) continue;
      for (let x = 0; x < f.w; x++) {
        const px = f.x + x;
        if (px >= width) break;
        const c = idx[r * f.w + x];
        if (c === g.transparent || c * 3 + 2 >= t.length) continue;
        const o = (y * width + px) * 4;
        canvas[o] = t[c * 3]; canvas[o + 1] = t[c * 3 + 1]; canvas[o + 2] = t[c * 3 + 2]; canvas[o + 3] = 255;
      }
    }
    yield { rgba: canvas, delay: g.delay > 1 ? g.delay : 10 };   // players treat 0 and 1 as a tenth of a second
    if (g.disposal === 2) {
      for (let y = f.y; y < Math.min(height, f.y + f.h); y++) canvas.fill(0, (y * width + f.x) * 4, (y * width + Math.min(width, f.x + f.w)) * 4);
    } else if (g.disposal === 3 && saved) canvas.set(saved);
  }
}

// ---------- colours ----------

const KEY = (r, g, b) => ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);   // 6 bits per colour: 262,144 shades

/**
 * A palette of up to `size` colours that suits the given pictures (RGBA arrays), by median cut on a histogram of their shades.
 * Looks at every `step`th pixel. Returns a Uint8Array of r,g,b triples.
 */
function buildPalette(pictures, size = 255, step = 3) {
  const hist = new Uint32Array(1 << 18);
  for (const rgba of pictures) for (let i = 0; i < rgba.length; i += 4 * step) if (rgba[i + 3] >= 128) hist[KEY(rgba[i], rgba[i + 1], rgba[i + 2])]++;
  const keys = [];
  for (let k = 0; k < hist.length; k++) if (hist[k]) keys.push(k);
  const rgbOf = (k) => [((k >> 12) & 63) << 2 | 2, ((k >> 6) & 63) << 2 | 2, (k & 63) << 2 | 2];
  if (!keys.length) return new Uint8Array(3);
  let boxes = [keys];
  const spread = (box) => {
    let lo = [255, 255, 255], hi = [0, 0, 0];
    for (const k of box) { const c = rgbOf(k); for (let i = 0; i < 3; i++) { if (c[i] < lo[i]) lo[i] = c[i]; if (c[i] > hi[i]) hi[i] = c[i]; } }
    const r = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], ch = r[0] >= r[1] && r[0] >= r[2] ? 0 : r[1] >= r[2] ? 1 : 2;
    return { ch, range: r[ch] };
  };
  while (boxes.length < size) {
    let best = -1, bestScore = 0, bestCh = 0;
    boxes.forEach((box, i) => {
      if (box.length < 2) return;
      const s = spread(box), score = s.range * Math.log2(box.length + 1);
      if (score > bestScore) { best = i; bestScore = score; bestCh = s.ch; }
    });
    if (best < 0) break;
    const box = boxes[best];
    box.sort((a, b) => rgbOf(a)[bestCh] - rgbOf(b)[bestCh]);
    let total = 0; for (const k of box) total += hist[k];
    let acc = 0, cut = 1;
    for (let i = 0; i < box.length - 1; i++) { acc += hist[box[i]]; cut = i + 1; if (acc * 2 >= total) break; }
    boxes.splice(best, 1, box.slice(0, cut), box.slice(cut));
  }
  const palette = new Uint8Array(boxes.length * 3);
  boxes.forEach((box, i) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (const k of box) { const c = rgbOf(k), w = hist[k]; r += c[0] * w; g += c[1] * w; b += c[2] * w; n += w; }
    palette[i * 3] = Math.round(r / n); palette[i * 3 + 1] = Math.round(g / n); palette[i * 3 + 2] = Math.round(b / n);
  });
  return palette;
}

/** Turns RGBA pictures into colour numbers for `palette`. Pixels that are mostly see-through get `transparent`. */
function indexer(palette, transparent = -1) {
  const n = palette.length / 3, cache = new Int16Array(1 << 18).fill(-1);
  const nearest = (r, g, b) => {
    let best = 0, bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const dr = palette[i * 3] - r, dg = palette[i * 3 + 1] - g, db = palette[i * 3 + 2] - b, d = dr * dr * 2 + dg * dg * 4 + db * db * 3;   // the eye is most sensitive to green
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  };
  return (rgba, out = new Uint8Array(rgba.length / 4)) => {
    for (let i = 0, o = 0; i < rgba.length; i += 4, o++) {
      if (rgba[i + 3] < 128) { out[o] = transparent < 0 ? 0 : transparent; continue; }
      const k = KEY(rgba[i], rgba[i + 1], rgba[i + 2]);
      let c = cache[k];
      if (c < 0) c = cache[k] = nearest(rgba[i], rgba[i + 1], rgba[i + 2]);
      out[o] = c;
    }
    return out;
  };
}

// ---------- writing ----------

/** Compress colour numbers (8 bits each) the way GIF wants. */
function lzwEncode(indices) {
  const minCode = 8, clear = 256, eoi = 257;
  const out = new Uint8Array(Math.ceil(indices.length * 1.5) + 1024);
  const table = new Int32Array(1 << 20).fill(-1);
  let op = 0, acc = 0, nb = 0, size = minCode + 1, next = eoi + 1;
  const emit = (code) => { acc |= code << nb; nb += size; while (nb >= 8) { out[op++] = acc & 255; acc >>>= 8; nb -= 8; } };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i], key = (prefix << 8) | k, c = table[key];
    if (c !== -1) { prefix = c; continue; }
    emit(prefix);
    if (next < 4096) { table[key] = next; if (next === (1 << size)) size++; next++; }
    else { emit(clear); table.fill(-1); size = minCode + 1; next = eoi + 1; }
    prefix = k;
  }
  emit(prefix); emit(eoi);
  if (nb > 0) out[op++] = acc & 255;
  return out.subarray(0, op);
}

/**
 * Put frames together as a looping GIF.
 * @param {{ width: number, height: number, palette: Uint8Array, transparent?: number, frames: { indices: Uint8Array, delay: number }[] }} gif
 *   `palette` is r,g,b triples (up to 256 colours); `delay` is in hundredths of a second.
 */
function writeGif({ width, height, palette, transparent = -1, frames: list }) {
  const parts = [];
  const head = Buffer.alloc(13);
  head.write('GIF89a', 0, 'latin1'); head.writeUInt16LE(width, 6); head.writeUInt16LE(height, 8);
  head[10] = 0xF7;   // a table of 256 colours follows
  parts.push(head);
  const table = Buffer.alloc(768); table.set(palette.subarray(0, 768)); parts.push(table);
  parts.push(Buffer.from([0x21, 0xFF, 0x0B, ...Buffer.from('NETSCAPE2.0', 'latin1'), 0x03, 0x01, 0x00, 0x00, 0x00]));   // repeat for ever
  for (const f of list) {
    const gce = Buffer.from([0x21, 0xF9, 0x04, (1 << 2) | (transparent >= 0 ? 1 : 0), 0, 0, transparent >= 0 ? transparent : 0, 0]);
    gce.writeUInt16LE(Math.max(2, Math.min(65535, Math.round(f.delay))), 4);
    const desc = Buffer.alloc(10); desc[0] = 0x2C; desc.writeUInt16LE(width, 5); desc.writeUInt16LE(height, 7);
    const data = lzwEncode(f.indices), blocks = [];
    for (let i = 0; i < data.length; i += 255) { const n = Math.min(255, data.length - i); blocks.push(Buffer.from([n]), Buffer.from(data.subarray(i, i + n))); }
    parts.push(gce, desc, Buffer.from([8]), ...blocks, Buffer.from([0]));
  }
  parts.push(Buffer.from([0x3B]));
  return Buffer.concat(parts);
}

module.exports = { GifError, readGif, frames, lzwDecode, buildPalette, indexer, lzwEncode, writeGif };
