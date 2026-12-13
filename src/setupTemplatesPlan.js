/**
 * /setup > Templates: adding a template to this server, with a plan first.
 *
 * Nothing is changed until Apply. The plan lists every role and channel with a verdict (create, keep, rename, replace, and
 * delete only through "Show deletions"), any line can be changed, a clash with Discord's limits is said before it starts,
 * and what was done can be undone for a day.
 *
 * customIds (setup:templates:<action>[:<arg>]):
 *   plan:<ref>  pview  plist:<n>  pitempage:<n>  popen (select)  pclose  pitem (select)  pverdict (select)  pset:<verdict>
 *   pmatch  pmpick (select)  paccept  pnone  ppair  pperm  pmove  ptopic  plook
 *   pdel  pdelpage:<n>  pdelpick (select)  pdelgo  pdelyes  papply  papplyrest  pwhy  pcancel
 *   lundo  lretry  ldone
 */

const { EmbedBuilder, ButtonStyle, StringSelectMenuBuilder, ChannelType: T } = require('discord.js');
const kit = require('./setupKit');
const tpl = require('./templates');
const P = require('./templatePlan');
const K = require('./setupTemplatesKit');

const { BLUE, GREEN, AMBER, noteBad, noteGood } = kit;
const { button, row, clip, plural } = K;

const ACTIONS = new Set(['plan', 'pview', 'plist', 'pitempage', 'popen', 'pclose', 'pitem', 'pverdict', 'pset', 'pmatch', 'pmpick', 'paccept', 'pnone', 'ppair', 'pperm', 'pmove', 'ptopic', 'plook',
  'pdel', 'pdelpage', 'pdelpick', 'pdelgo', 'pdelyes', 'papply', 'papplyrest', 'pwhy', 'pcancel', 'lundo', 'lretry', 'ldone']);
const PER = 25, BIG = 40;

// ---------- reading the plan ----------
const key = (it) => `${it.kind === 'role' ? 'r' : 'c'}:${it.t}`;
const parseKey = (v) => { const [k, t] = String(v || '').split(':'); return k && t ? { kind: k === 'r' ? 'role' : 'channel', t } : null; };
const classOf = (it) => (it.kind === 'role' ? 'role' : P.classOf(it.type));
const label = (it) => (it.kind === 'role' ? it.name : ['text', 'forum'].includes(classOf(it)) ? `#${it.name}` : it.name);
const realName = (guild, it) => {
  if (!it.real) return null;
  const x = it.kind === 'role' ? guild.roles.cache.get(it.real) : guild.channels.cache.get(it.real);
  return x ? (it.kind === 'role' ? x.name : ['text', 'forum'].includes(classOf(it)) ? `#${x.name}` : x.name) : null;
};
const allItems = (plan) => [...plan.roles, ...plan.channels];
const itemOf = (plan, k) => { const p = parseKey(k); return p ? (p.kind === 'role' ? plan.roles : plan.channels).find(x => x.t === p.t) : null; };
const THING = { role: 'role', text: 'text channel', voice: 'voice channel', category: 'category', forum: 'forum channel' };

/** The plan with the template's data on it, and a way to keep the changes. */
function planOf(d) { return P.attach(d.plan.plan, d.plan.layout); }
function keep(d, plan) { d.plan.plan = P.strip(plan); }

const plain = (s) => String(s).replace(/\*\*/g, '');
function nowText(guild, it) {
  const mine = realName(guild, it);
  switch (it.verdict) {
    case 'create': return it.real && it.suggest ? `Create now (yours stays: ${mine})` : 'Create now';
    case 'keep': return it.state === 'exact' ? 'Keep it as it is' : `Keep ${mine || 'mine'} and make nothing`;
    case 'update': return `Replace now. ${it.differs.join(' and ')} would change`;
    case 'rename': return `Rename now. ${mine} → ${label(it)}`;
    case 'replace': return `Make a new one, delete ${mine || 'the old one'} after you confirm`;
    case 'skip': return 'Leave it out';
    default: return it.verdict;
  }
}
const WORD = { create: 'Create', keep: 'Keep', rename: 'Rename', update: 'Replace', replace: 'Replace', skip: 'Leave out' };

/** The lines for one list of items: names that share a verdict go on one line, renames and changes get a line each. */
function linesFor(guild, items) {
  const out = [], by = (v) => items.filter(x => x.verdict === v);
  const names = (list) => clip(list.map(label).join(', '), 400);
  if (by('create').length) out.push(`**Create** ${names(by('create'))}`);
  const same = by('keep').filter(x => x.state === 'exact'), mine = by('keep').filter(x => x.state !== 'exact');
  if (same.length) out.push(`**Keep** ${names(same)}`);
  if (mine.length) out.push(`**Keep yours** ${names(mine)} · nothing is made for ${mine.length === 1 ? 'it' : 'them'}`);
  for (const it of by('rename')) out.push(`**Rename** ${realName(guild, it)} → ${label(it)} · ${it.kind === 'role' ? 'an existing role, the same members' : 'same channel, same messages'}${it.blocked ? ` · ⚠ ${it.blocked}` : ''}`);
  for (const it of by('update')) out.push(`**Replace** ${label(it)} · ${it.differs.join(' and ')} ${it.differs.length > 1 || /s$/.test(it.differs.at(-1)) ? 'differ' : 'differs'}${it.blocked ? ` · ⚠ ${it.blocked}` : ''}`);
  for (const it of by('replace')) out.push(`**Replace** ${realName(guild, it)} with a new ${label(it)} · the old one is deleted after you confirm`);
  if (by('skip').length) out.push(`**Leave out** ${names(by('skip'))}`);
  return out;
}

