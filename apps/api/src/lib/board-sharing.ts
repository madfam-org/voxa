import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, asc, count, countDistinct, eq, gt, lte, ne, sql } from 'drizzle-orm';
import { createBoardId, DEMO_BOARD_ID, type Board, type TeamRole } from '@voxa/core';
import { getSharedDb } from '../db/client.js';
import { boardInvites, boardMembers, boards } from '../db/schema.js';
import { fileStoreDataDir, writeFileAtomic } from '../store/file-board-store.js';
import { getStore, getStoreDriver } from '../store/index.js';
import { canAccessBoard, canEditBoard } from './board-access.js';

/**
 * Sharing one board with another person.
 *
 * Whoever manages a board (its owner, or an editor of its organization) makes a
 * link and hands it over themselves; Voxa sends nothing and never learns an
 * email. The link carries a random secret that works once, for seven days. The
 * person who opens it signed in becomes a member of that board:
 *
 * - `editor`: opens and changes the board. Counts against the plan's `team:N`,
 *   once per person however many boards of the same owner they edit.
 * - `communicator`: opens and uses the board, for example a child on their own
 *   account. Never counts against the plan.
 *
 * Members do not manage: only the owner and the organization's editors share,
 * delete, or read the audit trail and the usage report (`resolveBoardAccess`).
 */
