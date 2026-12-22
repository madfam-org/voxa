import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe } from 'node:test';
import { fileStoreDataDir } from '../store/file-board-store.js';
import { startTestTokenIssuer, type TestTokenIssuer } from '../test-support/janua-tokens.js';
import { personalDataCases } from '../test-support/personal-data-cases.js';

describe('deleting one’s data (file store)', () => {
  let tokens: TestTokenIssuer;
  before(async () => {
    tokens = await startTestTokenIssuer();
  });
  after(() => tokens.close());

  personalDataCases(
    () => tokens,
    async () => {
      const dir = fileStoreDataDir();
      return readdirSync(dir)
        .map((name) => readFileSync(join(dir, name), 'utf8'))
        .join('\n');
    },
  );
});
