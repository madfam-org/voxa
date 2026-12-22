import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { FORMER_USER_ID, type Board, type SyncEvent } from '@voxa/core';
import app from '../app.js';
import { getActivationSummary, recordActivation } from '../lib/activations.js';
import { getMediaAsset, mediaBytesUsedBy, saveMediaAsset } from '../lib/media-store.js';
import { deletePersonalData } from '../lib/personal-data.js';
import { mintWsTicket } from '../lib/ws-tickets.js';
import { getStore } from '../store/index.js';
import type { TestTokenIssuer } from './janua-tokens.js';

/**
 * What deleting one's data promises, as one list of cases that both store
 * drivers must pass: `me-data.routes.test.ts` runs it on the file store,
 * `me-data.pg.test.ts` on a real PostgreSQL. `everythingStored` answers all
 * that the driver holds, as text, so a place somebody forgot shows up.
 */
export function personalDataCases(
  tokens: () => TestTokenIssuer,
  everythingStored: () => Promise<string>,
): void {
  type Headers = Record<string, string>;
  const id = (name: string) => `${name}-${randomUUID().slice(0, 8)}`;
  const databaseUrl = () => process.env.DATABASE_URL;

  const person = (sub: string, claims: Record<string, unknown> = {}) => tokens().bearer({ sub, ...claims });
  const request = (method: string, path: string, headers: Headers, body?: unknown) =>
    app.request(path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  async function newBoard(headers: Headers, name: string): Promise<string> {
    const boardId = id(name);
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

  async function share(from: Headers, boardId: string, role: string, to: Headers): Promise<void> {
    const made = await request('POST', `/v1/boards/${boardId}/invites`, from, { role });
    assert.equal(made.status, 201, await made.clone().text());
    const { token } = (await made.json()) as { token: string };
    assert.equal((await request('POST', '/v1/board-invites/accept', to, { token })).status, 200);
  }

  const status = async (headers: Headers, boardId: string) =>
    (await request('GET', `/v1/boards/${boardId}`, headers)).status;

  const summary = async (headers: Headers) => (await request('GET', '/v1/me/data', headers)).json();

  const recording = (boardId: string, ownerUserId: string) =>
    saveMediaAsset(databaseUrl(), {
      boardId,
      ownerUserId,
      mimeType: 'audio/webm',
      data: Buffer.from('synthetic recording'),
    });

  it('names the boards whose live connections have to end: theirs for everybody, the rest for them', async () => {
    const leaving = id('leaving');
    const me = await person(leaving, { voxa_tier: 'family' });
    const meAtWork = await person(leaving, { voxa_tier: 'clinic', org_id: id('organization') });
    const other = await person(id('relative'));
    const mine = await newBoard(me, 'mine');
    const theirs = await newBoard(other, 'theirs');
    const work = await newBoard(meAtWork, 'work');
    await share(other, theirs, 'communicator', me);
    const { deletedBoardIds, keptBoardIds } = await deletePersonalData(databaseUrl(), leaving);
    assert.deepEqual(deletedBoardIds, [mine]);
    assert.deepEqual([...keptBoardIds].sort(), [theirs, work].sort());
  });

  it('deletes what is theirs, leaves other people’s boards working, and keeps their id nowhere', async () => {
    const leaving = id('leaving');
    const relative = id('relative');
    const organization = id('organization');
    const me = await person(leaving, { voxa_tier: 'family' });
    const meAtWork = await person(leaving, { voxa_tier: 'clinic', org_id: organization });
    const other = await person(relative, { voxa_tier: 'family' });
    const colleague = await person(id('colleague'), { org_id: organization, roles: ['voxa:editor'] });

    const mine = await newBoard(me, 'mine');
    const theirs = await newBoard(other, 'theirs');
    const work = await newBoard(meAtWork, 'work');
    await share(me, mine, 'communicator', other);
    await share(other, theirs, 'editor', me);
    // A link of theirs still waiting on the organization's board.
    await request('POST', `/v1/boards/${work}/invites`, meAtWork, { role: 'communicator' });

    // They used and changed the other person's board, and recorded on it.
    const board = (await getStore().getBoard(theirs)) as Board;
    const saved = await request('PUT', `/v1/boards/${theirs}`, me, { ...board, name: 'Cambiado' });
    assert.equal(saved.status, 200, await saved.clone().text());
    const press = (userId: string, boardId: string) =>
      recordActivation(databaseUrl(), userId, { boardId, buttonId: 'agua' });
    await Promise.all([press(leaving, theirs), press(leaving, mine), press(relative, theirs)]);
    const onMine = await recording(mine, leaving);
    const onTheirs = await recording(theirs, leaving);

    // Consents, synced settings and an unused live ticket, for both.
    for (const headers of [me, other]) {
      const consent = await request('PUT', '/v1/consents', headers, {
        consents: { settings_sync: true, usage_analytics: true },
      });
      assert.equal(consent.status, 200);
      const settings = await request('PUT', '/v1/me/settings', headers, {
        version: 0,
        fields: { accessMode: { value: 'switch', updatedAt: '2026-10-04T12:00:00.000Z' } },
      });
      assert.equal(settings.status, 200, await settings.clone().text());
    }
    await mintWsTicket({ userId: leaving, role: 'communicator' }, { databaseUrl: databaseUrl() });

    assert.deepEqual(await summary(me), {
      boards: 1,
      sharedBoards: 1,
      organizationBoards: 1,
      sharedWithThem: 1,
    });
    assert.match(await everythingStored(), new RegExp(leaving));

    const res = await request('DELETE', '/v1/me/data', me);
    assert.equal(res.status, 204, await res.clone().text());

    // Theirs: gone, for everybody.
    assert.equal(await status(me, mine), 404);
    assert.equal(await status(other, mine), 404);
    assert.equal(await getMediaAsset(databaseUrl(), onMine.id), null);

    // The other person's board: as it was, history and recording included.
    assert.equal(await status(me, theirs), 403);
    assert.equal(await status(other, theirs), 200);
    assert.equal(((await getStore().getBoard(theirs)) as Board).name, 'Cambiado');
    assert.equal((await getMediaAsset(databaseUrl(), onTheirs.id))?.ownerUserId, FORMER_USER_ID);
    const history = await getStore().getRecentEvents(theirs as SyncEvent['boardId']);
    assert.deepEqual(
      history.map((event) => event.actorUserId),
      [relative, FORMER_USER_ID],
    );
    assert.equal((await getActivationSummary(databaseUrl(), theirs, 7)).totalActivations, 1);
    const sharing = await request('GET', `/v1/boards/${theirs}/sharing`, other);
    assert.deepEqual(((await sharing.json()) as { members: unknown[] }).members, []);

    // The organization's board: still managed by its editors, not by them.
    assert.equal(await status(meAtWork, work), 403);
    const managed = await request('GET', `/v1/boards/${work}/sharing`, colleague);
    assert.equal(managed.status, 200);
    assert.deepEqual(((await managed.json()) as { invites: unknown[] }).invites, []);

    // Nothing stored names them any more, and the other person lost nothing.
    assert.equal(await mediaBytesUsedBy(databaseUrl(), leaving), 0);
    const left = await everythingStored();
    assert.doesNotMatch(left, new RegExp(leaving));
    const consents = await request('GET', '/v1/consents', other);
    assert.equal(((await consents.json()) as { consents: unknown[] }).consents.length, 2);
    const settings = await request('GET', '/v1/me/settings', other);
    assert.equal(((await settings.json()) as { version: number }).version, 1);

    // They may start again from nothing, and asking twice is harmless.
    assert.deepEqual(await summary(me), {
      boards: 0,
      sharedBoards: 0,
      organizationBoards: 0,
      sharedWithThem: 0,
    });
    assert.equal((await request('DELETE', '/v1/me/data', me)).status, 204);
    assert.equal((await request('GET', '/v1/me/settings', me)).status, 403);
  });

  it('answers only for the person of the token', async () => {
    const unknown = { Authorization: 'Bearer not-a-token' };
    assert.equal((await request('DELETE', '/v1/me/data', unknown)).status, 401);
    const boardId = await newBoard(await person(id('bystander')), 'bystander');
    assert.equal((await request('DELETE', '/v1/me/data', await person(id('leaving')))).status, 204);
    assert.ok(await getStore().getBoard(boardId));
  });
}
