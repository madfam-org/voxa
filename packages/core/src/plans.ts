/**
 * What each Voxa plan includes: the one table the API limits
 * (`apps/api/src/lib/entitlement.ts`), the landing and the settings screen read.
 * `null` is "no limit".
 *
 * The plan names are the values of the `voxa_tier` claim (ADR-006), the tier
 * slugs of the billing catalogue. The catalogue repeats `boards` and `editors`
 * (as `team_seats`) in its metadata, and `scripts/launch/verify-prod-prices.mjs`
 * fails when the two disagree. Prices are not here: they are the catalogue's.
 *
 * Only list what a plan really changes. Word suggestions, sync, import and
 * export, the usage report and every access method are the same on every plan.
 */
export const VOXA_PLAN_NAMES = ['free', 'family', 'clinic'] as const;
export type VoxaPlanName = (typeof VOXA_PLAN_NAMES)[number];

export interface VoxaPlanLimits {
  /** Boards one account may own. */
  boards: number | null;
  /** People who may edit one account's boards, that account included. */
  editors: number | null;
}

export const VOXA_PLANS: Readonly<Record<VoxaPlanName, VoxaPlanLimits>> = {
  free: { boards: 1, editors: 1 },
  family: { boards: 10, editors: 3 },
  clinic: { boards: null, editors: null },
};

export function isVoxaPlanName(value: unknown): value is VoxaPlanName {
  return (VOXA_PLAN_NAMES as readonly unknown[]).includes(value);
}