// ---------- the plan screen ----------
function groupsOfChannels(plan) {
  const cats = plan.channels.filter(c => classOf(c) === 'category').sort((a, b) => a._t.position - b._t.position);
  const loose = plan.channels.filter(c => classOf(c) !== 'category' && !c.parent);
  return [...(loose.length ? [{ id: '_none', name: 'No category', items: loose }] : []),
    ...cats.map(c => ({ id: c.t, name: c.name, head: c, items: [c, ...plan.channels.filter(x => x.parent === c.t)] }))];
}
const countLine = (items) => ['create', 'keep', 'rename', 'update', 'replace'].map(v => [v, items.filter(x => x.verdict === v).length]).filter(([, n]) => n).map(([v, n]) => `${WORD[v]} ${n}`).join(' · ') || 'nothing';

function choosable(plan, open) {
  let items = allItems(plan).filter(it => P.verdictsFor(it).length > 1);
  if (open === '_roles') items = items.filter(x => x.kind === 'role');
  else if (open === '_none') items = items.filter(x => x.kind === 'channel' && !x.parent && classOf(x) !== 'category');
  else if (open) items = items.filter(x => x.kind === 'channel' && (x.t === open || x.parent === open));
  const rank = (x) => (x.state === 'new' && x.suggest ? 0 : x.differs.length ? 1 : 2);
  return items.sort((a, b) => rank(a) - rank(b));
}

function checkLines(guild, plan, chk) {
  const out = [];
  for (const b of chk.blockers) out.push(`⛔ ${b}`);
  for (const b of chk.blocked) out.push(`⚠ ${label(b)} cannot be ${b.verdict === 'delete' ? 'deleted' : 'changed'}: ${b.blocked}`);
  for (const w of chk.waits) out.push(`⚠ Discord allows 2 name changes per channel every 10 minutes. ${label(w.it)} was changed recently, so renaming it waits until <t:${Math.ceil(w.until / 1000)}:t>.`);
  for (const w of chk.warnings) out.push(`⚠ ${w}`);
  return out;
}

function viewPlan(guild, user, d, note, interaction) {
  const plan = planOf(d), p = d.plan, s = P.summary(plan), chk = P.check(guild, plan);
  const all = allItems(plan), big = all.length > BIG;
  const lines = [note, `**${s.create} to create · ${s.rename} to rename · ${s.keep} kept · ${s.replace} to replace · ${s.delete} to delete**`];
  if (plan.notes.length) lines.push(...plan.notes.map(n => `-# ${n}`));
  const suggested = all.filter(x => x.state === 'new' && x.suggest && x.verdict !== 'rename').length;
  if (suggested) lines.push(`${plural(suggested, 'item')} of yours look like items in the template. Press **Match what I have** to rename them instead of making new ones.`);
  const groups = groupsOfChannels(plan);
  if (!big) {
    const r = linesFor(guild, plan.roles), c = linesFor(guild, plan.channels);
    if (r.length) lines.push('', '**Roles**', ...r);
    if (c.length) lines.push('', '**Channels**', ...c);
  } else if (!p.open) {
    lines.push('', `**Roles** · ${countLine(plan.roles)}`, '', '**Channels**', ...groups.map(g => `${g.head ? '📁 ' : ''}**${clip(g.name, 40)}** · ${countLine(g.items)}`), '', '-# This is a big plan, so it is shown by category. Open one to see its lines.');
  } else {
    const g = p.open === '_roles' ? { name: 'Roles', items: plan.roles } : groups.find(x => x.id === p.open);
    if (g) lines.push('', `**${clip(g.name, 60)}**`, ...linesFor(guild, g.items));
  }
  const extra = checkLines(guild, plan, chk);
  if (extra.length) lines.push('', ...extra.slice(0, 8));
  const chosen = d.groups?.[p.ref] || [];
  if (chosen.length) lines.push('', `Bot settings that go with it: ${chosen.length} group${chosen.length === 1 ? '' : 's'} (applied after the layout, and you can undo them).`);
  if (interaction && !K.can(interaction, 'apply')) lines.push('', '*You can look at this plan. Adding it needs the **Administrator** permission, or a bot manager role that was given Apply.*');
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Add “${clip(p.name, 80)}” to ${clip(guild.name, 60)}`).setDescription(lines.filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000));

  const canApply = !interaction || K.can(interaction, 'apply'), canDel = !interaction || K.canDelete(interaction);
  const components = [row(
    button('setup:templates:papply', 'Apply the plan', ButtonStyle.Success, !canApply || chk.blockers.length > 0),
    button('setup:templates:pmatch', 'Match what I have'),
    button('setup:templates:plist:0', 'Show as a list'),
    button('setup:templates:pdel', 'Show deletions', ButtonStyle.Secondary, !canDel),
    button('setup:templates:pcancel', 'Cancel'),
  )];
  const pick = choosable(plan, p.open), pages = Math.max(1, Math.ceil(pick.length / PER));
  p.itemPage = Math.min(Math.max(0, p.itemPage || 0), pages - 1);
  const slice = pick.slice(p.itemPage * PER, p.itemPage * PER + PER);
  if (slice.length) components.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:pitem').setPlaceholder('Change an item…').addOptions(slice.map(it => ({ label: clip(label(it), 100), value: key(it), description: clip(nowText(guild, it), 100) })))));
  if (big) {
    const opts = [{ label: 'Everything (the counts)', value: '_all', default: !p.open }, ...(plan.roles.length ? [{ label: 'Roles', value: '_roles', description: countLine(plan.roles).slice(0, 100), default: p.open === '_roles' }] : []), ...groups.slice(0, 23).map(g => ({ label: clip(g.name, 100), value: g.id, description: countLine(g.items).slice(0, 100), default: p.open === g.id }))];
    components.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:popen').setPlaceholder('Open a category…').addOptions(opts.slice(0, 25))));
  }
  if (pages > 1) components.push(row(button(`setup:templates:pitempage:${p.itemPage - 1}`, 'Previous items', ButtonStyle.Secondary, p.itemPage === 0), button(`setup:templates:pitempage:${p.itemPage + 1}`, 'More items', ButtonStyle.Secondary, p.itemPage >= pages - 1)));
  return { embeds: [embed], components };
}

// ---------- as a list ----------
function viewList(guild, user, d, page) {
  const plan = planOf(d), items = [...plan.roles.map(x => ({ x, g: 'Role' })), ...plan.channels.map(x => ({ x, g: THING[classOf(x)] }))];
  const PAGE = 20, pages = Math.max(1, Math.ceil(items.length / PAGE)), at = Math.min(Math.max(0, page), pages - 1);
  const lines = items.slice(at * PAGE, at * PAGE + PAGE).map(({ x, g }) => `**${WORD[x.verdict] || x.verdict}** ${label(x)} · ${g}${x.verdict === 'rename' ? ` (from ${realName(guild, x)})` : x.differs?.length && x.verdict !== 'keep' ? ` · ${x.differs.join(', ')}` : ''}`);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`${clip(d.plan.name, 80)}: every line`).setDescription([lines.join('\n') || 'Nothing in it.', pages > 1 ? `\n-# Page ${at + 1} of ${pages}` : null].filter(Boolean).join('\n'));
  return { embeds: [embed], components: [row(pages > 1 ? button(`setup:templates:plist:${at - 1}`, 'Previous', ButtonStyle.Secondary, at === 0) : null, pages > 1 ? button(`setup:templates:plist:${at + 1}`, 'Next', ButtonStyle.Secondary, at >= pages - 1) : null, button('setup:templates:pview', 'Back to the plan', ButtonStyle.Primary))] };
}

