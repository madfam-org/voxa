import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isBoardAccessEnded, isVersionConflictError, VoxaSyncError } from './errors.js';

describe('VoxaSyncError', () => {
  it('detects version conflict errors', () => {
    assert.equal(isVersionConflictError(new VoxaSyncError('Board version conflict', 409)), true);
    assert.equal(isVersionConflictError(new VoxaSyncError('Forbidden', 403)), false);
    assert.equal(isVersionConflictError(new Error('Board version conflict')), false);
  });
});

describe('when the copy of a board on this device has to go', () => {
  const forbidden = new VoxaSyncError('Forbidden', 403, { code: 'BOARD_FORBIDDEN' });
  const gone = new VoxaSyncError('Board not found', 404, { code: 'BOARD_NOT_FOUND' });
  const shared = {};

  it('goes when the API refuses a board that was shared with this account', () => {
    for (const err of [forbidden, gone]) {
      assert.equal(isBoardAccessEnded(err, shared), true);
      assert.equal(isBoardAccessEnded(err, null), true);
    }
  });

  it('stays when the board is the account’s own or its organization’s', () => {
    for (const err of [forbidden, gone]) {
      assert.equal(isBoardAccessEnded(err, { ownerUserId: 'me' }), false);
      assert.equal(isBoardAccessEnded(err, { orgId: 'clinic' }), false);
    }
  });

  it('stays on any other failure: offline, expired sign-in, server error, or a refusal that is not the API’s', () => {
    const others = [
      new TypeError('Failed to fetch'),
      new VoxaSyncError('Unauthorized', 401, { code: 'BOARD_FORBIDDEN' }),
      new VoxaSyncError('Failed to load board: 403', 403),
      new VoxaSyncError('Failed to load board: 404', 404),
      new VoxaSyncError('Internal Server Error', 500),
    ];
    for (const err of others) assert.equal(isBoardAccessEnded(err, shared), false, String(err));
  });
});
