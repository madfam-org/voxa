import { apiFetch } from './api-client';
import { SELECTED_BOARD_KEY } from './communicator-settings';

/**
 * Browser side of sharing a board (`/v1/boards/:id/sharing|invites|members`,
 * `/v1/board-invites`). Whoever shares gets a link to hand over; Voxa sends
 * nothing. The link's secret lives in the URL fragment, which browsers never
 * send to a server, and is posted once from the join page.
 */
export type MemberRole = 'editor' | 'communicator';

export interface SharedPerson {
  id: string;
  role: MemberRole;
  label?: string;
  createdAt: string;
}

export interface WaitingLink extends SharedPerson {
  expiresAt: string;
}

export interface BoardSharing {
  members: SharedPerson[];
  invites: WaitingLink[];
  /**
   * People who edit this owner's boards, the owner included; `limit` null = no
   * limit. `onOtherBoards`: editors of the owner's other boards who do not edit
   * this one, so a link for one of them takes no new place in the plan.
   */
  editors: { used: number; limit: number | null; onOtherBoards: number };
}

export interface InvitePreview {
  boardName: string;
  role: MemberRole;
  expiresAt: string;
  access: 'manage' | 'edit' | 'read' | 'none';
}

export type SharingErrorCode =
  | 'EDITOR_LIMIT'
  | 'TOO_MANY_INVITES'
  | 'TOO_MANY_MEMBERS'
  | 'INVITE_NOT_FOUND'
  | 'OTHER';

export class SharingError extends Error {
  constructor(
    readonly code: SharingErrorCode,
    readonly status: number,
  ) {
    super(code);
  }
}

const KNOWN_CODES: readonly SharingErrorCode[] = [
  'EDITOR_LIMIT',
  'TOO_MANY_INVITES',
  'TOO_MANY_MEMBERS',
  'INVITE_NOT_FOUND',
];

async function call<T>(path: `/v1/${string}`, init: RequestInit = {}): Promise<T> {
  const res = await apiFetch(path, {
    ...init,
    headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { code?: unknown };
    const code = KNOWN_CODES.find((known) => known === body.code) ?? 'OTHER';
    throw new SharingError(code, res.status);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const boardPath = (boardId: string) => `/v1/boards/${encodeURIComponent(boardId)}` as const;

export const loadSharing = (boardId: string) => call<BoardSharing>(`${boardPath(boardId)}/sharing`);

export const createShareLink = (boardId: string, role: MemberRole, label: string) =>
  call<{ invite: WaitingLink; token: string }>(`${boardPath(boardId)}/invites`, {
    method: 'POST',
    body: JSON.stringify({ role, ...(label.trim() ? { label: label.trim() } : {}) }),
  });

export const withdrawShareLink = (boardId: string, inviteId: string) =>
  call<void>(`${boardPath(boardId)}/invites/${encodeURIComponent(inviteId)}`, { method: 'DELETE' });

export const stopSharingWith = (boardId: string, memberId: string) =>
  call<void>(`${boardPath(boardId)}/members/${encodeURIComponent(memberId)}`, { method: 'DELETE' });

export const leaveSharedBoard = (boardId: string) =>
  call<void>(`${boardPath(boardId)}/members/me`, { method: 'DELETE' });

export const previewInvite = (token: string) =>
  call<InvitePreview>('/v1/board-invites/preview', { method: 'POST', body: JSON.stringify({ token }) });

export const acceptInvite = (token: string) =>
  call<{ boardId: string }>('/v1/board-invites/accept', { method: 'POST', body: JSON.stringify({ token }) });

// ---------------------------------------------------------------------------
// The link and its secret

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const PENDING_INVITE_KEY = 'voxa-pending-invite';

/** `localePrefix` is '' for Spanish (unprefixed), '/en' or '/fr'. */
export function shareUrl(origin: string, localePrefix: string, token: string): string {
  return `${origin}${localePrefix}/join#${token}`;
}

export function tokenFromFragment(fragment: string): string | null {
  const token = fragment.replace(/^#/, '');
  return TOKEN_PATTERN.test(token) ? token : null;
}

/**
 * The invitation this tab is opening. The secret leaves the address bar at
 * once (so it is not in history, a screenshot or a shared screen) and waits in
 * this tab's session storage while the person signs in. A link that arrived
 * damaged opens nothing, not even one this tab opened before.
 */
export function takePendingInvite(win: Window): string | null {
  const fromLink = tokenFromFragment(win.location.hash);
  if (fromLink) {
    try {
      win.sessionStorage.setItem(PENDING_INVITE_KEY, fromLink);
    } catch {
      /* storage blocked: the link still works if they are already signed in */
    }
    win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search);
    return fromLink;
  }
  if (win.location.hash.length > 1) return null;
  try {
    return tokenFromFragment(win.sessionStorage.getItem(PENDING_INVITE_KEY) ?? '');
  } catch {
    return null;
  }
}

export function forgetPendingInvite(win: Window): void {
  try {
    win.sessionStorage.removeItem(PENDING_INVITE_KEY);
  } catch {
    /* storage blocked: nothing was kept */
  }
}

/** `/app` opens this board next. */
export function openBoardNext(win: Window, boardId: string): void {
  try {
    win.localStorage.setItem(SELECTED_BOARD_KEY, boardId);
  } catch {
    /* storage blocked: the person picks it from the list */
  }
}
