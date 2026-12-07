// After data is copied into PostgreSQL, every table's id counter must be ahead of its rows.
const test = require('node:test');
const assert = require('node:assert');
const migrate = require('../src/db/migrate');
const { TABLES } = require('../src/db/schema');

// a small stand-in for PostgreSQL: each table has rows (max id) and a sequence that may be behind
function fakePg(state) {
  const log = [];
  return {
    log, name: 'postgres',
    one: async (sql) => {
      let m;
      if ((m = sql.match(/SELECT MAX\(id\) AS m FROM (\w+)/))) return { m: state[m[1]]?.max ?? null };
      if ((m = sql.match(/pg_get_serial_sequence\('(\w+)'/))) return { s: `public.${m[1]}_id_seq` };
      if ((m = sql.match(/FROM public\.(\w+)_id_seq/))) return { last_value: String(state[m[1]]?.seq ?? 1), is_called: state[m[1]]?.called ?? false };
      throw new Error('unexpected ' + sql);
    },
    run: async (sql) => { log.push(sql); },
  };
}

test('every table with a generated id is covered', () => {
  const expected = TABLES.filter(t => t.key.length === 1 && t.key[0] === 'id' && t.name !== 'message_store').map(t => t.name);
  for (const name of ['giveaways', 'suggestions', 'autoposts', 'custom_replies', 'snapshots', 'giveaway_templates', 'patch_posts']) assert.ok(expected.includes(name), name);
});

test('a counter behind its rows is moved forward; one that is ahead is left alone', async () => {
  const b = fakePg({ giveaways: { max: 40, seq: 1, called: false }, suggestions: { max: 10, seq: 10, called: true }, autoposts: { max: 5, seq: 50, called: true } });
  const fixed = await migrate.repairCounters(b);
  assert.deepStrictEqual(fixed, ['giveaways']);
  assert.match(b.log[0], /setval\('public\.giveaways_id_seq', 40, true\)/);
  assert.strictEqual(b.log.length, 1);
});

test('SQLite databases are not touched', async () => {
  assert.deepStrictEqual(await migrate.repairCounters({ name: 'sqlite' }), []);
});