// ---------- changing one line ----------
const CHOICE = {
  create: (it, guild) => ({ label: it.real ? 'Keep mine, and make a new one' : 'Create it', description: it.real ? `${realName(guild, it)} stays as it is` : 'It is not in your server, so it is made' }),
  keep: (it, guild) => ({ label: it.state === 'exact' ? 'Keep it as it is' : 'Keep mine and make nothing', description: it.state === 'exact' ? 'Same name, left exactly as it is' : `${realName(guild, it)} stays, this one is not made` }),
  update: (it) => ({ label: 'Replace: change it to match', description: clip(`${it.differs.join(' and ')} would change`, 100) }),
  rename: (it, guild) => ({ label: 'Rename mine to this', description: clip(`${realName(guild, it)} → ${label(it)}. Same ${it.kind === 'role' ? 'role, same members' : 'channel, same messages'}`, 100) }),
  replace: (it, guild) => ({ label: 'Replace: make a new one, delete mine', description: clip(`${realName(guild, it)} is deleted only after you confirm`, 100) }),
  skip: () => ({ label: 'Leave it out', description: 'It is not made' }),
};
function viewChange(guild, user, d, note, interaction) {
  const plan = planOf(d), it = itemOf(plan, d.plan.sel);
  if (!it) return viewPlan(guild, user, d, noteBad('That item is not in the plan any more.'), interaction);
  const canDel = !interaction || K.canDelete(interaction);
  const opts = P.verdictsFor(it).filter(v => canDel || v !== 'replace').map(v => ({ ...CHOICE[v](it, guild), value: v, default: it.verdict === v }));
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Add “${clip(d.plan.name, 80)}” to ${clip(guild.name, 60)}`).setDescription([
    note, `You are changing **${label(it)}**.`, `**${WORD[it.verdict] || it.verdict}** ${nowText(guild, it)}`,
    it.blocked ? `⚠ ${it.blocked}. That is why it cannot be changed.` : null,
    it.state === 'new' && it.real ? `\nI suggest this because ${realName(guild, it)} looks like it: ${THING[classOf(it)]}${it.kind === 'role' ? '' : ', in a similar place'}.` : null,
  ].filter(Boolean).join('\n'));
  const comps = [row(new StringSelectMenuBuilder().setCustomId('setup:templates:pverdict').setPlaceholder('What happens to it…').addOptions(opts))];
  comps.push(row(it.state === 'new' && it.real ? button('setup:templates:ppair', 'Details…') : null, button('setup:templates:pview', 'Back to the plan', ButtonStyle.Primary)));
  return { embeds: [embed], components: comps };
}

// ---------- match what I have (renames) ----------
function placeText(guild, it) {
  if (it.kind === 'role') { const r = guild.roles.cache.get(it.real); return `role, ${plural(r?.members?.size ?? 0, 'member')}`; }
  const ch = guild.channels.cache.get(it.real), parent = ch?.parent?.name;
  return `${THING[classOf(it)]}${classOf(it) === 'category' ? '' : parent ? `, in ${parent}` : ', no category'}`;
}
function viewMatch(guild, user, d, note) {
  const plan = planOf(d), pairs = allItems(plan).filter(x => x.state === 'new' && x.suggest);
  const ex = P.extras(guild, plan), paired = new Set(pairs.map(x => x.real));
  const lonely = [...ex.roles, ...ex.channels].filter(e => !paired.has(e.id));
  const embed = new EmbedBuilder().setColor(BLUE).setTitle('Match what you have').setDescription([
    note,
    pairs.length ? `${plural(pairs.length, 'item')} of yours look like items in the template. I suggest renaming them instead of making new ones. A renamed item stays the same, with its messages, members and every bot setting that points at it.` : 'Nothing in your server looks like something the template has under another name, so there is nothing to match.',
    pairs.length ? `\n**Suggested renames**\n${pairs.slice(0, 12).map(x => `${x.verdict === 'rename' ? '✅' : '▫️'} ${realName(guild, x)} → ${label(x)} · ${placeText(guild, x)}${x.blocked ? ` · ⚠ ${x.blocked}` : ''}`).join('\n')}${pairs.length > 12 ? `\n…and ${pairs.length - 12} more` : ''}` : null,
    lonely.length ? `\n**Nothing similar in the template**\nKeep ${clip(lonely.slice(0, 8).map(e => (e.kind === 'role' ? e.name : `#${e.name}`)).join(', '), 300)}${lonely.length > 8 ? '…' : ''} · or delete them with Show deletions on the plan screen.` : null,
    '\n-# How I match: the same kind (text, voice, category, role), then the same category and position, then a similar name. Only the same kind can be renamed. Roles a bot manages, @everyone and roles at or above mine cannot be renamed.',
  ].filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000));
  const comps = [];
  if (pairs.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:pmpick').setPlaceholder('Change a match…').addOptions(pairs.slice(0, 25).map(x => ({ label: clip(`${realName(guild, x)} → ${label(x)}`, 100), value: key(x), description: clip(nowText(guild, x), 100) })))));
  comps.push(row(button('setup:templates:paccept', 'Accept suggestions', ButtonStyle.Primary, !pairs.length), button('setup:templates:pnone', 'Rename none', ButtonStyle.Secondary, !pairs.length), button('setup:templates:pview', 'Back')));
  return { embeds: [embed], components: comps };
}

// ---------- one pair in detail ----------
function viewPair(guild, user, d, note) {
  const plan = planOf(d), it = itemOf(plan, d.plan.sel);
  if (!it || it.state !== 'new' || !it.real) return viewMatch(guild, user, d, noteBad('That match is not in the plan any more.'));
  const mine = realName(guild, it), cls = classOf(it), used = P.usedBy(guild.id, it.real), o = it.o, tc = it._t;
  const parentName = it.parent ? plan.channels.find(x => x.t === it.parent)?.name : null;
  const real = it.kind === 'role' ? guild.roles.cache.get(it.real) : guild.channels.cache.get(it.real);
  const lines = [
    note,
    `It stays the same ${it.kind === 'role' ? 'role' : 'channel'}.`,
    `**Keeps** ${it.kind === 'role' ? 'its members and everything it already allows' : 'messages, pins, threads and members'}.${used.length ? ` ${plural(used.length, 'bot setting')} use${used.length === 1 ? 's' : ''} this ${it.kind}: ${used.join(', ')}. They keep working.` : ''}`,
    '',
    it.kind === 'role' ? `**Look and permissions** ${o.look ? 'Change to the template\'s (colour, hoist, mention and permissions)' : 'Keeps what it has now'}`
      : `**Permissions** ${o.perms === 'template' ? 'Use the template\'s (who can see it)' : 'Keeps what it has now'}`,
    it.kind === 'channel' && cls !== 'category' ? `**Category** ${parentName ? (o.move ? `Moves into ${parentName}` : 'Leave it where it is') : 'The template has it with no category. Left where it is'}` : null,
    it.kind === 'channel' && cls === 'text' ? `**Topic** ${tc.topic ? (o.topic === 'template' ? `Set to “${clip(tc.topic, 100)}”` : 'Keep mine') : 'The template has no topic. Yours stays'}` : null,
    it.blocked ? `\n⚠ ${it.blocked}, so it cannot be renamed.` : null,
  ];
  if (it.kind === 'channel') {
    const w = P.waitFor(it.real);
    if (w > 0) lines.push(`\n⚠ Discord allows 2 name changes per channel every 10 minutes. This channel was changed recently, so this rename waits until <t:${Math.ceil((Date.now() + w) / 1000)}:t>.`);
  }
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Rename ${mine} to ${label(it)}`).setDescription(lines.filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000));
  const comps = [];
  const toggles = [
    it.kind === 'role' ? button('setup:templates:plook', `Look: ${o.look ? 'use the template\'s' : 'keep mine'}`) : button('setup:templates:pperm', `Permissions: ${o.perms === 'template' ? 'use the template\'s' : 'keep mine'}`),
    it.kind === 'channel' && cls !== 'category' && parentName ? button('setup:templates:pmove', `Category: ${o.move ? 'move it' : 'leave it'}`) : null,
    it.kind === 'channel' && cls === 'text' && tc.topic ? button('setup:templates:ptopic', `Topic: ${o.topic === 'template' ? 'set it' : 'keep mine'}`) : null,
  ].filter(Boolean);
  comps.push(row(...toggles));
  comps.push(row(
    button('setup:templates:pset:rename', 'Rename', it.verdict === 'rename' ? ButtonStyle.Success : ButtonStyle.Primary, !!it.blocked),
    button('setup:templates:pset:create', 'Make a new one instead', it.verdict === 'create' ? ButtonStyle.Success : ButtonStyle.Secondary),
    button('setup:templates:pset:keep', `Keep ${clip(mine, 40)}`, it.verdict === 'keep' ? ButtonStyle.Success : ButtonStyle.Secondary),
    button('setup:templates:pmatch', 'Back'),
  ));
  return { embeds: [embed], components: comps };
}

