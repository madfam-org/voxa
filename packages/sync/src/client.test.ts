import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { createVoxaClient, VoxaSyncError } from './index.js';

const realFetch = globalThis.fetch;

describe('VoxaClient through the web app’s same-origin proxy', () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function recordFetch(body: unknown) {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    return calls;
  }

  it('sends neither a bearer nor development identity headers', async () => {
    const calls = recordFetch({ boards: [] });
    const client = createVoxaClient({ baseUrl: '/api', sameOriginSession: true, userId: 'u', role: 'admin' });
    await client.listBoards();
    assert.equal(calls[0]!.url, '/api/v1/boards');
    const headers = calls[0]!.init!.headers as Record<string, string>;
    assert.equal(headers.Authorization, undefined);
    assert.equal(headers['X-Voxa-User-Id'], undefined);
    assert.equal(headers['X-Voxa-Role'], undefined);
  });

  it('mints WebSocket tickets with a POST through the proxy', async () => {
    const calls = recordFetch({ ticket: 'T'.repeat(43), expiresAt: '2026-10-04T00:00:30.000Z' });
    const client = createVoxaClient({ baseUrl: '/api', sameOriginSession: true });
    assert.equal(await client.createWsTicket(), 'T'.repeat(43));
    assert.equal(calls[0]!.url, '/api/v1/ws-ticket');
    assert.equal(calls[0]!.init!.method, 'POST');
  });

  it('native clients keep their own bearer', async () => {
    const calls = recordFetch({ boards: [] });
    const client = createVoxaClient({ baseUrl: 'https://api.example.test', accessToken: 'native-token' });
    await client.listBoards();
    assert.equal((calls[0]!.init!.headers as Record<string, string>).Authorization, 'Bearer native-token');
  });
});

describe('VoxaClient when the API refuses a board', () => {
  const realWebSocket = globalThis.WebSocket;
  let opened: FakeSocket[];

  class FakeSocket {
    onopen: (() => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    constructor() {
      opened.push(this);
    }
    close(): void {}
  }

  beforeEach(() => {
    opened = [];
    globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
    globalThis.fetch = (async () => Response.json({ ticket: 'T'.repeat(43) })) as typeof fetch;
    mock.timers.enable({ apis: ['setTimeout'] });
  });
  afterEach(() => {
    mock.timers.reset();
    globalThis.WebSocket = realWebSocket;
    globalThis.fetch = realFetch;
  });

  /** Lets the ticket request and its promises run. */
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  it('getBoard says why, with the status and the code', async () => {
    globalThis.fetch = (async () =>
      Response.json({ error: 'Forbidden', code: 'BOARD_FORBIDDEN' }, { status: 403 })) as typeof fetch;
    const client = createVoxaClient({ baseUrl: '/api', sameOriginSession: true });
    await assert.rejects(client.getBoard('b'), (err: unknown) => {
      assert.ok(err instanceof VoxaSyncError);
      assert.deepEqual([err.status, err.body.code], [403, 'BOARD_FORBIDDEN']);
      return true;
    });
  });

  it('a connection closed with 4403 says so and then waits the longest before trying again', async () => {
    const client = createVoxaClient({ baseUrl: 'https://api.example.test' });
    let refused = 0;
    const disconnect = client.connectBoardSync('b', () => undefined, undefined, () => (refused += 1));
    await settle();
    opened[0]!.onopen!();
    opened[0]!.onclose!({ code: 4403 });
    assert.equal(refused, 1);
    mock.timers.tick(29_000);
    await settle();
    assert.equal(opened.length, 1);
    mock.timers.tick(1_000);
    await settle();
    assert.equal(opened.length, 2);

    // An ordinary drop reconnects after a second and is not a refusal.
    opened[1]!.onopen!();
    opened[1]!.onclose!({ code: 1006 });
    mock.timers.tick(1_000);
    await settle();
    assert.deepEqual([opened.length, refused], [3, 1]);

    disconnect();
    opened[2]!.onclose!({ code: 4403 });
    mock.timers.tick(60_000);
    await settle();
    assert.deepEqual([opened.length, refused], [3, 1]);
  });
});
