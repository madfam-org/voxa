import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import * as schema from '../db/schema.js';

/**
 * Columns that name a person, each with a place in `deletePersonalData`
 * (personal-data.ts). A new one fails here until somebody decides what
 * deleting a person's data does with it, and says so in this list.
 */
const HANDLED = {
  'activation_events.user_id': 'deleted',
  'board_invites.created_by': 'deleted',
  'board_members.added_by': 'emptied',
  'board_members.user_id': 'deleted',
  'boards.owner_user_id': 'deleted, or emptied on a board of an organization',
  'consent_events.user_id': 'deleted',
  'consents.user_id': 'deleted',
  'media_assets.owner_user_id': 'replaced on boards that stay',
  'sync_events.actor_user_id': 'replaced on boards that stay',
  'user_settings.user_id': 'deleted',
  'ws_tickets.user_id': 'deleted',
};

describe('personal data map', () => {
  it('covers every column that names a person', () => {
    const naming = Object.values(schema as Record<string, unknown>)
      .filter((value): value is PgTable => is(value, PgTable))
      .flatMap((table) =>
        Object.values(getTableColumns(table))
          .map((column) => column.name)
          .filter((name) => /user_id$|_by$/.test(name))
          .map((name) => `${getTableName(table)}.${name}`),
      );
    assert.deepEqual(naming.sort(), Object.keys(HANDLED).sort());
  });
});
