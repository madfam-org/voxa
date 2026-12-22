import { isVoxaPlanName, type VoxaPlanName } from '@voxa/core';
import { apiFetch } from './api-client';

/** Where a plan paid online is managed and cancelled: Dhanam, MADFAM's billing service. */
export const MANAGE_PLAN_URL = 'https://app.dhan.am/billing';

/** The plan the API grants the signed-in account now (`voxa_tier` of its token). */
export async function loadPlan(): Promise<VoxaPlanName> {
  const res = await apiFetch('/v1/billing/entitlement', { cache: 'no-store' });
  if (!res.ok) throw new Error(`plan ${res.status}`);
  const { tier } = (await res.json()) as { tier?: unknown };
  if (!isVoxaPlanName(tier)) throw new Error('plan answer malformed');
  return tier;
}

/**
 * Asks the server to renew the session's token, then reads the plan again. The
 * plan travels in the token, so without this a person who has just paid keeps
 * the old limits until the token expires. Auth.js wants its CSRF token for the
 * renewal; no other data is sent.
 */
export async function refreshPlan(): Promise<VoxaPlanName> {
  const csrf = await fetch('/api/auth/csrf', { credentials: 'same-origin', cache: 'no-store' });
  const { csrfToken } = (await csrf.json()) as { csrfToken?: unknown };
  const renewed = await fetch('/api/auth/session', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ csrfToken, data: {} }),
  });
  if (!renewed.ok) throw new Error(`session ${renewed.status}`);
  return loadPlan();
}
