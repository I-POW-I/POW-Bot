/**
 * Role headers: divider roles like "────── Staff ──────" that members get automatically when they hold any role under
 * that heading, and lose again when they hold none. This is what makes a profile read in groups.
 *
 * Saved per server as  roleHeaders: [{ headerId, roleIds: [] }]  (set up by /owner > Support server; nothing else uses it yet).
 */

const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { log } = require('./logger');

const groups = (guildId) => (getGuildConfig(guildId).roleHeaders || []).filter(g => g?.headerId && Array.isArray(g.roleIds));
const save = (guildId, list) => setGuildConfig(guildId, { roleHeaders: list });

/** What this member should have changed: { add: [ids], remove: [ids] } */
function plan(member, list) {
  const add = [], remove = [];
  for (const g of list) {
    const has = member.roles.cache.has(g.headerId), wants = g.roleIds.some(id => member.roles.cache.has(id));
    if (wants && !has) add.push(g.headerId); else if (!wants && has) remove.push(g.headerId);
  }
  return { add, remove };
}

async function apply(member, list = groups(member.guild.id)) {
  if (!list.length || !member.manageable) return false;
  const { add, remove } = plan(member, list);
  if (!add.length && !remove.length) return false;
  const usable = (id) => { const r = member.guild.roles.cache.get(id); return r && !r.managed && r.editable; };
  try {
    const a = add.filter(usable), r = remove.filter(usable);
    if (a.length) await member.roles.add(a, 'Role heading');
    if (r.length) await member.roles.remove(r, 'Role heading');
    return true;
  } catch (err) { log('WARN', 'Role headings could not be changed', { tag: 'ROLES', guild: member.guild.name, err }); return false; }
}

/** guildMemberUpdate: only looks when the member's roles are different from before. */
async function onUpdate(oldMember, newMember) {
  const list = groups(newMember.guild.id); if (!list.length) return;
  if (!oldMember.partial) {
    const a = oldMember.roles.cache, b = newMember.roles.cache;
    if (a.size === b.size && [...b.keys()].every(id => a.has(id))) return;
  }
  await apply(newMember, list);
}

/** Go through everyone once, for when the headings are first set up. Returns the number of members changed. */
async function syncAll(guild, { limit = 5000 } = {}) {
  const list = groups(guild.id); if (!list.length) return 0;
  const members = await guild.members.fetch().catch(() => guild.members.cache);
  let changed = 0, seen = 0;
  for (const m of members.values()) {
    if (++seen > limit) break;
    if (m.user.bot) continue;
    if (await apply(m, list)) { changed++; await new Promise(r => setTimeout(r, 250)); }
  }
  return changed;
}

module.exports = { groups, save, plan, apply, onUpdate, syncAll };
