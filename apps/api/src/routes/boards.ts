import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  createBoardId,
  createStarterBoard,
  isStarterContentLocale,
  isStarterTemplateId,
  listStarterTemplates,
  type Board,
  type StarterTemplateId,
} from '@voxa/core';
import { canOverrideMotorPlanning } from '../lib/board-access.js';
import {
  boardAccessFor,
  forgetBoardSharing,
  membershipsOf,
  resolveBoardAccess,
  type BoardAccess,
} from '../lib/board-sharing.js';
import { maxBoardCount, resolveEntitlement } from '../lib/entitlement.js';
import { saveMediaAsset } from '../lib/media-store.js';
import { isImportFormat, MAX_IMPORT_BYTES, planImport, type ImportPlan } from '../store/board-import.js';
import { getStore } from '../store/index.js';
import { broadcastBoardEvent, disconnectFromBoard } from '../ws/sync-hub.js';
import { errorMessage, unwrapDbError } from '../lib/db-errors.js';
import { isObfImportError } from '@voxa/obf';

class BoardLimitError extends Error {}

/**
 * A board as this person may see it: only people who manage it learn whose it is
 * and which organization's. Clients rely on it: a copy without either is one
 * that was shared with the account (`isBoardAccessEnded` in `@voxa/sync`).
 */
function visibleBoard(board: Board, access: BoardAccess): Board {
  if (access === 'manage') return board;
  const { ownerUserId: _owner, orgId: _org, ...content } = board;
  return content;
}

export const boardRoutes = new Hono();

boardRoutes.get('/', async (c) => {
  const { userId, role, orgId } = c.get('team');
  // Filtered by the store (in SQL on PostgreSQL) with the canAccessBoard rule,
  // plus the boards shared with this person. `access` says what they may do
  // with each one (`manage`, `edit`, `read`); it is beside the boards, never in
  // them, so a board a client saves back carries nothing of it.
  const shared = await membershipsOf(process.env.DATABASE_URL, userId);
  const boards = await getStore().listBoardsForActor({
    userId,
    role,
    orgId,
    sharedBoardIds: [...shared.keys()],
  });
  const access = Object.fromEntries(
    boards.map((board) => [
      board.id as string,
      boardAccessFor(board, { userId, role, orgId }, shared.get(board.id as string)),
    ]),
  );
  return c.json({
    boards: boards.map((board) => visibleBoard(board, access[board.id as string]!)),
    access,
  });
});

boardRoutes.get('/templates/list', async (c) => {
  return c.json({ templates: listStarterTemplates() });
});

boardRoutes.get('/:boardId/audit', async (c) => {
  const boardId = c.req.param('boardId');
  const { userId, role, orgId } = c.get('team');
  const board = await getStore().getBoard(boardId);
  if (!board) return c.json({ error: 'Board not found' }, 404);
  // The audit trail names who edited a board: only people who manage it see it.
  if ((await resolveBoardAccess(process.env.DATABASE_URL, board, { userId, role, orgId })) !== 'manage') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const since = Number(c.req.query('since') ?? 0);
  const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 50) || 50, 1), 200);
  const events = await getStore().getRecentEvents(createBoardId(boardId), since);
  const audit = events
    .filter((event) => event.type === 'board.updated' || event.type === 'board.created')
    .slice(-limit)
    .reverse();

  return c.json({ events: audit });
});

boardRoutes.get('/:boardId', async (c) => {
  const boardId = c.req.param('boardId');
  const { userId, role, orgId } = c.get('team');
  // The codes tell a client that the API itself refused this board, not a proxy
  // or a firewall on the way: only then does it drop a copy shared with it.
  const board = await getStore().getBoard(boardId);
  if (!board) return c.json({ error: 'Board not found', code: 'BOARD_NOT_FOUND' }, 404);
  const access = await resolveBoardAccess(process.env.DATABASE_URL, board, { userId, role, orgId });
  if (access === 'none') return c.json({ error: 'Forbidden', code: 'BOARD_FORBIDDEN' }, 403);
  return c.json(visibleBoard(board, access));
});