export const MEMBER_ROLES = ['editor', 'communicator'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_INVITES_PER_BOARD = 20;
export const MAX_MEMBERS_PER_BOARD = 50;
export const MAX_LABEL_LENGTH = 40;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface BoardMember {
  id: string;
  boardId: string;
  userId: string;
  role: MemberRole;
  label?: string;
  addedBy?: string;
  createdAt: string;
}

export interface BoardInvite {
  id: string;
  boardId: string;
  role: MemberRole;
  label?: string;
  createdBy: string;
  /** The inviter's plan limit when the link was made; null = unlimited. */
  editorLimit: number | null;
  createdAt: string;
  expiresAt: string;
}

export type InviteProblem = 'EDITOR_LIMIT' | 'TOO_MANY_INVITES' | 'TOO_MANY_MEMBERS';

export type CreateInviteResult =
  | { ok: true; invite: BoardInvite; token: string }
  | { ok: false; problem: InviteProblem; limit?: number };

export type AcceptInviteResult =
  | { ok: true; boardId: string; role: MemberRole | 'manager' }
  | { ok: false; problem: 'NOT_FOUND' | InviteProblem };

export function isMemberRole(value: unknown): value is MemberRole {
  return (MEMBER_ROLES as readonly unknown[]).includes(value);
}

/** A trimmed label, `undefined` when empty, `null` when it is not acceptable. */
export function parseLabel(value: unknown): string | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') return null;
  const label = value.replace(/\s+/g, ' ').trim();
  if (!label) return undefined;
  if (label.length > MAX_LABEL_LENGTH || /[\u0000-\u001f\u007f]/.test(label)) return null;
  return label;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function useDatabase(databaseUrl: string | undefined): databaseUrl is string {
  return Boolean(databaseUrl) && getStoreDriver() === 'postgres';
}

const finiteOrNull = (limit: number): number | null => (Number.isFinite(limit) ? limit : null);

// ---------------------------------------------------------------------------
// File driver (no DATABASE_URL): board-sharing.json under VOXA_DATA_DIR,
// replaced atomically like boards.json (invariant 5).

interface FileState {
  members: BoardMember[];
  invites: Array<BoardInvite & { tokenHash: string }>;
}

function sharingPath(): string {
  return join(fileStoreDataDir(), 'board-sharing.json');
}

function loadFile(now: number): FileState {
  const path = sharingPath();
  if (!existsSync(path)) return { members: [], invites: [] };
  const state = JSON.parse(readFileSync(path, 'utf8')) as FileState;
  return { ...state, invites: state.invites.filter((i) => Date.parse(i.expiresAt) > now) };
}

function saveFile(state: FileState): void {
  writeFileAtomic(sharingPath(), JSON.stringify(state, null, 2));
}

async function boardIdsOwnedBy(userId: string): Promise<Set<string>> {
  const owned = await getStore().listBoardsForActor({ userId, role: 'communicator' });
  return new Set(owned.filter((b) => b.ownerUserId === userId).map((b) => b.id as string));
}

// ---------------------------------------------------------------------------
// Rows

type MemberRow = typeof boardMembers.$inferSelect;
type InviteRow = typeof boardInvites.$inferSelect;

const toMember = (row: MemberRow): BoardMember => ({
  id: row.id,
  boardId: row.boardId,
  userId: row.userId,
  role: row.role as MemberRole,
  label: row.label ?? undefined,
  addedBy: row.addedBy ?? undefined,
  createdAt: row.createdAt,
});

const toInvite = (row: InviteRow): BoardInvite => ({
  id: row.id,
  boardId: row.boardId,
  role: row.role as MemberRole,
  label: row.label ?? undefined,
  createdBy: row.createdBy,
  editorLimit: row.editorLimit,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt,
});

/** Drops the token hash of a file-driver invite. */
function withoutHash({ tokenHash: _hash, ...invite }: BoardInvite & { tokenHash: string }): BoardInvite {
  return invite;
}

// ---------------------------------------------------------------------------
// Reads

/** The boards shared with this person, and as what. */
export async function membershipsOf(
  databaseUrl: string | undefined,
  userId: string,
): Promise<Map<string, MemberRole>> {
  if (!useDatabase(databaseUrl)) {
    const { members } = loadFile(Date.now());
    return new Map(members.filter((m) => m.userId === userId).map((m) => [m.boardId, m.role]));
  }
  const { db } = getSharedDb(databaseUrl);
  const rows = await db
    .select({ boardId: boardMembers.boardId, role: boardMembers.role })
    .from(boardMembers)
    .where(eq(boardMembers.userId, userId));
  return new Map(rows.map((row) => [row.boardId, row.role as MemberRole]));
}

/** This person's role on one shared board, if it was shared with them. */
export async function memberRoleOn(
  databaseUrl: string | undefined,
  boardId: string,
  userId: string,
): Promise<MemberRole | undefined> {
  if (!useDatabase(databaseUrl)) return (await membershipsOf(databaseUrl, userId)).get(boardId);
  const { db } = getSharedDb(databaseUrl);
  const rows = await db
    .select({ role: boardMembers.role })
    .from(boardMembers)
    .where(and(eq(boardMembers.boardId, boardId), eq(boardMembers.userId, userId)))
    .limit(1);
  return rows[0]?.role as MemberRole | undefined;
}

export async function listSharing(
  databaseUrl: string | undefined,
  boardId: string,
): Promise<{ members: BoardMember[]; invites: BoardInvite[] }> {
  if (!useDatabase(databaseUrl)) {
    const state = loadFile(Date.now());
    return {
      members: state.members.filter((m) => m.boardId === boardId),
      invites: state.invites.filter((i) => i.boardId === boardId).map(withoutHash),
    };
  }
  const { db } = getSharedDb(databaseUrl);
  const [members, invites] = await Promise.all([
    db
      .select()
      .from(boardMembers)
      .where(eq(boardMembers.boardId, boardId))
      .orderBy(asc(boardMembers.createdAt)),
    db
      .select()
      .from(boardInvites)
      .where(and(eq(boardInvites.boardId, boardId), gt(boardInvites.expiresAt, new Date().toISOString())))
      .orderBy(asc(boardInvites.createdAt)),
  ]);
  return { members: members.map(toMember), invites: invites.map(toInvite) };
}

export interface EditorSeats {
  /**
   * People who edit the boards of one owner: the owner, plus every distinct
   * invited editor, plus one per editor link still waiting.
   */
  used: number;
  /**
   * Invited editors of the owner's other boards who do not edit this one yet: a
   * link to this board takes no new seat when one of them opens it.
   */
  onOtherBoards: number;
}

export async function editorSeats(
  databaseUrl: string | undefined,
  ownerUserId: string,
  boardId: string,
): Promise<EditorSeats> {
  if (!useDatabase(databaseUrl)) {
    const owned = await boardIdsOwnedBy(ownerUserId);
    return countEditorSeatsInFile(loadFile(Date.now()), owned, ownerUserId, boardId);
  }
  const { db } = getSharedDb(databaseUrl);
  return countEditorSeats(db, ownerUserId, boardId, new Date().toISOString());
}

/** A new editor link is refused when nobody could use it within the plan. */
const noSeatLeft = (seats: EditorSeats, limit: number) =>
  seats.used + 1 > limit && seats.onOtherBoards === 0;

function countEditorSeatsInFile(
  state: FileState,
  owned: Set<string>,
  ownerUserId: string,
  boardId: string,
): EditorSeats {
  const editors = state.members.filter(
    (m) => owned.has(m.boardId) && m.role === 'editor' && m.userId !== ownerUserId,
  );
  const people = new Set(editors.map((m) => m.userId));
  const here = new Set(editors.filter((m) => m.boardId === boardId).map((m) => m.userId));
  const waiting = state.invites.filter((i) => owned.has(i.boardId) && i.role === 'editor').length;
  return { used: 1 + people.size + waiting, onOtherBoards: people.size - here.size };
}

type Queryable = Pick<ReturnType<typeof getSharedDb>['db'], 'select'>;

async function countEditorSeats(
  db: Queryable,
  ownerUserId: string,
  boardId: string,
  nowIso: string,
): Promise<EditorSeats> {
  const people = await db
    .select({
      all: countDistinct(boardMembers.userId),
      here: sql<string>`count(distinct ${boardMembers.userId}) filter (where ${boardMembers.boardId} = ${boardId})`,
    })
    .from(boardMembers)
    .innerJoin(boards, eq(boards.id, boardMembers.boardId))
    .where(
      and(
        eq(boards.ownerUserId, ownerUserId),
        eq(boardMembers.role, 'editor'),
        ne(boardMembers.userId, ownerUserId),
      ),
    );
  const waiting = await db
    .select({ value: count() })
    .from(boardInvites)
    .innerJoin(boards, eq(boards.id, boardInvites.boardId))
    .where(
      and(
        eq(boards.ownerUserId, ownerUserId),
        eq(boardInvites.role, 'editor'),
        gt(boardInvites.expiresAt, nowIso),
      ),
    );
  const all = Number(people[0]?.all ?? 0);
  return {
    used: 1 + all + Number(waiting[0]?.value ?? 0),
    onOtherBoards: all - Number(people[0]?.here ?? 0),
  };
}

// ---------------------------------------------------------------------------
// Access

/** Whose board it is, without loading its content; undefined when there is none. */
export async function boardOwnership(
  databaseUrl: string | undefined,
  boardId: string,
): Promise<Pick<Board, 'id' | 'ownerUserId' | 'orgId'> | undefined> {
  if (!useDatabase(databaseUrl)) return getStore().getBoard(boardId);
  const { db } = getSharedDb(databaseUrl);
  const rows = await db
    .select({ ownerUserId: boards.ownerUserId, orgId: boards.orgId })
    .from(boards)
    .where(eq(boards.id, boardId))
    .limit(1);
  const row = rows[0];
  return (
    row && {
      id: createBoardId(boardId),
      ownerUserId: row.ownerUserId ?? undefined,
      orgId: row.orgId ?? undefined,
    }
  );
}

/**
 * What one person may do with one board, strongest right first:
 *
 * - `manage`: owner, or editor/admin of the board's organization (`canEditBoard`);
 * - `edit`: the board was shared with them as an editor;
 * - `read`: it was shared with them to use, or it is the demo board;
 * - `none`.
 */
export type BoardAccess = 'manage' | 'edit' | 'read' | 'none';

export interface AccessActor {
  userId: string;
  role: TeamRole;
  orgId?: string;
}

/** The rule itself, for a caller that already knows the person's member role. */
export function boardAccessFor(
  board: Pick<Board, 'id' | 'ownerUserId' | 'orgId'>,
  actor: AccessActor,
  memberRole: MemberRole | undefined,
): BoardAccess {
  const id = board.id as string;
  if (canEditBoard(id, board.ownerUserId, actor.userId, actor.role, board.orgId, actor.orgId)) {
    return 'manage';
  }
  if (id !== DEMO_BOARD_ID && memberRole === 'editor') return 'edit';
  if (memberRole) return 'read';
  return canAccessBoard(id, board.ownerUserId, actor.userId, actor.role, board.orgId, actor.orgId)
    ? 'read'
    : 'none';
}

/** Looks the member role up only when no stronger right already answers. */
export async function resolveBoardAccess(
  databaseUrl: string | undefined,
  board: Pick<Board, 'id' | 'ownerUserId' | 'orgId'>,
  actor: AccessActor,
): Promise<BoardAccess> {
  const own = boardAccessFor(board, actor, undefined);
  if (own === 'manage' || board.id === DEMO_BOARD_ID) return own;
  const memberRole = await memberRoleOn(databaseUrl, board.id as string, actor.userId);
  return boardAccessFor(board, actor, memberRole);
}

// ---------------------------------------------------------------------------
// Writes

/** Serializes seat changes per board owner, so two links cannot both take the last seat. */
const ownerLock = (ownerUserId: string) =>
  sql`select pg_advisory_xact_lock(hashtext(${`voxa:board-sharing:${ownerUserId}`}))`;

export async function createInvite(
  databaseUrl: string | undefined,
  input: {
    boardId: string;
    ownerUserId: string;
    role: MemberRole;
    label?: string;
    createdBy: string;
    /** `maxTeamEditors` of the person sharing. */
    editorLimit: number;
  },
  now: number = Date.now(),
): Promise<CreateInviteResult> {
  const token = randomBytes(32).toString('base64url');
  const invite: BoardInvite = {
    id: randomUUID(),
    boardId: input.boardId,
    role: input.role,
    label: input.label,
    createdBy: input.createdBy,
    editorLimit: finiteOrNull(input.editorLimit),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + INVITE_TTL_MS).toISOString(),
  };
  const editorLink = input.role === 'editor';
  const limited = { ok: false, problem: 'EDITOR_LIMIT', limit: input.editorLimit } as const;

  if (!useDatabase(databaseUrl)) {
    // Read the file after the last await: from here to saveFile nothing else runs.
    const owned = await boardIdsOwnedBy(input.ownerUserId);
    const state = loadFile(now);
    if (state.invites.filter((i) => i.boardId === input.boardId).length >= MAX_INVITES_PER_BOARD) {
      return { ok: false, problem: 'TOO_MANY_INVITES' };
    }
    const seats = countEditorSeatsInFile(state, owned, input.ownerUserId, input.boardId);
    if (editorLink && noSeatLeft(seats, input.editorLimit)) return limited;
    state.invites.push({ ...invite, tokenHash: hashToken(token) });
    saveFile(state);
    return { ok: true, invite, token };
  }

  const { db } = getSharedDb(databaseUrl);
  return db.transaction(async (tx): Promise<CreateInviteResult> => {
    await tx.execute(ownerLock(input.ownerUserId));
    // Housekeeping: links nobody used.
    await tx.delete(boardInvites).where(lte(boardInvites.expiresAt, invite.createdAt));
    const waiting = await tx
      .select({ value: count() })
      .from(boardInvites)
      .where(eq(boardInvites.boardId, input.boardId));
    if (Number(waiting[0]?.value ?? 0) >= MAX_INVITES_PER_BOARD) {
      return { ok: false, problem: 'TOO_MANY_INVITES' };
    }
    const seats = await countEditorSeats(tx, input.ownerUserId, input.boardId, invite.createdAt);
    if (editorLink && noSeatLeft(seats, input.editorLimit)) return limited;
    await tx.insert(boardInvites).values({
      ...invite,
      label: invite.label ?? null,
      tokenHash: hashToken(token),
    });
    return { ok: true, invite, token };
  });
}

