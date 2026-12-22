/**
 * Deleting one's data from Settings, with the built web app and the built API
 * (helpers/local-api.ts, real RS256 tokens): Settings says what goes and what
 * stays with this account's numbers, a wrong word deletes nothing, the right
 * one deletes the board on the API, empties this browser and signs out. axe on
 * the section.
 */
import { expect, test } from '@playwright/test';
import { analyzeCurrentPage, blockingViolations, formatViolations } from '../helpers/a11y';
import { ui } from '../helpers/i18n';
import { startLocalApi, type LocalApi } from '../helpers/local-api';
import { seedLocalState, seedTestSession } from '../helpers/test-session';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3000';
const API_URL = process.env.VOXA_E2E_API_URL ?? 'http://localhost:4000';
const USER_ID = 'e2e-delete-data';
const BOARD_ID = 'e2e-delete-data-board';

let api: LocalApi;
let headers: Record<string, string>;
let token: string;

test.beforeAll(async () => {
  api = await startLocalApi(API_URL);
  token = api.token({ sub: USER_ID });
  headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const consent = await fetch(`${API_URL}/v1/consents`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ consents: { ai_processing: false, usage_analytics: false } }),
  });
  expect(consent.status).toBe(200);
  const created = await fetch(`${API_URL}/v1/boards`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      id: BOARD_ID,
      name: 'Tablero de casa',
      profileId: 'default',
      version: 1,
      updatedAt: new Date().toISOString(),
      grid: { rows: 1, columns: 2, buttons: [] },
    }),
  });
  expect(created.status).toBe(201);
});

test.afterAll(async () => {
  await api?.stop();
});

const boardStatus = async () => (await fetch(`${API_URL}/v1/boards/${BOARD_ID}`, { headers })).status;

test('a typed word deletes the account’s data, and nothing less does', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'es-MX' });
  await seedTestSession(context, BASE_URL, { userId: USER_ID, role: 'communicator', accessToken: token });
  const page = await context.newPage();
  await seedLocalState(page);
  // The real route goes on to the identity provider; here it is enough that the
  // app posts to it.
  const signOuts: string[] = [];
  await page.route('**/auth/signout', async (route) => {
    signOuts.push(route.request().method());
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<title>out</title>' });
  });

  await page.goto(`${BASE_URL}/app`);
  await page.getByRole('button', { name: ui('common.settings') }).click();
  const section = page.locator('[data-voxa-delete-data]');
  await section.getByRole('button', { name: ui('deleteData.start') }).click();
  await expect(section.getByRole('heading', { name: ui('deleteData.kept', { exact: true }) })).toBeVisible();
  await expect(section.getByText(/^Tu tablero, con sus fotos/)).toBeVisible();
  const { violations } = await analyzeCurrentPage(page);
  expect(formatViolations(blockingViolations(violations))).toEqual([]);

  const field = section.getByRole('textbox');
  const confirm = section.getByRole('button', { name: ui('deleteData.confirm', { exact: true }) });
  await field.fill('sí');
  await confirm.click();
  await expect(section.getByText(/tal como aparece/)).toBeVisible();
  expect(await boardStatus()).toBe(200);

  await field.fill('borrar');
  await confirm.click();
  await expect.poll(() => signOuts, { timeout: 20_000 }).toEqual(['POST']);
  expect(await boardStatus()).toBe(404);
  const consents = (await (await fetch(`${API_URL}/v1/consents`, { headers })).json()) as { consents: unknown[] };
  expect(consents.consents).toEqual([]);
  await context.close();
});
