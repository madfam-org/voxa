import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import type { Board } from '@voxa/core';
import app from '../app.js';
import { acceptInvite, createInvite, findInvite, INVITE_TTL_MS } from '../lib/board-sharing.js';
import { getStore } from '../store/index.js';
import type { TestTokenIssuer } from './janua-tokens.js';

/**
 * What sharing a board promises, as one list of cases that both store drivers
 * must pass: `board-sharing.routes.test.ts` runs it on the file store,
 * `board-sharing.pg.test.ts` on a real PostgreSQL.
 */
export function boardSharingCases(tokens: () => TestTokenIssuer): void {
  type Headers = Record<string, string>;
  const id = (name: string) => `${name}-${randomUUID().slice(0, 8)}`;
  const databaseUrl = () => process.env.DATABASE_URL;

  const person = (sub: string, claims: Record<string, unknown> = {}) => tokens().bearer({ sub, ...claims });
  const request = (method: string, path: string, headers: Headers, body?: unknown) =>
    app.request(path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  async function newBoard(headers: Headers, boardId = id('board')): Promise<string> {
    const res = await request('POST', '/v1/boards', headers, {
      id: boardId,
      name: 'Tablero de prueba',
      profileId: 'default',
      version: 1,
      updatedAt: new Date().toISOString(),
      grid: { rows: 2, columns: 2, buttons: [] },
    });
    assert.equal(res.status, 201, await res.clone().text());
    return boardId;
  }

  async function invite(headers: Headers, boardId: string, role: string, label?: string): Promise<string> {
    const res = await request('POST', `/v1/boards/${boardId}/invites`, headers, { role, label });
    assert.equal(res.status, 201, await res.clone().text());
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    return ((await res.json()) as { token: string }).token;
  }

  const accept = (headers: Headers, token: string) =>
    request('POST', '/v1/board-invites/accept', headers, { token });

  async function rename(headers: Headers, boardId: string, extra: Record<string, unknown> = {}) {
    const current = (await getStore().getBoard(boardId)) as Board;
    return request('PUT', `/v1/boards/${boardId}`, headers, {
      ...current,
      name: 'Cambiado',
      expectedVersion: current.version,
      ...extra,
    });
  }

  async function accessTo(headers: Headers, boardId: string): Promise<string | undefined> {
    const res = await request('GET', '/v1/boards', headers);
    const body = (await res.json()) as { boards: Board[]; access: Record<string, string> };
    assert.equal(body.boards.some((b) => b.id === boardId), boardId in body.access);
    return body.access[boardId];
  }

  it('an invited editor opens and changes the board, and manages nothing', async () => {
    const owner = await person(id('owner'), { voxa_tier: 'family' });
    const editor = await person(id('editor'));
    const boardId = await newBoard(owner);
    const token = await invite(owner, boardId, 'editor', 'Abuela');

    assert.equal((await request('GET', `/v1/boards/${boardId}`, editor)).status, 403);
    const preview = await request('POST', '/v1/board-invites/preview', editor, { token });
    assert.deepEqual(await preview.json().then((b) => [b.boardName, b.role, b.access]), [
      'Tablero de prueba',
      'editor',
      'none',
    ]);
    const joined = await accept(editor, token);
    assert.equal(joined.status, 200, await joined.clone().text());
    assert.deepEqual(await joined.json(), { boardId, role: 'editor' });

    assert.equal((await request('GET', `/v1/boards/${boardId}`, editor)).status, 200);
    assert.equal(await accessTo(editor, boardId), 'edit');
    assert.equal(await accessTo(owner, boardId), 'manage');
    assert.equal((await rename(editor, boardId)).status, 200);

    // Not theirs to manage.
    assert.equal((await rename(editor, boardId, { forceMotorPlanning: true })).status, 403);
    assert.equal((await request('GET', `/v1/boards/${boardId}/audit`, editor)).status, 403);
    assert.equal((await request('GET', `/v1/events/activations/summary?boardId=${boardId}`, editor)).status, 403);
    assert.equal((await request('GET', `/v1/boards/${boardId}/sharing`, editor)).status, 403);
    assert.equal((await request('POST', `/v1/boards/${boardId}/invites`, editor, { role: 'communicator' })).status, 403);
    assert.equal((await request('DELETE', `/v1/boards/${boardId}`, editor)).status, 403);
  });

  it('someone it is shared with to use reads the board and cannot change it', async () => {
    const owner = await person(id('owner'));
    const child = await person(id('child'));
    const boardId = await newBoard(owner);
    // The free plan shares with people who use the board.
    assert.equal((await accept(child, await invite(owner, boardId, 'communicator'))).status, 200);
    assert.equal((await request('GET', `/v1/boards/${boardId}`, child)).status, 200);
    assert.equal(await accessTo(child, boardId), 'read');
    assert.equal((await rename(child, boardId)).status, 403);
    assert.equal((await request('GET', `/v1/boards/${boardId}/export/obf`, child)).status, 200);
  });

  it('the plan limits editors, the owner included, and never people who only use a board', async () => {
    const free = await person(id('free'));
    const freeBoard = await newBoard(free);
    const refused = await request('POST', `/v1/boards/${freeBoard}/invites`, free, { role: 'editor' });
    assert.equal(refused.status, 402);
    assert.deepEqual(await refused.json(), {
      error: 'Your plan does not allow another editor',
      code: 'EDITOR_LIMIT',
      tier: 'free',
      limit: 1,
    });

    const owner = await person(id('owner'), { voxa_tier: 'family' });
    const [first, second] = [await newBoard(owner), await newBoard(owner)];
    const grandmother = await person(id('editor'));
    // One person on two boards is one editor.
    for (const boardId of [first, second]) {
      assert.equal((await accept(grandmother, await invite(owner, boardId, 'editor'))).status, 200);
    }
    // A waiting link holds the third seat…
    await invite(owner, first, 'editor');
    assert.equal((await request('POST', `/v1/boards/${second}/invites`, owner, { role: 'editor' })).status, 402);
    // …and people who only use a board do not count.
    for (let i = 0; i < 4; i += 1) await invite(owner, second, 'communicator');

    const sharing = (await (await request('GET', `/v1/boards/${first}/sharing`, owner)).json()) as {
      editors: unknown;
    };
    assert.deepEqual(sharing.editors, { used: 3, limit: 3 });
  });

  it('an organization on the institutional plan shares without a limit, with people outside it too', async () => {
    const org = { org_id: id('org'), voxa_tier: 'clinic', roles: ['voxa:editor'] };
    const therapist = await person(id('therapist'), org);
    const colleague = await person(id('colleague'), org);
    const boardId = await newBoard(therapist);
    for (let i = 0; i < 5; i += 1) {
      const parent = await person(id('parent'));
      assert.equal((await accept(parent, await invite(therapist, boardId, 'editor'))).status, 200);
      assert.equal(await accessTo(parent, boardId), 'edit');
    }
    // A colleague manages the organization's boards, so they can share it too.
    assert.equal(await accessTo(colleague, boardId), 'manage');
    const child = await person(id('child'), { org_id: org.org_id });
    assert.equal((await request('GET', `/v1/boards/${boardId}`, child)).status, 403);
    assert.equal((await accept(child, await invite(colleague, boardId, 'communicator'))).status, 200);
    assert.equal((await request('GET', `/v1/boards/${boardId}`, child)).status, 200);
    const sharing = (await (await request('GET', `/v1/boards/${boardId}/sharing`, therapist)).json()) as {
      editors: unknown;
    };
    assert.deepEqual(sharing.editors, { used: 6, limit: null });
  });

  it('a link works once, for seven days, and not after it is withdrawn', async () => {
    const owner = await person(id('owner'));
    const boardId = await newBoard(owner);
    const [first, second] = [await person(id('a')), await person(id('b'))];

    const used = await invite(owner, boardId, 'communicator');
    assert.equal((await accept(first, used)).status, 200);
    const again = await accept(second, used);
    assert.equal(again.status, 404);
    assert.equal(((await again.json()) as { code: string }).code, 'INVITE_NOT_FOUND');

    const withdrawn = await invite(owner, boardId, 'communicator');
    const { invites } = (await (await request('GET', `/v1/boards/${boardId}/sharing`, owner)).json()) as {
      invites: Array<{ id: string }>;
    };
    assert.equal(invites.length, 1);
    const path = `/v1/boards/${boardId}/invites/${invites[0]!.id}`;
    assert.equal((await request('DELETE', path, second)).status, 403);
    assert.equal((await request('DELETE', path, owner)).status, 204);
    assert.equal((await accept(second, withdrawn)).status, 404);

    const late = await invite(owner, boardId, 'communicator');
    assert.ok(await findInvite(databaseUrl(), late));
    assert.equal(await findInvite(databaseUrl(), late, Date.now() + INVITE_TTL_MS + 1000), undefined);
    for (const nonsense of [undefined, '', 'x', 42, `${late}x`]) {
      assert.equal((await request('POST', '/v1/board-invites/accept', second, { token: nonsense })).status, 404);
    }
  });

  it('checks the limit again when the link is used, and leaves a refused link usable', async () => {
    const ownerId = id('owner');
    const owner = await person(ownerId, { voxa_tier: 'clinic' });
    const boardId = await newBoard(owner);
    const base = { boardId, ownerUserId: ownerId, role: 'editor' as const, createdBy: ownerId };
    const made = await createInvite(databaseUrl(), { ...base, editorLimit: 2 });
    assert.ok(made.ok);
    const other = await invite(owner, boardId, 'editor');
    const otherPerson = id('other');
    assert.equal((await accept(await person(otherPerson), other)).status, 200);

    const use = (userId: string) =>
      acceptInvite(databaseUrl(), { token: made.token, userId, ownerUserId: ownerId });
    assert.deepEqual(await use(id('late')), { ok: false, problem: 'EDITOR_LIMIT' });
    // Someone who already edits takes no new seat, so the same link still works for them.
    assert.deepEqual(await use(otherPerson), { ok: true, boardId, role: 'editor' });
  });

  it('a second link never takes an editor’s right away', async () => {
    const owner = await person(id('owner'), { voxa_tier: 'family' });
    const editor = await person(id('editor'));
    const boardId = await newBoard(owner);
    assert.equal((await accept(editor, await invite(owner, boardId, 'editor'))).status, 200);
    const again = await accept(editor, await invite(owner, boardId, 'communicator'));
    assert.deepEqual(await again.json(), { boardId, role: 'editor' });
  });

  it('whoever manages the board does not use up a link made for someone else', async () => {
    const owner = await person(id('owner'));
    const boardId = await newBoard(owner);
    const token = await invite(owner, boardId, 'communicator');
    assert.deepEqual(await (await accept(owner, token)).json(), { boardId, role: 'manager' });
    assert.equal((await accept(await person(id('guest')), token)).status, 200);
  });

  it('removing a member, or leaving, ends their access', async () => {
    const owner = await person(id('owner'));
    const boardId = await newBoard(owner);
    const [removed, left] = [await person(id('removed')), await person(id('left'))];
    assert.equal((await accept(removed, await invite(owner, boardId, 'communicator', 'Tablet del salón'))).status, 200);
    assert.equal((await accept(left, await invite(owner, boardId, 'communicator'))).status, 200);

    const sharing = (await (await request('GET', `/v1/boards/${boardId}/sharing`, owner)).json()) as {
      members: Array<Record<string, unknown>>;
    };
    assert.deepEqual(sharing.members.map((m) => m.label), ['Tablet del salón', undefined]);
    // Members are named by label only: no account id leaves the API.
    for (const member of sharing.members) {
      assert.deepEqual(Object.keys(member).sort(), ['createdAt', 'id', ...(member.label ? ['label'] : []), 'role']);
    }

    const path = `/v1/boards/${boardId}/members/${sharing.members[0]!.id as string}`;
    assert.equal((await request('DELETE', path, left)).status, 403);
    assert.equal((await request('DELETE', path, owner)).status, 204);
    assert.equal((await request('DELETE', path, owner)).status, 404);
    assert.equal((await request('GET', `/v1/boards/${boardId}`, removed)).status, 403);
    assert.equal(await accessTo(removed, boardId), undefined);

    assert.equal((await request('DELETE', `/v1/boards/${boardId}/members/me`, left)).status, 204);
    assert.equal((await request('GET', `/v1/boards/${boardId}`, left)).status, 403);
    assert.equal((await request('DELETE', `/v1/boards/${boardId}/members/me`, left)).status, 404);
  });

  it('deleting the board ends its sharing and its links', async () => {
    const owner = await person(id('owner'));
    const guest = await person(id('guest'));
    const boardId = await newBoard(owner);
    assert.equal((await accept(guest, await invite(owner, boardId, 'communicator'))).status, 200);
    const waiting = await invite(owner, boardId, 'communicator');
    assert.equal((await request('DELETE', `/v1/boards/${boardId}`, owner)).status, 204);
    assert.equal((await accept(await person(id('late')), waiting)).status, 404);
    // A new board that reuses the id starts unshared.
    await newBoard(owner, boardId);
    assert.equal((await request('GET', `/v1/boards/${boardId}`, guest)).status, 403);
  });

  it('refuses the demo board, unknown roles and labels that are too long', async () => {
    const owner = await person(id('owner'));
    assert.equal((await request('POST', '/v1/boards/demo-core/invites', owner, { role: 'communicator' })).status, 403);
    const boardId = await newBoard(owner);
    for (const role of ['admin', 'owner', '', undefined]) {
      assert.equal((await request('POST', `/v1/boards/${boardId}/invites`, owner, { role })).status, 400);
    }
    for (const label of ['x'.repeat(41), 7, 'a\u0007b']) {
      assert.equal(
        (await request('POST', `/v1/boards/${boardId}/invites`, owner, { role: 'communicator', label })).status,
        400,
      );
    }
    assert.equal((await request('POST', `/v1/boards/${id('missing')}/invites`, owner, { role: 'communicator' })).status, 404);
  });
}
