import type { Board } from '@voxa/core';

export class VoxaSyncError extends Error {
  readonly status: number;
  /** The API's JSON error body (e.g. `{ error, code, tier, limit }` on a 402). */
  readonly body: Record<string, unknown>;

  constructor(message: string, status: number, body: Record<string, unknown> = {}) {
    super(message);
    this.name = 'VoxaSyncError';
    this.status = status;
    this.body = body;
  }
}

export function isVersionConflictError(err: unknown): boolean {
  return err instanceof VoxaSyncError && err.status === 409;
}

/**
 * The API itself (its codes, not a proxy's or a firewall's 403) says that a board
 * shared with this account no longer is, or was deleted: the copy kept on this
 * device has to go.
 *
 * Any other failure keeps the copy, because it may be how someone speaks: no
 * network, an expired sign-in (401), a server error. So does a refusal of a
 * board that is the account's own or its organization's, which the copy itself
 * says (`ownerUserId` / `orgId` reach only people who manage a board): a wrong
 * claim or a bad restore on the server must not empty every device.
 */
export function isBoardAccessEnded(
  err: unknown,
  copy: Pick<Board, 'ownerUserId' | 'orgId'> | null,
): boolean {
  if (!(err instanceof VoxaSyncError)) return false;
  const refused =
    (err.status === 403 && err.body.code === 'BOARD_FORBIDDEN') ||
    (err.status === 404 && err.body.code === 'BOARD_NOT_FOUND');
  return refused && !copy?.ownerUserId && !copy?.orgId;
}
