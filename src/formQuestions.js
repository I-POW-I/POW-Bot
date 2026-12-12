/**
 * Questions for ticket forms and applications.
 *
 * Both features ask their questions the same way, so the shared parts live here:
 *   - reading and writing a question line, such as
 *       Which platform do you play on? (choice: PC / Xbox / PlayStation)
 *       How old are you? (short) (number 13-99) (decline if <16: You must be 16 or older.)
 *       Tell us more (optional) (min 50) (if 1 = PC)
 *   - answer checks (minimum length, a number in a range, a link)
 *   - questions that only show for some answers, which the bot moves to a later part by itself
 *   - the form window, with dropdown questions
 *
 * A question is stored as { q, long, optional?, type?, options?, min?, number?, link?, cond?, decline? }.
 * Questions saved before this existed have only q, long and optional, and keep working.
 */
const { ModalBuilder, TextInputBuilder, TextInputStyle, LabelBuilder, StringSelectMenuBuilder } = require('discord.js');

const MAX_OPTIONS = 25, MAX_OPTION_LENGTH = 100, MAX_MIN = 1000, DEFAULT_DECLINE = 'Sorry, you do not meet a requirement for this.';
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const lower = (s) => String(s ?? '').trim().toLowerCase();
const uniq = (list) => { const seen = new Set(); return list.filter(v => { const k = lower(v); if (!k || seen.has(k)) return false; seen.add(k); return true; }); };
const splitList = (s) => uniq(String(s).split(/\s*[/|]\s*/).map(v => v.trim()).filter(Boolean));
const numberIn = (text) => { const m = /^\D*(-?\d+(?:[.,]\d+)?)\D*$/.exec(String(text).trim()); return m ? Number(m[1].replace(',', '.')) : null; };

/* ---------- reading and writing a question line ---------- */

/** Reads one flag, such as "choice: A / B" or "min 50". Returns the change to make, or null when the text is not a flag. */
function readFlag(body) {
  let m;
  if (/^short$/i.test(body)) return { long: false };
  if (/^optional$/i.test(body)) return { optional: true };
  if (/^link$/i.test(body)) return { link: true };
  if ((m = /^(choice|multi)\s*:\s*(.+)$/i.exec(body))) return { type: m[1].toLowerCase(), options: splitList(m[2]) };
  if ((m = /^min\s+(\d{1,4})$/i.exec(body))) return { min: Math.min(Number(m[1]), MAX_MIN) };
  if ((m = /^number(?:\s+(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)|\s+(\d+(?:\.\d+)?)\s*\+)?$/i.exec(body))) {
    return { number: m[1] !== undefined ? { min: Number(m[1]), max: Number(m[2]) } : m[3] !== undefined ? { min: Number(m[3]) } : {} };
  }
  if ((m = /^if\s+(\d{1,2})\s*(!=|=)\s*(.+)$/i.exec(body))) return { cond: { q: Number(m[1]), op: m[2], values: splitList(m[3]) } };
  if ((m = /^decline\s+if\s*(<|>|!=|=)\s*([^:]+?)\s*(?::\s*(.+))?$/i.exec(body))) {
    const op = m[1], numeric = op === '<' || op === '>';
    const rule = { op, message: (m[3] || '').trim().slice(0, 300) };
    if (numeric) { const n = Number(m[2].replace(',', '.')); if (!Number.isFinite(n)) return { bad: 'Put a number after < or >, such as (decline if <16).' }; rule.n = n; }
    else rule.values = splitList(m[2]);
    return { decline: rule };
  }
  return null;
}

/**
 * One typed line into a question. `limit` is how long the question may be; `decline` says whether the "decline if" flag is allowed.
 * Returns { question } or { error }.
 */
