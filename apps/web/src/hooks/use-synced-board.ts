'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  createBoardId,
  createButtonId,
  createDemoBoard,
  createProfileId,
  DEMO_BOARD_ID,
  type Board,
  type BoardUpdateResult,
  type StarterTemplateId,
  type SyncEvent,
  type TeamRole,
} from '@voxa/core';
import {
  createVoxaClient,
  isBoardAccessEnded,
  isVersionConflictError,
  VoxaSyncError,
  type BoardImportFormat,
} from '@voxa/sync';
import { API_PROXY_BASE, API_WS_BASE } from '@/lib/api-client';
import {
  lastKnownAccountOwner,
  loadClientSession,
  reloadClientSession,
  type ClientSession,
} from '@/lib/client-session';
import { initialBoardId, type BoardAccess } from '@/lib/editor-access';
import { exportBoardObfJson } from '@/lib/local-obf-export';
import { BOARD_CACHE_KEY, SELECTED_BOARD_KEY } from '@/lib/communicator-settings';
import { registerBackgroundSync } from '@/lib/offline-idb';
import { classifySaveFailure } from '@/lib/save-errors';
import {
  clearPendingBoardSave,
  loadPendingBoardSave,
  queuePendingBoardSave,
  queuePendingBoardSaveSync,
} from '@/lib/pending-board-save';

export interface BoardSummary {
  id: string;
  name: string;
  ownerUserId?: string;
  access?: BoardAccess;
}

/** Whether the board list came from the API ('ready'), is loading, failed, or there is no session ('idle'). */
export type BoardCatalogStatus = 'idle' | 'loading' | 'ready' | 'error';

function boardCacheKey(boardId: string): string {
  return `${BOARD_CACHE_KEY}:${boardId}`;
}

function cacheBoard(boardId: string, board: Board): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(boardCacheKey(boardId), JSON.stringify(board));
}

function forgetCachedBoard(boardId: string): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(boardCacheKey(boardId));
}

function loadCachedBoard(boardId: string): Board | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(boardCacheKey(boardId));
    return raw ? (JSON.parse(raw) as Board) : null;
  } catch {
    return null;
  }
}

function loadSelectedBoardId(): string {
  if (typeof window === 'undefined') return initialBoardId(null);
  return initialBoardId(localStorage.getItem(SELECTED_BOARD_KEY));
}

export type SaveBoardResult = BoardUpdateResult | { conflict: true };

