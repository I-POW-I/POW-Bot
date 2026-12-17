/**
 * The database layout, as numbered migrations. Each one runs once per database and is recorded in `schema_migrations`,
 * so a later version of the bot only runs the migrations it has not run yet. Never edit one that has shipped: add a new one.
 * Written once for both SQLite and PostgreSQL (see dialect.js for the few type differences).
 */
const { types } = require('./dialect');

/** Every data table, in the order they are copied, with the key that gives each row a stable order. */
const TABLES = [
  { name: 'vc_sessions',            key: ['id'],   cols: ['id', 'user_id', 'guild_id', 'channel_id', 'channel_name', 'joined_at', 'left_at', 'duration_ms', 'summary'], sum: 'joined_at' },
  { name: 'stream_sessions',        key: ['id'],   cols: ['id', 'user_id', 'guild_id', 'joined_at', 'left_at', 'duration_ms', 'shared_ms'], sum: 'joined_at' },
  { name: 'voice_states',          key: ['id'],   cols: ['id', 'guild_id', 'user_id', 'kind', 'started_at', 'ended_at', 'duration_ms'], sum: 'started_at' },
  { name: 'stats_hidden',          key: ['user_id'], cols: ['user_id', 'at'], sum: 'at' },
  { name: 'announcements',          key: ['id'],   cols: ['id', 'style', 'title', 'payload', 'sent_at', 'sent_by', 'servers'], sum: 'sent_at' },
  { name: 'mod_cases',              key: ['id'],   cols: ['id', 'guild_id', 'number', 'user_id', 'user_tag', 'mod_id', 'mod_tag', 'action', 'reason', 'duration_ms', 'created_at'], sum: 'created_at' },
  { name: 'member_events',          key: ['id'],   cols: ['id', 'guild_id', 'user_id', 'event', 'at', 'data'], sum: 'at' },
  { name: 'message_store',          key: ['id'],   cols: ['id', 'guild_id', 'channel_id', 'author_id', 'author_tag', 'content', 'attachments', 'created_at', 'edited_at', 'author_bot'], sum: 'created_at' },
  { name: 'streamer_subscriptions', key: ['id'],   cols: ['id', 'guild_id', 'platform', 'username', 'display_name', 'discord_channel_id', 'role_id', 'is_live', 'last_message_id', 'last_went_live', 'last_stream_title', 'last_updated_at'], sum: 'last_went_live' },
  { name: 'game_subscriptions',     key: ['id'],   cols: ['id', 'guild_id', 'app_id', 'game_name', 'channel_id', 'role_id', 'last_post_id', 'color'], sum: 'id' },
  { name: 'birthdays',              key: ['guild_id', 'user_id'], cols: ['guild_id', 'user_id', 'month', 'day', 'year', 'tz', 'set_by', 'locked', 'last_year', 'role_until', 'created_at'], sum: 'created_at' },
  { name: 'snapshots',              key: ['id'],   cols: ['id', 'guild_id', 'taken_at', 'reason', 'data'], sum: 'taken_at' },
  { name: 'giveaways',              key: ['id'],   cols: ['id', 'guild_id', 'channel_id', 'message_id', 'prize', 'winners', 'ends_at', 'host_id', 'status', 'start_at', 'req_role', 'req_voice_min', 'req_age_days', 'winner_ids', 'opts', 'claimed_ids', 'claim_until', 'repeat_ms', 'extended'], sum: 'ends_at' },
  { name: 'giveaway_templates',     key: ['id'],   cols: ['id', 'guild_id', 'name', 'opts', 'created_by'], sum: 'id' },
  { name: 'giveaway_entries',       key: ['giveaway_id', 'user_id'], cols: ['giveaway_id', 'user_id', 'at'], sum: 'at' },
  { name: 'suggestions',            key: ['id'],   cols: ['id', 'guild_id', 'channel_id', 'message_id', 'thread_id', 'author_id', 'text', 'status', 'reason', 'decided_by', 'created_at', 'title', 'anon', 'dup_of', 'decided_at', 'review_channel_id', 'review_message_id'], sum: 'created_at' },
  { name: 'suggestion_votes',       key: ['suggestion_id', 'user_id'], cols: ['suggestion_id', 'user_id', 'vote'], sum: 'vote' },
  { name: 'event_rsvps',            key: ['event_id', 'user_id'], cols: ['guild_id', 'event_id', 'user_id', 'choice', 'at'], sum: 'at' },
  { name: 'role_timers',            key: ['guild_id', 'user_id', 'role_id', 'action'], cols: ['guild_id', 'user_id', 'role_id', 'action', 'due_at', 'source'], sum: 'due_at' },
  { name: 'autoposts',              key: ['id'],   cols: ['id', 'guild_id', 'channel_id', 'name', 'content', 'embed_title', 'embed_text', 'colour', 'kind', 'time_min', 'weekday', 'monthday', 'once_at', 'next_at', 'last_at', 'paused', 'created_by'], sum: 'next_at' },
  { name: 'custom_replies',         key: ['id'],   cols: ['id', 'guild_id', 'kind', 'trigger', 'reply', 'embed_title', 'cooldown_s', 'role_ids', 'channel_ids', 'uses', 'created_by'], sum: 'uses' },
  { name: 'activity',               key: ['guild_id', 'user_id', 'day', 'hour', 'channel_id'], cols: ['guild_id', 'user_id', 'day', 'hour', 'channel_id', 'messages', 'reactions'], sum: 'messages' },
  { name: 'patch_posts',            key: ['id'],   cols: ['id', 'guild_id', 'channel_id', 'message_id', 'title', 'url', 'pages', 'created_at'], sum: 'created_at' },
  { name: 'feed_subscriptions',     key: ['id'],   cols: ['id', 'guild_id', 'kind', 'target', 'label', 'channel_id', 'role_id', 'include_words', 'exclude_words', 'style', 'enabled', 'seen', 'added_by', 'created_at', 'last_checked', 'last_posted', 'error', 'errors'], sum: 'created_at' },
  { name: 'tickets',                key: ['id'],   cols: ['id', 'guild_id', 'number', 'category', 'channel_id', 'user_id', 'claimed_by', 'status', 'opened_at', 'closed_at', 'closed_by', 'close_reason', 'rating', 'answers', 'added', 'staff_replied_at', 'pinged', 'panel_id', 'thread', 'priority', 'notes', 'deleted_at'], sum: 'opened_at' },
  { name: 'ticket_transcripts',     key: ['id'],   cols: ['id', 'guild_id', 'ticket_id', 'format', 'body', 'created_at', 'expires_at'], sum: 'created_at' },
  { name: 'applications',           key: ['id'],   cols: ['id', 'guild_id', 'position', 'user_id', 'status', 'answers', 'submitted_at', 'decided_by', 'decided_at', 'reason', 'review_channel_id', 'review_message_id', 'thread_id', 'mode', 'took', 'reminded_at'], sum: 'submitted_at' },
  { name: 'invite_joins',           key: ['id'],   cols: ['id', 'guild_id', 'user_id', 'inviter_id', 'code', 'kind', 'joined_at', 'left_at', 'fake', 'fake_reason'], sum: 'joined_at' },
  { name: 'invite_bonus',           key: ['guild_id', 'user_id'], cols: ['guild_id', 'user_id', 'amount'], sum: 'amount' },
  { name: 'invite_links',           key: ['guild_id', 'code'], cols: ['guild_id', 'code', 'user_id', 'created_at'], sum: 'created_at' },
  { name: 'server_templates',       key: ['id'],   cols: ['id', 'guild_id', 'guild_name', 'name', 'description', 'data', 'settings', 'visibility', 'review', 'review_note', 'reviewed_at', 'code', 'credit', 'credit_text', 'uses', 'created_at', 'updated_at', 'category', 'version', 'likes', 'reports', 'featured', 'size'], sum: 'created_at' },
  { name: 'template_likes',         key: ['template_id', 'guild_id'], cols: ['template_id', 'guild_id', 'at'], sum: 'at' },
  { name: 'template_reports',       key: ['id'],   cols: ['id', 'template_id', 'guild_id', 'reason', 'at'], sum: 'at' },
  { name: 'member_levels',          key: ['guild_id', 'user_id'], cols: ['guild_id', 'user_id', 'xp', 'msgs', 'voice_ms', 'last_xp_at'], sum: 'xp' },
  { name: 'reminders',              key: ['id'],   cols: ['id', 'user_id', 'guild_id', 'channel_id', 'text', 'due_at', 'created_at'], sum: 'due_at' },
  { name: 'afk_status',             key: ['guild_id', 'user_id'], cols: ['guild_id', 'user_id', 'reason', 'since'], sum: 'since' },
  { name: 'starboard_posts',        key: ['guild_id', 'message_id'], cols: ['guild_id', 'message_id', 'channel_id', 'star_message_id', 'stars'], sum: 'stars' },
];

