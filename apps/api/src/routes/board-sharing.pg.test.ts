import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { closeSharedDb, getSharedDb } from '../db/client.js';
import {
  acceptInvite,
  createInvite,
  editorSeats,
  INVITE_TTL_MS,
  purgeExpiredInvites,
} from '../lib/board-sharing.js';
import { getStore, initStore } from '../store/index.js';
import { boardSharingCases } from '../test-support/board-sharing-cases.js';
import { startTestTokenIssuer, type TestTokenIssuer } from '../test-support/janua-tokens.js';
import { createDemoBoard, createBoardId } from '@voxa/core';

/**
 * Sharing on a real PostgreSQL: the same cases as the file store, plus the
 * races only a database with several connections can show. Runs when
 * VOXA_TEST_DATABASE_URL is set (a throwaway database) and skips itself
 * otherwise.
 */
const testDatabaseUrl = process.env.VOXA_TEST_DATABASE_URL?.trim();
const skip = testDatabaseUrl ? false : 'VOXA_TEST_DATABASE_URL is not set';

describe('sharing a board on PostgreSQL', { skip }, () => {
  let tokens: TestTokenIssuer;
  before(async () => {
    process.env.DATABASE_URL = testDatabaseUrl;
    assert.equal(await initStore(), 'postgres');
    tokens = await startTestTokenIssuer();
  });
  after(async () => {
    await tokens.close();
    await closeSharedDb();
  });

  boardSharingCases(() => tokens);

  async function ownedBoard(ownerUserId: string): Promise<string> {
    const id = `race-${randomUUID().slice(0, 8)}`;
    await getStore().createBoard({ ...createDemoBoard(), id: createBoardId(id), ownerUserId }, ownerUserId);
    return id;
  }

  it('two links made at once cannot both take the last seat', async () => {
    const ownerUserId = `owner-${randomUUID()}`;
    const boardId = await ownedBoard(ownerUserId);
    const results = await Promise.all(
      [1, 2, 3, 4].map(() =>
        createInvite(testDatabaseUrl, {
          boardId,
          ownerUserId,
          role: 'editor',
          createdBy: ownerUserId,
          editorLimit: 2,
        }),
      ),
    );
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.deepEqual(await editorSeats(testDatabaseUrl, ownerUserId, boardId), { used: 2, onOtherBoards: 0 });
  });

  it('one link opened by two people at once lets one of them in', async () => {
    const ownerUserId = `owner-${randomUUID()}`;
    const boardId = await ownedBoard(ownerUserId);
    const made = await createInvite(testDatabaseUrl, {
      boardId,
      ownerUserId,
      role: 'communicator',
      createdBy: ownerUserId,
      editorLimit: 1,
    });
    assert.ok(made.ok);
    const results = await Promise.all(
      ['a', 'b', 'c'].map((name) =>
        acceptInvite(testDatabaseUrl, { token: made.token, userId: `${name}-${boardId}`, ownerUserId }),
      ),
    );
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(results.filter((r) => !r.ok && r.problem === 'NOT_FOUND').length, 2);
  });

  it('deletes the links nobody used in time, and only those', async () => {
    const ownerUserId = `owner-${randomUUID()}`;
    const boardId = await ownedBoard(ownerUserId);
    const input = { boardId, ownerUserId, role: 'communicator' as const, createdBy: ownerUserId, editorLimit: 1 };
    const now = Date.now();
    const old = await createInvite(testDatabaseUrl, { ...input, label: 'vencido' }, now - INVITE_TTL_MS - 1000);
    // Making another link also tidies up, so the good one is made as if earlier.
    const good = await createInvite(testDatabaseUrl, { ...input, label: 'vigente' }, now - INVITE_TTL_MS + 60_000);
    assert.ok(old.ok && good.ok);
    const { client } = getSharedDb(testDatabaseUrl!);
    const labels = async () =>
      (await client<Array<{ label: string }>>`
        select label from board_invites where board_id = ${boardId} order by expires_at`).map((row) => row.label);
    assert.deepEqual(await labels(), ['vencido', 'vigente']);
    assert.ok((await purgeExpiredInvites(testDatabaseUrl!, now)) >= 1);
    assert.deepEqual(await labels(), ['vigente']);
  });

  it('stores the link only as a hash', async () => {
    const ownerUserId = `owner-${randomUUID()}`;
    const boardId = await ownedBoard(ownerUserId);
    const made = await createInvite(testDatabaseUrl, {
      boardId,
      ownerUserId,
      role: 'communicator',
      createdBy: ownerUserId,
      editorLimit: 1,
    });
    assert.ok(made.ok);
    const { client } = getSharedDb(testDatabaseUrl!);
    const rows = await client<Array<{ row: string }>>`
      select row_to_json(i)::text as row from board_invites i where board_id = ${boardId}`;
    assert.equal(rows.length, 1);
    assert.ok(!rows[0]!.row.includes(made.token));
  });
});