export function useSyncedBoard(role: TeamRole) {
  // Read through a ref so translated messages never re-run the sync effects.
  const t = useTranslations('sync');
  const tRef = useRef(t);
  tRef.current = t;
  const [boardId, setBoardIdState] = useState<string>(DEMO_BOARD_ID);
  const [boardCatalog, setBoardCatalog] = useState<BoardSummary[]>([]);
  const [catalogStatus, setCatalogStatus] = useState<BoardCatalogStatus>('idle');
  const [catalogNonce, setCatalogNonce] = useState(0);
  const reloadCatalog = useCallback(() => setCatalogNonce((n) => n + 1), []);
  const [board, setBoardState] = useState<Board>(() => createDemoBoard());
  const [syncStatus, setSyncStatus] = useState<'offline' | 'connecting' | 'live'>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [pendingSave, setPendingSave] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [conflictRefreshed, setConflictRefreshed] = useState(false);
  const boardRef = useRef(board);
  boardRef.current = board;
  const isEditor = role === 'editor' || role === 'admin';
  const roleRef = useRef(role);
  roleRef.current = role;
  // Set when an admin confirms moving a locked (motor-plan) button; the next
  // save of this board then asks the server to accept that move.
  const motorPlanOverrideRef = useRef(false);
  // A refused save's message stays up until a save succeeds (a later empty
  // queue flush must not hide why the change was not applied).
  const rejectionShownRef = useRef(false);

  useEffect(() => {
    setBoardIdState(loadSelectedBoardId());
  }, []);

  useEffect(() => {
    motorPlanOverrideRef.current = false;
  }, [boardId]);

  const markMotorPlanningOverride = useCallback(() => {
    if (roleRef.current === 'admin') motorPlanOverrideRef.current = true;
  }, []);

  const saveOptions = () => ({
    forceMotorPlanning: motorPlanOverrideRef.current && roleRef.current === 'admin',
  });

  /** Why the board asked for is not on screen; said until another board is opened. */
  const [accessNotice, setAccessNotice] = useState<'accessEnded' | 'boardNotShared' | null>(null);
  const boardIdRef = useRef(boardId);
  boardIdRef.current = boardId;
  const previousBoardIdRef = useRef<string>(DEMO_BOARD_ID);

  const setBoardId = useCallback((nextId: string) => {
    previousBoardIdRef.current = boardIdRef.current;
    boardIdRef.current = nextId;
    setAccessNotice(null);
    setBoardIdState(nextId);
    if (typeof window !== 'undefined') {
      localStorage.setItem(SELECTED_BOARD_KEY, nextId);
    }
  }, []);

  const setBoard = useCallback(
    (next: Board | ((prev: Board) => Board)) => {
      setBoardState((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        cacheBoard(boardId, resolved);
        return resolved;
      });
    },
    [boardId],
  );

  // The session holds no token for page code: identity and role only. API
  // calls go through the same-origin proxy with the session cookie. Nothing
  // loads before the session is known, because claiming this browser's stored
  // data for the signed-in account may purge another account's copies first.
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionStatus, setSessionStatus] = useState<ClientSession['status']>('unknown');
  const [sessionUserId, setSessionUserId] = useState<string>('web-user');
  const [sessionTeamRole, setSessionTeamRole] = useState<TeamRole>('communicator');
  const signedIn = sessionStatus === 'signed-in';
  // Whose queued saves may be sent: the signed-in user; nobody when signed
  // out (they are dropped); undecided while the session is unknown (offline),
  // so they are kept until it is known.
  const flushOwner: string | null | undefined =
    sessionStatus === 'unknown' ? undefined : signedIn ? sessionUserId : null;
  // Who a save made now belongs to. Offline, the account this browser's data
  // was last claimed for; checked against the real session before sending.
  const queueOwner = signedIn ? sessionUserId : sessionStatus === 'unknown' ? lastKnownAccountOwner() : null;

  const applySession = useCallback((session: ClientSession) => {
    setSessionStatus(session.status);
    if (session.userId) setSessionUserId(session.userId);
    setSessionTeamRole(session.teamRole);
    setSessionReady(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadClientSession().then((session) => {
      if (!cancelled) applySession(session);
    });
    return () => {
      cancelled = true;
    };
  }, [applySession]);

  const client = useMemo(
    () =>
      createVoxaClient({
        baseUrl: API_PROXY_BASE,
        wsBaseUrl: API_WS_BASE,
        sameOriginSession: true,
        userId: sessionUserId,
        role,
      }),
    [role, sessionUserId],
  );

  useEffect(() => {
    if (!signedIn) {
      setBoardCatalog([]);
      setCatalogStatus('idle');
      return;
    }
    let cancelled = false;
    setCatalogStatus('loading');
    (async () => {
      try {
        const { boards, access } = await client.listBoardsWithAccess();
        if (cancelled) return;
        setBoardCatalog(
          boards.map((item) => ({
            id: item.id as string,
            name: item.name,
            ownerUserId: item.ownerUserId,
            access: access[item.id as string],
          })),
        );
        setCatalogStatus('ready');
      } catch {
        // A list read before stays: it says what may be done with the open board.
        if (!cancelled) setCatalogStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedIn, client, catalogNonce]);

  /** Leaves the open board for good: nothing of it stays on this device. */
  const forgetBoard = useCallback(async () => {
    forgetCachedBoard(boardId);
    setPendingSave(false);
    setSyncError(null);
    setBoardCatalog((prev) => prev.filter((item) => item.id !== boardId));
    setBoardId(DEMO_BOARD_ID);
    setBoardState(createDemoBoard());
    await clearPendingBoardSave(boardId);
  }, [boardId, setBoardId]);

  /**
   * After the API refused the open board. A board shared with this account that
   * no longer is: forget it. One never opened here, which a button of a shared
   * board leads to: go back to the board the person was using. Either way, say
   * so; answers false when the refusal is neither.
   */
  const settleRefusal = useCallback(
    async (err: unknown): Promise<boolean> => {
      // Two requests for the same board can be refused at once: settle it once.
      if (boardIdRef.current !== boardId) return true;
      const copy = loadCachedBoard(boardId);
      if (boardId === DEMO_BOARD_ID || !isBoardAccessEnded(err, copy)) return false;
      if (copy) {
        const forgotten = forgetBoard();
        setAccessNotice('accessEnded');
        await forgotten;
      } else {
        setBoardId(previousBoardIdRef.current);
        setAccessNotice('boardNotShared');
      }
      return true;
    },
    [boardId, forgetBoard, setBoardId],
  );

  /** A save refused with 403/404 may mean the board itself is gone from this account: ask. */
  const lostBoardAfter = useCallback(
    async (saveError: unknown): Promise<boolean> => {
      if (!(saveError instanceof VoxaSyncError) || ![403, 404].includes(saveError.status)) return false;
      try {
        await client.getBoard(boardId);
        return false;
      } catch (err) {
        return settleRefusal(err);
      }
    },
    [boardId, client, settleRefusal],
  );

  /**
   * A queued save made under another account is deleted unsent; say so. The
   * notice stays until this account saves, so a later sync does not hide it.
   */
  const [droppedSaveNotice, setDroppedSaveNotice] = useState(false);
  const reportDroppedSave = useCallback(() => {
    setPendingSave(false);
    setDroppedSaveNotice(true);
  }, []);

  const refreshPendingFlag = useCallback(async () => {
    const pending = await loadPendingBoardSave(boardId, flushOwner);
    if (pending.status === 'dropped') {
      reportDroppedSave();
      return;
    }
    setPendingSave(pending.status === 'ready' || pending.status === 'held');
  }, [boardId, flushOwner, reportDroppedSave]);

  const applyVersionConflict = useCallback(async (fromManualSave = false) => {
    try {
      const fresh = await client.getBoard(boardId);
      setBoard(fresh);
      await clearPendingBoardSave(boardId);
      setPendingSave(false);
      if (fromManualSave) {
        setConflictRefreshed(true);
        setSyncError(null);
      } else {
        setSyncError(tRef.current('refreshedByOtherEditor'));
      }
    } catch {
      setSyncError(tRef.current('versionConflictReload'));
    }
  }, [boardId, client, setBoard]);

  /**
   * A save the server refused for good (422 motor-plan violation, 400, 403 …):
   * drop it from the queue instead of retrying it forever, reload the board
   * the server holds after a motor-plan refusal, and say why.
   */
  const dropRejectedSave = useCallback(
    async (kind: 'motor-plan' | 'rejected', err: unknown): Promise<string> => {
      await clearPendingBoardSave(boardId);
      setPendingSave(false);
      motorPlanOverrideRef.current = false;
      const message =
        kind === 'motor-plan'
          ? tRef.current('motorPlanRejected')
          : tRef.current('saveRejected', { detail: (err as Error).message });
      if (kind === 'motor-plan') {
        try {
          setBoard(await client.getBoard(boardId));
        } catch {
          /* keep the local board; the message still explains the refusal */
        }
      }
      setSyncError(message);
      rejectionShownRef.current = true;
      return message;
    },
    [boardId, client, setBoard],
  );

  const clearConflictNotice = useCallback(() => {
    setConflictRefreshed(false);
  }, []);

  const flushPendingSave = useCallback(async () => {
    if (boardId === DEMO_BOARD_ID) {
      // The demo board is read-only on the server; drop any edit queued for it
      // before that rule existed instead of retrying it forever.
      await clearPendingBoardSave(boardId);
      setPendingSave(false);
      return;
    }
    const pending = await loadPendingBoardSave(boardId, flushOwner);
    if (pending.status === 'dropped') {
      reportDroppedSave();
      return;
    }
    if (pending.status === 'held') {
      setPendingSave(true);
      return;
    }
    if (pending.status === 'none') {
      setPendingSave(false);
      if (!rejectionShownRef.current) setSyncError(null);
      return;
    }

    try {
      const result = await client.saveBoard(pending.board, pending.board.version, saveOptions());
      setBoard(result.board);
      await clearPendingBoardSave(boardId);
      setPendingSave(false);
      setSyncError(null);
      setError(null);
      motorPlanOverrideRef.current = false;
      rejectionShownRef.current = false;
    } catch (err) {
      if (isVersionConflictError(err)) {
        await applyVersionConflict();
        return;
      }
      const kind = classifySaveFailure(err);
      if (kind !== 'retry') {
        if (!(await lostBoardAfter(err))) await dropRejectedSave(kind, err);
        return;
      }
      setPendingSave(true);
      setSyncError((err as Error).message);
    }
  }, [
    applyVersionConflict,
    boardId,
    client,
    dropRejectedSave,
    flushOwner,
    lostBoardAfter,
    reportDroppedSave,
    setBoard,
  ]);

  const reload = useCallback(async () => {
    try {
      const loaded = await client.getBoard(boardId);
      setBoard(loaded);
      setError(null);
      await flushPendingSave();
    } catch (err) {
      if (await settleRefusal(err)) return;
      const cached = loadCachedBoard(boardId);
      setBoard(cached ?? createDemoBoard());
      setSyncStatus('offline');
      setError(cached ? tRef.current('offlineCached') : tRef.current('apiUnreachable'));
      await refreshPendingFlag();
    }
  }, [boardId, client, flushPendingSave, refreshPendingFlag, setBoard, settleRefusal]);

  useEffect(() => {
    if (!sessionReady) return;
    let cancelled = false;
    let disconnect: (() => void) | undefined;

    /** Someone else changed the board, or the API closed this connection to it. */
    const refresh = async () => {
      try {
        const fresh = await client.getBoard(boardId);
        if (!cancelled) setBoard(fresh);
      } catch (err) {
        // Kept as it is on this device, unless it is no longer shared with this account.
        if (!cancelled) await settleRefusal(err);
      }
    };

    (async () => {
      setSyncStatus('connecting');
      try {
        const loaded = await client.getBoard(boardId);
        if (cancelled) return;
        setBoard(loaded);
        setError(null);
        await flushPendingSave();
      } catch (err) {
        if (cancelled || (await settleRefusal(err))) return;
        const cached = loadCachedBoard(boardId);
        setBoard(cached ?? createDemoBoard());
        setSyncStatus('offline');
        setError(cached ? tRef.current('offlineCached') : tRef.current('apiUnreachable'));
        await refreshPendingFlag();
        return;
      }

      disconnect = client.connectBoardSync(
        boardId,
        async (event: SyncEvent) => {
          if (cancelled || event.actorUserId === sessionUserId) return;
          if (event.type === 'board.updated' || event.type === 'board.created') {
            await refresh();
          }
        },
        (status) => {
          // A socket from an earlier client (before the session loaded, or for
          // another board) closes after its replacement opened: ignore it, or
          // the badge would read offline while the current socket is live.
          if (cancelled) return;
          const live = status === 'connected';
          setSyncStatus(live ? 'live' : 'offline');
          if (live) void flushPendingSave();
        },
        () => void refresh(),
      );
    })();

    return () => {
      cancelled = true;
      disconnect?.();
    };
  }, [boardId, client, flushPendingSave, refreshPendingFlag, sessionReady, setBoard, settleRefusal]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'voxa:flush-pending-save') {
        void flushPendingSave();
      }
    };

    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [flushPendingSave]);

  useEffect(() => {
    const onOnline = () => {
      // Back online after an offline start: learn who is signed in first, so
      // held saves are sent for their owner (or dropped for anyone else).
      if (sessionStatus === 'unknown') {
        void reloadClientSession().then(applySession);
        return;
      }
      void flushPendingSave();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [applySession, flushPendingSave, sessionStatus]);

  // When the session becomes known, settle anything that was held.
  useEffect(() => {
    if (sessionStatus !== 'unknown') void refreshPendingFlag();
  }, [refreshPendingFlag, sessionStatus]);

  useEffect(() => {
    if (!isEditor || !queueOwner) return;
    if (syncStatus === 'live' && !pendingSave) return;

    const timer = window.setTimeout(() => {
      queuePendingBoardSaveSync(boardId, boardRef.current, queueOwner);
      setPendingSave(true);
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [board, boardId, isEditor, queueOwner, pendingSave, syncStatus]);

  const saveBoard = useCallback(async (): Promise<SaveBoardResult> => {
    try {
      const result = await client.saveBoard(boardRef.current, boardRef.current.version, saveOptions());
      setBoard(result.board);
      await clearPendingBoardSave(boardId);
      setPendingSave(false);
      setSyncError(null);
      setConflictRefreshed(false);
      motorPlanOverrideRef.current = false;
      rejectionShownRef.current = false;
      setDroppedSaveNotice(false);
      return result;
    } catch (err) {
      if (isVersionConflictError(err)) {
        await applyVersionConflict(true);
        return { conflict: true };
      }
      const kind = classifySaveFailure(err);
      if (kind !== 'retry') {
        if (await lostBoardAfter(err)) throw new Error(tRef.current('accessEnded'));
        throw new Error(await dropRejectedSave(kind, err));
      }
      if (!queueOwner) throw err;
      await queuePendingBoardSave(boardId, boardRef.current, queueOwner);
      setPendingSave(true);
      void registerBackgroundSync();
      throw new Error(tRef.current('saveQueued'));
    }
  }, [applyVersionConflict, boardId, client, dropRejectedSave, lostBoardAfter, queueOwner, setBoard]);

  /**
   * Import a board file as NEW boards (the server never writes into the board
   * being viewed), then open the imported root board.
   */
  const importBoards = useCallback(
    async (format: BoardImportFormat, payload: string | ArrayBuffer, locale?: string) => {
      const result = await client.importBoards(format, payload, { locale });
      const summaries = result.boards.map((item) => ({
        id: item.id as string,
        name: item.name,
        access: 'manage' as const,
      }));
      setBoardCatalog((prev) => [...prev.filter((b) => !summaries.some((s) => s.id === b.id)), ...summaries]);
      const root = result.boards.find((item) => (item.id as string) === result.rootBoardId) ?? result.boards[0];
      if (root) {
        cacheBoard(root.id as string, root);
        setBoardId(root.id as string);
      }
      setWarnings(result.warnings);
      return result;
    },
    [client, setBoardId],
  );

  const exportObf = useCallback(async () => {
    try {
      return await client.exportObf(boardId);
    } catch {
      return exportBoardObfJson(boardRef.current);
    }
  }, [boardId, client]);

  const exportObz = useCallback(async () => {
    return client.exportObz(boardId);
  }, [boardId, client]);

  const createBoard = useCallback(
    async (name: string, templateId?: StarterTemplateId, contentLocale?: string) => {
      const id = `board-${Date.now()}`;
      const template: Board = {
        id: createBoardId(id),
        name,
        profileId: createProfileId('default'),
        version: 1,
        updatedAt: new Date().toISOString(),
        grid: { rows: 4, columns: 4, buttons: [] },
      };
      const result = await client.createBoard(template, templateId, contentLocale);
      const summary = {
        id: result.board.id as string,
        name: result.board.name,
        ownerUserId: result.board.ownerUserId,
        access: 'manage' as const,
      };
      setBoardCatalog((prev) => [...prev.filter((b) => b.id !== summary.id), summary]);
      setBoardId(summary.id);
      setBoard(result.board);
      return result.board;
    },
    [client, setBoard, setBoardId],
  );

  const renameBoard = useCallback(
    async (name: string) => {
      const result = await client.saveBoard(
        { ...boardRef.current, name },
        boardRef.current.version,
      );
      setBoard(result.board);
      setBoardCatalog((prev) =>
        prev.map((item) => (item.id === boardId ? { ...item, name: result.board.name } : item)),
      );
      return result.board;
    },
    [boardId, client, setBoard],
  );

  const duplicateBoard = useCallback(async () => {
    const id = `board-${Date.now()}`;
    const source = boardRef.current;
    const template: Board = {
      ...source,
      id: createBoardId(id),
      name: `${source.name} copy`,
      version: 1,
      updatedAt: new Date().toISOString(),
      grid: {
        rows: source.grid.rows,
        columns: source.grid.columns,
        buttons: source.grid.buttons.map((btn, index) => ({
          ...btn,
          id: createButtonId(`${btn.id as string}-dup-${index}-${Date.now()}`),
        })),
      },
    };
    const result = await client.createBoard(template);
    const summary = { id: result.board.id as string, name: result.board.name, access: 'manage' as const };
    setBoardCatalog((prev) => [...prev.filter((b) => b.id !== summary.id), summary]);
    setBoardId(summary.id);
    setBoard(result.board);
    return result.board;
  }, [client, setBoard, setBoardId]);

  const deleteBoard = useCallback(async () => {
    await client.deleteBoard(boardId);
    await forgetBoard();
  }, [boardId, client, forgetBoard]);

  return {
    board,
    boardId,
    boardCatalog,
    catalogStatus,
    reloadCatalog,
    setBoardId,
    createBoard,
    renameBoard,
    duplicateBoard,
    deleteBoard,
    forgetBoard,
    setBoard,
    syncStatus,
    accessNotice,
    error,
    warnings,
    pendingSave,
    syncError:
      syncError ??
      (accessNotice ? t(accessNotice) : droppedSaveNotice ? t('pendingDroppedOtherAccount') : null),
    conflictRefreshed,
    clearConflictNotice,
    reload,
    retryPendingSave: flushPendingSave,
    saveBoard,
    markMotorPlanningOverride,
    importBoards,
    exportObf,
    exportObz,
    isEditor,
    isAuthenticated: signedIn,
    sessionUserId,
    sessionTeamRole,
  };
}
