import { and, count, countDistinct, eq, isNotNull, isNull } from 'drizzle-orm';
import { FORMER_USER_ID } from '@voxa/core';
import { getSharedDb } from '../db/client.js';
import {
  activationEvents,
  boardInvites,
  boardMembers,
  boards,
  consentEvents,
  consents,
  mediaAssets,
  syncEvents,
  userSettings,
  wsTickets,
} from '../db/schema.js';
import { getStore, getStoreDriver } from '../store/index.js';
import { deleteActivationsBy } from './activations.js';
import { forgetPersonInSharing, listSharing, membershipsOf } from './board-sharing.js';
import { deleteConsents } from './consents.js';
import { reassignMedia } from './media-store.js';
import { deleteUserSettings } from './user-settings.js';
import { deleteWsTicketsOf } from './ws-tickets.js';

/**
 * Everything Voxa keeps about one person, and how it is deleted when they ask
 * (`GET/DELETE /v1/me/data`). When a table that names a person is added to
 * src/db/schema.ts, it is added here too: personal-data.test.ts fails until it is.
 *
 * Deleted: their own boards with everything in them (history, usage counts,
 * photos and recordings, links, who they were shared with), their consent record
 * and its trail, their synced settings, their usage counts on other boards, and
 * their place on boards shared with them.
 *
 * Kept, without their account id: boards made inside an organization, which
 * belong to it, and what they added to other people's boards. Taking that away
 * would leave another person without words they speak with. Whoever wants it
 * gone deletes it from those boards first.
 */
export interface PersonalDataSummary {
  /** Boards of their own: deleted. */
  boards: number;
  /** How many of those other people use. */
  sharedBoards: number;
  /** Boards they made inside an organization: kept by it. */
  organizationBoards: number;
  /** Boards other people shared with them: they lose access, the boards stay. */
  sharedWithThem: number;
}

function useDatabase(databaseUrl: string | undefined): databaseUrl is string {
  return Boolean(databaseUrl) && getStoreDriver() === 'postgres';
}

export async function summarizePersonalData(
  databaseUrl: string | undefined,
  userId: string,
): Promise<PersonalDataSummary> {
  if (!useDatabase(databaseUrl)) {
    const reachable = await getStore().listBoardsForActor({ userId, role: 'communicator' });
    const mine = reachable.filter((board) => board.ownerUserId === userId);
    const own = mine.filter((board) => !board.orgId);
    const shared = await Promise.all(
      own.map(async (board) => (await listSharing(databaseUrl, board.id as string)).members.length > 0),
    );
    return {
      boards: own.length,
      sharedBoards: shared.filter(Boolean).length,
      organizationBoards: mine.length - own.length,
      sharedWithThem: (await membershipsOf(databaseUrl, userId)).size,
    };
  }

  const { db } = getSharedDb(databaseUrl);
  const mine = eq(boards.ownerUserId, userId);
  const [own, shared, organization, theirs] = await Promise.all([
    db.select({ n: count() }).from(boards).where(and(mine, isNull(boards.orgId))),
    db
      .select({ n: countDistinct(boardMembers.boardId) })
      .from(boardMembers)
      .innerJoin(boards, eq(boards.id, boardMembers.boardId))
      .where(and(mine, isNull(boards.orgId))),
    db.select({ n: count() }).from(boards).where(and(mine, isNotNull(boards.orgId))),
    db.select({ n: count() }).from(boardMembers).where(eq(boardMembers.userId, userId)),
  ]);
  return {
    boards: Number(own[0]?.n ?? 0),
    sharedBoards: Number(shared[0]?.n ?? 0),
    organizationBoards: Number(organization[0]?.n ?? 0),
    sharedWithThem: Number(theirs[0]?.n ?? 0),
  };
}

/**
 * Deletes it, in one transaction on PostgreSQL. Safe to repeat. Returns the
 * boards that went, which anybody may have open, and those that stay and that
 * this person may have open, so the live connections can be closed.
 */
export async function deletePersonalData(
  databaseUrl: string | undefined,
  userId: string,
): Promise<{ deletedBoardIds: string[]; keptBoardIds: string[] }> {
  if (!useDatabase(databaseUrl)) {
    const store = getStore();
    if (!store.forgetPerson) throw new Error('This store cannot delete a person’s data');
    const { deleted, kept } = await store.forgetPerson(userId, FORMER_USER_ID);
    const left = forgetPersonInSharing(userId, deleted);
    deleteActivationsBy(userId, deleted);
    reassignMedia(userId, FORMER_USER_ID, deleted);
    deleteConsents(userId);
    await deleteUserSettings(databaseUrl, userId);
    deleteWsTicketsOf(userId);
    return { deletedBoardIds: deleted, keptBoardIds: [...kept, ...left] };
  }

  const { db } = getSharedDb(databaseUrl);
  return db.transaction(async (tx) => {
    // Their boards take their history, usage counts, media, members and links
    // with them (`on delete cascade`).
    const deleted = await tx
      .delete(boards)
      .where(and(eq(boards.ownerUserId, userId), isNull(boards.orgId)))
      .returning({ boardId: boards.id });
    const kept = await tx
      .update(boards)
      .set({ ownerUserId: null })
      .where(eq(boards.ownerUserId, userId))
      .returning({ boardId: boards.id });
    const left = await tx
      .delete(boardMembers)
      .where(eq(boardMembers.userId, userId))
      .returning({ boardId: boardMembers.boardId });
    await tx.update(boardMembers).set({ addedBy: null }).where(eq(boardMembers.addedBy, userId));
    await tx.delete(boardInvites).where(eq(boardInvites.createdBy, userId));
    await tx.delete(activationEvents).where(eq(activationEvents.userId, userId));
    await tx
      .update(syncEvents)
      .set({ actorUserId: FORMER_USER_ID })
      .where(eq(syncEvents.actorUserId, userId));
    await tx
      .update(mediaAssets)
      .set({ ownerUserId: FORMER_USER_ID })
      .where(eq(mediaAssets.ownerUserId, userId));
    await tx.delete(userSettings).where(eq(userSettings.userId, userId));
    await tx.delete(consents).where(eq(consents.userId, userId));
    await tx.delete(consentEvents).where(eq(consentEvents.userId, userId));
    await tx.delete(wsTickets).where(eq(wsTickets.userId, userId));
    return {
      deletedBoardIds: deleted.map((row) => row.boardId),
      keptBoardIds: [...kept, ...left].map((row) => row.boardId),
    };
  });
}