boardRoutes.post('/', async (c) => {
  // Any signed-in user may create a board they own, within their plan's board
  // limit. Owner and organization come from the token only, never from the body.
  const body = (await c.req.json()) as Board & { templateId?: StarterTemplateId; contentLocale?: unknown };
  const team = c.get('team');
  const { userId, orgId } = team;
  if (body.templateId !== undefined && !isStarterTemplateId(body.templateId)) {
    return c.json({ error: 'Unknown templateId' }, 400);
  }
  if (body.templateId && body.contentLocale !== undefined && !isStarterContentLocale(body.contentLocale)) {
    return c.json({ error: 'contentLocale must be one of es-MX, en-US, fr-FR' }, 400);
  }
  // Spanish-first: a template request without a locale is built in es-MX.
  const contentLocale = isStarterContentLocale(body.contentLocale) ? body.contentLocale : 'es-MX';

  const entitlement = resolveEntitlement(team);
  const owned = await getStore().countBoardsOwnedBy(userId);
  if (owned >= maxBoardCount(entitlement)) {
    return c.json({ error: 'Board limit reached for your plan', tier: entitlement.tier }, 402);
  }

  const board: Board = body.templateId
    ? {
        ...createStarterBoard(body.templateId, {
          boardId: body.id as string,
          name: body.name,
          profileId: body.profileId as string,
          locale: contentLocale,
        }),
        ownerUserId: userId,
        orgId,
      }
    : {
        ...body,
        ownerUserId: userId,
        orgId,
      };

  try {
    const result = await getStore().createBoard(board, userId);
    broadcastBoardEvent(result.event);
    return c.json(result, 201);
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 400);
  }
});

boardRoutes.put('/:boardId', async (c) => {
  const boardId = c.req.param('boardId');
  const body = (await c.req.json()) as Board & { expectedVersion?: number; forceMotorPlanning?: boolean };
  const { userId, role, orgId } = c.get('team');

  const current = await getStore().getBoard(boardId);
  if (!current) return c.json({ error: 'Board not found' }, 404);
  const access = await resolveBoardAccess(process.env.DATABASE_URL, current, { userId, role, orgId });
  if (access !== 'manage' && access !== 'edit') {
    return c.json({ error: 'Forbidden' }, 403);
  }
  // The motor-plan override is enforced here, not only in the client: asking
  // for it without the right refuses the whole save.
  if (body.forceMotorPlanning === true && !canOverrideMotorPlanning(role, current.orgId, orgId)) {
    return c.json(
      {
        error: 'Only an administrator of this board\'s organization may override motor planning',
        code: 'MOTOR_PLANNING_OVERRIDE_FORBIDDEN',
      },
      403,
    );
  }

  try {
    const result = await getStore().updateBoard(boardId, body, userId, {
      expectedVersion: body.expectedVersion,
      forceMotorPlanning: body.forceMotorPlanning,
    });
    broadcastBoardEvent(result.event);
    return c.json({ ...result, board: visibleBoard(result.board, access) });
  } catch (err) {
    const error = unwrapDbError(err) as Error & {
      status?: number;
      details?: unknown;
      currentVersion?: number;
    };
    if (error.status === 409) {
      return c.json(
        { error: error.message, code: 'VERSION_CONFLICT', currentVersion: error.currentVersion },
        409,
      );
    }
    if (error.status === 422 && error.details) {
      return c.json({ error: error.message, ...(error.details as object) }, 422);
    }
    return c.json({ error: error.message }, 400);
  }
});

boardRoutes.delete('/:boardId', async (c) => {
  const boardId = c.req.param('boardId');
  const { userId, role, orgId } = c.get('team');

  const current = await getStore().getBoard(boardId);
  if (!current) return c.json({ error: 'Board not found' }, 404);
  if ((await resolveBoardAccess(process.env.DATABASE_URL, current, { userId, role, orgId })) !== 'manage') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  try {
    await getStore().deleteBoard(boardId, userId, role, orgId);
    forgetBoardSharing(process.env.DATABASE_URL, boardId);
    disconnectFromBoard(boardId);
    return c.body(null, 204);
  } catch (err) {
    const error = unwrapDbError(err) as Error & { status?: number };
    if (error.status === 403) return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: error.message }, 400);
  }
});

/**
 * Import a board file as NEW boards owned by the caller (in the caller's
 * organization), never into an existing board: `.obf`, `.obz` (every board of
 * the package, links remapped), and the one-page beta adapters for Grid 3,
 * TD Snap and TouchChat. Counts against the plan's board limit like
 * `POST /v1/boards`. Embedded pictures and sounds become media of the new
 * boards; remote URLs are never fetched (only Voxa's own Mulberry symbols are
 * kept) and are reported in `skipped`.
 */
const importBodyLimit = bodyLimit({
  maxSize: MAX_IMPORT_BYTES,
  onError: (c) => c.json({ error: 'The file is too large to import.', code: 'ARCHIVE_TOO_LARGE' }, 400),
});

