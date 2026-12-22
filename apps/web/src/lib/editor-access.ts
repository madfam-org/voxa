import { DEMO_BOARD_ID, type TeamRole } from '@voxa/core';

/** What the API says this account may do with a board (`access` in `GET /v1/boards`). */
export type BoardAccess = 'manage' | 'edit' | 'read';

/**
 * Who may use editor mode on which board, mirroring the API's rules: the
 * shared demo board is read-only for everyone; the owner may edit their own
 * board whatever their role; editors/admins (Janua `voxa:*` app roles) may edit
 * boards of their organization; a board shared with this account follows how it
 * was shared. The API checks every request again.
 */
export interface EditorAccessInput {
  boardId: string;
  boardOwnerUserId?: string;
  boardOrgId?: string;
  /** Unknown until the board list loads, or offline. */
  boardAccess?: BoardAccess;
  isAuthenticated: boolean;
  sessionUserId?: string;
  sessionTeamRole: TeamRole;
}

/** Board shown when nothing was selected yet: the read-only demo board. */
export function initialBoardId(storedBoardId: string | null | undefined): string {
  return storedBoardId || DEMO_BOARD_ID;
}

export function ownsBoard(input: EditorAccessInput): boolean {
  return Boolean(
    input.isAuthenticated &&
      input.boardOwnerUserId &&
      input.sessionUserId &&
      input.boardOwnerUserId === input.sessionUserId,
  );
}

/** Signed in with a Voxa editor/admin app role (no device PIN needed). */
export function isTrustedEditorSession(input: EditorAccessInput): boolean {
  return (
    input.isAuthenticated && (input.sessionTeamRole === 'editor' || input.sessionTeamRole === 'admin')
  );
}

/**
 * Editor mode can be switched on for this board at all: never on the demo
 * board, nor on one shared with this account only to use. While the board list
 * is unknown (offline), the board itself answers: the API names its owner or
 * organization only to people who manage it, so a copy with neither was shared
 * with this account and waits for the list.
 */
export function editorModeAllowed(input: EditorAccessInput): boolean {
  if (input.boardId === DEMO_BOARD_ID) return false;
  if (input.boardAccess) return input.boardAccess !== 'read';
  return Boolean(input.boardOwnerUserId || input.boardOrgId);
}

/** The signed-in account may save edits to this board. */
export function accountMayEditBoard(input: EditorAccessInput): boolean {
  return (
    editorModeAllowed(input) &&
    (ownsBoard(input) || isSharedEditor(input) || isTrustedEditorSession(input))
  );
}

/** Someone else's board, shared with this account to edit. */
export function isSharedEditor(input: EditorAccessInput): boolean {
  return input.isAuthenticated && input.boardAccess === 'edit';
}

/** May share, delete, and read the audit trail and usage report of this board. */
export function managesBoard(input: EditorAccessInput): boolean {
  if (!input.isAuthenticated || input.boardId === DEMO_BOARD_ID) return false;
  if (input.boardAccess) return input.boardAccess === 'manage';
  return ownsBoard(input) || isTrustedEditorSession(input);
}

/**
 * Role the remote editor (`/app/edit`) runs with. Account editors get their
 * account role; an owner, or someone the board was shared with to edit, gets
 * `editor` once the device's editor PIN (if one is configured) is unlocked;
 * everyone else communicates.
 */
export function remoteEditorRole(input: EditorAccessInput, pinUnlocked: boolean): TeamRole {
  if (!editorModeAllowed(input)) return 'communicator';
  if (isTrustedEditorSession(input)) return input.sessionTeamRole;
  if ((ownsBoard(input) || isSharedEditor(input)) && pinUnlocked) return 'editor';
  return 'communicator';
}