/** The invitation a link stands for, while it is still good. */
export async function findInvite(
  databaseUrl: string | undefined,
  token: unknown,
  now: number = Date.now(),
): Promise<BoardInvite | undefined> {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return undefined;
  const tokenHash = hashToken(token);
  if (!useDatabase(databaseUrl)) {
    const found = loadFile(now).invites.find((i) => i.tokenHash === tokenHash);
    return found ? withoutHash(found) : undefined;
  }
  const { db } = getSharedDb(databaseUrl);
  const rows = await db
    .select()
    .from(boardInvites)
    .where(and(eq(boardInvites.tokenHash, tokenHash), gt(boardInvites.expiresAt, new Date(now).toISOString())))
    .limit(1);
  return rows[0] ? toInvite(rows[0]) : undefined;
}

/** The person's role when it already gives what the link offers (an editor also uses the board). */
function roleCovering(current: MemberRole | undefined, invited: MemberRole): MemberRole | undefined {
  return current === 'editor' || current === invited ? current : undefined;
}

/**
 * Uses a link once: the person becomes a member of its board and the link stops
 * working. Someone the board is already shared with that way neither uses the
 * link up nor takes the name written on it: it stays for the person it was made
 * for. The plan limit is checked again, because the owner may have shared with
 * others since the link was made, or be on a smaller plan by now.
 */