// ---------- deletions ----------
function ago(ms) {
  if (!ms) return 'No messages yet';
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  if (days < 1) return 'Last message today'; if (days === 1) return 'Last message yesterday';
  if (days < 60) return `Last message ${days} days ago`;
  const months = Math.floor(days / 30); return `Last message ${months} months ago`;
}
function deletables(guild, plan) {
  const ex = P.extras(guild, plan);
  return { ok: [...ex.channels, ...ex.roles].filter(e => !e.blocked), no: [...ex.channels, ...ex.roles].filter(e => e.blocked) };
}
const extraText = (e) => (e.kind === 'role' ? `Role · ${plural(e.members ?? 0, 'member')}` : e.type === T.GuildCategory ? `Category · ${plural(e.children, 'channel')} in it` : `${THING[P.classOf(e.type)] || 'Channel'} · ${ago(e.lastAt)}`);
const extraLabel = (e) => (e.kind === 'role' ? e.name : P.classOf(e.type) === 'text' ? `#${e.name}` : e.name);
function viewDeletions(guild, user, d, note, interaction) {
  const plan = planOf(d), { ok, no } = deletables(guild, plan);
  const pages = Math.max(1, Math.ceil(ok.length / PER)), at = Math.min(Math.max(0, d.plan.delPage || 0), pages - 1); d.plan.delPage = at;
  const slice = ok.slice(at * PER, at * PER + PER), chosen = new Set([...plan.del.roles, ...plan.del.channels]);
  const embed = new EmbedBuilder().setColor(AMBER).setTitle('In your server, not in the template').setDescription([
    note,
    ok.length ? 'Tick any you want deleted. Nothing is ticked to start with.' : 'Everything in your server is either in the template or cannot be deleted.',
    '**Deleted channels are gone for good.** Undo can make a channel again with its name, permissions and place, but not its messages. That is a Discord limit.',
    '',
    ...slice.map(e => `${chosen.has(e.id) ? '☑' : '☐'} **${clip(extraLabel(e), 60)}** · ${extraText(e)}${e.used.length ? ` · used by ${clip(e.used.join(', '), 60)}` : ''}`),
    pages > 1 ? `\n-# Page ${at + 1} of ${pages}` : null,
    no.length ? `\nCannot be deleted: ${clip(no.slice(0, 6).map(e => `${extraLabel(e)} (${plain(e.blocked)})`).join(', '), 400)}${no.length > 6 ? '…' : ''}` : null,
  ].filter(v => v !== null && v !== undefined).join('\n').slice(0, 4000));
  const comps = [];
  if (slice.length) comps.push(row(new StringSelectMenuBuilder().setCustomId('setup:templates:pdelpick').setPlaceholder('Delete these…').setMinValues(0).setMaxValues(slice.length)
    .addOptions(slice.map(e => ({ label: clip(extraLabel(e), 100), value: `${e.kind === 'role' ? 'r' : 'c'}:${e.id}`, description: clip(extraText(e), 100), default: chosen.has(e.id) })))));
  comps.push(row(
    pages > 1 ? button(`setup:templates:pdelpage:${at - 1}`, 'Previous', ButtonStyle.Secondary, at === 0) : null,
    pages > 1 ? button(`setup:templates:pdelpage:${at + 1}`, 'Next', ButtonStyle.Secondary, at >= pages - 1) : null,
    button('setup:templates:pview', 'Back'),
    button('setup:templates:pdelgo', 'Apply with these deletions', ButtonStyle.Danger, !chosen.size || (interaction ? !K.canDelete(interaction) : false)),
  ));
  return { embeds: [embed], components: comps };
}
/** What would be deleted: the ticked ones, and the old copy of every item set to "replace". */
function deleteList(guild, plan) {
  const chans = [...plan.del.channels.map(id => guild.channels.cache.get(id)), ...plan.channels.filter(x => x.verdict === 'replace' && x.real).map(x => guild.channels.cache.get(x.real))].filter(Boolean);
  const roles = [...plan.del.roles.map(id => guild.roles.cache.get(id)), ...plan.roles.filter(x => x.verdict === 'replace' && x.real).map(x => guild.roles.cache.get(x.real))].filter(Boolean);
  return { channels: [...new Set(chans)], roles: [...new Set(roles)] };
}
function viewAsk(guild, user, d) {
  const plan = planOf(d), { channels, roles } = deleteList(guild, plan);
  const n = channels.length + roles.length, one = n === 1;
  const what = [channels.length ? plural(channels.length, 'channel') : null, roles.length ? plural(roles.length, 'role') : null].filter(Boolean).join(' and ');
  const names = [...channels.map(c => (P.classOf(c.type) === 'text' ? `#${c.name}` : c.name)), ...roles.map(r => r.name)];
  const text = one
    ? `**${names[0]}**${channels.length ? ' and everything said in it' : ''} will be deleted. I save a copy of your layout first, so Undo can bring ${channels.length ? 'the channel' : 'the role'} back${channels.length ? ', but not its messages' : ', but not who had it'}.`
    : `These will be deleted: ${clip(names.slice(0, 12).join(', '), 600)}${names.length > 12 ? `, and ${names.length - 12} more` : ''}.${channels.length ? ' Everything said in the channels goes with them.' : ''} I save a copy of your layout first, so Undo can bring them back, but not any messages${roles.length ? ' or who had each role' : ''}.`;
  return { embeds: [new EmbedBuilder().setColor(AMBER).setTitle(`Delete ${what}?`).setDescription(text)], components: [row(button('setup:templates:pdelyes', one ? 'Yes, delete it' : 'Yes, delete them', ButtonStyle.Danger), button('setup:templates:pdel', one ? 'No, keep it' : 'No, keep them'))] };
}