function parseLine(line, { limit = 200, decline = false } = {}) {
  let text = String(line || '').trim();
  const q = { long: true };
  for (let n = 0; n < 10; n++) {
    const m = /\(([^()]{1,600})\)\s*$/.exec(text);
    if (!m) break;
    const flag = readFlag(m[1].trim());
    if (!flag) break;
    if (flag.bad) return { error: `"${clip(line, 60)}": ${flag.bad}` };
    for (const key of ['type', 'cond', 'decline', 'number', 'min', 'link']) {
      if (flag[key] !== undefined && q[key] !== undefined) return { error: `"${clip(line, 60)}" uses the same option twice.` };
    }
    Object.assign(q, flag);
    text = text.slice(0, m.index).trimEnd();
  }
  if (/\((?:if|decline|choice|multi|number|min|link)\b[^()]*\)/i.test(text)) return { error: `I could not read the brackets in "${clip(line, 70)}". Put them at the end of the line, and keep brackets out of the text you write inside them.` };
  if (!text) return { error: 'A question needs some text before its options.' };
  if (q.type && (!q.options || q.options.length < 2)) return { error: `"${clip(text, 50)}": a ${q.type} question needs at least two choices, split with /.` };
  if (q.options?.length > MAX_OPTIONS) return { error: `"${clip(text, 50)}": a dropdown can have at most ${MAX_OPTIONS} choices.` };
  if (q.type === 'multi' && q.options?.some(o => o.includes(','))) return { error: `"${clip(text, 50)}": the choices of a pick-several question can't contain commas, because the answers are joined with commas.` };
  if (q.options?.some(o => o.length > MAX_OPTION_LENGTH)) return { error: `"${clip(text, 50)}": each choice can be at most ${MAX_OPTION_LENGTH} characters.` };
  if (q.decline && !decline) return { error: `"${clip(text, 50)}": "decline if" only works for applications.` };
  if (q.decline && (q.decline.op === '<' || q.decline.op === '>') && !q.number) q.number = {};
  if (q.type && (q.min || q.number || q.link)) return { error: `"${clip(text, 50)}": a dropdown question can't also have a length, number or link check.` };
  if (q.number && (q.min || q.link)) return { error: `"${clip(text, 50)}": a number question can't also have a length or link check.` };
  if (q.number?.max !== undefined && q.number.max < q.number.min) return { error: `"${clip(text, 50)}": the number range runs the wrong way round.` };
  q.q = text.slice(0, limit);
  if (q.type) delete q.long;
  return { question: q };
}

/** A list of lines into questions, checking the rules that need all the lines (which earlier question a condition points at). */
function parseLines(lines, opts = {}) {
  const out = [];
  for (const line of lines) {
    const r = parseLine(line, opts);
    if (r.error) return { error: r.error };
    out.push(r.question);
  }
  return checkList(out);
}

/** Rules across questions. Returns { questions } or { error }. */
function checkList(qs) {
  for (let k = 0; k < qs.length; k++) {
    const q = qs[k];
    if (q.cond) {
      if (q.cond.q < 1 || q.cond.q > k) return { error: `Question ${k + 1} (${clip(q.q, 40)}): "if ${q.cond.q}" must point at an earlier question. They are numbered from 1, counting every question line.` };
      if (!q.cond.values.length) return { error: `Question ${k + 1}: "if ${q.cond.q}" needs a value to compare with, such as (if ${q.cond.q} = Yes).` };
      const target = qs[q.cond.q - 1];
      if (target.options) {
        const bad = q.cond.values.find(v => !target.options.some(o => lower(o) === lower(v)));
        if (bad) return { error: `Question ${k + 1}: "${bad}" is not one of the choices of question ${q.cond.q}.` };
      }
    }
    if (q.decline?.values && q.options) {
      const bad = q.decline.values.find(v => !q.options.some(o => lower(o) === lower(v)));
      if (bad) return { error: `Question ${k + 1}: "${bad}" is not one of its choices.` };
    }
    if (q.decline && !q.type && !q.number && q.decline.values) { /* a typed answer is compared word for word */ }
  }
  return { questions: qs };
}

/** A question back into the line the editor shows. */
function lineText(q) {
  const f = [];
  if (!q.type && q.long === false) f.push('short');
  if (q.optional) f.push('optional');
  if (q.type && q.options?.length) f.push(`${q.type}: ${q.options.join(' / ')}`);
  if (q.min) f.push(`min ${q.min}`);
  if (q.number) f.push(q.number.max !== undefined ? `number ${q.number.min}-${q.number.max}` : q.number.min !== undefined ? `number ${q.number.min}+` : 'number');
  if (q.link) f.push('link');
  if (q.cond) f.push(`if ${q.cond.q} ${q.cond.op} ${q.cond.values.join(' / ')}`);
  if (q.decline) {
    const d = q.decline;
    f.push(`decline if ${d.op}${d.n !== undefined ? d.n : ` ${(d.values || []).join(' / ')}`}${d.message ? `: ${d.message}` : ''}`);
  }
  return `${q.q}${f.map(x => ` (${x})`).join('')}`;
}

