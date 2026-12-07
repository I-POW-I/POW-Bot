// Load .env / Discloud variables FIRST so every module sees them at require time
require('dotenv').config();

const { loadCommands, loadEvents } = require('./src/registry');
const { log } = require('./src/logger');
const client = require('./src/client');
const alerts = require('./src/errorAlerts');
const { flush: flushDatabase } = require('./src/database');

if (!process.env.BOT_TOKEN) {
  log('ERROR', 'Missing BOT_TOKEN in .env — cannot start.');
  process.exit(1);
}

if (!process.env.CLIENT_ID) {
  log('ERROR', 'Missing CLIENT_ID in .env — cannot start.');
  process.exit(1);
}

/** Anything can be thrown — make sure we always have a real Error to analyse. */
const toError = (e) => {
  if (e instanceof Error) return e;
  let text; try { text = typeof e === 'string' ? e : JSON.stringify(e); } catch { text = String(e); }
  return new Error(text);
};

// every embed the bot sends is drawn as a card (src/ui)
require('./src/ui/patch').install();
require('./src/ui/modern').install();

alerts.init(client);
loadCommands(client);
loadEvents(client);

// ── Discord client problems ───────────────────────────────────────────────────

client.on('error', (error) => {
  log('ERROR', 'Discord client error', { err: toError(error) });
});

client.on('shardError', (error, shardId) => {
  log('ERROR', 'Discord shard error', { shard: shardId, err: toError(error) });
});

// The gateway session was invalidated and discord.js gave up — exit so the host
// (Discloud AUTORESTART) starts a fresh process instead of leaving a dead bot online.
client.on('invalidated', () => {
  log('ERROR', 'Discord session invalidated — restarting process');
  shutdown('session invalidated', 1);
});

// The database opens BEFORE the bot logs in, so nothing can run against storage that is not ready. On PostgreSQL the bot
// never falls back to the old file (it would be out of date), so if the database cannot be reached it says so and exits;
// Discloud then starts it again, and the retry begins again.
(async () => {
  try { await require('./src/database').init(); }
  catch (err) {
    log('FATAL', 'The PostgreSQL database cannot be reached, so the bot is not starting', { tag: 'DATA', cause: require('./src/dbCheck').explain(err), code: err?.code || 'none' });
    await Promise.race([alerts.notify({ level: 'ERROR', category: 'system', title: 'PostgreSQL unreachable: the bot did not start', description: require('./src/dbCheck').explain(err) }), new Promise(r => setTimeout(r, 4000))]);
    process.exit(1);
  }
  client.login(process.env.BOT_TOKEN);
})();

// ── Crash safety nets ─────────────────────────────────────────────────────────
// Catch unhandled errors so the bot doesn't silently die

process.on('unhandledRejection', (error) => {
  log('ERROR', 'Unhandled promise rejection', { err: toError(error) });
});

process.on('uncaughtException', (error) => {
  log('FATAL', 'Uncaught exception (the bot kept running)', { err: toError(error) });
});

// ── Graceful shutdown ─────────────────────────────────────────────────────────
// Discloud stops/restarts the app with SIGTERM. Save the database first so the
// last couple of seconds of VC activity aren't lost, and tell the alert channel.

let shuttingDown = false;

async function shutdown(reason, code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  try { await flushDatabase(); } catch (_) {}
  try { await alerts.notifyShutdown(reason); } catch (_) {}
  try { client.destroy(); } catch (_) {}
  process.exit(code);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));