import type { SyncEvent } from '@voxa/core';

export type WsClient = {
  send: (data: string) => void;
  boardId?: string;
  /** Who is connected; with `close`, lets their connection end when sharing does. */
  userId?: string;
  close?: (code: number, reason: string) => void;
};

const clients = new Set<WsClient>();

export function registerClient(client: WsClient): void {
  clients.add(client);
}

export function unregisterClient(client: WsClient): void {
  clients.delete(client);
}

export function subscribeClient(client: WsClient, boardId: string): void {
  client.boardId = boardId;
}

export function broadcastBoardEvent(event: SyncEvent): void {
  const payload = JSON.stringify({ type: 'sync', event });
  for (const client of clients) {
    if (client.boardId === (event.boardId as string)) {
      client.send(payload);
    }
  }
}

export function presenceCount(boardId: string): number {
  let count = 0;
  for (const client of clients) {
    if (client.boardId === boardId) count += 1;
  }
  return count;
}

/** Closes this person's connections to one board (4403), when it stops being shared with them. */
export function disconnectFromBoard(boardId: string, userId: string): void {
  for (const client of clients) {
    if (client.boardId === boardId && client.userId === userId) client.close?.(4403, 'Forbidden');
  }
}