boardRoutes.post('/import/:format', importBodyLimit, async (c) => {
  const format = c.req.param('format');
  if (!isImportFormat(format)) {
    return c.json({ error: `Unsupported import format: ${format.slice(0, 20)}`, code: 'UNSUPPORTED_FORMAT' }, 400);
  }
  const declared = Number(c.req.header('Content-Length') ?? 0);
  if (declared > MAX_IMPORT_BYTES) {
    return c.json({ error: 'The file is too large to import.', code: 'ARCHIVE_TOO_LARGE' }, 400);
  }
  const localeParam = c.req.query('locale');
  if (localeParam !== undefined && !isStarterContentLocale(localeParam)) {
    return c.json({ error: 'locale must be one of es-MX, en-US, fr-FR' }, 400);
  }
  const fallbackLocale = isStarterContentLocale(localeParam) ? localeParam : 'es-MX';

  const team = c.get('team');
  const { userId, role, orgId } = team;
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  // Scoped queries (never every board): what the importer may open, and a count.
  const sharedBoardIds = [...(await membershipsOf(process.env.DATABASE_URL, userId)).keys()];
  const readable = new Set(
    (await getStore().listBoardsForActor({ userId, role, orgId, sharedBoardIds })).map(
      (board) => board.id as string,
    ),
  );
  const entitlement = resolveEntitlement(team);
  const owned = await getStore().countBoardsOwnedBy(userId);
  const origin = new URL(c.req.url).origin;

  let plan: ImportPlan;
  try {
    plan = await planImport(format, bytes, {
      fallbackLocale,
      reserve: (count) => {
        if (owned + count > maxBoardCount(entitlement)) throw new BoardLimitError();
      },
      storeMedia: async (media) => {
        const saved = await saveMediaAsset(process.env.DATABASE_URL, {
          boardId: media.boardId,
          ownerUserId: userId,
          mimeType: media.contentType,
          data: Buffer.from(media.bytes),
        });
        return `${origin}/v1/media/${saved.id}`;
      },
      keepExternalLink: (boardId) => readable.has(boardId),
    });
  } catch (err) {
    if (err instanceof BoardLimitError) {
      return c.json(
        { error: 'Board limit reached for your plan', code: 'BOARD_LIMIT', tier: entitlement.tier, limit: maxBoardCount(entitlement) },
        402,
      );
    }
    if (isObfImportError(err)) return c.json({ error: err.message, code: err.code }, 400);
    return c.json({ error: errorMessage(err) }, 400);
  }

  try {
    const boards: Board[] = [];
    for (const board of plan.boards) {
      const result = await getStore().createBoard({ ...board, ownerUserId: userId, orgId }, userId);
      broadcastBoardEvent(result.event);
      boards.push(result.board);
    }
    return c.json(
      { boards, rootBoardId: plan.rootBoardId, warnings: plan.warnings, skipped: plan.skipped, beta: plan.beta },
      201,
    );
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 400);
  }
});

/** Imports used to replace an existing board in place; they now always create new boards. */
boardRoutes.post('/:boardId/import/:format', (c) =>
  c.json(
    {
      error: 'Importing into an existing board is no longer supported: POST /v1/boards/import/:format creates new boards.',
      code: 'IMPORT_CREATES_NEW_BOARD',
    },
    410,
  ),
);

boardRoutes.get('/:boardId/export/obz', async (c) => {
  const boardId = c.req.param('boardId');
  const { userId, role, orgId } = c.get('team');

  const board = await getStore().getBoard(boardId);
  if (!board) return c.json({ error: 'Board not found' }, 404);
  if ((await resolveBoardAccess(process.env.DATABASE_URL, board, { userId, role, orgId })) === 'none') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  try {
    const archive = await getStore().exportObzBoard(boardId);
    return new Response(archive.slice(), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${boardId}.obz"`,
      },
    });
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 404);
  }
});

boardRoutes.get('/:boardId/export/obf', async (c) => {
  const boardId = c.req.param('boardId');
  const { userId, role, orgId } = c.get('team');

  const board = await getStore().getBoard(boardId);
  if (!board) return c.json({ error: 'Board not found' }, 404);
  if ((await resolveBoardAccess(process.env.DATABASE_URL, board, { userId, role, orgId })) === 'none') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  try {
    const json = await getStore().exportObfBoard(boardId);
    return c.body(json, 200, {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="${boardId}.obf"`,
    });
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 404);
  }
});
