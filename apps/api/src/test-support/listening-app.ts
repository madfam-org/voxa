/**
 * The app on a real port, for what `app.request` cannot do: the WebSocket upgrade.
 */
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import app, { closeWebSockets, injectWebSocket } from '../app.js';
import { connectTestWs, type TestWsClient } from './ws-client.js';

export interface ListeningApp {
  /** Opens a board's live connection as the person these headers sign in. */
  connect(headers: Record<string, string>, boardId: string): Promise<TestWsClient>;
  close(): Promise<void>;
}

export async function listen(): Promise<ListeningApp> {
  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const started = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, () => resolve(started));
    injectWebSocket(started);
  });
  const { port } = server.address() as AddressInfo;
  const sockets: TestWsClient[] = [];
  return {
    async connect(headers, boardId) {
      const minted = await app.request('/v1/ws-ticket', { method: 'POST', headers });
      const { ticket } = (await minted.json()) as { ticket: string };
      const query = new URLSearchParams({ boardId, ticket });
      const socket = await connectTestWs(`ws://127.0.0.1:${port}/v1/ws?${query}`);
      sockets.push(socket);
      return socket;
    },
    async close() {
      await closeWebSockets();
      for (const socket of sockets) socket.close();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