/** The questions numbered the way a condition counts them, each with a short mark for what is special about it. */
function listText(qs, budget = 900) {
  const mark = (q) => [q.type === 'multi' ? 'dropdown, many' : q.type ? 'dropdown' : null, q.min ? `min ${q.min}` : null, q.number ? 'number' : null, q.link ? 'link' : null, q.optional ? 'optional' : null, q.cond ? `only if ${q.cond.q}` : null, q.decline ? 'can decline' : null].filter(Boolean).join(', ');
  let out = '';
  for (let i = 0; i < qs.length; i++) {
    const line = `${i + 1}. ${clip(qs[i].q, 60)}${mark(qs[i]) ? ` *(${mark(qs[i])})*` : ''}`;
    if (out.length + line.length + 1 > budget) { out += '\n…'; break; }
    out += `${out ? '\n' : ''}${line}`;
  }
  return out;
}

/** What can be put in brackets at the end of a question line, for the setup pages. */
const syntaxHelp = (decline = false) => [
  'Put options in brackets at the end of a line, in any order:',
  '`(short)` one-line box · `(optional)` can be left blank',
  '`(choice: PC / Xbox)` pick one from a dropdown · `(multi: A / B / C)` pick several',
  '`(min 50)` at least 50 characters · `(number 16-99)` a number · `(link)` must be a link',
  '`(if 2 = Yes)` only asked when question 2 was answered Yes (`!=` for not)',
  ...(decline ? ['`(decline if <16: You must be 16 or older.)` declines the application on the spot and shows that message. Your team still sees it, marked as declined by a rule. Also `>`, `=` and `!=`.'] : []),
].join('\n');

/** A question as it was saved, made safe to use. Bad data turns into a plain text question. */
function clean(raw, limit = 500) {
  if (!raw?.q) return null;
  const q = { ...raw, q: String(raw.q).slice(0, limit) };
  const options = Array.isArray(raw.options) ? uniq(raw.options.map(String)).map(o => o.slice(0, MAX_OPTION_LENGTH)).slice(0, MAX_OPTIONS) : [];
  if ((raw.type === 'choice' || raw.type === 'multi') && options.length >= 2) q.options = options;
  else { delete q.type; delete q.options; }
  if (raw.cond && !(Number(raw.cond.q) >= 1 && Array.isArray(raw.cond.values))) delete q.cond;
  return q;
}

/* ---------- conditions, checks and the parts ---------- */

/** Does the answer given to an earlier question fit the condition? A question that was skipped can't trigger anything. */
function condMet(cond, answer) {
  if (answer === null || answer === undefined) return false;
  const given = String(answer).split(', ').map(lower).concat(lower(answer));
  const hit = cond.values.some(v => given.includes(lower(v)));
  return cond.op === '!=' ? !hit : hit;
}

/** What is wrong with this answer, as a short phrase, or null when it is fine. */
function problem(q, value) {
  const v = String(value ?? '').trim();
  if (!v) return null;
  if (q.min && v.length < q.min) return `needs at least ${q.min} characters (you wrote ${v.length})`;
  if (q.number) {
    const n = numberIn(v);
    if (n === null) return 'needs a number';
    const { min, max } = q.number;
    if (min !== undefined && max !== undefined && (n < min || n > max)) return `needs a number from ${min} to ${max}`;
    if (min !== undefined && max === undefined && n < min) return `needs a number of ${min} or more`;
  }
  if (q.link && !/https?:\/\/\S+/i.test(v)) return 'needs a link that starts with http:// or https://';
  return null;
}

/** The message to give when the answer fails a "decline if" rule, or null when it passes. */
function declined(q, value) {
  const d = q.decline, v = String(value ?? '').trim();
  if (!d || !v) return null;
  let hit = false;
  if (d.op === '<' || d.op === '>') { const n = numberIn(v); hit = n !== null && (d.op === '<' ? n < d.n : n > d.n); }
  else { const given = v.split(', ').map(lower).concat(lower(v)), any = (d.values || []).some(x => given.includes(lower(x))); hit = d.op === '=' ? any : !any; }
  return hit ? (d.message || DEFAULT_DECLINE) : null;
}

/**
 * The next window of questions. `answers[i]` is the answer to question i, or null/undefined when it was not asked.
 * A question with a condition is left out when the answer does not fit, and moves to a window after the one that holds the question it depends on.
 * `breaks` holds the questions that must start a new window (the parts typed in a ticket form). `all` pretends every condition is met, to count the parts.
 * Returns { items: [{ i, q }], next, skipped: [i] }.
 */
