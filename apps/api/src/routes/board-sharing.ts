import { Hono, type Context } from 'hono';
import { DEMO_BOARD_ID, type Board } from '@voxa/core';
import {
  acceptInvite,
  createInvite,
  editorSeats,
  findInvite,
  isMemberRole,
  listSharing,
  MAX_LABEL_LENGTH,
  parseLabel,
  removeMember,
  resolveBoardAccess,
  withdrawInvite,
  type BoardInvite,
  type BoardMember,
} from '../lib/board-sharing.js';
import { maxTeamEditors, resolveEntitlement } from '../lib/entitlement.js';
import { getStore } from '../store/index.js';
import { disconnectFromBoard } from '../ws/sync-hub.js';

/**
 * Sharing a board (src/lib/board-sharing.ts). Mounted under `/v1/boards`:
 *
 *   GET    /:boardId/sharing             members, waiting links, editors used
 *   POST   /:boardId/invites             { role, label? } → a single-use link secret
 *   DELETE /:boardId/invites/:inviteId   withdraw a link
 *   DELETE /:boardId/members/me          leave a board shared with me
 *   DELETE /:boardId/members/:memberId   stop sharing with someone
 *
 * and under `/v1/board-invites`, for whoever holds a link. The secret travels in
 * the body, never in a path or query string, so no log keeps it:
 *
 *   POST   /preview   { token } → what the link opens
 *   POST   /accept    { token } → become a member
 *
 * Members are named by the label the person who shared wrote, never by an
 * account id, a name or an email.
 */
export const boardSharingRoutes = new Hono();
export const boardInviteRoutes = new Hono();

const databaseUrl = () => process.env.DATABASE_URL;

const publicMember = ({ id, role, label, createdAt }: BoardMember) => ({ id, role, label, createdAt });
const publicInvite = ({ id, role, label, createdAt, expiresAt }: BoardInvite) => ({
  id,
  role,
  label,
  createdAt,
  expiresAt,
});

/** A plan without a limit answers `null`, which JSON can carry (Infinity cannot). */
const publicLimit = (limit: number) => (Number.isFinite(limit) ? limit : null);

/** The board when the caller manages it, else the refusal to answer with. */
async function managedBoard(c: Context): Promise<{ board: Board } | { refusal: Response }> {
  const boardId = c.req.param('boardId') as string;
  const board = await getStore().getBoard(boardId);
  if (!board) return { refusal: c.json({ error: 'Board not found' }, 404) };
  if (boardId === DEMO_BOARD_ID || (await resolveBoardAccess(databaseUrl(), board, c.get('team'))) !== 'manage') {
    return { refusal: c.json({ error: 'Forbidden' }, 403) };
  }
  return { board };
}

async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

boardSharingRoutes.get('/:boardId/sharing', async (c) => {
  const found = await managedBoard(c);
  if ('refusal' in found) return found.refusal;
  const { board } = found;
  const team = c.get('team');
  const boardId = board.id as string;
  const [{ members, invites }, seats] = await Promise.all([
    listSharing(databaseUrl(), boardId),
    editorSeats(databaseUrl(), board.ownerUserId ?? team.userId, boardId),
  ]);
  const limit = maxTeamEditors(resolveEntitlement(team));
  return c.json({
    members: members.map(publicMember),
    invites: invites.map(publicInvite),
    editors: {
      // A link for someone who already edits another board waits without taking a seat.
      used: Math.min(seats.used, limit),
      limit: publicLimit(limit),
      onOtherBoards: seats.onOtherBoards,
    },
  });
});