// ---------- things I cannot change ----------
function viewBlocked(guild, user, d) {
  const plan = planOf(d), chk = P.check(guild, plan);
  const embed = new EmbedBuilder().setColor(AMBER).setTitle('A few items cannot be changed').setDescription([
    'Discord would refuse these, so I will leave them. Nothing has been changed yet.',
    '',
    ...chk.blocked.slice(0, 15).map(b => `**Blocked** ${label(b)} · ${b.blocked}`),
    chk.blocked.length > 15 ? `…and ${chk.blocked.length - 15} more` : null,
    ...chk.warnings.map(w => `\n⚠ ${w}`),
  ].filter(v => v !== null).join('\n').slice(0, 4000));
  return { embeds: [embed], components: [row(button('setup:templates:papplyrest', 'Apply the rest', ButtonStyle.Success), button('setup:templates:pwhy', 'How to move my role'), button('setup:templates:pview', 'Cancel'))] };
}
function viewWhy(guild) {
  const me = guild.members.me, top = me?.roles?.highest;
  const above = [...guild.roles.cache.values()].filter(r => top && r.position > top.position && !r.managed).sort((a, b) => b.position - a.position).slice(0, 8).map(r => r.name);
  return { embeds: [new EmbedBuilder().setColor(BLUE).setTitle('How to move my role').setDescription([
    `My highest role is **${top?.name || 'my role'}**. Discord only lets me change roles and channels that sit below it.`,
    above.length ? `\nRoles above mine: ${above.join(', ')}${above.length === 8 ? '…' : ''}.` : null,
    '\n1. Open **Server Settings > Roles**.\n2. Drag my role up, above the roles you want me to manage.\n3. Come back and open the plan again. I compare it with the server every time.',
    '\nDo not put me above roles that should stay out of my reach, such as your own admin role.',
  ].filter(Boolean).join('\n'))], components: [row(button('setup:templates:pview', 'Back to the plan', ButtonStyle.Primary))] };
}

