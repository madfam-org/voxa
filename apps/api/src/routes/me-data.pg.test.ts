import assert from 'node:assert/strict';
import { after, before, describe } from 'node:test';
import { closeSharedDb, getSharedDb } from '../db/client.js';
import { initStore } from '../store/index.js';
import { startTestTokenIssuer, type TestTokenIssuer } from '../test-support/janua-tokens.js';
import { personalDataCases } from '../test-support/personal-data-cases.js';

/**
 * Deleting one's data on a real PostgreSQL. Every row of every table is read
 * afterwards, whatever its columns are called, so a table added later and
 * forgotten in src/lib/personal-data.ts fails here once it is written to. Runs
 * when VOXA_TEST_DATABASE_URL is set (a throwaway database).
 */
const testDatabaseUrl = process.env.VOXA_TEST_DATABASE_URL?.trim();
const skip = testDatabaseUrl ? false : 'VOXA_TEST_DATABASE_URL is not set';

describe('deleting one’s data on PostgreSQL', { skip }, () => {
  let tokens: TestTokenIssuer;
  before(async () => {
    process.env.DATABASE_URL = testDatabaseUrl;
    assert.equal(await initStore(), 'postgres');
    tokens = await startTestTokenIssuer();
  });
  after(async () => {
    await tokens.close();
    await closeSharedDb();
  });

  personalDataCases(
    () => tokens,
    async () => {
      const { client } = getSharedDb(testDatabaseUrl!);
      const tables = await client<Array<{ name: string }>>`
        select table_name as name from information_schema.tables
        where table_schema = 'public' and table_type = 'BASE TABLE'`;
      const dumps = await Promise.all(
        tables.map(({ name }) => client<Array<{ row: string }>>`select to_jsonb(t)::text as row from ${client(name)} t`),
      );
      return dumps.flat().map(({ row }) => row).join('\n');
    },
  );
});
