// A real SQLite database in a temporary file, with the bot's own tables, standing in for src/database.js.
// Tests that need data in tables use this so nothing ever touches the data/ folder.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function install() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pow-test-')), 'test.db');
  const backend = require('../../src/db/sqliteBackend').create(file);
  await backend.init();
  await require('../../src/db/schema').migrate(backend);
  const id = require.resolve('../../src/database.js');
  const api = {
    run: (sql, params) => backend.run(sql, params), selectOne: (sql, params) => backend.one(sql, params), selectAll: (sql, params) => backend.all(sql, params),
    flush: async () => {}, active: () => backend, name: () => 'sqlite',
  };
  require.cache[id] = { id, filename: id, loaded: true, exports: api };
  return { backend, api, file };
}
module.exports = { install };
