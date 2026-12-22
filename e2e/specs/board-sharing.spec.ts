/**
 * Sharing a board end to end: two signed-in browsers, the built web app and the
 * built API (helpers/local-api.ts, real RS256 tokens). The owner, on the family
 * plan, makes a link in the editor; the other person opens it, sees which board
 * it is, accepts and lands on it. The link works once; its secret never reaches
 * the server in a URL; taking the person off the list ends their access. axe on
 * the panel and on the join page.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { analyzeCurrentPage, blockingViolations, formatViolations } from '../helpers/a11y';
import { ui } from '../helpers/i18n';
import { startLocalApi, type LocalApi } from '../helpers/local-api';
import { seedLocalState, seedTestSession } from '../helpers/test-session';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3000';
const API_URL = process.env.VOXA_E2E_API_URL ?? 'http://localhost:4000';
const OWNER_ID = 'e2e-share-owner';
const GUEST_ID = 'e2e-share-guest';
const BOARD_ID = 'e2e-share-board';
const BOARD_NAME = 'Tablero de casa';
const PRIVATE_BOARD_ID = 'e2e-share-private';
const SELECTED_BOARD_KEY = 'voxa-selected-board-id';

test.describe.configure({ mode: 'serial' });

let api: LocalApi;
const tokens = new Map<string, string>();

test.beforeAll(async () => {
  api = await startLocalApi(API_URL);
  tokens.set(OWNER_ID, api.token({ sub: OWNER_ID, voxa_tier: 'family' }));
  tokens.set(GUEST_ID, api.token({ sub: GUEST_ID }));
  for (const token of tokens.values()) {
    const consent = await fetch(`${API_URL}/v1/consents`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ consents: { ai_processing: false, usage_analytics: false } }),
    });
    expect(consent.status).toBe(200);
  }
  const wordAt = (id: string, label: string, column: number, extra = {}) => ({
    kind: 'analytic',
    id,
    label,
    speechText: label,
    locale: 'es-MX',
    position: { row: 0, column },
    locked: false,
    ...extra,
  });
  const boards = [
    { id: PRIVATE_BOARD_ID, name: 'Tablero privado', buttons: [wordAt('private-word', 'secreto', 0)] },
    {
      id: BOARD_ID,
      name: BOARD_NAME,
      buttons: [
        wordAt('share-word', 'agua', 0),
        wordAt('share-folder', 'más', 1, { navigateToBoardId: PRIVATE_BOARD_ID }),
      ],
    },
  ];
  for (const { id, name, buttons } of boards) {
    const created = await fetch(`${API_URL}/v1/boards`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.get(OWNER_ID)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id,
        name,
        profileId: 'default',
        version: 1,
        updatedAt: new Date().toISOString(),
        grid: { rows: 1, columns: 2, buttons },
      }),
    });
    expect(created.status).toBe(201);
  }
});

test.afterAll(async () => {
  await api?.stop();
});

async function signIn(browser: Browser, userId: string, selectedBoard?: string): Promise<Page> {
  const context = await browser.newContext({ locale: 'es-MX' });
  await seedTestSession(context, BASE_URL, {
    userId,
    role: 'communicator',
    accessToken: tokens.get(userId) as string,
  });
  const page = await context.newPage();
  await seedLocalState(page);
  if (selectedBoard) {
    await page.addInitScript(({ key, id }) => localStorage.setItem(key, id), {
      key: SELECTED_BOARD_KEY,
      id: selectedBoard,
    });
  }
  return page;
}

async function expectNoSeriousViolations(page: Page): Promise<void> {
  const { violations } = await analyzeCurrentPage(page);
  expect(formatViolations(blockingViolations(violations))).toEqual([]);
}

const word = (page: Page) => page.locator('[data-voxa-button-id="share-word"]');

test('a link opens the board for one person, once, and removing them ends it', async ({ browser }) => {
  const owner = await signIn(browser, OWNER_ID, BOARD_ID);
  await owner.goto(`${BASE_URL}/app`);
  await expect(word(owner)).toContainText('agua', { timeout: 30_000 });
  await owner.getByLabel(ui('communicator.teamRole')).selectOption('editor');
  await owner.getByRole('button', { name: ui('communicator.share', { exact: true }) }).click();

  const panel = owner.locator('[data-voxa-share]');
  await expect(panel.getByText(ui('sharing.membersEmpty'))).toBeVisible();
  // One of its buttons opens another board, which is shared separately.
  await expect(panel.getByText(ui('sharing.opensOthers'))).toBeVisible();
  await panel.getByLabel(ui('sharing.labelField')).fill('Tablet del salón');
  await panel.getByRole('button', { name: ui('sharing.createLink') }).click();
  const link = await panel.getByLabel(ui('sharing.linkReady')).inputValue();
  const secret = new URL(link).hash.slice(1);
  expect(secret).toMatch(/^[\w-]{43}$/);
  await expectNoSeriousViolations(owner);

  // The other person: the secret is in no request URL.
  const guest = await signIn(browser, GUEST_ID);
  const urls: string[] = [];
  guest.on('request', (request) => urls.push(request.url()));
  await guest.goto(link);
  await expect(guest.getByRole('heading', { name: new RegExp(BOARD_NAME) })).toBeVisible({ timeout: 30_000 });
  expect(new URL(guest.url()).hash).toBe('');
  await expectNoSeriousViolations(guest);
  await guest.getByRole('button', { name: ui('sharing.join.open') }).click();
  await expect(word(guest)).toContainText('agua', { timeout: 30_000 });
  expect(urls.filter((url) => url.split('#')[0]!.includes(secret))).toEqual([]);
  // Shared to use: the editor cannot be switched on.
  await expect(guest.getByLabel(ui('communicator.teamRole'))).toBeDisabled();
  // A button that leads to a board nobody shared leaves the person where they were.
  await guest.locator('[data-voxa-button-id="share-folder"]').click();
  await expect(guest.getByText(ui('sync.boardNotShared'))).toBeVisible();
  await expect(word(guest)).toContainText('agua');

  // Used up: a second visit to the same link says so.
  const again = await signIn(browser, OWNER_ID);
  await again.goto(link);
  await expect(again.getByRole('heading', { name: ui('sharing.join.gone') })).toBeVisible({ timeout: 30_000 });
  await expectNoSeriousViolations(again);

  // The owner sees who has it, by the word they wrote, and takes them off.
  await owner.reload();
  await expect(word(owner)).toContainText('agua', { timeout: 30_000 });
  await owner.getByLabel(ui('communicator.teamRole')).selectOption('editor');
  await owner.getByRole('button', { name: ui('communicator.share', { exact: true }) }).click();
  await owner.getByRole('button', { name: /Tablet del salón/ }).click();
  await owner.locator('dialog').getByRole('button', { name: ui('sharing.remove', { exact: true }) }).click();
  await expect(owner.locator('[data-voxa-share]').getByText(ui('sharing.membersEmpty'))).toBeVisible();
  const refused = await fetch(`${API_URL}/v1/boards/${BOARD_ID}`, {
    headers: { Authorization: `Bearer ${tokens.get(GUEST_ID)}` },
  });
  expect(refused.status).toBe(403);

  // The open page hears of it: the board leaves the screen and the device.
  await expect(guest.getByText(ui('sync.accessEnded'))).toBeVisible({ timeout: 15_000 });
  // Left without a board, they read why first: the first-run setup does not cover it.
  await expect(guest.locator('[data-voxa-first-run]')).toHaveCount(0);
  await expect(word(guest)).toHaveCount(0);
  const kept = await guest.evaluate((id) => {
    const copies = Object.entries({ ...localStorage }).filter(([key, value]) => `${key}${value}`.includes(id));
    return copies.map(([key]) => key);
  }, BOARD_ID);
  expect(kept).toEqual([]);

  for (const page of [owner, guest, again]) await page.context().close();
});

test('on a phone the panel takes the whole screen, and turning the phone keeps the link', async ({ browser }) => {
  const owner = await signIn(browser, OWNER_ID, BOARD_ID);
  const upright = { width: 390, height: 844 };
  await owner.setViewportSize(upright);
  await owner.goto(`${BASE_URL}/app`);
  await expect(word(owner)).toContainText('agua', { timeout: 30_000 });
  await owner.getByLabel(ui('communicator.teamRole')).selectOption('editor');
  const share = owner.getByRole('button', { name: ui('communicator.share', { exact: true }) });
  await share.click();

  const panel = owner.locator('[data-voxa-share]');
  expect(await panel.boundingBox()).toEqual({ x: 0, y: 0, ...upright });
  await panel.getByRole('button', { name: ui('sharing.createLink') }).click();
  const link = panel.getByLabel(ui('sharing.linkReady'));
  const made = await link.inputValue();
  expect(made).toContain('/join#');
  await expectNoSeriousViolations(owner);

  await owner.setViewportSize({ width: upright.height, height: upright.width });
  await expect(panel).toHaveCSS('position', 'static');
  await expect(link).toHaveValue(made);
  await owner.setViewportSize(upright);
  await expect(panel).toHaveCSS('position', 'fixed');
  await expect(link).toHaveValue(made);

  await owner.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(share).toBeFocused();
  await owner.context().close();
});

test('signed out, the join page asks to sign in and keeps the link for this tab', async ({ browser }) => {
  const page = await (await browser.newContext({ locale: 'es-MX' })).newPage();
  await page.goto(`${BASE_URL}/join#${'a'.repeat(43)}`);
  const signIn = page.getByRole('link', { name: ui('sharing.join.signIn') });
  await expect(signIn).toHaveAttribute('href', '/auth/signin?redirect_to=%2Fjoin', { timeout: 30_000 });
  expect(new URL(page.url()).hash).toBe('');
  expect(await page.evaluate(() => sessionStorage.getItem('voxa-pending-invite'))).toBe('a'.repeat(43));
  await expectNoSeriousViolations(page);
  await page.context().close();
});
