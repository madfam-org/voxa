import { randomUUID } from 'node:crypto';
import { and, eq, gte, sql } from 'drizzle-orm';
import { getSharedDb } from '../db/client.js';
import { activationEvents, boards } from '../db/schema.js';
import { getStoreDriver } from '../store/index.js';

export interface ActivationInput {
  boardId: string;
  buttonId: string;
  /**
   * Spoken text. The route passes it only when the caller granted
   * `utterance_text` and their organization is on the DPA allow-list; by
   * default activations are counts only.
   */
  speechText?: string;
  recordedAt?: string;
}

export interface ActivationSummary {
  boardId: string;
  days: number;
  totalActivations: number;
  byButton: Array<{ buttonId: string; count: number }>;
}

/** The file driver keeps who pressed beside each event, as the table does. */
const fileActivations: Array<ActivationInput & { userId: string }> = [];

export async function recordActivation(
  databaseUrl: string | undefined,
  userId: string,
  input: ActivationInput,
): Promise<void> {
  const recordedAt = input.recordedAt ?? new Date().toISOString();

  if (!databaseUrl || getStoreDriver() !== 'postgres') {
    fileActivations.push({ ...input, recordedAt, userId });
    return;
  }

  const speechText = input.speechText ?? null;
  const { db } = getSharedDb(databaseUrl);
  await db.insert(activationEvents).values({
    id: randomUUID(),
    boardId: input.boardId,
    buttonId: input.buttonId,
    userId,
    speechText,
    speechTextConsented: speechText !== null,
    recordedAt,
  });
}

/** Deletes a board's whole activation history. Returns the number of rows removed. */
export async function deleteActivations(
  databaseUrl: string | undefined,
  boardId: string,
): Promise<number> {
  if (!databaseUrl || getStoreDriver() !== 'postgres') {
    const before = fileActivations.length;
    const kept = fileActivations.filter((event) => event.boardId !== boardId);
    fileActivations.length = 0;
    fileActivations.push(...kept);
    return before - kept.length;
  }
  const { db } = getSharedDb(databaseUrl);
  const result = await db.delete(activationEvents).where(eq(activationEvents.boardId, boardId));
  return result.count;
}

/** File driver: forgets what this person pressed, and all of the deleted boards. */
export function deleteActivationsBy(userId: string, deletedBoardIds: readonly string[]): void {
  const kept = fileActivations.filter(
    (event) => event.userId !== userId && !deletedBoardIds.includes(event.boardId),
  );
  fileActivations.length = 0;
  fileActivations.push(...kept);
}

export async function getActivationSummary(
  databaseUrl: string | undefined,
  boardId: string,
  days: number,
): Promise<ActivationSummary> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  if (!databaseUrl || getStoreDriver() !== 'postgres') {
    const recent = fileActivations.filter(
      (event) => event.boardId === boardId && (event.recordedAt ?? '') >= since,
    );
    const counts = new Map<string, number>();
    for (const event of recent) {
      counts.set(event.buttonId, (counts.get(event.buttonId) ?? 0) + 1);
    }
    return {
      boardId,
      days,
      totalActivations: recent.length,
      byButton: [...counts.entries()].map(([buttonId, count]) => ({ buttonId, count })),
    };
  }

  const { db } = getSharedDb(databaseUrl);
  const rows = await db
    .select({
      buttonId: activationEvents.buttonId,
      count: sql<number>`count(*)::int`,
    })
    .from(activationEvents)
    .where(and(eq(activationEvents.boardId, boardId), gte(activationEvents.recordedAt, since)))
    .groupBy(activationEvents.buttonId);

  const totalActivations = rows.reduce((sum, row) => sum + row.count, 0);
  return {
    boardId,
    days,
    totalActivations,
    byButton: rows.map((row) => ({ buttonId: row.buttonId, count: row.count })),
  };
}

export async function boardExists(databaseUrl: string | undefined, boardId: string): Promise<boolean> {
  if (!databaseUrl || getStoreDriver() !== 'postgres') {
    return true;
  }
  const { db } = getSharedDb(databaseUrl);
  const row = await db.select({ id: boards.id }).from(boards).where(eq(boards.id, boardId)).limit(1);
  return row.length > 0;
}

/** Test helper */
export function resetFileActivationsForTests(): void {
  fileActivations.length = 0;
}

/** Test helper: what the file driver recorded (copies). */
export function fileActivationsForTests(): ActivationInput[] {
  return fileActivations.map(({ userId: _userId, ...event }) => event);
}