boardSharingRoutes.post('/:boardId/invites', async (c) => {
  const found = await managedBoard(c);
  if ('refusal' in found) return found.refusal;
  const { board } = found;
  const team = c.get('team');
  const body = await jsonBody(c);
  if (!isMemberRole(body.role)) {
    return c.json({ error: 'role must be editor or communicator' }, 400);
  }
  const label = parseLabel(body.label);
  if (label === null) {
    return c.json({ error: `label must be text of at most ${MAX_LABEL_LENGTH} characters` }, 400);
  }

  const entitlement = resolveEntitlement(team);
  const result = await createInvite(databaseUrl(), {
    boardId: board.id as string,
    ownerUserId: board.ownerUserId ?? team.userId,
    role: body.role,
    label,
    createdBy: team.userId,
    editorLimit: maxTeamEditors(entitlement),
  });
  if (!result.ok) {
    if (result.problem === 'EDITOR_LIMIT') {
      return c.json(
        {
          error: 'Your plan does not allow another editor',
          code: 'EDITOR_LIMIT',
          tier: entitlement.tier,
          limit: result.limit,
        },
        402,
      );
    }
    return c.json({ error: 'Too many links are waiting for this board', code: result.problem }, 409);
  }
  c.header('Cache-Control', 'no-store');
  return c.json({ invite: publicInvite(result.invite), token: result.token }, 201);
});

boardSharingRoutes.delete('/:boardId/invites/:inviteId', async (c) => {
  const found = await managedBoard(c);
  if ('refusal' in found) return found.refusal;
  const removed = await withdrawInvite(
    databaseUrl(),
    found.board.id as string,
    c.req.param('inviteId') as string,
  );
  return removed ? c.body(null, 204) : c.json({ error: 'Link not found' }, 404);
});

// Leaving needs no right over the board, only to be one of its members.
boardSharingRoutes.delete('/:boardId/members/me', async (c) => {
  const boardId = c.req.param('boardId');
  const { userId } = c.get('team');
  const left = await removeMember(databaseUrl(), boardId, { userId });
  if (!left) return c.json({ error: 'This board is not shared with you' }, 404);
  disconnectFromBoard(boardId, userId);
  return c.body(null, 204);
});

boardSharingRoutes.delete('/:boardId/members/:memberId', async (c) => {
  const found = await managedBoard(c);
  if ('refusal' in found) return found.refusal;
  const boardId = found.board.id as string;
  const removed = await removeMember(databaseUrl(), boardId, {
    memberId: c.req.param('memberId') as string,
  });
  if (!removed) return c.json({ error: 'Member not found' }, 404);
  disconnectFromBoard(boardId, removed.userId);
  return c.body(null, 204);
});

const INVITE_GONE = {
  error: 'This link was already used, was withdrawn or has expired',
  code: 'INVITE_NOT_FOUND',
} as const;

boardInviteRoutes.post('/preview', async (c) => {
  const { token } = await jsonBody(c);
  const invite = await findInvite(databaseUrl(), token);
  const board = invite && (await getStore().getBoard(invite.boardId));
  if (!invite || !board) return c.json(INVITE_GONE, 404);
  const access = await resolveBoardAccess(databaseUrl(), board, c.get('team'));
  c.header('Cache-Control', 'no-store');
  return c.json({
    boardName: board.name,
    role: invite.role,
    expiresAt: invite.expiresAt,
    // The person already reaches the board some other way.
    access,
  });
});

boardInviteRoutes.post('/accept', async (c) => {
  const { token } = await jsonBody(c);
  const team = c.get('team');
  const invite = await findInvite(databaseUrl(), token);
  const board = invite && (await getStore().getBoard(invite.boardId));
  if (!invite || !board) return c.json(INVITE_GONE, 404);
  // Whoever manages the board gains nothing from its link: leave it for the
  // person it was made for.
  if ((await resolveBoardAccess(databaseUrl(), board, team)) === 'manage') {
    return c.json({ boardId: invite.boardId, role: 'manager' });
  }
  const result = await acceptInvite(databaseUrl(), {
    token,
    userId: team.userId,
    ownerUserId: board.ownerUserId ?? invite.createdBy,
  });
  if (result.ok) return c.json({ boardId: result.boardId, role: result.role });
  if (result.problem === 'NOT_FOUND') return c.json(INVITE_GONE, 404);
  return c.json(
    {
      error:
        result.problem === 'EDITOR_LIMIT'
          ? 'The owner’s plan has no room for another editor'
          : 'This board is shared with too many people',
      code: result.problem,
    },
    409,
  );
});