export async function acceptInvite(
  databaseUrl: string | undefined,
  input: { token: unknown; userId: string; ownerUserId: string },
  now: number = Date.now(),
): Promise<AcceptInviteResult> {
  const { token, userId, ownerUserId } = input;
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return { ok: false, problem: 'NOT_FOUND' };
  const tokenHash = hashToken(token);
  const nowIso = new Date(now).toISOString();

  if (!useDatabase(databaseUrl)) {
    // Read the file after the last await: from here to saveFile nothing else runs.
    const owned = await boardIdsOwnedBy(ownerUserId);
    const state = loadFile(now);
    const invite = state.invites.find((i) => i.tokenHash === tokenHash);
    if (!invite) return { ok: false, problem: 'NOT_FOUND' };
    const current = state.members.find((m) => m.boardId === invite.boardId && m.userId === userId);
    const kept = roleCovering(current?.role, invite.role);
    if (kept) return { ok: true, boardId: invite.boardId, role: kept };
    if (!current && state.members.filter((m) => m.boardId === invite.boardId).length >= MAX_MEMBERS_PER_BOARD) {
      return { ok: false, problem: 'TOO_MANY_MEMBERS' };
    }
    if (invite.role === 'editor' && invite.editorLimit !== null) {
      const editors = new Set(
        state.members
          .filter((m) => owned.has(m.boardId) && m.role === 'editor' && m.userId !== ownerUserId)
          .map((m) => m.userId),
      );
      editors.add(userId);
      if (1 + editors.size > invite.editorLimit) return { ok: false, problem: 'EDITOR_LIMIT' };
    }
    state.invites = state.invites.filter((i) => i !== invite);
    state.members = state.members.filter((m) => m !== current);
    state.members.push({
      id: current?.id ?? randomUUID(),
      boardId: invite.boardId,
      userId,
      role: invite.role,
      label: invite.label ?? current?.label,
      addedBy: invite.createdBy,
      createdAt: current?.createdAt ?? nowIso,
    });
    saveFile(state);
    return { ok: true, boardId: invite.boardId, role: invite.role };
  }

  const { db } = getSharedDb(databaseUrl);
  return db.transaction(async (tx): Promise<AcceptInviteResult> => {
    await tx.execute(ownerLock(ownerUserId));
    // The delete is the read, so a link used twice at once works once.
    const [invite] = await tx
      .delete(boardInvites)
      .where(and(eq(boardInvites.tokenHash, tokenHash), gt(boardInvites.expiresAt, nowIso)))
      .returning();
    if (!invite) return { ok: false, problem: 'NOT_FOUND' };
    const members = await tx
      .select()
      .from(boardMembers)
      .where(eq(boardMembers.boardId, invite.boardId));
    const current = members.find((m) => m.userId === userId);
    // Both answers leave the link usable: undo the delete.
    const answerUnused = (result: AcceptInviteResult): never => {
      throw new InviteNotUsed(result);
    };
    const refuse = (problem: InviteProblem) => answerUnused({ ok: false, problem });
    const role = invite.role as MemberRole;
    const kept = roleCovering(current?.role as MemberRole | undefined, role);
    if (kept) answerUnused({ ok: true, boardId: invite.boardId, role: kept });
    if (!current && members.length >= MAX_MEMBERS_PER_BOARD) refuse('TOO_MANY_MEMBERS');
    if (invite.role === 'editor' && invite.editorLimit !== null) {
      const others = await tx
        .select({ value: countDistinct(boardMembers.userId) })
        .from(boardMembers)
        .innerJoin(boards, eq(boards.id, boardMembers.boardId))
        .where(
          and(
            eq(boards.ownerUserId, ownerUserId),
            eq(boardMembers.role, 'editor'),
            ne(boardMembers.userId, ownerUserId),
            ne(boardMembers.userId, userId),
          ),
        );
      if (1 + Number(others[0]?.value ?? 0) + 1 > invite.editorLimit) refuse('EDITOR_LIMIT');
    }
    await tx
      .insert(boardMembers)
      .values({
        id: randomUUID(),
        boardId: invite.boardId,
        userId,
        role,
        label: invite.label,
        addedBy: invite.createdBy,
        createdAt: nowIso,
      })
      .onConflictDoUpdate({
        target: [boardMembers.boardId, boardMembers.userId],
        set: { role, addedBy: invite.createdBy, ...(invite.label ? { label: invite.label } : {}) },
      });
    return { ok: true, boardId: invite.boardId, role };
  }).catch((err: unknown) => {
    if (err instanceof InviteNotUsed) return err.result;
    throw err;
  });
}

