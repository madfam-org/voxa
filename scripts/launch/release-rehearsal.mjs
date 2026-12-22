// Rehearses a release of the API before it reaches production, with what
// production runs now and what it would run next (both real images), on a
// throwaway PostgreSQL and Redis:
//
//   1. the current release starts on an empty database, and people use it;
//   2. the next release starts beside it, as a rolling update does: its
//      migrations run while the current one is still serving;
//   3. both serve the same data, and an edit on one reaches a person connected
//      to the other;
//   4. rollback: the next release stops and the current one starts again on the
//      migrated database;
//   5. a backup of that database is restored into an empty one, row for row, and
//      the next release serves it.
//
// Everything in it is synthetic. Usage (the release-rehearsal workflow):
//
//   CURRENT_IMAGE=… NEXT_IMAGE=… DATABASE_URL=… REDIS_URL=… node scripts/launch/release-rehearsal.mjs
//
// It needs Docker with host networking and the PostgreSQL image named by
// POSTGRES_IMAGE for pg_dump and pg_restore.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { promisify } from 'node:util';

const run = promisify(execFile);
const { CURRENT_IMAGE, NEXT_IMAGE, DATABASE_URL, REDIS_URL, POSTGRES_IMAGE = 'postgres:15-alpine' } = process.env;
for (const [name, value] of Object.entries({ CURRENT_IMAGE, NEXT_IMAGE, DATABASE_URL, REDIS_URL })) {
  if (!value) throw new Error(`${name} is required`);
}

const ISSUER = 'https://issuer.rehearsal.test';
const started = new Set();
const step = (text) => console.log(`\n== ${text}`);
const ok = (text) => console.log(`   ok  ${text}`);

// ── A stand-in identity service: real RS256 tokens, verified as in production ──
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'rehearsal', alg: 'RS256', use: 'sig' };
const jwks = createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ keys: [jwk] }));
});
await new Promise((resolve) => jwks.listen(0, '127.0.0.1', resolve));

