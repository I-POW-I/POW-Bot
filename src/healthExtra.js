/**
 * The extra things /owner > Health shows: freezes, restarts, the slowest buttons, the backup's age and the Discloud plan.
 * Only reading and wording here; the numbers come from freezeLog.js, restartLog.js, slowAnswers.js, jobs.js and discloud.js.
 */
const globalConfig = require('./globalConfig');

const DAY = 86_400_000;
const BACKUP_LATE_DAYS = 8;          // the bot backs up every 7 days, so a day more is late
const PLAN_WARN_DAYS = 7, PLAN_URGENT_DAYS = 2;
const FREEZE_BAD_MS = 1000;

const ts = (t, f = 'R') => `<t:${Math.floor(t / 1000)}:${f}>`;
const secs = (ms) => `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)} s`;

/** Freezes that count against the bot: 1 s or more, in the last day, not in the busy first minutes after a start. */
function bigFreezes(now = Date.now()) {
  return (globalConfig.get().freezes || []).filter(f => f.ms >= FREEZE_BAD_MS && !f.startup && now - f.at < DAY);
}
function freezeProblem(now = Date.now()) {
  const list = bigFreezes(now);
  if (!list.length) return null;
  const worst = Math.max(...list.map(f => f.ms));
  return `${list.length} freeze${list.length === 1 ? '' : 's'} of a second or more in the last day (worst ${secs(worst)}). Freeze history shows when.`;
}

/** null when the backup is fine, otherwise a sentence about it. A failed backup is already reported by Health itself. */
function backupProblem(cfg = globalConfig.get(), now = Date.now(), uptimeSec = process.uptime()) {
  const last = cfg.backup?.lastAt;
  if (!last) return uptimeSec > DAY / 1000 ? 'No backup has been sent yet' : null;
  const days = (now - last) / DAY;
  return days > BACKUP_LATE_DAYS ? `The last backup is ${Math.floor(days)} days old (they should come every 7)` : null;
}

/** The account answer from Discloud as plain facts, or null. `planDataEnd` is a date, or the word "Subscription". */
function planInfo(user, now = Date.now()) {
  if (!user || typeof user !== 'object') return null;
  const end = user.planDataEnd, left = user.lastDataLeft;
  const subscription = typeof end === 'string' && /subscription/i.test(end);
  let endsAt = null, daysLeft = null;
  if (!subscription && end) { const t = Date.parse(end); if (Number.isFinite(t)) endsAt = t; }
  if (endsAt) daysLeft = (endsAt - now) / DAY;
  else if (!subscription && left && typeof left === 'object' && Number.isFinite(Number(left.days))) daysLeft = Number(left.days) + (Number(left.hours) || 0) / 24;
  return {
    name: user.plan ? String(user.plan) : null, subscription, endsAt, daysLeft,
    ramTotalMb: Number(user.totalRamMb) || null, ramUsedMb: Number(user.ramUsedMb) || null, apps: Array.isArray(user.apps) ? user.apps.length : null,
  };
}
function planProblem(plan) {
  if (!plan || plan.subscription || plan.daysLeft === null) return null;
  if (plan.daysLeft <= 0) return 'Your Discloud plan has run out';
  if (plan.daysLeft <= PLAN_WARN_DAYS) return `Your Discloud plan ends in ${Math.max(1, Math.ceil(plan.daysLeft))} day${Math.ceil(plan.daysLeft) === 1 ? '' : 's'}`;
  return null;
}
const planUrgent = (plan) => !!plan && !plan.subscription && plan.daysLeft !== null && plan.daysLeft <= PLAN_URGENT_DAYS;
function planText(plan) {
  if (!plan) return 'unknown';
  const name = plan.name || 'plan';
  if (plan.subscription) return `${name}, renews by itself`;
  if (plan.daysLeft === null) return name;
  return `${name}, ${plan.daysLeft <= 0 ? 'ended' : `${Math.ceil(plan.daysLeft)} day${Math.ceil(plan.daysLeft) === 1 ? '' : 's'} left`}`;
}

// The account is asked about at most every 10 minutes (it changes by the day).
let userCache = { at: 0, user: null };
async function plan(now = Date.now()) {
  const discloud = require('./discloud');
  if (!discloud.isConfigured()) return null;
  if (now - userCache.at > 10 * 60_000) {
    userCache = { at: now, user: await discloud.getUser().catch(() => userCache.user) };
  }
  return planInfo(userCache.user, now);
}
const _resetPlan = () => { userCache = { at: 0, user: null }; };

// ---- lists for the sub-screens

function freezeLines(list = globalConfig.get().freezes || [], limit = 10) {
  return list.slice(0, limit).map(f => {
    const what = f.doing?.length ? `answering ${f.doing.join(', ')}` : 'not answering anything';
    const jobs = f.jobs?.length ? `jobs: ${f.jobs.join(', ')}` : 'no job was running';
    return `${ts(f.at, 'T')} ${ts(f.at, 'd')} · **${secs(f.ms)}**${f.startup ? ' · starting up' : ''}\n└ ${what} · ${jobs}`;
  });
}
function restartLines(list = require('./restartLog').list(), limit = 10) {
  const { ICON } = require('./restartLog');
  return list.slice(0, limit).map(r => `${ICON[r.kind] || '•'} ${ts(r.at, 'f')} (${ts(r.at)})\n└ ${r.reason}${r.exitCode !== undefined ? ` · exit code ${r.exitCode}` : ''}`);
}
function slowLines(rows = require('./slowAnswers').slowest(8)) {
  return rows.map(r => `**${r.what}**: ${r.avg} ms on average over ${r.n} ${r.n === 1 ? 'answer' : 'answers'}, slowest ${r.max} ms`);
}
function jobLines(rows = require('./jobs').report(), limit = 6) {
  return rows.filter(r => r.runs > 0).slice(0, limit).map(r => `${r.name}: ${r.runs} runs, last ${r.lastMs} ms, longest ${r.maxMs} ms`);
}

module.exports = {
  bigFreezes, freezeProblem, backupProblem, planInfo, planProblem, planUrgent, planText, plan, _resetPlan,
  freezeLines, restartLines, slowLines, jobLines, BACKUP_LATE_DAYS, PLAN_WARN_DAYS, FREEZE_BAD_MS, secs,
};