/** Rolls the transaction back, so the link stays, and carries the answer out. */
class InviteNotUsed extends Error {
  constructor(readonly result: AcceptInviteResult) {
    super('The link was not used');
  }
}

/** Withdraws a waiting link. True when there was one. */
export async function withdrawInvite(
  databaseUrl: string | undefined,
  boardId: string,
  inviteId: string,
): Promise<boolean> {
  if (!useDatabase(databaseUrl)) {
    const state = loadFile(Date.now());
    const next = state.invites.filter((i) => !(i.boardId === boardId && i.id === inviteId));
    const removed = next.length !== state.invites.length;
    if (removed) saveFile({ ...state, invites: next });
    return removed;
  }
  const { db } = getSharedDb(databaseUrl);
  const rows = await db
    .delete(boardInvites)
    .where(and(eq(boardInvites.boardId, boardId), eq(boardInvites.id, inviteId)))
    .returning({ id: boardInvites.id });
  return rows.length > 0;
}

/** Deletes links nobody used within their seven days, with the word written on them. */
export async function purgeExpiredInvites(databaseUrl: string, now: number = Date.now()): Promise<number> {
  const { db } = getSharedDb(databaseUrl);
  const rows = await db
    .delete(boardInvites)
    .where(lte(boardInvites.expiresAt, new Date(now).toISOString()))
    .returning({ id: boardInvites.id });
  return rows.length;
}

