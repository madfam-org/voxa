import { Hono } from 'hono';
import { deletePersonalData, summarizePersonalData } from '../lib/personal-data.js';
import { disconnectFromBoard } from '../ws/sync-hub.js';

/**
 * What Voxa keeps about the signed-in person (src/lib/personal-data.ts):
 *
 *   GET    /v1/me/data   how many boards are deleted, and how many stay
 *   DELETE /v1/me/data   delete it all, now
 *
 * The person always comes from the verified token; no route names another one.
 * Their Janua account and their plan live elsewhere and do not change.
 */
export const meDataRoutes = new Hono();

meDataRoutes.get('/', async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json(await summarizePersonalData(process.env.DATABASE_URL, c.get('team').userId));
});

meDataRoutes.delete('/', async (c) => {
  const { userId } = c.get('team');
  const { deletedBoardIds, keptBoardIds } = await deletePersonalData(process.env.DATABASE_URL, userId);
  for (const boardId of deletedBoardIds) disconnectFromBoard(boardId);
  for (const boardId of keptBoardIds) disconnectFromBoard(boardId, userId);
  return c.body(null, 204);
});