function nextBatch(qs, answers, from, { breaks = new Set(), size = 5, all = false } = {}) {
  const items = [], skipped = [];
  let i = from;
  for (; i < qs.length; i++) {
    if (items.length && (breaks.has(i) || items.length >= size)) break;
    const q = qs[i];
    if (q.cond) {
      const t = q.cond.q - 1;
      if (items.some(x => x.i === t)) break;
      if (!all && !condMet(q.cond, answers[t])) { skipped.push(i); continue; }
    }
    items.push({ i, q });
  }
  return { items, next: i, skipped };
}

/** How many windows the form needs when every question is asked. */
function partCount(qs, opts = {}) {
  let n = 0, from = 0;
  while (from < qs.length) { const b = nextBatch(qs, [], from, { ...opts, all: true }); if (!b.items.length) break; n++; from = b.next; }
  return n;
}

/** The title of a window: the name, and which part it is when the form has several. A form with conditions can't promise how many parts there will be. */
function title(label, n, qs, opts = {}) {
  const total = partCount(qs, opts);
  if (total <= 1 && n === 0) return clip(label, 45);
  const conditional = qs.some(q => q.cond);
  return clip(`${label} (${conditional ? `part ${n + 1}` : `${n + 1} of ${total}`})`, 45);
}

/** Checks the answers of one window. Returns the list of { i, text } that are wrong. */
function checkBatch(items, values) {
  const bad = [];
  items.forEach(({ i, q }, j) => { const p = problem(q, values[j]); if (p) bad.push({ i, j, text: `**${clip(q.q, 120)}** ${p}` }); });
  return bad;
}

/** The first "decline if" message hit by the answers of one window, or null. */
function firstDecline(items, values) {
  for (let j = 0; j < items.length; j++) { const m = declined(items[j].q, values[j]); if (m) return m; }
  return null;
}

/* ---------- the form window ---------- */

/**
 * The window for one part. `items` come from nextBatch. `values` are earlier answers to fill in again after a failed check.
 * `isLong(q)` says whether a text answer gets the big box; `longMax` and `shortMax` are the length limits.
 */
function modal({ customId, title, items, values = [], isLong, longMax = 1000, shortMax = 200 }) {
  const m = new ModalBuilder().setCustomId(customId).setTitle(clip(title, 45));
  items.forEach(({ q }, j) => {
    const value = values[j];
    if (q.options) {
      const picked = [...String(value || '').split(', '), String(value || '')].map(lower);
      const menu = new StringSelectMenuBuilder().setCustomId(`q${j}`).setPlaceholder(q.type === 'multi' ? 'Choose one or more' : 'Choose one')
        .setMinValues(q.optional ? 0 : 1).setMaxValues(q.type === 'multi' ? q.options.length : 1).setRequired(q.optional !== true)
        .addOptions(q.options.map(o => ({ label: o, value: o, default: picked.includes(lower(o)) })));
      const label = new LabelBuilder().setLabel(clip(q.q, 45)).setStringSelectMenuComponent(menu);
      if (q.q.length > 45) label.setDescription(clip(q.q, 100));
      m.addLabelComponents(label);
      return;
    }
    const long = isLong(q) || (q.min || 0) > shortMax, max = long ? longMax : shortMax;
    const input = new TextInputBuilder().setCustomId(`q${j}`).setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(q.optional !== true).setMaxLength(max);
    if (q.min) input.setMinLength(Math.min(q.min, max));
    if (value) input.setValue(String(value).slice(0, max));
    const label = new LabelBuilder().setLabel(clip(q.q, 45)).setTextInputComponent(input);
    if (q.q.length > 45) label.setDescription(clip(q.q, 100));
    m.addLabelComponents(label);
  });
  return m;
}

/** The answers typed or picked in a submitted window, in the order of `items`. */
function read(interaction, items) {
  return items.map(({ q }, j) => {
    if (q.options) {
      let picked = [];
      try { picked = interaction.fields.getStringSelectValues(`q${j}`) || []; } catch { picked = []; }
      return picked.filter(v => q.options.includes(v)).join(', ');
    }
    return interaction.fields.getTextInputValue(`q${j}`).trim();
  });
}

module.exports = {
  MAX_OPTIONS, DEFAULT_DECLINE,
  parseLine, parseLines, checkList, lineText, listText, syntaxHelp, clean,
  condMet, problem, declined, nextBatch, partCount, title, checkBatch, firstDecline, numberIn,
  modal, read,
};