/** Stops sharing with one member. Returns who it was, so their live connection can be closed. */
export async function removeMember(
  databaseUrl: string | undefined,
  boardId: string,
  match: { memberId: string } | { userId: string },
): Promise<{ userId: string } | undefined> {
  if (!useDatabase(databaseUrl)) {
    const state = loadFile(Date.now());
    const member = state.members.find(
      (m) =>
        m.boardId === boardId && ('memberId' in match ? m.id === match.memberId : m.userId === match.userId),
    );
    if (!member) return undefined;
    saveFile({ ...state, members: state.members.filter((m) => m !== member) });
    return { userId: member.userId };
  }
  const { db } = getSharedDb(databaseUrl);
  const rows = await db
    .delete(boardMembers)
    .where(
      and(
        eq(boardMembers.boardId, boardId),
        'memberId' in match ? eq(boardMembers.id, match.memberId) : eq(boardMembers.userId, match.userId),
      ),
    )
    .returning({ userId: boardMembers.userId });
  return rows[0];
}

/**
 * Forgets the members and links of a deleted board. PostgreSQL does it by
 * itself (`on delete cascade`); the file store needs the call.
 */
export function forgetBoardSharing(databaseUrl: string | undefined, boardId: string): void {
  if (useDatabase(databaseUrl)) return;
  const state = loadFile(Date.now());
  saveFile({
    members: state.members.filter((m) => m.boardId !== boardId),
    invites: state.invites.filter((i) => i.boardId !== boardId),
  });
}

/**
 * File driver: takes a person out of sharing when they delete their data.
 * Returns the boards they no longer reach.
 */
export function forgetPersonInSharing(userId: string, deletedBoardIds: readonly string[]): string[] {
  const state = loadFile(Date.now());
  const stays = ({ boardId }: { boardId: string }) => !deletedBoardIds.includes(boardId);
  const members = state.members.filter(stays);
  saveFile({
    members: members
      .filter((m) => m.userId !== userId)
      .map((m) => (m.addedBy === userId ? { ...m, addedBy: undefined } : m)),
    invites: state.invites.filter((i) => stays(i) && i.createdBy !== userId),
  });
  return members.filter((m) => m.userId === userId).map((m) => m.boardId);
}
