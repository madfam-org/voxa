import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isConfirmed } from './personal-data';

describe('deleting one’s data', () => {
  it('accepts the word in any case, with spaces around it', () => {
    assert.ok(isConfirmed('BORRAR', 'BORRAR'));
    assert.ok(isConfirmed(' borrar ', 'BORRAR'));
  });

  it('refuses anything else', () => {
    for (const typed of ['', 'BORRA', 'BORRAR TODO', 'DELETE']) assert.ok(!isConfirmed(typed, 'BORRAR'), typed);
  });
});