// ---------- the result ----------
function timeOf(ms) { return `<t:${Math.ceil(ms / 1000)}:t>`; }
function viewDone(guild, user, d) {
  const r = d.plan.result, name = d.plan.name;
  if (!r) return viewPlan(guild, user, d);
  const u = P.undoOf(guild.id), waiting = u?.waiting || r.waiting || [];
  const o = r.result;
  const lines = [
    `**Created ${o.created} · renamed ${o.renamed} · kept ${o.kept} · replaced ${o.replaced} · deleted ${o.deleted}**`,
    ...(r.moved || []).map(m => `-# ${m}`),
    waiting.length ? `\n⚠ ${plural(waiting.length, 'rename')} ${waiting.length === 1 ? 'is' : 'are'} waiting: ${clip(waiting.slice(0, 4).map(w => `#${w.from} → #${w.to}`).join(', '), 200)}. Discord allows 2 name changes per channel every 10 minutes.${(r.waiting || []).some(w => w.until) ? ` Press Retry after ${timeOf(Math.max(...r.waiting.map(w => w.until || 0)))}.` : ' Press Retry in a few minutes.'}` : null,
    r.failed?.length ? `\n⚠ ${plural(r.failed.length, 'thing')} did not work:\n${r.failed.slice(0, 8).map(f => `• ${f.what}: ${f.why}`).join('\n')}${r.failed.length > 8 ? `\n…and ${r.failed.length - 8} more` : ''}\nMove my role higher in Server Settings > Roles if it says a role is above mine, then add the template again: what is already there is kept.` : null,
    ...(r.notes || []).map(n => `• ${n}`),
    r.settings ? `\n${r.settings.applied.length ? `Bot settings applied: ${r.settings.applied.join(', ')}.` : 'No bot settings were applied.'}${r.settings.missed ? ` ${plural(r.settings.missed, 'channel or role')} named in the settings ${r.settings.missed === 1 ? 'is' : 'are'} not in this server, so ${r.settings.missed === 1 ? 'it was' : 'they were'} left empty. Set ${r.settings.missed === 1 ? 'it' : 'them'} on the matching /setup page.` : ''}` : null,
    u ? `\nA copy of your layout${u.renames?.length ? ' and the old names' : ''} was saved at ${timeOf(u.at)}. Undo stays open for a day.` : null,
  ].filter(v => v !== null && v !== undefined);
  const embed = new EmbedBuilder().setColor(GREEN).setTitle(`${name} added`).setDescription(lines.join('\n').slice(0, 4000));
  return { embeds: [embed], components: [row(
    u && r.undoable ? button('setup:templates:lundo', 'Undo this') : null,
    waiting.length ? button('setup:templates:lretry', 'Retry the waiting rename') : null,
    r.settings?.applied?.length ? button('setup:templates:undo', 'Undo the settings') : null,
    button('setup:templates:ldone', 'Done', ButtonStyle.Primary),
  )] };
}
function viewUndone(guild, user, d, res) {
  const parts = [res.out.remade ? plural(res.out.remade, 'deleted item') : null, res.out.names ? plural(res.out.names, 'old name') : null, res.out.changed ? plural(res.out.changed, 'changed item') : null, res.out.moved ? plural(res.out.moved, 'moved channel') : null].filter(Boolean);
  const lines = [
    parts.length ? `Put back ${parts.join(', ')}. Things the plan created stay. Delete them by hand if you want them gone.` : 'Nothing needed putting back. Things the plan created stay. Delete them by hand if you want them gone.',
    res.out.waiting ? `\n⚠ ${plural(res.out.waiting, 'name')} could not be put back yet, because of Discord's limit on name changes.` : null,
    ...(res.failed || []).slice(0, 6).map(f => `• ${f.what}: ${f.why}`),
  ].filter(Boolean);
  return { embeds: [new EmbedBuilder().setColor(GREEN).setTitle('Undone').setDescription(lines.join('\n').slice(0, 4000))], components: [row(button('setup:templates:ldone', 'Done', ButtonStyle.Primary))] };
}

