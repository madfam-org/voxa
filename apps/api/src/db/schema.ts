import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const boards = pgTable(
  'boards',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    profileId: text('profile_id').notNull(),
    ownerUserId: text('owner_user_id'),
    orgId: text('org_id'),
    grid: jsonb('grid').notNull(),
    // Optional board kind ('grid' | 'literacy-keyboard' | 'visual-schedule').
    layout: text('layout'),
    // Optional per-board display preferences (BoardDisplayPreferences).
    display: jsonb('display'),
    version: integer('version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  // Board list (owner or organization) and the plan's board-count limit.
  (table) => [
    index('boards_owner_user_idx').on(table.ownerUserId),
    index('boards_org_idx').on(table.orgId),
  ],
);

/**
 * People a board is shared with (see src/lib/board-sharing.ts). `editor` may
 * change the board; `communicator` opens and uses it. The board's owner and the
 * editors of its organization are not listed here: they reach it by the rules
 * in src/lib/board-access.ts. `label` is what the person who shared wrote to
 * tell members apart ("Abuela"); no name or email is stored.
 */
export const boardMembers = pgTable(
  'board_members',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    role: text('role').notNull(),
    label: text('label'),
    addedBy: text('added_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    uniqueIndex('board_members_board_user_idx').on(table.boardId, table.userId),
    index('board_members_user_idx').on(table.userId),
  ],
);

/**
 * Pending invitations to a board: a single-use link, valid seven days. Only the
 * SHA-256 of the link's secret is stored. `editor_limit` is the inviter's plan
 * limit when the link was made (null = unlimited), checked again when it is
 * accepted. The row is deleted when it is accepted, withdrawn or found expired.
 */
export const boardInvites = pgTable(
  'board_invites',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull(),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    label: text('label'),
    createdBy: text('created_by').notNull(),
    editorLimit: integer('editor_limit'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    uniqueIndex('board_invites_token_idx').on(table.tokenHash),
    index('board_invites_board_idx').on(table.boardId),
  ],
);

export const syncEvents = pgTable(
  'sync_events',
  {
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    actorUserId: text('actor_user_id').notNull(),
    timestamp: timestamp('timestamp', { withTimezone: true, mode: 'string' }).notNull(),
    payload: jsonb('payload'),
  },
  (table) => [index('sync_events_board_version_idx').on(table.boardId, table.version)],
);

export const activationEvents = pgTable(
  'activation_events',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    buttonId: text('button_id').notNull(),
    userId: text('user_id').notNull(),
    speechText: text('speech_text'),
    // True only when speech_text was written under an `utterance_text` consent
    // from a user whose organization is on the DPA allow-list. Rows written
    // before server-side consent existed keep false; the retention purge only
    // ever touches rows where this is true.
    speechTextConsented: boolean('speech_text_consented').notNull().default(false),
    recordedAt: timestamp('recorded_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [index('activation_events_board_recorded_idx').on(table.boardId, table.recordedAt)],
);

/**
 * Current consent decision per user and purpose (see src/lib/consents.ts for
 * the purposes). One row per (user, purpose); every change is also appended to
 * consent_events.
 */
export const consents = pgTable(
  'consents',
  {
    userId: text('user_id').notNull(),
    purpose: text('purpose').notNull(),
    granted: boolean('granted').notNull(),
    policyVersion: text('policy_version').notNull(),
    grantedAt: timestamp('granted_at', { withTimezone: true, mode: 'string' }),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.purpose] })],
);

/** Append-only audit trail of consent changes (who, which purpose, what, when). */
export const consentEvents = pgTable(
  'consent_events',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    purpose: text('purpose').notNull(),
    granted: boolean('granted').notNull(),
    policyVersion: text('policy_version').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [index('consent_events_user_recorded_idx').on(table.userId, table.recordedAt)],
);

/**
 * Communicator settings that follow the user between devices (one versioned
 * document per user, only with the `settings_sync` consent; see
 * src/lib/user-settings.ts). `fields` holds allow-listed entries only
 * (`@voxa/core` synced-settings); revoking the consent deletes the row.
 */
export const userSettings = pgTable('user_settings', {
  userId: text('user_id').primaryKey(),
  version: integer('version').notNull(),
  fields: jsonb('fields').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
});

export const mediaAssets = pgTable(
  'media_assets',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    ownerUserId: text('owner_user_id').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    data: text('data').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    index('media_assets_board_idx').on(table.boardId),
    // Per-user media quota: sum(size_bytes) by owner.
    index('media_assets_owner_user_idx').on(table.ownerUserId),
  ],
);

/**
 * Single-use WebSocket tickets (`POST /v1/ws-ticket`, consumed by `GET /v1/ws`).
 * Only the SHA-256 of the ticket is stored, never the ticket or the access
 * token it was minted from; `token_expires_at` is that token's `exp`, so the
 * socket closes when the token would have. Rows live 30 seconds; consumed and
 * expired rows are deleted. Shared by every API replica (src/lib/ws-tickets.ts).
 */
export const wsTickets = pgTable(
  'ws_tickets',
  {
    ticketHash: text('ticket_hash').primaryKey(),
    userId: text('user_id').notNull(),
    role: text('role').notNull(),
    orgId: text('org_id'),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [index('ws_tickets_expires_idx').on(table.expiresAt)],
);
