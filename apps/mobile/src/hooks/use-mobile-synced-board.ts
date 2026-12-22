import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { createDemoBoard, DEMO_BOARD_ID, type Board, type SyncEvent } from '@voxa/core';
import { createVoxaClient, isBoardAccessEnded, isVersionConflictError } from '@voxa/sync';
import {
  cacheBoard,
  clearPendingSave,
  forgetCachedBoard,
  loadCachedBoard,
  loadPendingSave,
  loadSelectedBoardId,
  queuePendingSave,
  saveSelectedBoardId,
} from '@/lib/storage';
import { API_URL } from '@/lib/board-utils';

export interface BoardSummary {
  id: string;
  name: string;
}

interface UseMobileSyncedBoardOptions {
  accessToken?: string;
  userId?: string;
}

export function useMobileSyncedBoard(options: UseMobileSyncedBoardOptions = {}) {
  const [boardId, setBoardIdState] = useState<string>(DEMO_BOARD_ID);
  const [boardCatalog, setBoardCatalog] = useState<BoardSummary[]>([]);
  const [board, setBoardState] = useState<Board>(() => createDemoBoard());
  const [syncStatus, setSyncStatus] = useState<'offline' | 'connecting' | 'live'>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [pendingSave, setPendingSave] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [bootstrapped, setBootstrapped] = useState(false);
  const boardRef = useRef(board);
  boardRef.current = board;
  const boardIdRef = useRef(boardId);
  boardIdRef.current = boardId;
  const previousBoardIdRef = useRef<string>(DEMO_BOARD_ID);
  /** Why the board asked for is not on screen; said until another board is opened. */
  const [accessNotice, setAccessNotice] = useState<string | null>(null);

  const client = useMemo(
    () =>
      createVoxaClient({
        baseUrl: API_URL,
        userId: options.userId ?? 'mobile-user',
        role: 'communicator',
        accessToken: options.accessToken,
      }),
    [options.accessToken, options.userId],
  );

  const setBoard = useCallback(
    (next: Board | ((prev: Board) => Board)) => {
      setBoardState((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        void cacheBoard(resolved, boardId);
        return resolved;
      });
    },
    [boardId],
  );

  const refreshPendingFlag = useCallback(async () => {
    setPendingSave(Boolean(await loadPendingSave(boardId)));
  }, [boardId]);

  const applyVersionConflict = useCallback(async () => {
    try {
      const fresh = await client.getBoard(boardId);
      setBoardState(fresh);
      await cacheBoard(fresh, boardId);
      await clearPendingSave(boardId);
      setPendingSave(false);
      setSyncError(
        'Another editor saved changes first — your board was refreshed to the latest version.',
      );
    } catch {
      setSyncError('Version conflict — switch boards or sign in again.');
    }
  }, [boardId, client]);

  const flushPendingSave = useCallback(async () => {
    const pending = await loadPendingSave(boardId);
    if (!pending) {
      setPendingSave(false);
      setSyncError(null);
      return;
    }

    try {
      const result = await client.saveBoard(pending, pending.version);
      setBoard(result.board);
      await clearPendingSave(boardId);
      setPendingSave(false);
      setSyncError(null);
    } catch (err) {
      if (isVersionConflictError(err)) {
        await applyVersionConflict();
        return;
      }
      setPendingSave(true);
      setSyncError((err as Error).message);
    }
  }, [applyVersionConflict, boardId, client, setBoard]);

  /**
   * After the API refused a board. One shared with this account that no longer is
   * leaves this device; one never opened here (a button of a shared board leads to
   * it) returns to the board the person was using. Answers false for any other
   * failure, which keeps the copy on the device.
   */
  const settleRefusal = useCallback(async (refusedId: string, err: unknown): Promise<boolean> => {
    const copy = await loadCachedBoard(refusedId);
    // Two requests for the same board can be refused at once: settle it once.
    if (boardIdRef.current !== refusedId) return true;
    if (refusedId === DEMO_BOARD_ID || !isBoardAccessEnded(err, copy)) return false;
    const nextId = copy ? DEMO_BOARD_ID : previousBoardIdRef.current;
    boardIdRef.current = nextId;
    setBoardIdState(nextId);
    setAccessNotice(
      copy
        ? 'This board is no longer shared with you, so it was removed from this device.'
        : 'That board is not shared with you, or no longer exists.',
    );
    await saveSelectedBoardId(nextId);
    if (copy) {
      setBoardState(createDemoBoard());
      setPendingSave(false);
      setBoardCatalog((prev) => prev.filter((item) => item.id !== refusedId));
      await forgetCachedBoard(refusedId);
      await clearPendingSave(refusedId);
    }
    return true;
  }, []);

  const setBoardId = useCallback(
    async (nextId: string) => {
      previousBoardIdRef.current = boardIdRef.current;
      boardIdRef.current = nextId;
      setAccessNotice(null);
      setBoardIdState(nextId);
      await saveSelectedBoardId(nextId);
      setSyncStatus('connecting');

      const cached = await loadCachedBoard(nextId);
      if (cached) {
        setBoardState(cached);
      }

      try {
        const loaded = await client.getBoard(nextId);
        setBoardState(loaded);
        await cacheBoard(loaded, nextId);
        setSyncStatus('live');
        setError(null);
        await flushPendingSave();
      } catch (err) {
        if (await settleRefusal(nextId, err)) return;
        setSyncStatus('offline');
        setError(
          cached ? 'Offline — using cached board' : 'Could not load board — using demo',
        );
        if (!cached) setBoardState(createDemoBoard());
        await refreshPendingFlag();
      }
    },
    [client, flushPendingSave, refreshPendingFlag, settleRefusal],
  );

  useEffect(() => {
    void (async () => {
      const selectedId = await loadSelectedBoardId();
      const cached = await loadCachedBoard(selectedId);
      if (cached) setBoardState(cached);
      setBoardIdState(selectedId);
      setPendingSave(Boolean(await loadPendingSave(selectedId)));
      setBootstrapped(true);
    })();
  }, []);

  useEffect(() => {
    if (!options.accessToken) {
      setBoardCatalog([]);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const boards = await client.listBoards();
        if (cancelled) return;
        setBoardCatalog(boards.map((item) => ({ id: item.id as string, name: item.name })));
      } catch {
        if (!cancelled) setBoardCatalog([]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [client, options.accessToken]);

  useEffect(() => {
    if (!bootstrapped) return;

    let cancelled = false;
    let disconnect: (() => void) | undefined;

    /** Someone else changed the board, or the API closed this connection to it. */
    const refresh = async () => {
      try {
        const fresh = await client.getBoard(boardId);
        if (cancelled) return;
        setBoardState(fresh);
        await cacheBoard(fresh, boardId);
      } catch (err) {
        if (!cancelled) await settleRefusal(boardId, err);
      }
    };

    void (async () => {
      setSyncStatus('connecting');
      try {
        const loaded = await client.getBoard(boardId);
        if (cancelled) return;
        setBoardState(loaded);
        await cacheBoard(loaded, boardId);
        setSyncStatus('live');
        setError(null);
        await flushPendingSave();
      } catch (err) {
        if (cancelled || (await settleRefusal(boardId, err))) return;
        const cached = await loadCachedBoard(boardId);
        if (cached) setBoardState(cached);
        setSyncStatus('offline');
        setError(cached ? 'Offline — cached board' : 'Offline — demo board');
        if (!cached) setBoardState(createDemoBoard());
        await refreshPendingFlag();
        return;
      }

      disconnect = client.connectBoardSync(
        boardId,
        async (event: SyncEvent) => {
          if (options.userId && event.actorUserId === options.userId) return;
          await refresh();
        },
        (status) => {
          setSyncStatus(status === 'connected' ? 'live' : 'offline');
          if (status === 'connected') void flushPendingSave();
        },
        () => void refresh(),
      );
    })();

    return () => {
      cancelled = true;
      disconnect?.();
    };
  }, [boardId, bootstrapped, client, flushPendingSave, options.userId, refreshPendingFlag, settleRefusal]);

  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      if (state.isConnected) void flushPendingSave();
    });
    return unsubscribe;
  }, [flushPendingSave]);

  return {
    board,
    boardId,
    boardCatalog,
    syncStatus,
    error,
    pendingSave,
    syncError,
    accessNotice,
    setBoard,
    setBoardId,
    retryPendingSave: flushPendingSave,
  };
}