// ---------- starting a plan ----------
async function start(guild, user, d, ref) {
  const t = await K.find(guild, ref, user);
  if (!t || t.error) return null;
  let plan; try { plan = P.buildPlan(guild, t.layout); } catch (err) { return { error: err.message }; }
  d.plan = { ref, name: t.name, kind: t.kind, layout: t.layout, settings: t.settings, row: t.row, plan: P.strip(plan), open: null, itemPage: 0, listPage: 0, delPage: 0, sel: null, result: null };
  return { ok: true };
}

async function apply(interaction, { guild, by, d, go }) {
  const p = d.plan, plan = planOf(d);
  await interaction.deferUpdate();
  await go.show({ embeds: [new EmbedBuilder().setColor(BLUE).setTitle(`Adding ${clip(p.name, 80)}…`).setDescription('This can take a few minutes for a big template, because Discord only lets me make so many channels at a time. You can leave this open.')], components: [] });
  const res = await P.applyPlan(guild, p.layout, plan, { by, label: p.name, deletesAllowed: K.canDelete(interaction) });
  if (!res.ok) return go.show(viewPlan(guild, by, d, noteBad(res.error), interaction));
  let settings = null;
  const chosen = d.groups?.[p.ref] || [];
  if (chosen.length && p.settings) settings = tpl.applySettings(guild, p.settings, chosen, { name: p.name, by });
  if ((p.kind === 'shared') && p.row) await tpl.bump(p.row.id);
  d.groups[p.ref] = [];
  p.result = { ...res, settings };
  const done = viewDone(guild, by, d);
  // a very large template can take longer than the 15 minutes Discord keeps this message open for: say so in the channel instead
  try { return await go.show(done); }
  catch { return interaction.channel?.send({ content: `<@${by.id}>`, embeds: done.embeds, allowedMentions: { users: [by.id] } }).catch(() => {}); }
}

/** Gate, then ask, then apply. */
async function tryApply(interaction, ctx, { skipBlocked = false } = {}) {
  const { guild, by, d, go } = ctx;
  if (!K.can(interaction, 'apply')) return go.show(K.notAllowed('apply'));
  const plan = planOf(d), chk = P.check(guild, plan);
  if (chk.blockers.length) return go.show(viewPlan(guild, by, d, noteBad(chk.blockers.join(' ')), interaction));
  const del = deleteList(guild, plan);
  if ((del.channels.length || del.roles.length)) {
    if (!K.canDelete(interaction)) return go.show(viewPlan(guild, by, d, noteBad(K.ownerOnlyDelete(guild.id) && K.can(interaction, 'delete') ? 'Only the server owner can delete through a template here. Take the deletions out, or ask the owner.' : 'Deleting through a template needs the Administrator permission, or a bot manager role that was given it. Take the deletions out of the plan.'), interaction));
    if (!d.plan.asked) return go.show(viewAsk(guild, by, d));
  }
  if (chk.blocked.length && !skipBlocked) return go.show(viewBlocked(guild, by, d));
  d.plan.asked = false;
  return apply(interaction, ctx);
}

