// What leaves the bot in an alert: credentials and the database address are always blanked out.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const src = (f) => require.resolve(path.join('..', 'src', f));
require.cache[src('globalConfig.js')] = { id: src('globalConfig.js'), filename: src('globalConfig.js'), loaded: true, exports: { get: () => ({}) } };
const alerts = require('../src/errorAlerts');

test('the bot token, the database address and webhook links never appear in an alert', () => {
  process.env.BOT_TOKEN = 'abcdefgh.secret-token-value';
  process.env.DATABASE_URL = 'postgresql://bot:hunter2password@db.internal:5432/pow';
  const text = alerts.redact('login failed with abcdefgh.secret-token-value; connect ECONNREFUSED postgresql://bot:hunter2password@db.internal:5432/pow; also postgres://x:y@h/db and https://discord.com/api/webhooks/123456/AbC-dEf_123');
  for (const leak of ['secret-token-value', 'hunter2password', 'x:y@h', 'AbC-dEf_123']) assert.ok(!text.includes(leak), leak);
  assert.match(text, /\[redacted/);
});

test('an alert category is only sent straight away when its rule says so', () => {
  assert.strictEqual(alerts.route('errors').send, true);
  assert.strictEqual(alerts.route('warnings').send, false);
  assert.strictEqual(alerts.route(null).send, true);
});