function migrations(dialect) {
  const { INT, ID } = types(dialect);
  const pg = dialect === 'postgres';
  return [
    {
      id: 1, name: 'tables',
      sql: [
        `CREATE TABLE IF NOT EXISTS vc_sessions (id ${ID}, user_id TEXT NOT NULL, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, channel_name TEXT NOT NULL, joined_at ${INT} NOT NULL, left_at ${INT}, duration_ms ${INT}, summary ${INT} DEFAULT 0)`,
        'CREATE INDEX IF NOT EXISTS idx_user_guild ON vc_sessions (user_id, guild_id)',
        'CREATE INDEX IF NOT EXISTS idx_guild      ON vc_sessions (guild_id)',
        'CREATE INDEX IF NOT EXISTS idx_joined     ON vc_sessions (joined_at)',

        `CREATE TABLE IF NOT EXISTS stream_sessions (id ${ID}, user_id TEXT NOT NULL, guild_id TEXT NOT NULL, joined_at ${INT} NOT NULL, left_at ${INT}, duration_ms ${INT})`,
        'CREATE INDEX IF NOT EXISTS idx_stream_user_guild ON stream_sessions (user_id, guild_id)',

        `CREATE TABLE IF NOT EXISTS announcements (id ${ID}, style TEXT NOT NULL, title TEXT NOT NULL, payload TEXT NOT NULL, sent_at ${INT} NOT NULL, sent_by TEXT, servers ${INT} NOT NULL DEFAULT 0)`,
        'CREATE INDEX IF NOT EXISTS idx_announcements_sent ON announcements (sent_at)',

        `CREATE TABLE IF NOT EXISTS mod_cases (id ${ID}, guild_id TEXT NOT NULL, number ${INT} NOT NULL, user_id TEXT NOT NULL, user_tag TEXT, mod_id TEXT, mod_tag TEXT, action TEXT NOT NULL, reason TEXT, duration_ms ${INT}, created_at ${INT} NOT NULL)`,
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_mod_cases_number ON mod_cases (guild_id, number)',
        'CREATE INDEX IF NOT EXISTS idx_mod_cases_user ON mod_cases (guild_id, user_id)',

        `CREATE TABLE IF NOT EXISTS member_events (id ${ID}, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, event TEXT NOT NULL, at ${INT} NOT NULL, data TEXT)`,
        'CREATE INDEX IF NOT EXISTS idx_member_events_guild ON member_events (guild_id, at)',
        'CREATE INDEX IF NOT EXISTS idx_member_events_user  ON member_events (guild_id, user_id)',

        `CREATE TABLE IF NOT EXISTS message_store (id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, author_id TEXT NOT NULL, author_tag TEXT, content TEXT, attachments TEXT, created_at ${INT} NOT NULL, edited_at ${INT}, author_bot ${INT} DEFAULT 0)`,
        'CREATE INDEX IF NOT EXISTS idx_message_store_created ON message_store (created_at)',
        'CREATE INDEX IF NOT EXISTS idx_message_store_guild   ON message_store (guild_id)',

        `CREATE TABLE IF NOT EXISTS streamer_subscriptions (id ${ID}, guild_id TEXT NOT NULL, platform TEXT NOT NULL, username TEXT NOT NULL, display_name TEXT, discord_channel_id TEXT NOT NULL, role_id TEXT, is_live ${INT} DEFAULT 0, last_message_id TEXT, last_went_live ${INT}, last_stream_title TEXT, last_updated_at ${INT}, UNIQUE(guild_id, platform, username))`,
        'CREATE INDEX IF NOT EXISTS idx_sub_platform ON streamer_subscriptions (platform)',
        'CREATE INDEX IF NOT EXISTS idx_sub_guild    ON streamer_subscriptions (guild_id)',

        `CREATE TABLE IF NOT EXISTS game_subscriptions (id ${ID}, guild_id TEXT NOT NULL, app_id TEXT NOT NULL, game_name TEXT, channel_id TEXT NOT NULL, role_id TEXT, last_post_id TEXT, color ${INT}, UNIQUE(guild_id, app_id))`,
        'CREATE INDEX IF NOT EXISTS idx_game_guild ON game_subscriptions (guild_id)',

        // Counts only, never text: how many messages and reactions a member sent per day, hour (UTC) and channel
        `CREATE TABLE IF NOT EXISTS activity (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, day TEXT NOT NULL, hour ${INT} NOT NULL, channel_id TEXT NOT NULL, messages ${INT} NOT NULL DEFAULT 0, reactions ${INT} NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, user_id, day, hour, channel_id))`,
        'CREATE INDEX IF NOT EXISTS idx_activity_guild_day ON activity (guild_id, day)',
        'CREATE INDEX IF NOT EXISTS idx_activity_user      ON activity (user_id)',
      ],
    },
    {
      // Databases made before these columns existed (SQLite file from an older version). New databases already have them.
      id: 2, name: 'late columns',
      tolerate: true,
      sql: pg ? [] : [
        `ALTER TABLE streamer_subscriptions ADD COLUMN last_updated_at ${INT}`,
        `ALTER TABLE game_subscriptions ADD COLUMN color ${INT}`,
        `ALTER TABLE message_store ADD COLUMN author_bot ${INT} DEFAULT 0`,
        `ALTER TABLE vc_sessions ADD COLUMN summary ${INT} DEFAULT 0`,
      ],
    },
    {
      // Fortnite and Blizzard update alerts were removed (their sites can't be read reliably)
      id: 3, name: 'remove retired game alerts',
      sql: ["DELETE FROM game_subscriptions WHERE app_id LIKE 'fortnite:%' OR app_id LIKE 'blizzard:%'"],
    },
    {
      // Server settings and owner settings, kept as whole documents (see settingsStore.js), and small bookkeeping values
      id: 4, name: 'settings and bookkeeping',
      sql: [
        `CREATE TABLE IF NOT EXISTS kv (name TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at ${INT} NOT NULL)`,
        'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)',
      ],
    },
    {
      // Birthdays: day and month, an optional year and time zone, one row per member per server
      id: 5, name: 'birthdays',
      sql: [
        `CREATE TABLE IF NOT EXISTS birthdays (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, month ${INT} NOT NULL, day ${INT} NOT NULL, year ${INT}, tz TEXT, set_by TEXT, locked ${INT} NOT NULL DEFAULT 0, last_year ${INT}, role_until ${INT}, created_at ${INT} NOT NULL, PRIMARY KEY (guild_id, user_id))`,
        'CREATE INDEX IF NOT EXISTS idx_birthdays_day ON birthdays (guild_id, month, day)',
      ],
    },
    {
      // Stage 7: snapshots (anti-nuke, restore), giveaways, suggestions, scheduled posts and custom replies
      id: 6, name: 'community',
      sql: [
        `CREATE TABLE IF NOT EXISTS snapshots (id ${ID}, guild_id TEXT NOT NULL, taken_at ${INT} NOT NULL, reason TEXT, data TEXT NOT NULL)`,
        'CREATE INDEX IF NOT EXISTS idx_snapshots_guild ON snapshots (guild_id, taken_at)',
        `CREATE TABLE IF NOT EXISTS giveaways (id ${ID}, guild_id TEXT NOT NULL, channel_id TEXT, message_id TEXT, prize TEXT NOT NULL, winners ${INT} NOT NULL DEFAULT 1, ends_at ${INT} NOT NULL, host_id TEXT, status TEXT NOT NULL DEFAULT 'running', start_at ${INT}, req_role TEXT, req_voice_min ${INT}, req_age_days ${INT}, winner_ids TEXT)`,
        'CREATE INDEX IF NOT EXISTS idx_giveaways_guild ON giveaways (guild_id, status)',
        `CREATE TABLE IF NOT EXISTS giveaway_entries (giveaway_id ${INT} NOT NULL, user_id TEXT NOT NULL, at ${INT} NOT NULL, PRIMARY KEY (giveaway_id, user_id))`,
        `CREATE TABLE IF NOT EXISTS suggestions (id ${ID}, guild_id TEXT NOT NULL, channel_id TEXT, message_id TEXT, thread_id TEXT, author_id TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', reason TEXT, decided_by TEXT, created_at ${INT} NOT NULL)`,
        'CREATE INDEX IF NOT EXISTS idx_suggestions_guild ON suggestions (guild_id)',
        `CREATE TABLE IF NOT EXISTS suggestion_votes (suggestion_id ${INT} NOT NULL, user_id TEXT NOT NULL, vote ${INT} NOT NULL, PRIMARY KEY (suggestion_id, user_id))`,
        `CREATE TABLE IF NOT EXISTS autoposts (id ${ID}, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, name TEXT NOT NULL, content TEXT, embed_title TEXT, embed_text TEXT, colour TEXT, kind TEXT NOT NULL, time_min ${INT}, weekday ${INT}, monthday ${INT}, once_at ${INT}, next_at ${INT}, last_at ${INT}, paused ${INT} NOT NULL DEFAULT 0, created_by TEXT)`,
        'CREATE INDEX IF NOT EXISTS idx_autoposts_guild ON autoposts (guild_id)',
        `CREATE TABLE IF NOT EXISTS custom_replies (id ${ID}, guild_id TEXT NOT NULL, kind TEXT NOT NULL, trigger TEXT NOT NULL, reply TEXT NOT NULL, embed_title TEXT, cooldown_s ${INT} NOT NULL DEFAULT 5, role_ids TEXT, channel_ids TEXT, uses ${INT} NOT NULL DEFAULT 0, created_by TEXT)`,
        'CREATE INDEX IF NOT EXISTS idx_custom_guild ON custom_replies (guild_id, kind)',
      ],
    },
    {
      // Giveaway options (extra rules, several prizes, claim time, repeats) and saved giveaway templates
      id: 7, name: 'giveaway options',
      sql: [
        'ALTER TABLE giveaways ADD COLUMN opts TEXT',
        'ALTER TABLE giveaways ADD COLUMN claimed_ids TEXT',
        `ALTER TABLE giveaways ADD COLUMN claim_until ${INT}`,
        `ALTER TABLE giveaways ADD COLUMN repeat_ms ${INT}`,
        `ALTER TABLE giveaways ADD COLUMN extended ${INT} NOT NULL DEFAULT 0`,
        `CREATE TABLE IF NOT EXISTS giveaway_templates (id ${ID}, guild_id TEXT NOT NULL, name TEXT NOT NULL, opts TEXT NOT NULL, created_by TEXT)`,
        'CREATE INDEX IF NOT EXISTS idx_gw_templates_guild ON giveaway_templates (guild_id)',
      ],
    },
    {
      // Patch notes that are longer than one post: the rest is kept so a member can read it privately with a button (kept 30 days)
      id: 8, name: 'patch note reader',
      sql: [
        `CREATE TABLE IF NOT EXISTS patch_posts (id ${ID}, guild_id TEXT NOT NULL, channel_id TEXT, message_id TEXT, title TEXT, url TEXT, pages TEXT NOT NULL, created_at ${INT} NOT NULL)`,
        'CREATE INDEX IF NOT EXISTS idx_patch_posts_created ON patch_posts (created_at)',
        'CREATE INDEX IF NOT EXISTS idx_patch_posts_guild ON patch_posts (guild_id)',
      ],
    },
    {
      // Feeds: a server follows a subreddit, an RSS / Atom feed or a YouTube channel (videos or Shorts) and the bot posts what is new
      id: 9, name: 'feeds',
      sql: [
        `CREATE TABLE IF NOT EXISTS feed_subscriptions (id ${ID}, guild_id TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, label TEXT, channel_id TEXT NOT NULL, role_id TEXT, include_words TEXT, exclude_words TEXT, style TEXT, enabled ${INT} NOT NULL DEFAULT 1, seen TEXT, added_by TEXT, created_at ${INT} NOT NULL, last_checked ${INT}, last_posted ${INT}, error TEXT, errors ${INT} NOT NULL DEFAULT 0, UNIQUE(guild_id, kind, target, channel_id))`,
        'CREATE INDEX IF NOT EXISTS idx_feeds_guild ON feed_subscriptions (guild_id)',
        'CREATE INDEX IF NOT EXISTS idx_feeds_source ON feed_subscriptions (kind, target)',
      ],
    },
    {
      // Server templates: a saved copy of a server's roles, categories and channels (and, if the owner chose, some bot settings).
      // Private unless shared; a shared one is reviewed by the bot owner before its share code works or it is listed in the library.
      id: 10, name: 'server templates',
      sql: [
        `CREATE TABLE IF NOT EXISTS server_templates (id ${ID}, guild_id TEXT NOT NULL, guild_name TEXT, name TEXT NOT NULL, description TEXT, data TEXT NOT NULL, settings TEXT, visibility TEXT NOT NULL DEFAULT 'private', review TEXT NOT NULL DEFAULT 'none', review_note TEXT, reviewed_at ${INT}, code TEXT, credit TEXT NOT NULL DEFAULT 'server', credit_text TEXT, uses ${INT} NOT NULL DEFAULT 0, created_at ${INT} NOT NULL, updated_at ${INT} NOT NULL)`,
        'CREATE INDEX IF NOT EXISTS idx_templates_guild ON server_templates (guild_id)',
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_templates_code ON server_templates (code)',
      ],
    },
    {
      // Suggestions: a title, anonymous ones, "duplicate of", when it was decided, and the staff review post (review mode)
      id: 11, name: 'suggestion options',
      sql: [
        'ALTER TABLE suggestions ADD COLUMN title TEXT',
        `ALTER TABLE suggestions ADD COLUMN anon ${INT} NOT NULL DEFAULT 0`,
        `ALTER TABLE suggestions ADD COLUMN dup_of ${INT}`,
        `ALTER TABLE suggestions ADD COLUMN decided_at ${INT}`,
        'ALTER TABLE suggestions ADD COLUMN review_channel_id TEXT',
        'ALTER TABLE suggestions ADD COLUMN review_message_id TEXT',
      ],
    },
    {
      // Event RSVPs: who pressed Going, Maybe or Can't go on an event post, or is waiting for a place (removed when the event ends)
      id: 12, name: 'event rsvps',
      sql: [
        `CREATE TABLE IF NOT EXISTS event_rsvps (guild_id TEXT NOT NULL, event_id TEXT NOT NULL, user_id TEXT NOT NULL, choice TEXT NOT NULL, at ${INT} NOT NULL, PRIMARY KEY (event_id, user_id))`,
        'CREATE INDEX IF NOT EXISTS idx_event_rsvps_guild ON event_rsvps (guild_id)',
      ],
    },
    {
      // Roles that arrive or leave later: a role from a role menu that runs out, or an auto role that waits (removed once done)
      id: 13, name: 'role timers',
      sql: [
        `CREATE TABLE IF NOT EXISTS role_timers (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, role_id TEXT NOT NULL, action TEXT NOT NULL, due_at ${INT} NOT NULL, source TEXT, PRIMARY KEY (guild_id, user_id, role_id, action))`,
        'CREATE INDEX IF NOT EXISTS idx_role_timers_due ON role_timers (due_at)',
      ],
    },
    {
      // Tickets (with their transcripts, kept for the number of days the server chose) and applications
      id: 14, name: 'tickets and applications',
      sql: [
        `CREATE TABLE IF NOT EXISTS tickets (id ${ID}, guild_id TEXT NOT NULL, number ${INT} NOT NULL, category TEXT, channel_id TEXT, user_id TEXT NOT NULL, claimed_by TEXT, status TEXT NOT NULL DEFAULT 'open', opened_at ${INT} NOT NULL, closed_at ${INT}, closed_by TEXT, close_reason TEXT, rating ${INT}, answers TEXT, added TEXT, staff_replied_at ${INT}, pinged ${INT} NOT NULL DEFAULT 0, panel_id TEXT, thread ${INT} NOT NULL DEFAULT 0)`,
        'CREATE INDEX IF NOT EXISTS idx_tickets_guild ON tickets (guild_id, status)',
        'CREATE INDEX IF NOT EXISTS idx_tickets_channel ON tickets (channel_id)',
        'CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets (user_id)',
        `CREATE TABLE IF NOT EXISTS ticket_transcripts (id ${ID}, guild_id TEXT NOT NULL, ticket_id ${INT} NOT NULL, format TEXT NOT NULL, body TEXT NOT NULL, created_at ${INT} NOT NULL, expires_at ${INT} NOT NULL)`,
        'CREATE INDEX IF NOT EXISTS idx_transcripts_ticket ON ticket_transcripts (ticket_id)',
        'CREATE INDEX IF NOT EXISTS idx_transcripts_expiry ON ticket_transcripts (expires_at)',
        `CREATE TABLE IF NOT EXISTS applications (id ${ID}, guild_id TEXT NOT NULL, position TEXT NOT NULL, user_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', answers TEXT, submitted_at ${INT} NOT NULL, decided_by TEXT, decided_at ${INT}, reason TEXT, review_channel_id TEXT, review_message_id TEXT, thread_id TEXT, mode TEXT, took ${INT})`,
        'CREATE INDEX IF NOT EXISTS idx_applications_guild ON applications (guild_id, status)',
        'CREATE INDEX IF NOT EXISTS idx_applications_user ON applications (user_id)',
      ],
    },
    {
      // Invite tracking: one row for each join (who invited them, which link, whether it counts), staff bonus numbers, and personal links the bot made for members
      id: 15, name: 'invite tracking',
      sql: [
        `CREATE TABLE IF NOT EXISTS invite_joins (id ${ID}, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, inviter_id TEXT, code TEXT, kind TEXT NOT NULL DEFAULT 'unknown', joined_at ${INT} NOT NULL, left_at ${INT}, fake ${INT} NOT NULL DEFAULT 0, fake_reason TEXT)`,
        'CREATE INDEX IF NOT EXISTS idx_invite_joins_inviter ON invite_joins (guild_id, inviter_id)',
        'CREATE INDEX IF NOT EXISTS idx_invite_joins_user ON invite_joins (guild_id, user_id)',
        `CREATE TABLE IF NOT EXISTS invite_bonus (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, amount ${INT} NOT NULL, PRIMARY KEY (guild_id, user_id))`,
        `CREATE TABLE IF NOT EXISTS invite_links (guild_id TEXT NOT NULL, code TEXT NOT NULL, user_id TEXT NOT NULL, created_at ${INT} NOT NULL, PRIMARY KEY (guild_id, code))`,
      ],
    },
    {
      // A ticket's priority and the staff notes kept on it
      id: 16, name: 'ticket priority and notes', tolerate: true,
      sql: ['ALTER TABLE tickets ADD COLUMN priority TEXT', 'ALTER TABLE tickets ADD COLUMN notes TEXT'],
    },
    {
      // When a closed ticket's channel was cleaned up, and when the team was last reminded about an application nobody has decided
      id: 17, name: 'ticket cleanup and application reminders', tolerate: true,
      sql: [`ALTER TABLE tickets ADD COLUMN deleted_at ${INT}`, `ALTER TABLE applications ADD COLUMN reminded_at ${INT}`],
    },
    {
      // Time spent muted or deafened in voice (one row per stretch, only in servers that switched it on), and members who hide their activity from lookups
      id: 18, name: 'voice states',
      sql: [
        `CREATE TABLE IF NOT EXISTS voice_states (id ${ID}, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, kind TEXT NOT NULL, started_at ${INT} NOT NULL, ended_at ${INT}, duration_ms ${INT})`,
        'CREATE INDEX IF NOT EXISTS idx_voice_states_user ON voice_states (guild_id, user_id)',
        `CREATE TABLE IF NOT EXISTS stats_hidden (user_id TEXT PRIMARY KEY, at ${INT} NOT NULL)`,
      ],
    },
    {
      // The template library: a category, a version, likes (one per server), reports, a Featured mark and a size for sorting.
      // Only adds columns and tables: nothing that is already stored is changed.
      id: 19, name: 'template library',
      sql: [
        'ALTER TABLE server_templates ADD COLUMN category TEXT',
        `ALTER TABLE server_templates ADD COLUMN version ${INT} NOT NULL DEFAULT 1`,
        `ALTER TABLE server_templates ADD COLUMN likes ${INT} NOT NULL DEFAULT 0`,
        `ALTER TABLE server_templates ADD COLUMN reports ${INT} NOT NULL DEFAULT 0`,
        `ALTER TABLE server_templates ADD COLUMN featured ${INT} NOT NULL DEFAULT 0`,
        `ALTER TABLE server_templates ADD COLUMN size ${INT} NOT NULL DEFAULT 0`,
        `CREATE TABLE IF NOT EXISTS template_likes (template_id ${INT} NOT NULL, guild_id TEXT NOT NULL, at ${INT} NOT NULL, PRIMARY KEY (template_id, guild_id))`,
        `CREATE TABLE IF NOT EXISTS template_reports (id ${ID}, template_id ${INT} NOT NULL, guild_id TEXT NOT NULL, reason TEXT, at ${INT} NOT NULL)`,
        'CREATE INDEX IF NOT EXISTS idx_template_reports_template ON template_reports (template_id)',
      ],
    },
    {
      // Levels (numbers only: xp, message count, voice time), reminders, AFK notes and the starboard
      id: 20, name: 'levels and utilities',
      sql: [
        `CREATE TABLE IF NOT EXISTS member_levels (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, xp ${INT} NOT NULL DEFAULT 0, msgs ${INT} NOT NULL DEFAULT 0, voice_ms ${INT} NOT NULL DEFAULT 0, last_xp_at ${INT} NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, user_id))`,
        'CREATE INDEX IF NOT EXISTS idx_member_levels_rank ON member_levels (guild_id, xp)',
        `CREATE TABLE IF NOT EXISTS reminders (id ${ID}, user_id TEXT NOT NULL, guild_id TEXT, channel_id TEXT, text TEXT NOT NULL, due_at ${INT} NOT NULL, created_at ${INT} NOT NULL)`,
        'CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders (due_at)',
        'CREATE INDEX IF NOT EXISTS idx_reminders_user ON reminders (user_id)',
        `CREATE TABLE IF NOT EXISTS afk_status (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, reason TEXT, since ${INT} NOT NULL, PRIMARY KEY (guild_id, user_id))`,
        `CREATE TABLE IF NOT EXISTS starboard_posts (guild_id TEXT NOT NULL, message_id TEXT NOT NULL, channel_id TEXT NOT NULL, star_message_id TEXT, stars ${INT} NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, message_id))`,
      ],
    },
    {
      // Screen share time with someone else in the call (the rule Discord's Streaming badge uses), kept on each stream
      id: 21, name: 'screen share with others',
      sql: [`ALTER TABLE stream_sessions ADD COLUMN shared_ms ${INT}`],
    },
    {
      // Members who pressed Stop on a message a server sent them by direct message (one row per member and server)
      id: 22, name: 'stopped server messages',
      sql: [`CREATE TABLE IF NOT EXISTS dm_stops (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, at ${INT} NOT NULL, PRIMARY KEY (guild_id, user_id))`],
    },
  ];
}

/** Run every migration this database has not had yet. Returns the ids it ran. */
async function migrate(backend) {
  await backend.exec('CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)');
  const done = new Set((await backend.all('SELECT id FROM schema_migrations')).map(r => Number(r.id)));
  const ran = [];
  for (const m of migrations(backend.name)) {
    if (done.has(m.id)) continue;
    for (const statement of m.sql) {
      try { await backend.run(statement); }
      catch (err) { if (!m.tolerate) throw err; /* a column that is already there */ }
    }
    await backend.run('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)', [m.id, m.name, Date.now()]);
    ran.push(m.id);
  }
  return ran;
}

module.exports = { TABLES, migrations, migrate };
