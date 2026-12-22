import { after, before, describe } from 'node:test';
import { boardSharingCases } from '../test-support/board-sharing-cases.js';
import { startTestTokenIssuer, type TestTokenIssuer } from '../test-support/janua-tokens.js';

describe('sharing a board (file store)', () => {
  let tokens: TestTokenIssuer;
  before(async () => {
    tokens = await startTestTokenIssuer();
  });
  after(() => tokens.close());

  boardSharingCases(() => tokens);
});
