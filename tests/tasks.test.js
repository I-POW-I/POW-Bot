// Scheduled tasks. A restart task must be recorded as done BEFORE it runs, because the host kills the bot as part of the restart.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

// The tasks module is tested against an in-memory settings object so nothing touches data/.
const state = { tasks: [] };
const fakeConfig = { get: () => state, update: (fn) => { fn(state); } };
const src = (f) => require.resolve(path.join('..', 'src', f));
require.cache[src('globalConfig.js')] = { id: src('globalConfig.js'), filename: src('globalConfig.js'), loaded: true, exports: fakeConfig };
require.cache[src('diagnostics.js')] = { id: src('diagnostics.js'), filename: src('diagnostics.js'), loaded: true, exports: new Proxy({ audit: () => {} }, { get: (t, k) => t[k] ?? (() => {}) }) };
let flushes = 0;
require.cache[src('database.js')] = { id: src('database.js'), filename: src('database.js'), loaded: true, exports: { flush: async () => { flushes++; } } };
let restartSawRecord = null;
require.cache[src('ownerMonitor.js')] = { id: src('ownerMonitor.js'), filename: src('ownerMonitor.js'), loaded: true, exports: {
  requestRestart: async () => { restartSawRecord = JSON.parse(JSON.stringify(state.tasks[0])); return { ok: true }; },
} };
const tasks = require('../src/tasks');

test('a restart task is recorded as done before the restart is requested', async () => {
  state.tasks = [{ id: 'r1', type: 'restart', schedule: { kind: 'daily', hour: 4, minute: 0 }, enabled: true, createdAt: 0, lastRun: null, lastResult: null }];
  const slot = tasks.lastSlot(state.tasks[0], Date.now());
  await tasks.tick({}, slot + 60_000);
  assert.ok(restartSawRecord, 'the restart ran');
  assert.strictEqual(restartSawRecord.lastRun, slot + 60_000, 'lastRun was already saved when the restart was requested');
  assert.ok(flushes >= 1, 'settings were flushed before the restart');
});

test('after that restart the task is not due again when the bot comes back', async () => {
  restartSawRecord = null;
  const slot = tasks.lastSlot(state.tasks[0], Date.now());
  const ran = await tasks.tick({}, slot + 5 * 60_000);   // five minutes later, still inside the six-hour grace
  assert.deepStrictEqual(ran, []);
  assert.strictEqual(restartSawRecord, null);
});