function token(claims) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: 'RS256', typ: 'JWT', kid: 'rehearsal' })}.${encode({ iss: ISSUER, aud: 'voxa', iat: now, exp: now + 3600, ...claims })}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey).toString('base64url')}`;
}

const org = randomUUID();
const people = {
  parent: token({ sub: 'rehearsal-parent', voxa_tier: 'family' }),
  therapist: token({ sub: 'rehearsal-therapist', org_id: org, voxa_tier: 'clinic', roles: ['voxa:editor'] }),
  colleague: token({ sub: 'rehearsal-colleague', org_id: org, voxa_tier: 'clinic', roles: ['voxa:editor'] }),
};

// ── Releases ──────────────────────────────────────────────────────────────────

/** Starts an image as the Deployment does: uid 1001, read-only root. */
async function start(name, image, port, databaseUrl = DATABASE_URL) {
  const env = {
    NODE_ENV: 'production',
    PORT: port,
    LISTEN_HOST: '127.0.0.1',
    VOXA_JANUA_AUTH_REQUIRED: 'true',
    CORS_ALLOWED_ORIGINS: 'https://voxa.example',
    JANUA_ISSUER_URL: ISSUER,
    JANUA_JWKS_URL: `http://127.0.0.1:${jwks.address().port}/jwks.json`,
    DATABASE_URL: databaseUrl,
    REDIS_URL,
  };
  await run('docker', [
    'run', '--detach', '--name', name, '--network', 'host', '--user', '1001:1001', '--read-only',
    '--tmpfs', '/app/data', ...Object.entries(env).flatMap(([key, value]) => ['--env', `${key}=${value}`]), image,
  ]);
  started.add(name);
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    const ready = await fetch(`${url}/health/ready`).then((res) => res.json(), () => null);
    if (ready?.status === 'ready') {
      assert.equal(ready.syncHub, 'redis', `${name}: ${ready.syncHubWarning ?? 'no Redis'}`);
      ok(`${name} is ready (build ${ready.build})`);
      return url;
    }
    if (Date.now() > deadline) throw new Error(`${name} was not ready within a minute`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

async function stop(name) {
  await run('docker', ['stop', '--time', '20', name]);
  await run('docker', ['rm', name]);
  started.delete(name);
}

async function call(url, who, method, path, body, expected = 200) {
  const res = await fetch(`${url}${path}`, {
    method,
    headers: { Authorization: `Bearer ${people[who]}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  assert.equal(res.status, expected, `${method} ${path} as ${who}: ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const newBoard = (id, name) => ({
  id,
  name,
  profileId: 'default',
  version: 1,
  updatedAt: new Date().toISOString(),
  grid: {
    rows: 1,
    columns: 2,
    buttons: [
      { kind: 'analytic', id: 'w1', label: 'agua', speechText: 'agua', locale: 'es-MX', position: { row: 0, column: 0 }, locked: true },
    ],
  },
});

const rename = async (url, who, id, name) => {
  const { updatedAt: _ignored, ...current } = await call(url, who, 'GET', `/v1/boards/${id}`);
  await call(url, who, 'PUT', `/v1/boards/${id}`, { ...current, updatedAt: new Date().toISOString(), name, expectedVersion: current.version });
};

/** Every person's boards through one release, without what the release adds to the answer. */
async function whatPeopleSee(url) {
  const seen = {};
  for (const who of Object.keys(people)) {
    const { boards } = await call(url, who, 'GET', '/v1/boards');
    seen[who] = boards.filter((board) => board.id !== 'demo-core').sort((a, b) => a.id.localeCompare(b.id));
  }
  const settings = await call(url, 'parent', 'GET', '/v1/me/settings');
  return { ...seen, settings };
}

/** A person connected to one release receives an edit saved through the other. */
async function editReaches({ listenOn, saveOn, boardId, name }) {
  const { ticket } = await call(saveOn, 'colleague', 'POST', '/v1/ws-ticket');
  const socket = new WebSocket(`${listenOn.replace('http', 'ws')}/v1/ws?boardId=${boardId}&ticket=${ticket}`);
  const received = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the edit never arrived (${name})`)), 15_000);
    socket.onerror = () => reject(new Error('the live connection was refused'));
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === 'connected') void rename(saveOn, 'therapist', boardId, name).catch(reject);
      if (message.event?.type === 'board.updated') {
        clearTimeout(timer);
        resolve();
      }
    };
  });
  await received.finally(() => socket.close());
}

// ── Database ──────────────────────────────────────────────────────────────────

const postgres = (...args) =>
  run('docker', ['run', '--rm', '--network', 'host', '--volumes-from', 'voxa-rehearsal-dump', POSTGRES_IMAGE, ...args], { maxBuffer: 32 * 1024 * 1024 });

/** Rows per table, read from the catalog so a new table is counted without a change here. */
async function rowCounts(databaseUrl) {
  const list = `select string_agg(format('select %L as t, count(*) as n from %I.%I', table_schema||'.'||table_name, table_schema, table_name), ' union all ' order by table_name) from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog','information_schema')`;
  const query = (await postgres('psql', databaseUrl, '-At', '-c', list)).stdout.trim();
  const rows = (await postgres('psql', databaseUrl, '-At', '-F', '=', '-c', query)).stdout.trim().split('\n');
  return Object.fromEntries(rows.map((row) => row.split('=')).sort(([a], [b]) => a.localeCompare(b)));
}

// ── The rehearsal ─────────────────────────────────────────────────────────────

try {
  step('1. The release in production, on an empty database');
  let current = await start('voxa-current', CURRENT_IMAGE, 4101);
  await call(current, 'parent', 'PUT', '/v1/consents', { consents: { settings_sync: true, usage_analytics: true } });
  await call(current, 'parent', 'POST', '/v1/boards', newBoard('casa', 'Casa'), 201);
  await call(current, 'parent', 'POST', '/v1/events/activations', { boardId: 'casa', buttonId: 'w1' }, 201);
  await call(current, 'parent', 'PUT', '/v1/me/settings', {
    version: 0,
    fields: { switchIntervalMs: { value: 1500, updatedAt: new Date().toISOString() } },
  });
  await call(current, 'therapist', 'POST', '/v1/boards', newBoard('salon', 'Salón'), 201);
  await rename(current, 'colleague', 'salon', 'Salón 1');
  const before = await whatPeopleSee(current);
  assert.equal(before.parent.length, 1);
  assert.equal(before.colleague.length, 1);
  ok('a family and an organization use it');

  step('2. The next release starts beside it and migrates the database');
  const next = await start('voxa-next', NEXT_IMAGE, 4102);
  assert.deepEqual(await whatPeopleSee(next), before);
  ok('the next release shows everyone the same boards and settings');
  assert.deepEqual(await whatPeopleSee(current), before);
  ok('the current release still reads the migrated database');

  step('3. Both serve at once, as in a rolling update');
  await rename(current, 'therapist', 'salon', 'Salón 2');
  await rename(next, 'colleague', 'salon', 'Salón 3');
  await call(current, 'therapist', 'POST', '/v1/boards', newBoard('patio', 'Patio'), 201);
  await call(next, 'parent', 'POST', '/v1/boards', newBoard('abuela', 'Casa de la abuela'), 201);
  assert.deepEqual(await whatPeopleSee(next), await whatPeopleSee(current));
  ok('writes through either are read through both');
  await editReaches({ listenOn: next, saveOn: current, boardId: 'salon', name: 'Salón 4' });
  await editReaches({ listenOn: current, saveOn: next, boardId: 'salon', name: 'Salón 5' });
  ok('a live edit crosses between the two releases, both ways');

  step('4. Rollback: the current release again, on the migrated database');
  const beforeRollback = await whatPeopleSee(next);
  await stop('voxa-next');
  await stop('voxa-current');
  current = await start('voxa-current', CURRENT_IMAGE, 4101);
  assert.deepEqual(await whatPeopleSee(current), beforeRollback);
  await rename(current, 'parent', 'casa', 'Casa, otra vez');
  ok('it starts, shows everything and takes changes');

  step('5. A backup restored into an empty database');
  await run('docker', ['create', '--name', 'voxa-rehearsal-dump', '--volume', '/dump', POSTGRES_IMAGE]);
  started.add('voxa-rehearsal-dump');
  const beforeBackup = await whatPeopleSee(current);
  await stop('voxa-current');
  const counts = await rowCounts(DATABASE_URL);
  const restoredUrl = new URL(DATABASE_URL);
  restoredUrl.pathname = '/voxa_restored';
  await postgres('pg_dump', '--format=custom', '--file=/dump/voxa.dump', DATABASE_URL);
  await postgres('psql', DATABASE_URL, '-c', 'create database voxa_restored');
  await postgres('pg_restore', '--exit-on-error', '--no-owner', `--dbname=${restoredUrl}`, '/dump/voxa.dump');
  assert.deepEqual(await rowCounts(String(restoredUrl)), counts);
  ok(`${Object.keys(counts).length} tables restored, every row count equal`);
  const restored = await start('voxa-restored', NEXT_IMAGE, 4103, String(restoredUrl));
  assert.deepEqual(await whatPeopleSee(restored), beforeBackup);
  ok('the next release serves the restored database');

  console.log('\nThe release can go out, coexist, roll back and be restored.');
} catch (err) {
  console.error(`\nFAIL ${err.message}`);
  for (const name of started) {
    const { stdout, stderr } = await run('docker', ['logs', '--tail', '40', name]).catch(() => ({ stdout: '', stderr: '' }));
    console.error(`--- ${name}\n${stdout}${stderr}`);
  }
  process.exitCode = 1;
} finally {
  await Promise.all([...started].map((name) => run('docker', ['rm', '--force', '--volumes', name]).catch(() => undefined)));
  jwks.close();
}