async function handle(interaction, ctx) {
  const { guild, by, action, arg, d, go } = ctx;
  if (!ACTIONS.has(action)) return false;
  const show = (fn, note) => go.show(fn(guild, by, d, note, interaction));

  if (action === 'plan') {
    if (!K.can(interaction, 'look')) { await go.show(K.notAllowed('look')); return true; }
    const r = await start(guild, by, d, arg);
    if (!r) { await go.home(noteBad('That template is no longer available.')); return true; }
    if (r.error) { await go.one(arg, noteBad(r.error)); return true; }
    await show(viewPlan); return true;
  }
  if (action === 'ldone') { const ref = d.plan?.ref; d.plan = null; await (ref && String(ref).startsWith('t_') ? go.one(ref) : go.home()); return true; }
  if (action === 'lundo') {
    if (!K.can(interaction, 'apply')) { await go.show(K.notAllowed('apply')); return true; }
    await interaction.deferUpdate();
    const res = await P.undoLayout(guild, { by });
    if (!res.ok) { await go.show({ embeds: [new EmbedBuilder().setColor(AMBER).setTitle('Not undone').setDescription(res.error)], components: [row(button('setup:templates:ldone', 'Done'))] }); return true; }
    await go.show(viewUndone(guild, by, d || {}, res)); return true;
  }
  if (action === 'lretry') {
    if (!K.can(interaction, 'apply')) { await go.show(K.notAllowed('apply')); return true; }
    await interaction.deferUpdate();
    const res = await P.retryWaiting(guild, { by });
    if (!d.plan?.result) { await go.home(res.ok ? noteGood(`${plural(res.done, 'rename')} done.`) : noteBad(res.error)); return true; }
    d.plan.result.waiting = (d.plan.result.waiting || []).filter(w => (res.still || []).some(s => s.id === w.id));
    await go.show(viewDone(guild, by, d)); return true;
  }

  if (!d.plan) { await go.home(noteBad('That plan was closed after a while. Open the template again.')); return true; }
  const p = d.plan;
  if (!K.can(interaction, 'look')) { await go.show(K.notAllowed('look')); return true; }

  const edit = (fn) => { const plan = planOf(d); const r = fn(plan); keep(d, plan); return r; };
  const selected = () => itemOf(planOf(d), p.sel);

  switch (action) {
    case 'pview': await show(viewPlan); return true;
    case 'pcancel': { const ref = p.ref; d.plan = null; await go.one(ref); return true; }
    case 'plist': await go.show(viewList(guild, by, d, Number(arg) || 0)); return true;
    case 'pitempage': p.itemPage = Number(arg) || 0; await show(viewPlan); return true;
    case 'popen': { const v = interaction.values[0]; p.open = v === '_all' ? null : v; p.itemPage = 0; await show(viewPlan); return true; }
    case 'pitem': { const k = interaction.values[0]; p.sel = k; await show(viewChange); return true; }
    case 'pverdict': {
      const v = interaction.values[0];
      const ok = edit((plan) => { const it = itemOf(plan, p.sel); return it ? P.setVerdict(plan, it.kind, it.t, v) : false; });
      await show(viewChange, ok ? noteGood('Changed.') : noteBad('That cannot be done for this item.')); return true;
    }
    case 'pset': {
      const ok = edit((plan) => { const it = itemOf(plan, p.sel); return it ? P.setVerdict(plan, it.kind, it.t, arg) : false; });
      if (arg === 'replace' && !K.canDelete(interaction)) { await show(viewPair, noteBad('Replacing deletes the old one, so it needs the delete permission.')); return true; }
      await show(viewPair, ok ? noteGood(arg === 'rename' ? 'It will be renamed.' : arg === 'create' ? 'A new one will be made, and yours stays.' : 'Yours is kept and nothing is made.') : noteBad('That cannot be done for this item.')); return true;
    }
    case 'pmatch': await show(viewMatch); return true;
    case 'pmpick': p.sel = interaction.values[0]; await show(viewPair); return true;
    case 'ppair': await show(viewPair); return true;
    case 'paccept': { const n = edit((plan) => P.acceptSuggestions(plan, true)); await show(viewPlan, noteGood(n ? `${plural(n, 'rename')} set. Anything I could not rename is left as it was.` : 'Nothing to rename.')); return true; }
    case 'pnone': { edit((plan) => P.acceptSuggestions(plan, false)); await show(viewPlan, noteGood('No renames. Everything missing will be created.')); return true; }
    case 'pperm': case 'pmove': case 'ptopic': case 'plook': {
      edit((plan) => {
        const it = itemOf(plan, p.sel); if (!it) return;
        if (action === 'pperm') it.o.perms = it.o.perms === 'template' ? 'keep' : 'template';
        else if (action === 'pmove') it.o.move = !it.o.move;
        else if (action === 'ptopic') it.o.topic = it.o.topic === 'template' ? 'keep' : 'template';
        else it.o.look = !it.o.look;
      });
      await show(viewPair); return true;
    }

    case 'pdel': await show(viewDeletions); return true;
    case 'pdelpage': p.delPage = Number(arg) || 0; await show(viewDeletions); return true;
    case 'pdelpick': {
      if (!K.canDelete(interaction)) { await go.show(K.notAllowed('delete')); return true; }
      const plan = planOf(d), { ok } = deletables(guild, plan), slice = ok.slice((p.delPage || 0) * PER, (p.delPage || 0) * PER + PER);
      for (const e of slice) P.toggleDelete(plan, e.kind, e.id, false);
      for (const v of interaction.values) { const e = slice.find(x => `${x.kind === 'role' ? 'r' : 'c'}:${x.id}` === v); if (e) P.toggleDelete(plan, e.kind, e.id, true); }
      keep(d, plan); await show(viewDeletions); return true;
    }
    case 'pdelgo': {
      if (!K.canDelete(interaction)) { await go.show(K.notAllowed('delete')); return true; }
      const plan = planOf(d); if (!plan.del.roles.length && !plan.del.channels.length) { await show(viewDeletions, noteBad('Nothing is ticked.')); return true; }
      p.asked = false; await tryApply(interaction, ctx); return true;
    }
    case 'pdelyes': p.asked = true; await tryApply(interaction, ctx); return true;

    case 'papply': p.asked = false; await tryApply(interaction, ctx); return true;
    case 'papplyrest': await tryApply(interaction, ctx, { skipBlocked: true }); return true;
    case 'pwhy': await go.show(viewWhy(guild)); return true;
  }
  return false;
}

module.exports = { ACTIONS, handle, start, viewPlan, viewMatch, viewPair, viewDeletions, viewAsk, viewBlocked, viewDone, viewUndone, viewList, viewChange, linesFor, nowText, planOf, deleteList };
